// Runs the pgTAP files in supabase/tests/database.
//
//   npm run test:db              on an embedded Postgres (PGlite): applies every migration first, with
//                                stand-ins for the Supabase roles, auth.uid(), pg_cron, realtime, Storage and pgTAP.
//                                Needs no Docker. A smoke check.
//   npm run test:db:local        on the local Supabase stack's own Postgres, with the real pgTAP. The
//                                migrations must already be applied there (`supabase migration up --local`).
//   npm run test:db -- location  one file, in either mode.
//
// Every test file opens a transaction and rolls it back, so a run leaves no data behind.
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readFileSync, readdirSync } from "node:fs";

const repo = new URL("..", import.meta.url).pathname;
const args = process.argv.slice(2);
const url = args.includes("--url") ? args[args.indexOf("--url") + 1] : undefined;
const only = args.find((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--url");

/** The local stack's Postgres. Refuses any other host: these tests insert users and must never reach a real project. */
async function realDatabase() {
  if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname)) {
    console.log("Refusing to run: --url must point at 127.0.0.1 or localhost."); process.exit(2);
  }
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  // Test JWTs carry no session_id; only this session may skip that check (migration 0131).
  await client.query("set crypto.test_mode = 'on'");
  return {
    run: async sql => [await client.query(sql)].flat().map(result => result.rows),
    recover: () => client.query("rollback; reset role;"),
    close: () => client.end(),
  };
}

/** PGlite with what the migrations expect from a Supabase database, and every migration applied. */
async function embeddedDatabase() {
const db = new PGlite({ extensions: { pgcrypto } });

// The parts of a Supabase database that the migrations rely on.
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create schema extensions; create schema cron;
  create extension pgcrypto with schema extensions;
  create table auth.users(id uuid primary key, instance_id uuid, aud text, role text, email text, raw_user_meta_data jsonb default '{}',
    raw_app_meta_data jsonb default '{}', created_at timestamptz default now(), last_sign_in_at timestamptz, banned_until timestamptz);
  create table auth.sessions(id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade, created_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema public, auth, extensions to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  -- pg_cron stand-in: same call shape, records the job.
  create table cron.job(jobid serial primary key, jobname text unique, schedule text, command text);
  create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as $$
    insert into cron.job(jobname, schedule, command) values (job_name, schedule, command)
    on conflict(jobname) do update set schedule = excluded.schedule, command = excluded.command returning jobid $$;
  create function cron.unschedule(job_name text) returns boolean language sql as $$
    with gone as (delete from cron.job where jobname = job_name returning 1) select exists(select 1 from gone) $$;
  create function cron.unschedule(job_id bigint) returns boolean language sql as $$
    with gone as (delete from cron.job where jobid = job_id returning 1) select exists(select 1 from gone) $$;
  -- Supabase Vault stand-in: same functions and view, secrets kept in clear (the real one encrypts them).
  create schema vault;
  create table vault.secrets(id uuid primary key default gen_random_uuid(), name text unique, description text not null default '',
    secret text not null, key_id uuid, nonce bytea, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
  create view vault.decrypted_secrets as select id, name, description, secret, secret as decrypted_secret, key_id, nonce, created_at, updated_at from vault.secrets;
  create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null)
    returns uuid language sql as $$ insert into vault.secrets(secret, name, description) values (new_secret, new_name, coalesce(new_description, '')) returning id $$;
  create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null, new_key_id uuid default null)
    returns void language sql as $$ update vault.secrets set secret = coalesce(new_secret, secret), name = coalesce(new_name, name),
      description = coalesce(new_description, description), updated_at = now() where id = secret_id $$;
  revoke all on schema vault from public;
  -- Realtime stand-in: realtime.send records the event the way Supabase stores broadcasts.
  create schema realtime;
  create table realtime.messages(id bigserial primary key, topic text, extension text default 'broadcast', event text, payload jsonb, private boolean);
  alter table realtime.messages enable row level security;
  create function realtime.topic() returns text language sql stable as $$ select nullif(current_setting('realtime.topic', true), '') $$;
  create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language sql as $$
    insert into realtime.messages(topic, event, payload, private) values (topic, event, payload, private) $$;
  -- Storage stand-in: the two tables and the helper that the app's buckets, their policies and their functions use.
  create schema storage;
  create table storage.buckets(id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner_id text, created_at timestamptz default now(), metadata jsonb);
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated, service_role;
  grant all on storage.objects to anon, authenticated, service_role;
  create function storage.foldername(name text) returns text[] language sql immutable as $$
    select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  -- pgTAP stand-in for the functions the tests use.
  create function extensions.plan(n integer) returns text language sql as $$ select '1..' || n $$;
  create function extensions.is(have anyelement, want anyelement, description text) returns text language sql as $$
    select case when have is not distinct from want then 'ok - ' || description
      else 'not ok - ' || description || ' (have ' || coalesce(have::text, 'NULL') || ', want ' || coalesce(want::text, 'NULL') || ')' end $$;
  create function extensions.isnt(have anyelement, want anyelement, description text) returns text language sql as $$
    select case when have is distinct from want then 'ok - ' || description else 'not ok - ' || description || ' (both ' || coalesce(have::text, 'NULL') || ')' end $$;
  create function extensions.ok(passed boolean, description text) returns text language sql as $$
    select case when passed then 'ok - ' || description else 'not ok - ' || description end $$;
  create function extensions.lives_ok(code text, description text) returns text language plpgsql as $$
    begin execute code; return 'ok - ' || description;
    exception when others then return 'not ok - ' || description || ' (' || sqlstate || ': ' || sqlerrm || ')'; end $$;
  create function extensions.throws_ok(code text, errcode text, errmsg text, description text) returns text language plpgsql as $$
    begin execute code; return 'not ok - ' || description || ' (no error)';
    exception when others then
      if sqlstate = errcode and (errmsg is null or sqlerrm = errmsg) then return 'ok - ' || description; end if;
      return 'not ok - ' || description || ' (got ' || sqlstate || ': ' || sqlerrm || ')'; end $$;
  create function extensions.finish() returns setof text language sql as $$ select 'finish'::text where false $$;
  set search_path = "$user", public, extensions;
`);

for (const file of readdirSync(`${repo}supabase/migrations`).sort()) {
  try {
    await db.exec(readFileSync(`${repo}supabase/migrations/${file}`, "utf8")); console.log("migrated", file);
    // 0131 switches attestation to v3 only when a user key exists, as the owner's release order requires.
    if (file.startsWith("0130_")) await db.exec("select public.crypto_install_gw_key('u-smoke', 'user', repeat('k', 40))");
  }
  catch (error) { console.log("MIGRATION FAILED", file, "→", error.message); process.exit(1); }
}

  // Test JWTs carry no session_id; only this session may skip that check (migration 0131).
  await db.exec("set crypto.test_mode = 'on'");
  return {
    run: async sql => (await db.exec(sql)).map(result => result.rows),
    recover: () => db.exec("rollback; reset role;"),
    close: async () => {},
  };
}

const db = url ? await realDatabase() : await embeddedDatabase();
let failed = 0;
for (const file of readdirSync(`${repo}supabase/tests/database`).sort()) {
  if (only && !file.includes(only)) continue;
  // The embedded Postgres has its pgTAP stand-in already; the real one installs pgTAP inside the transaction.
  const sql = readFileSync(`${repo}supabase/tests/database/${file}`, "utf8");
  let lines = [];
  try {
    for (const rows of await db.run(url ? sql : sql.replace(/create extension if not exists pgtap[^;]*;/, ""))) for (const row of rows) {
      const value = Object.values(row)[0];
      if (typeof value === "string" && /^(ok|not ok|1\.\.)/.test(value)) lines.push(value);
    }
  } catch (error) { lines.push(`not ok - file aborted: ${error.message}`); await db.recover(); }
  const bad = lines.filter(line => line.startsWith("not ok"));
  const planned = Number(lines.find(line => line.startsWith("1.."))?.slice(3));
  const ran = lines.filter(line => /^(ok|not ok)\b/.test(line)).length;
  if (ran !== planned) bad.push(`not ok - planned ${planned} assertions, ran ${ran}`);
  failed += bad.length;
  console.log(`${bad.length ? "FAIL" : "pass"} ${file}: ${ran}/${planned}`);
  for (const line of bad) console.log("   ", line);
}
await db.close();
process.exit(failed ? 1 : 0);
