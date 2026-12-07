-- CryptoTrust audit log v2 and public transparency (P1d of the 2026-12-04 plan; fixes 4.11, 4.12, 4.13 and
-- 4.16 of docs/evidence/topic09-independent-review.md).
--
-- 1. The chain check compares the head it computes with the head stored, so cutting the newest events
--    off the log is found (before, only "every link holds" was checked).
-- 2. Append-only: no UPDATE, DELETE or TRUNCATE on public.crypto_security_events, except the metadata of
--    a v2 event during a recorded redaction.
-- 3. Hash version 2 for new events. The payload is a flat JSON object with keys in ASCII order and only
--    strings and integers, so Postgres (to_json) and JavaScript (JSON.stringify) produce the same bytes:
--    {"actor_ref","body_hash","decision","dpop_status","event_time_us","event_type","leaf_index",
--     "metadata_digest","method","policy_version","reason","request_id","route","session_id","source",
--     "status","token_alg","token_kid","v":2}
--    It holds a keyed pseudonym of the actor (actor_ref = HMAC(pseudonym key, 'actor:'||uuid), key in
--    Vault) instead of the account id, and the digest of the metadata (SHA-256 of a random salt and the
--    metadata text) instead of the metadata itself, so personal details can be erased later without
--    breaking a hash. actor_id loses its foreign key: deleting an account no longer rewrites a hashed
--    field (0064 had ON DELETE SET NULL, which broke the chain).
-- 4. A dense leaf_index (ids of a bigserial have gaps) and the RFC 6962 Merkle tree over the event
--    hashes, kept as perfect subtrees (private.crypto_merkle_nodes), give the root of any size, an
--    inclusion proof (§2.1.1) and a consistency proof (§2.1.2) in O(log n) lookups.
-- 5. Signed tree heads (public.crypto_sths): the Worker's key store signs RFC 6962 §3.5 TreeHeadSignature
--    bytes only after checking a consistency proof from the last head it signed itself, so a rewritten
--    history cannot be signed. Anyone can fetch heads and proofs (service principal svc:public), and
--    scripts/verify-audit-log.mjs checks an exported range offline.

-- ---- 1. Columns, the end of the actor foreign key, a dense leaf index ------------------------------------

alter table public.crypto_security_events
  add column if not exists hash_version smallint not null default 1,
  add column if not exists leaf_index bigint,
  add column if not exists actor_ref text,
  add column if not exists metadata_salt text,
  add column if not exists metadata_digest text;

alter table public.crypto_security_events drop constraint if exists crypto_security_events_actor_id_fkey;
alter table private.crypto_event_chain add column if not exists last_leaf_index bigint;

update public.crypto_security_events e set leaf_index = r.n - 1
from (select id, row_number() over (order by id) as n from public.crypto_security_events) r
where r.id = e.id and e.leaf_index is null;
create unique index if not exists crypto_security_events_leaf_idx on public.crypto_security_events(leaf_index);
update private.crypto_event_chain set last_leaf_index = (select max(leaf_index) from public.crypto_security_events) where singleton;

-- ---- 2. Pseudonyms -----------------------------------------------------------------------------------------

-- Reversible only while the account exists: deleting the user deletes the mapping (ON DELETE CASCADE),
-- leaving actor_ref in the v2 chain unlinked to any person without breaking a hash.
create table if not exists private.actor_refs (
  actor_ref text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
revoke all on table private.actor_refs from public, anon, authenticated;

-- HMAC-SHA-256 with the pseudonym key, the same key as the Worker's CRYPTO_PSEUDONYM_KEY, so an
-- actor_ref in the chain equals the one in the edge log. Null while no key is installed.
create or replace function private.crypto_pseudonym(p_kind text, p_value text)
returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_key text;
begin
  if p_value is null then
    return null;
  end if;
  select s.decrypted_secret into v_key from vault.decrypted_secrets s where s.name = 'crypto_pseudonym_key';
  if v_key is null then
    return null;
  end if;
  return encode(extensions.hmac(p_kind || ':' || p_value, v_key, 'sha256'), 'hex');
end $$;

revoke all on function private.crypto_pseudonym(text, text) from public, anon, authenticated;

create or replace function public.crypto_install_pseudonym_key(p_secret text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if p_secret is null or length(p_secret) < 32 then
    raise exception 'the key must have at least 32 characters' using errcode = '22023';
  end if;
  select s.id into v_id from vault.secrets s where s.name = 'crypto_pseudonym_key';
  if v_id is null then
    perform vault.create_secret(p_secret, 'crypto_pseudonym_key', 'CryptoTrust actor/IP pseudonyms (same value as the Worker secret CRYPTO_PSEUDONYM_KEY)');
  else
    perform vault.update_secret(v_id, p_secret);
  end if;
  perform private.append_crypto_event(jsonb_build_object('source', 'db', 'event_type', 'pseudonym_key_installed', 'decision', 'info'));
  return jsonb_build_object('installed', true);
end $$;

revoke all on function public.crypto_install_pseudonym_key(text) from public, anon, authenticated;
grant execute on function public.crypto_install_pseudonym_key(text) to service_role;

-- ---- 3. Payload v2 and the metadata digest -------------------------------------------------------------------

create or replace function private.crypto_json(p_value text)
returns text
language sql immutable set search_path = '' as $$
  select coalesce(to_json(p_value)::text, 'null')
$$;

create or replace function private.crypto_event_payload_v2(e public.crypto_security_events)
returns text
language sql immutable set search_path = '' as $$
  select '{"actor_ref":' || private.crypto_json(e.actor_ref)
    || ',"body_hash":' || private.crypto_json(e.body_hash)
    || ',"decision":' || private.crypto_json(e.decision)
    || ',"dpop_status":' || private.crypto_json(e.dpop_status)
    || ',"event_time_us":' || (extract(epoch from e.event_time) * 1000000)::bigint::text
    || ',"event_type":' || private.crypto_json(e.event_type)
    || ',"leaf_index":' || e.leaf_index::text
    || ',"metadata_digest":' || private.crypto_json(e.metadata_digest)
    || ',"method":' || private.crypto_json(e.method)
    || ',"policy_version":' || private.crypto_json(e.policy_version)
    || ',"reason":' || private.crypto_json(e.reason)
    || ',"request_id":' || private.crypto_json(e.request_id)
    || ',"route":' || private.crypto_json(e.route)
    || ',"session_id":' || private.crypto_json(e.session_id::text)
    || ',"source":' || private.crypto_json(e.source)
    || ',"status":' || coalesce(e.status::text, 'null')
    || ',"token_alg":' || private.crypto_json(e.token_alg)
    || ',"token_kid":' || private.crypto_json(e.token_kid)
    || ',"v":2}'
$$;

create or replace function private.crypto_metadata_digest(p_salt text, p_metadata jsonb)
returns text
language sql immutable set search_path = '' as $$
  select encode(extensions.digest(decode(p_salt, 'hex') || convert_to(coalesce(p_metadata, '{}'::jsonb)::text, 'UTF8'), 'sha256'), 'hex')
$$;

-- The payload text of a v1 event, as 0064/0090 hashed it (for the check and the export).
create or replace function private.crypto_event_payload_v1(e public.crypto_security_events)
returns text
language sql stable set search_path = '' as $$
  select private.crypto_event_payload(jsonb_build_object(
    'event_time', e.event_time, 'source', e.source, 'event_type', e.event_type,
    'request_id', e.request_id, 'actor_id', e.actor_id, 'actor_hash', e.actor_hash,
    'session_id', e.session_id, 'route', e.route, 'method', e.method,
    'status', e.status, 'decision', e.decision, 'reason', e.reason,
    'policy_version', e.policy_version, 'token_alg', e.token_alg,
    'token_kid', e.token_kid, 'dpop_status', e.dpop_status,
    'tls_version', e.tls_version, 'tls_cipher', e.tls_cipher,
    'country', e.country, 'asn', e.asn, 'latency_ms', e.latency_ms,
    'body_hash', e.body_hash, 'metadata', e.metadata
  ))
$$;

revoke all on function private.crypto_json(text) from public, anon, authenticated;
revoke all on function private.crypto_event_payload_v2(public.crypto_security_events) from public, anon, authenticated;
revoke all on function private.crypto_metadata_digest(text, jsonb) from public, anon, authenticated;
revoke all on function private.crypto_event_payload_v1(public.crypto_security_events) from public, anon, authenticated;

-- ---- 4. The Merkle tree --------------------------------------------------------------------------------------

create table if not exists private.crypto_merkle_nodes (
  level smallint not null,
  idx bigint not null,
  hash bytea not null,
  primary key (level, idx)
);
revoke all on table private.crypto_merkle_nodes from public, anon, authenticated;

-- RFC 6962 §2.1: a leaf is SHA-256(0x00 || leaf data); here the leaf data is the 32-byte event hash.
create or replace function private.crypto_merkle_leaf(p_event_hash text)
returns bytea
language sql immutable set search_path = '' as $$
  select extensions.digest('\x00'::bytea || decode(p_event_hash, 'hex'), 'sha256')
$$;

-- Adds leaf i and every perfect subtree it completes.
create or replace function private.crypto_merkle_append(p_index bigint, p_event_hash text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_level smallint := 0;
  v_idx bigint := p_index;
  v_left bytea;
  v_right bytea;
begin
  insert into private.crypto_merkle_nodes(level, idx, hash) values (0, p_index, private.crypto_merkle_leaf(p_event_hash));
  while v_idx % 2 = 1 loop
    select hash into v_left from private.crypto_merkle_nodes where level = v_level and idx = v_idx - 1;
    select hash into v_right from private.crypto_merkle_nodes where level = v_level and idx = v_idx;
    insert into private.crypto_merkle_nodes(level, idx, hash)
    values (v_level + 1, v_idx / 2, extensions.digest('\x01'::bytea || v_left || v_right, 'sha256'));
    v_level := v_level + 1;
    v_idx := v_idx / 2;
  end loop;
end $$;

create or replace function private.crypto_pow2_below(p_n bigint)
returns bigint
language plpgsql immutable set search_path = '' as $$
declare
  v_k bigint := 1;
begin
  while v_k * 2 < p_n loop
    v_k := v_k * 2;
  end loop;
  return v_k;
end $$;

-- MTH of the leaves [start, start + size). Every left part of the recursion is an aligned perfect subtree.
create or replace function private.crypto_merkle_range(p_start bigint, p_size bigint)
returns bytea
language plpgsql stable security definer set search_path = '' as $$
declare
  v_level smallint := 0;
  v_width bigint := 1;
  v_hash bytea;
  v_k bigint;
begin
  if p_size = 0 then
    return extensions.digest(''::bytea, 'sha256');
  end if;
  if p_size & (p_size - 1) = 0 and p_start % p_size = 0 then
    while v_width < p_size loop
      v_width := v_width * 2;
      v_level := v_level + 1;
    end loop;
    select hash into v_hash from private.crypto_merkle_nodes where level = v_level and idx = p_start / p_size;
    if v_hash is null then
      raise exception 'merkle subtree (%, %) missing', v_level, p_start / p_size using errcode = 'P0002';
    end if;
    return v_hash;
  end if;
  v_k := private.crypto_pow2_below(p_size);
  return extensions.digest('\x01'::bytea || private.crypto_merkle_range(p_start, v_k) || private.crypto_merkle_range(p_start + v_k, p_size - v_k), 'sha256');
end $$;

create or replace function private.crypto_merkle_root(p_size bigint)
returns text
language sql stable security definer set search_path = '' as $$
  select encode(private.crypto_merkle_range(0, p_size), 'hex')
$$;

-- RFC 6962 §2.1.1 PATH(m, D[start:start+size]), as hex hashes from the leaf up.
create or replace function private.crypto_merkle_path(p_m bigint, p_start bigint, p_size bigint)
returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare
  v_k bigint;
begin
  if p_size <= 1 then
    return array[]::text[];
  end if;
  v_k := private.crypto_pow2_below(p_size);
  if p_m < v_k then
    return private.crypto_merkle_path(p_m, p_start, v_k) || encode(private.crypto_merkle_range(p_start + v_k, p_size - v_k), 'hex');
  end if;
  return private.crypto_merkle_path(p_m - v_k, p_start + v_k, p_size - v_k) || encode(private.crypto_merkle_range(p_start, v_k), 'hex');
end $$;

-- RFC 6962 §2.1.2 SUBPROOF(m, D[start:start+size], b).
create or replace function private.crypto_merkle_subproof(p_m bigint, p_start bigint, p_size bigint, p_whole boolean)
returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare
  v_k bigint;
begin
  if p_m = p_size then
    if p_whole then
      return array[]::text[];
    end if;
    return array[encode(private.crypto_merkle_range(p_start, p_size), 'hex')];
  end if;
  v_k := private.crypto_pow2_below(p_size);
  if p_m <= v_k then
    return private.crypto_merkle_subproof(p_m, p_start, v_k, p_whole) || encode(private.crypto_merkle_range(p_start + v_k, p_size - v_k), 'hex');
  end if;
  return private.crypto_merkle_subproof(p_m - v_k, p_start + v_k, p_size - v_k, false) || encode(private.crypto_merkle_range(p_start, v_k), 'hex');
end $$;

create or replace function private.crypto_merkle_inclusion(p_index bigint, p_size bigint)
returns text[]
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_index < 0 or p_size < 1 or p_index >= p_size then
    raise exception 'index outside the tree' using errcode = '22023';
  end if;
  return private.crypto_merkle_path(p_index, 0, p_size);
end $$;

create or replace function private.crypto_merkle_consistency(p_old bigint, p_new bigint)
returns text[]
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_old < 1 or p_old > p_new then
    raise exception 'sizes out of order' using errcode = '22023';
  end if;
  return private.crypto_merkle_subproof(p_old, 0, p_new, true);
end $$;

revoke all on function private.crypto_merkle_leaf(text) from public, anon, authenticated;
revoke all on function private.crypto_merkle_append(bigint, text) from public, anon, authenticated;
revoke all on function private.crypto_pow2_below(bigint) from public, anon, authenticated;
revoke all on function private.crypto_merkle_range(bigint, bigint) from public, anon, authenticated;
revoke all on function private.crypto_merkle_root(bigint) from public, anon, authenticated;
revoke all on function private.crypto_merkle_path(bigint, bigint, bigint) from public, anon, authenticated;
revoke all on function private.crypto_merkle_subproof(bigint, bigint, bigint, boolean) from public, anon, authenticated;
revoke all on function private.crypto_merkle_inclusion(bigint, bigint) from public, anon, authenticated;
revoke all on function private.crypto_merkle_consistency(bigint, bigint) from public, anon, authenticated;

-- Backfill: the leaves of every existing event, then each level from the one below.
insert into private.crypto_merkle_nodes(level, idx, hash)
select 0, e.leaf_index, private.crypto_merkle_leaf(e.event_hash)
from public.crypto_security_events e
on conflict do nothing;

do $$
declare
  v_level smallint := 0;
  v_added integer;
begin
  loop
    insert into private.crypto_merkle_nodes(level, idx, hash)
    select v_level + 1, a.idx / 2, extensions.digest('\x01'::bytea || a.hash || b.hash, 'sha256')
    from private.crypto_merkle_nodes a
    join private.crypto_merkle_nodes b on b.level = a.level and b.idx = a.idx + 1
    where a.level = v_level and a.idx % 2 = 0
    on conflict do nothing;
    get diagnostics v_added = row_count;
    exit when v_added = 0;
    v_level := v_level + 1;
  end loop;
end $$;

-- ---- 5. Appending (v2) -----------------------------------------------------------------------------------------

create or replace function private.append_crypto_event(p_event jsonb)
returns table(event_id bigint, event_hash text)
language plpgsql security definer set search_path = '' as $$
declare
  v_prev text;
  v_leaf bigint;
  v_hash text;
  v_id bigint;
  v_time timestamptz := coalesce((p_event->>'event_time')::timestamptz, now());
  v_headers text := nullif(current_setting('request.headers', true), '');
  v_request text;
  v_actor uuid := nullif(p_event->>'actor_id', '')::uuid;
  v_metadata jsonb := coalesce(p_event->'metadata', '{}'::jsonb);
  v_salt text := encode(extensions.gen_random_bytes(16), 'hex');
  e public.crypto_security_events;
begin
  -- An event written while the gateway's call is running takes the gateway's request id.
  if p_event->>'request_id' is null and v_headers is not null then
    v_request := v_headers::jsonb ->> 'x-crypto-request-id';
    if v_request ~ '^[A-Za-z0-9-]{1,128}$' then
      p_event := p_event || jsonb_build_object('request_id', v_request);
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtext('crypto_event_chain'));
  select coalesce(c.last_hash, ''), coalesce(c.last_leaf_index, -1) + 1 into v_prev, v_leaf
  from private.crypto_event_chain c where c.singleton;
  v_prev := coalesce(v_prev, '');
  v_leaf := coalesce(v_leaf, 0);

  e.event_time := v_time;
  e.source := coalesce(p_event->>'source', 'db');
  e.event_type := coalesce(p_event->>'event_type', 'unknown');
  e.request_id := p_event->>'request_id';
  e.actor_ref := private.crypto_pseudonym('actor', v_actor::text);
  e.session_id := nullif(p_event->>'session_id', '')::uuid;
  e.route := p_event->>'route';
  e.method := p_event->>'method';
  e.status := nullif(p_event->>'status', '')::integer;
  e.decision := p_event->>'decision';
  e.reason := p_event->>'reason';
  e.policy_version := p_event->>'policy_version';
  e.token_alg := p_event->>'token_alg';
  e.token_kid := p_event->>'token_kid';
  e.dpop_status := p_event->>'dpop_status';
  e.body_hash := p_event->>'body_hash';
  e.leaf_index := v_leaf;
  e.metadata_digest := private.crypto_metadata_digest(v_salt, v_metadata);
  v_hash := encode(extensions.digest(v_prev || private.crypto_event_payload_v2(e), 'sha256'), 'hex');

  insert into public.crypto_security_events (
    event_time, source, event_type, request_id, actor_id, actor_hash, actor_ref, session_id,
    route, method, status, decision, reason, policy_version, token_alg, token_kid,
    dpop_status, tls_version, tls_cipher, country, asn, latency_ms, body_hash,
    metadata, metadata_salt, metadata_digest, prev_hash, event_hash, hash_version, leaf_index
  ) values (
    v_time, e.source, e.event_type, e.request_id, v_actor, p_event->>'actor_hash', e.actor_ref, e.session_id,
    e.route, e.method, e.status, e.decision, e.reason, e.policy_version, e.token_alg, e.token_kid,
    e.dpop_status, p_event->>'tls_version', p_event->>'tls_cipher', p_event->>'country',
    nullif(p_event->>'asn', '')::integer, nullif(p_event->>'latency_ms', '')::numeric, e.body_hash,
    v_metadata, v_salt, e.metadata_digest, v_prev, v_hash, 2, v_leaf
  ) returning id into v_id;

  update private.crypto_event_chain
  set last_event_id = v_id, last_hash = v_hash, last_leaf_index = v_leaf, updated_at = now()
  where singleton;

  if v_actor is not null and e.actor_ref is not null and exists (select 1 from auth.users u where u.id = v_actor) then
    insert into private.actor_refs(actor_ref, user_id) values (e.actor_ref, v_actor) on conflict do nothing;
  end if;

  perform private.crypto_merkle_append(v_leaf, v_hash);

  return query select v_id, v_hash;
end $$;

revoke all on function private.append_crypto_event(jsonb) from public, anon, authenticated;

-- ---- 6. The check: every link, the leaf order, and the head ------------------------------------------------------

create or replace function private.crypto_chain_status()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  e public.crypto_security_events;
  v_prev text := '';
  v_expected text;
  v_bad bigint;
  v_problem text;
  v_checked integer := 0;
  v_leaf bigint := -1;
  v_stored text;
  v_stored_id bigint;
  v_redacted integer := 0;
begin
  for e in select * from public.crypto_security_events order by id loop
    v_expected := encode(extensions.digest(v_prev || case when e.hash_version = 2 then private.crypto_event_payload_v2(e) else private.crypto_event_payload_v1(e) end, 'sha256'), 'hex');
    v_checked := v_checked + 1;
    if e.prev_hash <> v_prev or e.event_hash <> v_expected then
      v_bad := e.id; v_problem := 'link';
      exit;
    end if;
    if e.leaf_index <> v_leaf + 1 then
      v_bad := e.id; v_problem := 'leaf_gap';
      exit;
    end if;
    if e.hash_version = 2 and e.metadata_digest is distinct from private.crypto_metadata_digest(e.metadata_salt, e.metadata) then
      v_redacted := v_redacted + 1;
    end if;
    v_leaf := e.leaf_index;
    v_prev := e.event_hash;
  end loop;

  select c.last_hash, c.last_event_id into v_stored, v_stored_id from private.crypto_event_chain c where c.singleton;
  -- A cut-off tail leaves every remaining link intact; only the stored head shows it.
  if v_bad is null and coalesce(v_stored, '') <> v_prev then
    v_problem := 'head_mismatch';
  end if;

  return jsonb_build_object(
    'ok', v_bad is null and v_problem is null,
    'problem', v_problem,
    'checked', v_checked,
    'first_bad_event_id', v_bad,
    'computed_head', v_prev,
    'stored_head', v_stored,
    'head_event_id', v_stored_id,
    'tree_size', v_leaf + 1,
    'redacted_metadata', v_redacted,
    'verified_at', now()
  );
end $$;

revoke all on function private.crypto_chain_status() from public, anon, authenticated;

-- ---- 7. Append-only ----------------------------------------------------------------------------------------------

create or replace function private.crypto_events_append_only()
returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and coalesce(current_setting('crypto.redacting', true), '') = 'on'
     and old.hash_version = 2
     and (to_jsonb(new) - 'metadata') = (to_jsonb(old) - 'metadata') then
    return new;
  end if;
  raise exception 'the security log is append-only' using errcode = '42501';
end $$;

drop trigger if exists crypto_events_append_only on public.crypto_security_events;
create trigger crypto_events_append_only before update or delete on public.crypto_security_events
  for each row execute function private.crypto_events_append_only();
drop trigger if exists crypto_events_no_truncate on public.crypto_security_events;
create trigger crypto_events_no_truncate before truncate on public.crypto_security_events
  for each statement execute function private.crypto_events_append_only();

-- Erasure of personal details in one v2 event's metadata: the digest stays, so the chain still verifies,
-- and the check counts the event as redacted. The redaction itself is chained.
create or replace function public.crypto_redact_event(p_session_id uuid, p_event_id bigint, p_reason text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('audit', p_session_id);
  v_reason text := trim(coalesce(p_reason, ''));
  v_version smallint;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then
    raise exception 'a reason of 3 to 300 characters is required' using errcode = '22023';
  end if;
  select hash_version into v_version from public.crypto_security_events where id = p_event_id;
  if v_version is null then
    raise exception 'event not found' using errcode = 'P0002';
  end if;
  if v_version <> 2 then
    raise exception 'only v2 events keep their metadata outside the hash' using errcode = '22023';
  end if;
  perform set_config('crypto.redacting', 'on', true);
  update public.crypto_security_events set metadata = jsonb_build_object('redacted', true) where id = p_event_id;
  perform set_config('crypto.redacting', '', true);
  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard', 'event_type', 'event_redacted', 'actor_id', me, 'session_id', p_session_id, 'decision', 'info',
    'metadata', jsonb_build_object('event_id', p_event_id, 'reason', v_reason)
  ));
  return jsonb_build_object('event_id', p_event_id, 'redacted', true);
end $$;

revoke all on function public.crypto_redact_event(uuid, bigint, text) from public, anon;
grant execute on function public.crypto_redact_event(uuid, bigint, text) to authenticated;

-- ---- 8. Signed tree heads and proofs --------------------------------------------------------------------------------

create table if not exists public.crypto_sths (
  id bigserial primary key,
  tree_size bigint not null check (tree_size >= 1),
  root_hash text not null check (root_hash ~ '^[0-9a-f]{64}$'),
  timestamp_ms bigint not null,
  signature text not null,
  kid text not null,
  alg text not null,
  created_at timestamptz not null default now(),
  unique (tree_size, root_hash)
);
alter table public.crypto_sths enable row level security;
revoke all on table public.crypto_sths from public, anon, authenticated;

-- What the Worker signs next: the head now, the last signed head, and the proof between them.
create or replace function public.crypto_merkle_head(p_session_id uuid, p_since bigint default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
  v_size bigint := coalesce((select c.last_leaf_index from private.crypto_event_chain c where c.singleton), -1) + 1;
begin
  return jsonb_build_object(
    'tree_size', v_size,
    'root_hash', case when v_size > 0 then private.crypto_merkle_root(v_size) end,
    'since', p_since,
    'consistency', case when p_since is not null and p_since >= 1 and p_since <= v_size and v_size > 0 then to_jsonb(private.crypto_merkle_consistency(p_since, v_size)) end
  );
end $$;

revoke all on function public.crypto_merkle_head(uuid, bigint) from public, anon;
grant execute on function public.crypto_merkle_head(uuid, bigint) to authenticated;

-- Stores a head the key store signed, once the database's own root for that size matches it.
create or replace function public.crypto_record_sth(p_session_id uuid, p_tree_size bigint, p_root_hash text, p_timestamp_ms bigint, p_signature text, p_kid text, p_alg text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  v_size bigint := coalesce((select c.last_leaf_index from private.crypto_event_chain c where c.singleton), -1) + 1;
  v_id bigint;
begin
  if p_tree_size < 1 or p_tree_size > v_size then
    raise exception 'tree size out of range' using errcode = '22023';
  end if;
  if p_root_hash is distinct from private.crypto_merkle_root(p_tree_size) then
    raise exception 'root does not match the log' using errcode = '22023';
  end if;
  if not private.crypto_alg_allowed('audit', p_alg) or length(p_signature) not between 40 and 400 or length(p_kid) not between 1 and 120 then
    raise exception 'malformed tree head' using errcode = '22023';
  end if;
  insert into public.crypto_sths(tree_size, root_hash, timestamp_ms, signature, kid, alg)
  values (p_tree_size, p_root_hash, p_timestamp_ms, p_signature, p_kid, p_alg)
  on conflict (tree_size, root_hash) do nothing
  returning id into v_id;
  if v_id is not null then
    perform private.append_crypto_event(jsonb_build_object(
      'source', 'dashboard', 'event_type', 'sth_signed', 'actor_id', me, 'session_id', p_session_id, 'decision', 'info',
      'metadata', jsonb_build_object('tree_size', p_tree_size, 'root_hash', p_root_hash, 'kid', p_kid)
    ));
  end if;
  return jsonb_build_object('id', v_id, 'tree_size', p_tree_size, 'root_hash', p_root_hash);
end $$;

revoke all on function public.crypto_record_sth(uuid, bigint, text, bigint, text, text, text) from public, anon;
grant execute on function public.crypto_record_sth(uuid, bigint, text, bigint, text, text, text) to authenticated;

-- Public reads, reached only through gw as svc:public (no account, no session).
create or replace function public.crypto_public_sth()
returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select jsonb_build_object('tree_size', s.tree_size, 'timestamp', s.timestamp_ms, 'sha256_root_hash', s.root_hash,
                              'tree_head_signature', s.signature, 'kid', s.kid, 'alg', s.alg)
    from public.crypto_sths s order by s.tree_size desc, s.id desc limit 1
  ), '{}'::jsonb)
$$;

create or replace function public.crypto_public_consistency(p_first bigint, p_second bigint)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.crypto_sths where tree_size = p_second) then
    raise exception 'no signed head of that size' using errcode = 'P0002';
  end if;
  return jsonb_build_object('consistency', to_jsonb(private.crypto_merkle_consistency(p_first, p_second)));
end $$;

create or replace function public.crypto_public_inclusion(p_hash text, p_tree_size bigint)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_index bigint;
begin
  if p_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'hash must be 64 hex characters' using errcode = '22023';
  end if;
  if not exists (select 1 from public.crypto_sths where tree_size = p_tree_size) then
    raise exception 'no signed head of that size' using errcode = 'P0002';
  end if;
  select e.leaf_index into v_index from public.crypto_security_events e where e.event_hash = p_hash;
  if v_index is null or v_index >= p_tree_size then
    raise exception 'event not in that tree' using errcode = 'P0002';
  end if;
  return jsonb_build_object('leaf_index', v_index, 'audit_path', to_jsonb(private.crypto_merkle_inclusion(v_index, p_tree_size)));
end $$;

revoke all on function public.crypto_public_sth() from public, anon, authenticated;
revoke all on function public.crypto_public_consistency(bigint, bigint) from public, anon, authenticated;
revoke all on function public.crypto_public_inclusion(text, bigint) from public, anon, authenticated;

-- The export a verifier reads: every field, the exact v1 payload text, the v2 parts, the metadata text.
create or replace function public.crypto_audit_export(p_session_id uuid, p_from bigint default 0, p_limit integer default 1000)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('audit', p_session_id);
begin
  return jsonb_build_object(
    'schema', 'crypto-audit-export/v2',
    'generated_at', now(),
    'head', (select jsonb_build_object('event_id', c.last_event_id, 'hash', c.last_hash, 'leaf_index', c.last_leaf_index) from private.crypto_event_chain c where c.singleton),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'leaf_index', e.leaf_index, 'hash_version', e.hash_version,
        'prev_hash', e.prev_hash, 'event_hash', e.event_hash,
        'payload_v1', case when e.hash_version = 1 then private.crypto_event_payload_v1(e) end,
        'fields', case when e.hash_version = 2 then jsonb_build_object(
          'actor_ref', e.actor_ref, 'body_hash', e.body_hash, 'decision', e.decision, 'dpop_status', e.dpop_status,
          'event_time_us', (extract(epoch from e.event_time) * 1000000)::bigint, 'event_type', e.event_type,
          'leaf_index', e.leaf_index, 'metadata_digest', e.metadata_digest, 'method', e.method,
          'policy_version', e.policy_version, 'reason', e.reason, 'request_id', e.request_id, 'route', e.route,
          'session_id', e.session_id::text, 'source', e.source, 'status', e.status, 'token_alg', e.token_alg,
          'token_kid', e.token_kid) end,
        'metadata_text', e.metadata::text, 'metadata_salt', e.metadata_salt
      ) order by e.id)
      from (select * from public.crypto_security_events where id > p_from order by id limit least(greatest(p_limit, 1), 5000)) e
    ), '[]'::jsonb),
    'sths', coalesce((select jsonb_agg(jsonb_build_object('tree_size', s.tree_size, 'timestamp', s.timestamp_ms, 'root_hash', s.root_hash, 'signature', s.signature, 'kid', s.kid, 'alg', s.alg) order by s.tree_size) from public.crypto_sths s), '[]'::jsonb)
  );
end $$;

revoke all on function public.crypto_audit_export(uuid, bigint, integer) from public, anon;
grant execute on function public.crypto_audit_export(uuid, bigint, integer) to authenticated;

-- The routes the Worker calls, and the public principal.
insert into private.gw_routes(fn, kind) values
  ('crypto_merkle_head', 'user'),
  ('crypto_record_sth', 'user'),
  ('crypto_redact_event', 'user'),
  ('crypto_audit_export', 'user'),
  ('crypto_public_sth', 'service'),
  ('crypto_public_consistency', 'service'),
  ('crypto_public_inclusion', 'service')
on conflict (fn) do update set kind = excluded.kind;

insert into private.gw_principals(name, fns)
values ('svc:public', array['crypto_public_sth', 'crypto_public_consistency', 'crypto_public_inclusion'])
on conflict (name) do update set fns = excluded.fns;

-- ---- 9. Accounts with audit history can be deleted again ---------------------------------------------------
-- The v2 chain hashes actor_ref, not actor_id, and actor_id no longer has a foreign key, so a deleted
-- account breaks no hash (0127 A-06 refused the deletion instead).

create or replace function public.admin_request_approval(
  p_kind text,
  p_target text,
  p_args jsonb default '{}'::jsonb,
  p_reason text default ''
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_app_admin();
  v_reason text := trim(coalesce(p_reason, ''));
  v_target text := trim(coalesce(p_target, ''));
  v_target_uuid uuid;
  v_role text;
  v_args jsonb := '{}'::jsonb;
  v_row public.crypto_approvals%rowtype;
  v_session uuid := private.crypto_attested_session();
begin
  if p_kind not in ('role_grant', 'account_delete') then
    raise exception 'unsupported approval kind';
  end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then
    raise exception 'a reason of 3 to 300 characters is required';
  end if;
  if v_target !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'invalid target';
  end if;
  v_target_uuid := v_target::uuid;

  if not exists (select 1 from public.profiles p where p.id = v_target_uuid) then
    raise exception 'account not found';
  end if;

  if p_kind = 'role_grant' then
    v_role := coalesce(p_args->>'role', '');
    if v_role not in ('crypto_admin', 'app_admin') then
      raise exception 'unknown role';
    end if;
    if v_role = 'crypto_admin' and not private.has_admin_role('crypto_admin', null) then
      raise exception 'crypto_admin role required' using errcode = '42501';
    end if;
    v_args := jsonb_build_object('role', v_role);
  else
    -- account_delete
    if v_target_uuid = me then
      raise exception 'not on your own account';
    end if;
    if private.is_any_admin(v_target_uuid) then
      raise exception 'remove the admin role first';
    end if;
    v_args := '{}'::jsonb;
  end if;

  perform private.expire_stale_approvals();

  insert into public.crypto_approvals (kind, target, args, reason, requested_by)
  values (p_kind, v_target_uuid::text, v_args, v_reason, me)
  returning * into v_row;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'approval_requested',
    'actor_id', me,
    'session_id', v_session,
    'decision', 'info',
    'policy_version', 'crypto-soc-v1',
    'metadata', jsonb_build_object(
      'approval_id', v_row.id,
      'kind', v_row.kind,
      'target', v_row.target,
      'args', v_row.args,
      'reason', v_row.reason,
      'via', 'admin'
    )
  ));

  return private.approval_to_json(v_row);
end $$;

create or replace function public.admin_prepare_account_deletion(
  p_user uuid,
  p_confirm text,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_app_admin();
  v_reason text := trim(coalesce(p_reason, ''));
  person public.profiles%rowtype;
  expected text;
  owned record;
  heir uuid;
  snapshot jsonb;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then raise exception 'a reason of 3 to 300 characters is required'; end if;
  select * into person from public.profiles p where p.id = p_user;
  if person.id is null then raise exception 'account not found'; end if;
  if p_user = me then raise exception 'not on your own account'; end if;
  if private.is_any_admin(p_user) then raise exception 'remove the admin role first'; end if;
  expected := lower(coalesce(nullif(person.username, ''), person.display_name, ''));
  if expected = '' or lower(trim(regexp_replace(coalesce(p_confirm, ''), '^\s*@', ''))) <> expected then raise exception 'confirmation does not match'; end if;

  if current_setting('role', true) = 'authenticated' then
    perform private.take_approval('account_delete', p_user::text, '{}'::jsonb, me);
  end if;

  snapshot := jsonb_build_object(
    'username', person.username, 'display_name', person.display_name, 'joined_at', person.created_at,
    'moments', (select count(*) from public.moments m where m.owner_id = p_user),
    'messages', (select count(*) from public.messages m where m.sender_id = p_user),
    'posts', (select count(*) from public.feed_posts f where f.author_id = p_user),
    'friends', (select count(*) from public.friendships f where f.status = 'accepted' and p_user in (f.requester_id, f.addressee_id)),
    'groups_handed_over', 0);

  for owned in select g.id from public.groups g where g.owner_id = p_user and g.member_count > 1 loop
    select m.user_id into heir from public.group_memberships m where m.group_id = owned.id and m.user_id <> p_user order by m.joined_at limit 1;
    if heir is not null then
      update public.group_memberships set role = 'owner' where group_id = owned.id and user_id = heir;
      update public.groups set owner_id = heir where id = owned.id;
      snapshot := jsonb_set(snapshot, '{groups_handed_over}', to_jsonb((snapshot->>'groups_handed_over')::integer + 1));
    end if;
  end loop;
  delete from public.groups where owner_id = p_user;
  delete from public.group_invites where created_by = p_user;
  delete from public.meetup_comments where author_id = p_user;
  delete from public.meetups where organizer_id = p_user;
  delete from public.group_memberships where user_id = p_user;

  perform private.log_admin(me, 'account.delete', 'user', p_user::text, jsonb_build_object('reason', v_reason, 'before', snapshot));
  perform private.app_admin_account_event(me, p_user, 'account.delete', v_reason, jsonb_build_object('before', snapshot));
  return snapshot;
end $$;

-- ---- 10. H6 detection for tail truncation + STH exposure in audit/overview ----------------------------------

-- Handles head_mismatch / leaf_gap where first_bad_event_id can be null.
create or replace function public.crypto_record_detections(p_session_id uuid, p_items jsonb, p_scan jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  item jsonb;
  v_id bigint;
  v_outcome text;
  v_ids bigint[] := '{}';
  v_updated bigint[] := '{}';
  v_rules text[] := '{}';
  v_skipped integer := 0;
  v_chain jsonb;
  v_problem text;
  v_bad text;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 500 then
    raise exception 'items must be an array of at most 500 detections' using errcode = '22023';
  end if;

  for item in select * from jsonb_array_elements(p_items) loop
    if coalesce(length(item->>'fingerprint'), 0) not between 1 and 200 or jsonb_typeof(coalesce(item->'evidence', '{}'::jsonb)) <> 'object' then
      raise exception 'a detection needs a fingerprint and an evidence object' using errcode = '22023';
    end if;
    v_id := null;
    v_outcome := null;
    select detection_id, outcome into v_id, v_outcome
    from private.crypto_raise_detection(item->>'rule_id', item->>'fingerprint', item->>'title', (item->>'confidence')::numeric, item->'evidence');
    if v_outcome = 'inserted' then
      v_ids := v_ids || v_id;
      if not (item->>'rule_id' = any(v_rules)) then v_rules := v_rules || (item->>'rule_id'); end if;
    elsif v_outcome = 'updated' then
      v_updated := v_updated || v_id;
      v_skipped := v_skipped + 1;
    else
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  v_chain := private.crypto_chain_status();
  if not (v_chain->>'ok')::boolean then
    v_id := null;
    v_outcome := null;
    v_problem := coalesce(v_chain->>'problem', 'link');
    v_bad := coalesce(v_chain->>'first_bad_event_id', v_problem);
    select detection_id, outcome into v_id, v_outcome
    from private.crypto_raise_detection(
      'H6',
      'H6|chain|' || v_bad,
      case
        when v_problem = 'head_mismatch' then 'Security log tail truncated (head mismatch)'
        when v_problem = 'leaf_gap' then 'Security log leaf index gap at event #' || v_bad
        else 'Security log chain broken at event #' || v_bad
      end,
      1,
      jsonb_build_object(
        'problem', v_problem,
        'first_bad_event_id', (v_chain->>'first_bad_event_id')::bigint,
        'checked', (v_chain->>'checked')::integer,
        'computed_head', v_chain->>'computed_head',
        'stored_head', v_chain->>'stored_head'
      )
    );
    if v_outcome = 'inserted' then
      v_ids := v_ids || v_id;
      if not ('H6' = any(v_rules)) then v_rules := v_rules || 'H6'::text; end if;
    end if;
  end if;

  if cardinality(v_ids) > 0 then
    perform private.append_crypto_event(jsonb_build_object(
      'source', 'dashboard', 'event_type', 'detections_recorded', 'actor_id', me, 'session_id', p_session_id, 'decision', 'info',
      'metadata', jsonb_build_object('detection_ids', to_jsonb(v_ids), 'rules', to_jsonb(v_rules), 'scan', coalesce(p_scan, '{}'::jsonb))
    ));
  end if;

  return jsonb_build_object(
    'inserted', cardinality(v_ids), 'updated', cardinality(v_updated), 'skipped', v_skipped, 'ids', to_jsonb(v_ids), 'rules', to_jsonb(v_rules),
    'chain', jsonb_build_object(
      'ok', (v_chain->>'ok')::boolean,
      'problem', v_chain->>'problem',
      'checked', (v_chain->>'checked')::integer,
      'first_bad_event_id', (v_chain->>'first_bad_event_id')::bigint
    )
  );
end $$;

revoke all on function public.crypto_record_detections(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.crypto_record_detections(uuid, jsonb, jsonb) to authenticated;

create or replace function public.crypto_audit(p_session_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
  v_after bigint := private.crypto_sealed_until();
begin
  return jsonb_build_object(
    'generated_at', now(),
    'chain', (
      select jsonb_build_object(
        'head_event_id', c.last_event_id, 'head_hash', c.last_hash, 'leaf_index', c.last_leaf_index, 'updated_at', c.updated_at
      ) from private.crypto_event_chain c where c.singleton
    ),
    'sth', (
      select jsonb_build_object(
        'tree_size', s.tree_size, 'root_hash', s.root_hash, 'timestamp_ms', s.timestamp_ms,
        'kid', s.kid, 'alg', s.alg, 'created_at', s.created_at
      ) from public.crypto_sths s order by s.tree_size desc, s.id desc limit 1
    ),
    'counts', jsonb_build_object(
      'events', (select count(*) from public.crypto_security_events),
      'batches', (select count(*) from public.crypto_audit_batches),
      'sths', (select count(*) from public.crypto_sths),
      'keys', (select count(*) from public.crypto_keys)
    ),
    'pending', jsonb_build_object(
      'sealed_until', v_after,
      'events', (select count(*) from public.crypto_security_events where id > v_after),
      'oldest_at', (select min(event_time) from public.crypto_security_events where id > v_after)
    ),
    'events', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', e.id, 'leaf_index', e.leaf_index, 'hash_version', e.hash_version,
        'event_time', e.event_time, 'source', e.source,
        'event_type', e.event_type, 'actor_id', e.actor_id, 'actor_ref', e.actor_ref, 'session_id', e.session_id,
        'route', e.route, 'method', e.method, 'status', e.status,
        'decision', e.decision, 'reason', e.reason, 'request_id', e.request_id,
        'dpop_status', e.dpop_status, 'tls_version', e.tls_version,
        'tls_cipher', e.tls_cipher, 'latency_ms', e.latency_ms,
        'prev_hash', e.prev_hash, 'event_hash', e.event_hash, 'metadata', e.metadata
      ) order by e.id desc), '[]'::jsonb)
      from (select * from public.crypto_security_events order by id desc limit 100) e
    ),
    'batches', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', b.id, 'from_event_id', b.from_event_id, 'to_event_id', b.to_event_id,
        'root_hash', b.root_hash, 'signature', b.signature, 'kid', b.kid,
        'created_at', b.created_at, 'verified_at', b.verified_at, 'metadata', b.metadata
      ) order by b.to_event_id desc, b.created_at desc), '[]'::jsonb)
      from (select * from public.crypto_audit_batches order by to_event_id desc, created_at desc limit 50) b
    ),
    'keys', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'kid', k.kid, 'algorithm', k.algorithm, 'purpose', k.purpose,
        'public_jwk', k.public_jwk, 'status', k.status,
        'created_at', k.created_at, 'activated_at', k.activated_at,
        'retired_at', k.retired_at, 'metadata', k.metadata
      ) order by k.created_at desc), '[]'::jsonb)
      from public.crypto_keys k
    )
  );
end $$;

revoke all on function public.crypto_audit(uuid) from public, anon;
grant execute on function public.crypto_audit(uuid) to authenticated;

create or replace function public.crypto_overview(p_session_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
  v_after bigint := private.crypto_sealed_until();
begin
  return jsonb_build_object(
    'generated_at', now(),
    'admin', jsonb_build_object(
      'user_id', me,
      'roles', (
        select coalesce(jsonb_agg(jsonb_build_object('role', r.role, 'scope', r.scope, 'granted_at', r.granted_at)), '[]'::jsonb)
        from public.admin_roles r
        where r.user_id = me and r.revoked_at is null
      )
    ),
    'public_metrics', (
      select jsonb_build_object('total_users', m.total_users, 'landing_page_views', m.landing_page_views)
      from public.public_site_metrics m limit 1
    ),
    'security_events', (select count(*) from public.crypto_security_events),
    'events_last_24h', (select count(*) from public.crypto_security_events where event_time > now() - interval '24 hours'),
    'allow_last_24h', (select count(*) from public.crypto_security_events where decision = 'allow' and event_time > now() - interval '24 hours'),
    'deny_last_24h', (select count(*) from public.crypto_security_events where decision = 'deny' and event_time > now() - interval '24 hours'),
    'open_detections', (select count(*) from public.crypto_detections where status = 'open'),
    'detections', jsonb_build_object(
      'open', (select count(*) from public.crypto_detections where status = 'open'),
      'critical_open', (select count(*) from public.crypto_detections where status = 'open' and severity = 'critical'),
      'high_open', (select count(*) from public.crypto_detections where status = 'open' and severity = 'high')
    ),
    'requirements', jsonb_build_object(
      'total', (select count(*) from public.crypto_requirements),
      'pass', (select count(*) from public.crypto_requirements where status = 'pass'),
      'fail', (select count(*) from public.crypto_requirements where status = 'fail'),
      'failing', (select coalesce(jsonb_agg(id order by id), '[]'::jsonb) from public.crypto_requirements where status = 'fail')
    ),
    'sessions', jsonb_build_object(
      'active', (select count(*) from public.crypto_admin_sessions where revoked_at is null and expires_at > now()),
      'total', (select count(*) from public.crypto_admin_sessions)
    ),
    'benchmarks', jsonb_build_object(
      'count', (select count(*) from public.crypto_benchmarks),
      'last_at', (select max(created_at) from public.crypto_benchmarks)
    ),
    'audit', jsonb_build_object(
      'batches', (select count(*) from public.crypto_audit_batches where metadata->>'format' = 'crypto-audit-batch-v1'),
      'last_sealed_at', (select max(created_at) from public.crypto_audit_batches where metadata->>'format' = 'crypto-audit-batch-v1'),
      'sealed_until', v_after,
      'pending_events', (select count(*) from public.crypto_security_events where id > v_after),
      'oldest_pending_at', (select min(event_time) from public.crypto_security_events where id > v_after),
      'failed_batches', (select count(*) from public.crypto_audit_batches where metadata->'last_check'->>'ok' = 'false'),
      'sths', (select count(*) from public.crypto_sths),
      'sth', (
        select jsonb_build_object('tree_size', s.tree_size, 'root_hash', s.root_hash, 'timestamp_ms', s.timestamp_ms, 'kid', s.kid, 'alg', s.alg, 'created_at', s.created_at)
        from public.crypto_sths s order by s.tree_size desc, s.id desc limit 1
      )
    ),
    'reviews', jsonb_build_object(
      'unreviewed', (
        select count(*)
        from public.crypto_security_events e
        left join public.crypto_admin_reviews r on r.event_id = e.id
        where e.source = 'dashboard'
          and e.policy_version in ('app-admin-v1', 'app-admin-v2')
          and r.event_id is null
      ),
      'suspicious', (
        select count(*)
        from public.crypto_admin_reviews r
        where r.verdict = 'suspicious'
      )
    ),
    'approvals', jsonb_build_object(
      'pending', (
        select count(*)
        from public.crypto_approvals a
        where a.status = 'pending' and a.expires_at > now()
      ),
      'overdue', (
        select count(*)
        from public.crypto_approvals a
        where a.status = 'pending' and a.expires_at > now()
          and a.requested_at < now() - interval '1 hour'
      ),
      'waiting_for_others', (
        select count(*)
        from public.crypto_approvals a
        where a.status = 'pending' and a.expires_at > now()
          and a.requested_by <> me
      ),
      'approved_mine', (
        select count(*)
        from public.crypto_approvals a
        where a.status = 'approved' and a.execute_by > now()
          and a.requested_by = me
      )
    ),
    'attestation', private.crypto_attestation_label(),
    'attestation_detail', private.crypto_attestation_status(),
    'last_event', (
      select jsonb_build_object('id', e.id, 'event_time', e.event_time, 'event_type', e.event_type, 'decision', e.decision, 'route', e.route)
      from public.crypto_security_events e order by e.id desc limit 1
    ),
    'chain', (
      select jsonb_build_object('head_event_id', c.last_event_id, 'head_hash', c.last_hash, 'leaf_index', c.last_leaf_index, 'updated_at', c.updated_at)
      from private.crypto_event_chain c where c.singleton
    )
  );
end $$;

revoke all on function public.crypto_overview(uuid) from public, anon;
grant execute on function public.crypto_overview(uuid) to authenticated;
