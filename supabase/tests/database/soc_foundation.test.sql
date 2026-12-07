-- Disposable local database only; all fixtures roll back.
-- Tests 0136_soc_multi_org_and_continuous_jobs.sql:
--   1. Schema & table isolation (RLS enabled, zero grants to anon/authenticated)
--   2. Multi-org seeding, admin_roles mirror, alerts backfill + compatibility view
--   3. Two-person approval trigger on soc.members (owner/admin) & fresh passkey gate
--   4. Auto-generated cross-org isolation test from pg_proc over every public.soc_% RPC
--   5. Service principal svc:cron via public.gw(text) across all 7 soc_svc_* RPCs
--   6. Continuous jobs: private.soc_tick(), H23 stalled-job alert, private.soc_retention(), pg_cron
begin;
create extension if not exists pgtap with schema extensions;
select plan(35);

update private.crypto_settings set gateway_secret = null, attestation_mode = 'dual' where singleton;

create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000d2' || lpad(p, 3, '0'))::uuid $$;

-- Accounts:
--   u(1): org 9try owner (old account, eligible approver/requester)
--   u(2): second org 9try owner (old account, eligible approver)
--   u(3): org lab owner ONLY (NOT in 9try, NOT in admin_roles)
--   u(4): outsider with ZERO org memberships
--   u(5): target account for member grants
insert into auth.users(id, instance_id, aud, role, email, created_at) values
  (pg_temp.u('1'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'soc-o1@p2.invalid', now() - interval '60 days'),
  (pg_temp.u('2'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'soc-o2@p2.invalid', now() - interval '60 days'),
  (pg_temp.u('3'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'soc-lab@p2.invalid', now() - interval '60 days'),
  (pg_temp.u('4'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'soc-out@p2.invalid', now() - interval '60 days'),
  (pg_temp.u('5'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'soc-tgt@p2.invalid', now() - interval '60 days');

insert into public.admin_roles(user_id, role, scope, granted_at) values
  (pg_temp.u('1'), 'crypto_admin', '*', now() - interval '30 days'),
  (pg_temp.u('2'), 'crypto_admin', '*', now() - interval '30 days')
on conflict (user_id, role, scope) do update set revoked_at = null, granted_at = excluded.granted_at;

-- u(3) belongs ONLY to org `lab`
insert into soc.members(org_id, user_id, role)
select id, pg_temp.u('3'), 'owner' from soc.orgs where slug = 'lab';

-- Active SOC sessions for u(1), u(2), u(3), u(4)
insert into public.crypto_admin_sessions(id, user_id, jkt, expires_at, idle_expires_at, acr, stepup_at) values
  (pg_temp.u('101'), pg_temp.u('1'), 'jkt-p2-u1-0000000000000001', now() + interval '8 hours', now() + interval '30 minutes', 'aal2-passkey', now()),
  (pg_temp.u('102'), pg_temp.u('2'), 'jkt-p2-u2-0000000000000002', now() + interval '8 hours', now() + interval '30 minutes', 'aal2-passkey', now()),
  (pg_temp.u('103'), pg_temp.u('3'), 'jkt-p2-u3-0000000000000003', now() + interval '8 hours', now() + interval '30 minutes', 'aal2-passkey', now()),
  (pg_temp.u('104'), pg_temp.u('4'), 'jkt-p2-u4-0000000000000004', now() + interval '8 hours', now() + interval '30 minutes', 'aal1', null);

-- ---- 1. Schema isolation & seeding -------------------------------------------------------------------------
select ok(
  not has_schema_privilege('anon', 'soc', 'usage')
  and not has_schema_privilege('authenticated', 'soc', 'usage'),
  'anon and authenticated have no USAGE privilege on schema soc'
);

select is(
  (select count(*)::int from pg_tables where schemaname = 'soc' and not rowsecurity),
  0,
  'every table in schema soc has RLS enabled'
);

select is(
  (select count(*)::int from pg_policies where schemaname = 'soc'),
  0,
  'no direct RLS policies exist on schema soc tables'
);

select is(
  (select jsonb_object_agg(slug, enabled) from soc.orgs where slug in ('9try', 'lab')),
  '{"9try": true, "lab": false}'::jsonb,
  '9try (enabled platform) and lab (disabled lab) orgs are seeded'
);

select ok(
  exists (select 1 from soc.members m join soc.orgs o on o.id = m.org_id where o.slug = '9try' and m.user_id = pg_temp.u('1') and m.role = 'owner' and m.revoked_at is null),
  'admin_roles trigger mirrors crypto_admin into org 9try as owner'
);

select ok(
  to_regclass('public.crypto_detections_legacy') is not null
  and exists (select 1 from pg_views where schemaname = 'public' and viewname = 'crypto_detections'),
  'crypto_detections renamed to _legacy with compatibility view backed by soc.alerts'
);

select is(
  (select count(*)::int from cron.job where jobname in ('soc-tick', 'soc-retention')),
  2,
  'pg_cron schedules both soc-tick and soc-retention'
);

-- ---- 2. Member management, approval trigger & passkey gate -------------------------------------------------
create function pg_temp.as_user(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true),
         set_config('request.headers', '{}', true),
         set_config('crypto.gw', '', true)
$$;

set local role authenticated;
select pg_temp.as_user(pg_temp.u('1'));

select is(
  (select jsonb_array_length(public.soc_my_orgs(pg_temp.u('101'))->'items')),
  1,
  'u(1) sees only their own org (9try)'
);

-- Granting analyst requires no two-person approval
select is(
  (public.soc_set_member(pg_temp.u('101'), '9try', pg_temp.u('5'), 'analyst', false))->>'role',
  'analyst',
  'owner grants analyst role without two-person approval'
);

-- Granting admin without two-person approval is refused by DB trigger
select throws_ok(
  format('select public.soc_set_member(%L::uuid, %L, %L::uuid, %L, false)', pg_temp.u('101'), '9try', pg_temp.u('5'), 'admin'),
  '42501', 'approval_required',
  'granting admin role in soc.members requires two-person approval'
);

-- Request approval as u(1), approve as u(2), then grant admin as u(1)
select set_config(
  'test.soc_req',
  (public.crypto_request_approval(pg_temp.u('101'), 'soc_role_grant', '9try:' || pg_temp.u('5')::text || ':admin', 'promote analyst to org admin'))->>'id',
  true
);

select pg_temp.as_user(pg_temp.u('2'));
select is(
  (public.crypto_decide_approval(pg_temp.u('102'), current_setting('test.soc_req')::uuid, 'approve', 'verified org admin grant'))->>'status',
  'approved',
  'eligible second admin approves soc_role_grant'
);

select pg_temp.as_user(pg_temp.u('1'));
select is(
  (public.soc_set_member(pg_temp.u('101'), '9try', pg_temp.u('5'), 'admin', false))->>'role',
  'admin',
  'granting admin succeeds once two-person approval is present'
);
reset role;

select ok(
  exists (select 1 from public.crypto_security_events where event_type = 'soc_member_changed' and metadata->>'target_user_id' = pg_temp.u('5')::text),
  'soc_member_changed is recorded in the hash chain'
);

-- Enrolled passkey requires fresh step-up (< 5 min) on soc_set_member
insert into public.crypto_passkeys(user_id, credential_id, public_jwk, alg, label)
values (pg_temp.u('1'), 'cred-p2-fresh-check-0001', '{"kty":"EC","crv":"P-256","x":"a","y":"b"}'::jsonb, 'ES256', 'Test Key');
update public.crypto_admin_sessions set stepup_at = now() - interval '10 minutes' where id = pg_temp.u('101');

set local role authenticated;
select pg_temp.as_user(pg_temp.u('1'));
select throws_ok(
  format('select public.soc_set_member(%L::uuid, %L, %L::uuid, %L, false)', pg_temp.u('101'), '9try', pg_temp.u('5'), 'viewer'),
  '42501', 'stepup_fresh_required',
  'soc_set_member requires fresh passkey step-up when passkeys are enrolled'
);
reset role;

update public.crypto_admin_sessions set stepup_at = now() where id = pg_temp.u('101');

-- Cannot revoke the last active owner of an org (lab has only u(3))
set local role authenticated;
select pg_temp.as_user(pg_temp.u('3'));
select throws_ok(
  format('select public.soc_set_member(%L::uuid, %L, %L::uuid, %L, true)', pg_temp.u('103'), 'lab', pg_temp.u('3'), 'owner'),
  'P0001', 'cannot remove the last active owner of an org',
  'cannot revoke the last active owner of an org'
);
reset role;

-- ---- 3. Auto-generated cross-org isolation test from pg_proc -----------------------------------------------
-- Every public.soc_% function in pg_proc must refuse an outsider (zero-org user u(4)) AND refuse an
-- org-B member (u(3), owner of `lab` only) attempting to access org `9try` with SQLSTATE 42501.
create function pg_temp.probe_soc_isolation()
returns table(checked_total integer, failures text[])
language plpgsql as $$
declare
  v_fn record;
  v_arg text;
  v_call text;
  v_args text;
  v_checked integer := 0;
  v_fails text[] := '{}';
  v_has_org boolean;
  v_sqlstate text;
  v_msg text;
begin
  for v_fn in
    select p.oid, p.proname, p.proargnames,
           coalesce(p.proallargtypes, string_to_array(p.proargtypes::text, ' ')::oid[]) as arg_types
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'soc\_%' escape '\'
    order by p.proname
  loop
    v_checked := v_checked + 1;
    v_has_org := coalesce('p_org' = any(v_fn.proargnames), false);

    -- Build argument list targeting org '9try' with caller session
    v_args := '';
    for i in 1..coalesce(cardinality(v_fn.proargnames), 0) loop
      v_arg := v_fn.proargnames[i];
      if i > 1 then v_args := v_args || ', '; end if;
      v_args := v_args || case v_arg
        when 'p_session_id' then '$1'
        when 'p_org' then quote_literal('9try') || '::text'
        when 'p_user_id' then quote_literal(pg_temp.u('5')::text) || '::uuid'
        when 'p_role' then quote_literal('viewer') || '::text'
        when 'p_revoke' then 'false'
        when 'p_window_seconds' then '3600'
        when 'p_source_id' then quote_literal('cf-edge') || '::text'
        when 'p_events' then '''[]''::jsonb'
        when 'p_batch_digest' then 'null::text'
        when 'p_signature' then 'null::text'
        when 'p_kid' then 'null::text'
        when 'p_alg' then 'null::text'
        when 'p_since' then 'null::bigint'
        when 'p_first' then '1::bigint'
        when 'p_second' then '1::bigint'
        when 'p_tree_size' then '1::bigint'
        when 'p_root_hash' then quote_literal(repeat('0', 64)) || '::text'
        when 'p_timestamp_ms' then '1795003200000::bigint'
        when 'p_limit' then '5'
        when 'p_action_id' then quote_literal(pg_temp.u('99')::text) || '::uuid'
        when 'p_ok' then 'true'
        when 'p_result' then '''{}''::jsonb'
        when 'p_error' then 'null::text'
        when 'p_job' then quote_literal('worker-cron') || '::text'
        when 'p_duration_ms' then '10'
        when 'p_meta' then '''{}''::jsonb'
        else 'null::' || format_type(v_fn.arg_types[i], null)
      end;
    end loop;
    v_call := format('select public.%I(%s)', v_fn.proname, v_args);

    -- Probe 1: outsider u(4) (member of NO org) must get 42501 on EVERY public.soc_% function
    perform pg_temp.as_user(pg_temp.u('4'));
    begin
      execute v_call using pg_temp.u('104');
      v_fails := v_fails || (v_fn.proname || ':outsider_allowed');
    exception when others then
      get stacked diagnostics v_sqlstate = returned_sqlstate, v_msg = message_text;
      if v_sqlstate <> '42501' then
        v_fails := v_fails || (v_fn.proname || ':outsider_' || v_sqlstate || ':' || v_msg);
      end if;
    end;

    -- Probe 2: org-lab owner u(3) targeting org '9try' (or calling any soc_svc_*) must get 42501
    if v_has_org or v_fn.proname like 'soc\_svc\_%' escape '\' then
      perform pg_temp.as_user(pg_temp.u('3'));
      begin
        execute v_call using pg_temp.u('103');
        v_fails := v_fails || (v_fn.proname || ':cross_org_allowed');
      exception when others then
        get stacked diagnostics v_sqlstate = returned_sqlstate, v_msg = message_text;
        if v_sqlstate <> '42501' then
          v_fails := v_fails || (v_fn.proname || ':cross_org_' || v_sqlstate || ':' || v_msg);
        end if;
      end;
    end if;
  end loop;

  return query select v_checked, v_fails;
end $$;

set local role authenticated;
select ok(
  (select checked_total >= 12 from pg_temp.probe_soc_isolation()),
  'auto-generated pg_proc isolation check discovered all >= 12 public.soc_* functions'
);
select is(
  (select failures from pg_temp.probe_soc_isolation()),
  '{}'::text[],
  'every public.soc_* function refuses outsiders and cross-org callers with 42501'
);

-- u(3) calling soc_my_orgs sees ONLY lab, never 9try
select pg_temp.as_user(pg_temp.u('3'));
select is(
  (select array_agg(x->>'slug') from jsonb_array_elements(public.soc_my_orgs(pg_temp.u('103'))->'items') x),
  array['lab']::text[],
  'org-lab member sees only lab in soc_my_orgs'
);
reset role;

-- ---- 4. Service principal `svc:cron` through public.gw(text) ----------------------------------------------
select public.crypto_install_gw_key('s-p2', 'service', 'gw-service-p2-test-key-0123456789abcdef');
select public.crypto_install_gw_key('u-p2', 'user', 'gw-user-p2-test-key-0123456789abcdef0123');

create function pg_temp.gw_sign_service(p_principal text, p_body text) returns text language plpgsql security definer as $$
declare
  v_created bigint := extract(epoch from now())::bigint;
  v_nonce text := left(translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_'), 22);
  v_digest text := private.gw_content_digest(p_body);
  v_params text := '("@method" "content-digest" "x-crypto-request-id" "x-crypto-session" "x-crypto-subject");created=' || v_created
    || ';nonce="' || v_nonce || '";keyid="s-p2";alg="hmac-sha256";tag="9try-gw-db-v3"';
begin
  return jsonb_build_object(
    'content-digest', v_digest,
    'x-crypto-request-id', 'req-p2-svc-1',
    'x-crypto-session', '-',
    'x-crypto-subject', p_principal,
    'signature-input', 'gw=' || v_params,
    'signature', 'gw=:' || encode(extensions.hmac(private.gw_signature_base('POST', v_digest, 'req-p2-svc-1', '-', p_principal, v_params), 'gw-service-p2-test-key-0123456789abcdef', 'sha256'), 'base64') || ':'
  )::text;
end $$;

create function pg_temp.gw_call_service(p_principal text, p_body text) returns jsonb language plpgsql as $$
declare
  v_headers text := pg_temp.gw_sign_service(p_principal, p_body);
begin
  perform set_config('request.jwt.claim.sub', '', true),
          set_config('request.method', 'POST', true),
          set_config('request.headers', v_headers, true),
          set_config('crypto.gw', '', true);
  return public.gw(p_body);
end $$;

-- Seed one chained event so Merkle tree is non-empty
select private.append_crypto_event('{"source":"db","event_type":"p2_seed","decision":"info"}'::jsonb);

set local role anon;

-- 4.1 edge_ingest contiguous batch (use isolated test source_id so live local DB rows don't collide)
select is(
  (pg_temp.gw_call_service('svc:cron', jsonb_build_object(
    'fn', 'soc_svc_edge_ingest',
    'args', jsonb_build_object(
      'p_source_id', 'cf-edge-test',
      'p_batch_digest', repeat('a', 64),
      'p_signature', 'eyJhbGciOiJFUzI1NiIsInR5cCI6ImVkZ2UtYmF0Y2gran d0In0.e30.sig',
      'p_kid', 'edge-es256-test',
      'p_alg', 'ES256',
      'p_events', jsonb_build_array(
        jsonb_build_object('seq', 1, 'event_time', 1795003140000, 'event_type', 'crypto_api_request', 'plane', 'admin', 'route', '/crypto/api/overview', 'status', 200, 'decision', 'allow', 'prev_hash', '', 'row_hash', repeat('1', 64)),
        jsonb_build_object('seq', 2, 'event_time', 1795003141000, 'event_type', 'crypto_api_request', 'plane', 'admin', 'route', '/crypto/api/overview', 'status', 401, 'decision', 'deny', 'reason', 'dpop_replayed', 'actor_hash', 'actor-cron-1', 'ip_hash', '1234567890abcdef', 'prev_hash', repeat('1', 64), 'row_hash', repeat('2', 64))
      )
    )
  )::text)->>'accepted')::int,
  2,
  'svc:cron ingests a contiguous edge batch'
);

-- 4.2 replay same seqs is idempotent (duplicate = 2, gap_detected = false)
select is(
  (pg_temp.gw_call_service('svc:cron', jsonb_build_object(
    'fn', 'soc_svc_edge_ingest',
    'args', jsonb_build_object(
      'p_source_id', 'cf-edge-test',
      'p_events', jsonb_build_array(
        jsonb_build_object('seq', 1, 'event_time', 1795003140000, 'event_type', 'crypto_api_request', 'prev_hash', '', 'row_hash', repeat('1', 64)),
        jsonb_build_object('seq', 2, 'event_time', 1795003141000, 'event_type', 'crypto_api_request', 'prev_hash', repeat('1', 64), 'row_hash', repeat('2', 64))
      )
    )
  )::text)->>'duplicate')::int,
  2,
  'replaying the same edge batch is idempotent'
);

-- 4.3 gap in seq raises H6 alert and sets gap_detected = true
select is(
  (pg_temp.gw_call_service('svc:cron', jsonb_build_object(
    'fn', 'soc_svc_edge_ingest',
    'args', jsonb_build_object(
      'p_source_id', 'cf-edge-test',
      'p_events', jsonb_build_array(
        jsonb_build_object('seq', 5, 'event_time', 1795003145000, 'event_type', 'crypto_api_request', 'prev_hash', repeat('9', 64), 'row_hash', repeat('5', 64))
      )
    )
  )::text)->>'gap_detected')::boolean,
  true,
  'a gap in edge stream seq/hash sets gap_detected = true'
);

-- 4.4 merkle head & consistency & record_sth
select set_config('test.merkle_head', (pg_temp.gw_call_service('svc:cron', '{"fn":"soc_svc_merkle_head","args":{}}'))::text, true);
select ok(
  ((current_setting('test.merkle_head')::jsonb)->>'tree_size')::bigint >= 1,
  'svc:cron reads Merkle head'
);

select ok(
  (pg_temp.gw_call_service('svc:cron', jsonb_build_object(
    'fn', 'soc_svc_merkle_consistency',
    'args', jsonb_build_object('p_first', 1, 'p_second', ((current_setting('test.merkle_head')::jsonb)->>'tree_size')::bigint)
  )::text)) ? 'consistency',
  'svc:cron reads Merkle consistency proof'
);

select is(
  ((pg_temp.gw_call_service('svc:cron', jsonb_build_object(
    'fn', 'soc_svc_record_sth',
    'args', jsonb_build_object(
      'p_tree_size', ((current_setting('test.merkle_head')::jsonb)->>'tree_size')::bigint,
      'p_root_hash', (current_setting('test.merkle_head')::jsonb)->>'root_hash',
      'p_timestamp_ms', 1795003200000,
      'p_signature', repeat('S', 64),
      'p_kid', 'audit-es256-cron',
      'p_alg', 'ES256'
    )
  )::text))->>'tree_size')::bigint,
  ((current_setting('test.merkle_head')::jsonb)->>'tree_size')::bigint,
  'svc:cron records Signed Tree Head'
);

-- 4.5 svc:public cannot call svc:cron functions
select throws_ok(
  $$ select pg_temp.gw_call_service('svc:public', '{"fn":"soc_svc_heartbeat","args":{"p_job":"worker-cron","p_ok":true}}') $$,
  '42501', 'not authorized: gateway attestation route_not_allowed',
  'svc:public is refused access to svc:cron RPCs'
);

reset role;

-- 4.6 pending_platform_actions + action_result + heartbeat (with sth_conflict raising H6)
insert into soc.platform_actions(id, org_id, action, target, params)
values (pg_temp.u('201'), soc.platform_org_id(), 'guard_block', 'api:1234567890abcdef', '{"seconds":300,"reason":"test"}'::jsonb);

set local role anon;
select is(
  jsonb_array_length((pg_temp.gw_call_service('svc:cron', '{"fn":"soc_svc_pending_platform_actions","args":{"p_limit":5}}'))->'items'),
  1,
  'svc:cron claims pending platform action'
);

select is(
  (pg_temp.gw_call_service('svc:cron', jsonb_build_object(
    'fn', 'soc_svc_action_result',
    'args', jsonb_build_object('p_action_id', pg_temp.u('201'), 'p_ok', true, 'p_result', jsonb_build_object('until', 1795003500))
  )::text))->>'status',
  'done',
  'svc:cron marks platform action done'
);

select is(
  (pg_temp.gw_call_service('svc:cron', jsonb_build_object(
    'fn', 'soc_svc_heartbeat',
    'args', jsonb_build_object(
      'p_job', 'worker-cron',
      'p_ok', true,
      'p_duration_ms', 42,
      'p_meta', jsonb_build_object('sth_conflict', jsonb_build_object('reason', 'tree_shrunk', 'last_tree_size', 10, 'observed_tree_size', 5))
    )
  )::text))->>'ok',
  'true',
  'svc:cron records heartbeat'
);
reset role;

select ok(
  exists (select 1 from soc.alerts where rule_id = 'H6' and fingerprint = 'H6|edge_stream|cf-edge-test|5')
  and exists (select 1 from soc.alerts where rule_id = 'H6' and fingerprint = 'H6|sth|tree_shrunk|10|5'),
  'edge stream gap and STH conflict both raise H6 alerts in soc.alerts'
);

-- ---- 5. Continuous jobs: soc_tick(), H23 stalled-job alert & soc_retention() -------------------------------
-- Make worker-cron appear overdue (> 3 * 180s = 540s) and reset hunts watermark inside this rolled-back tx
update soc.jobs set last_ok_at = '2026-11-18T11:40:00Z'::timestamptz where name = 'worker-cron';
update soc.jobs set watermark_id = 0, watermark_time = null where name = 'hunts:9try';

-- Insert a stale event older than 30 days and a fresh event
insert into soc.events (org_id, source_kind, source_id, source_seq, event_time, source, event_type, decision)
values
  (soc.platform_org_id(), 'edge', 'ret-test', 1, '2026-10-01T00:00:00Z'::timestamptz, 'edge', 'old_ev', 'allow'),
  (soc.platform_org_id(), 'edge', 'ret-test', 2, '2026-11-18T11:55:00Z'::timestamptz, 'edge', 'new_ev', 'allow');

select set_config('test.tick', (private.soc_tick('2026-11-18T12:00:00Z'::timestamptz))::text, true);
select ok(
  ((current_setting('test.tick')::jsonb)->>'ok')::boolean
  and ((current_setting('test.tick')::jsonb)->>'stalled_jobs')::int >= 1,
  'private.soc_tick() completes and detects overdue worker-cron'
);

select ok(
  exists (select 1 from soc.alerts where rule_id = 'H23' and fingerprint like 'H23|job|worker-cron|%'),
  'overdue worker-cron raises an H23 stalled-job alert'
);

select ok(
  exists (select 1 from soc.alerts where rule_id = 'H11' and evidence->>'actor_ref' = 'actor-cron-1'),
  'private.soc_tick() runs incremental hunts on ingested edge events (H11 detected)'
);

select set_config('test.ret', (private.soc_retention('2026-11-18T12:00:00Z'::timestamptz, 1000))::text, true);
select ok(
  not exists (select 1 from soc.events where source_id = 'ret-test' and event_type = 'old_ev')
  and exists (select 1 from soc.events where source_id = 'ret-test' and event_type = 'new_ev'),
  'private.soc_retention() prunes expired events per org retention_days while keeping recent ones'
);

-- User RPCs soc_jobs & soc_run_hunts_now work for org 9try owner
set local role authenticated;
select pg_temp.as_user(pg_temp.u('1'));
select ok(
  jsonb_array_length((public.soc_jobs(pg_temp.u('101'), '9try'))->'items') >= 4,
  'org owner reads soc_jobs including global cron jobs and org hunt job'
);
select ok(
  ((public.soc_run_hunts_now(pg_temp.u('101'), '9try', 86400))->'chain'->>'ok')::boolean,
  'org owner triggers soc_run_hunts_now cleanly'
);
reset role;

select * from finish();
rollback;
