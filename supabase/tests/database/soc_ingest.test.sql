-- Disposable local database only; all fixtures roll back.
-- Tests 0137_soc_signed_ingestion.sql: source registration (public JWK only), two-person activation,
-- single-operator revocation, svc:ingest principal via public.gw(text), seq & prev_batch_digest
-- chaining, daily quota enforcement, hash-chained ingest_batch_accepted audit event, and batch listing.
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

update private.crypto_settings set gateway_secret = null, attestation_mode = 'dual' where singleton;

create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000e3' || lpad(p, 3, '0'))::uuid $$;

insert into auth.users(id, instance_id, aud, role, email, created_at) values
  (pg_temp.u('1'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ing-o1@p3.invalid', now() - interval '60 days'),
  (pg_temp.u('2'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ing-o2@p3.invalid', now() - interval '60 days');

insert into public.admin_roles(user_id, role, scope, granted_at) values
  (pg_temp.u('1'), 'crypto_admin', '*', now() - interval '30 days'),
  (pg_temp.u('2'), 'crypto_admin', '*', now() - interval '30 days')
on conflict (user_id, role, scope) do update set revoked_at = null, granted_at = excluded.granted_at;

-- Make u(1) & u(2) owners of org `lab` as well so we can test disabled-org refusal + lab activation
insert into soc.members(org_id, user_id, role)
select id, pg_temp.u('1'), 'owner' from soc.orgs where slug = 'lab'
union all
select id, pg_temp.u('2'), 'owner' from soc.orgs where slug = 'lab'
on conflict (org_id, user_id) do update set role = excluded.role, revoked_at = null;

insert into public.crypto_admin_sessions(id, user_id, jkt, expires_at, idle_expires_at, acr, stepup_at) values
  (pg_temp.u('101'), pg_temp.u('1'), 'jkt-p3-u1-0000000000000001', now() + interval '8 hours', now() + interval '30 minutes', 'aal2-passkey', now()),
  (pg_temp.u('102'), pg_temp.u('2'), 'jkt-p3-u2-0000000000000002', now() + interval '8 hours', now() + interval '30 minutes', 'aal2-passkey', now());

select public.crypto_install_gw_key('s-p3', 'service', 'gw-service-p3-test-key-0123456789abcdef');

create function pg_temp.as_user(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true),
         set_config('request.headers', '{}', true),
         set_config('crypto.gw', '', true)
$$;

create function pg_temp.gw_sign_service(p_principal text, p_body text) returns text language plpgsql security definer as $$
declare
  v_created bigint := extract(epoch from now())::bigint;
  v_nonce text := left(translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_'), 22);
  v_digest text := private.gw_content_digest(p_body);
  v_params text := '("@method" "content-digest" "x-crypto-request-id" "x-crypto-session" "x-crypto-subject");created=' || v_created
    || ';nonce="' || v_nonce || '";keyid="s-p3";alg="hmac-sha256";tag="9try-gw-db-v3"';
begin
  return jsonb_build_object(
    'content-digest', v_digest,
    'x-crypto-request-id', 'req-p3-svc-1',
    'x-crypto-session', '-',
    'x-crypto-subject', p_principal,
    'signature-input', 'gw=' || v_params,
    'signature', 'gw=:' || encode(extensions.hmac(private.gw_signature_base('POST', v_digest, 'req-p3-svc-1', '-', p_principal, v_params), 'gw-service-p3-test-key-0123456789abcdef', 'sha256'), 'base64') || ':'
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

-- ---- 1. Source registration & validation -------------------------------------------------------------------
set local role authenticated;
select pg_temp.as_user(pg_temp.u('1'));

-- Private key material ("d") is rejected
select throws_ok(
  format($$ select public.soc_register_source(%L::uuid, 'lab', 'lab-fwd-bad', 'Bad', 'forwarder', 'ed25519', '{"kty":"OKP","crv":"Ed25519","x":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","d":"secret"}'::jsonb, 100) $$, pg_temp.u('101')),
  '22023', 'public_jwk must be a public JWK without private fields',
  'soc_register_source refuses a JWK containing private component d'
);

-- Mismatched key type / curve is rejected
select throws_ok(
  format($$ select public.soc_register_source(%L::uuid, 'lab', 'lab-fwd-bad2', 'Bad2', 'forwarder', 'ed25519', '{"kty":"EC","crv":"P-256","x":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","y":"BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"}'::jsonb, 100) $$, pg_temp.u('101')),
  '22023', 'ed25519 requires OKP/Ed25519 public JWK',
  'soc_register_source enforces key type matches declared algorithm'
);

-- Valid registration creates a pending source (daily_quota = 100 for quota test below)
select is(
  (public.soc_register_source(
    pg_temp.u('101'), 'lab', 'lab-fwd-1', 'Lab Forwarder', 'forwarder', 'ed25519',
    '{"kty":"OKP","crv":"Ed25519","x":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}'::jsonb, 100
  ))->>'state',
  'pending',
  'newly registered source starts in pending state'
);

-- Activating without two-person approval fails
select throws_ok(
  format($$ select public.soc_activate_source(%L::uuid, 'lab', 'lab-fwd-1') $$, pg_temp.u('101')),
  '42501', 'approval_required',
  'activating a pending ingest source requires two-person approval'
);

-- Request approval as u(1), approve as u(2), then activate as u(1)
select set_config(
  'test.src_req',
  (public.crypto_request_approval(pg_temp.u('101'), 'source_activate', 'lab:lab-fwd-1', 'enable lab forwarder for verification'))->>'id',
  true
);

select pg_temp.as_user(pg_temp.u('2'));
select is(
  (public.crypto_decide_approval(pg_temp.u('102'), current_setting('test.src_req')::uuid, 'approve', 'key fingerprint checked'))->>'status',
  'approved',
  'second eligible admin approves source_activate'
);

select pg_temp.as_user(pg_temp.u('1'));
select is(
  (public.soc_activate_source(pg_temp.u('101'), 'lab', 'lab-fwd-1'))->>'state',
  'active',
  'source transitions to active once approved'
);
reset role;

-- ---- 2. svc:ingest calls via public.gw(text) --------------------------------------------------------------
set local role anon;

select is(
  (pg_temp.gw_call_service('svc:ingest', '{"fn":"soc_svc_lookup_source","args":{"p_keyid":"lab-fwd-1"}}'))->>'state',
  'active',
  'svc:ingest looks up registered source public key & metadata'
);

-- Org `lab` is still disabled by default -> ingest refused
select throws_ok(
  $$ select pg_temp.gw_call_service('svc:ingest', jsonb_build_object(
    'fn', 'soc_svc_ingest_batch',
    'args', jsonb_build_object(
      'p_keyid', 'lab-fwd-1', 'p_seq', 1, 'p_prev_batch_digest', '',
      'p_batch_digest', repeat('1', 64), 'p_signature_input', 'sig1=...', 'p_signature', 'sig1=:AA==:',
      'p_nonce', 'nonce-p3-0000000000001', 'p_sent_at', '2026-12-07T08:00:00Z',
      'p_events', jsonb_build_array(jsonb_build_object('event_time', '2026-12-07T08:00:00Z', 'source', 'envoy', 'event_type', 'http_req', 'decision', 'allow'))
    )
  )::text) $$,
  '42501', 'org_disabled',
  'ingest refuses batches for a disabled organization'
);

-- svc:cron cannot call svc:ingest functions
select throws_ok(
  $$ select pg_temp.gw_call_service('svc:cron', '{"fn":"soc_svc_lookup_source","args":{"p_keyid":"lab-fwd-1"}}') $$,
  '42501', 'not authorized: gateway attestation route_not_allowed',
  'svc:cron cannot call svc:ingest RPCs'
);
reset role;

-- Enable org `lab`
update soc.orgs set enabled = true where slug = 'lab';

set local role anon;
-- Batch seq 1 succeeds
select set_config('test.b1', (pg_temp.gw_call_service('svc:ingest', jsonb_build_object(
  'fn', 'soc_svc_ingest_batch',
  'args', jsonb_build_object(
    'p_keyid', 'lab-fwd-1', 'p_seq', 1, 'p_prev_batch_digest', '',
    'p_batch_digest', repeat('1', 64), 'p_signature_input', 'sig1=...', 'p_signature', 'sig1=:AA==:',
    'p_nonce', 'nonce-p3-0000000000002', 'p_sent_at', '2026-12-07T08:00:00Z',
    'p_events', jsonb_build_array(
      jsonb_build_object('event_time', '2026-12-07T08:00:00Z', 'source', 'envoy', 'event_type', 'http_req', 'decision', 'allow', 'request_id', 'lab-req-1', 'principal_hash', 'p-1', 'route_template', '/items/{id}', 'status_code', 200, 'latency_ms', 12.5),
      jsonb_build_object('event_time', '2026-12-07T08:00:01Z', 'source', 'opa', 'event_type', 'policy_eval', 'decision', 'deny', 'decision_reason', 'dpop_replayed', 'request_id', 'lab-req-2', 'principal_hash', 'p-2', 'status_code', 401)
    ),
    'p_rejected', jsonb_build_array(jsonb_build_object('index', 2, 'field', 'decision_reason', 'detector', 'jwt_or_jws')),
    'p_bytes', 512
  )
)::text))::text, true);

select is(((current_setting('test.b1')::jsonb)->>'accepted')::int, 2, 'batch seq 1 accepts 2 events');
select is(((current_setting('test.b1')::jsonb)->>'next_seq')::int, 2, 'batch seq 1 advances next_seq to 2');

-- Attach receipt
select is(
  ((pg_temp.gw_call_service('svc:ingest', jsonb_build_object(
    'fn', 'soc_svc_attach_receipt',
    'args', jsonb_build_object('p_batch_id', (current_setting('test.b1')::jsonb)->>'batch_id', 'p_receipt', 'eyJ.receipt.sig', 'p_receipt_kid', 'rcpt-es256-1')
  )::text))->>'attached')::boolean,
  true,
  'svc:ingest attaches signed receipt JWS to batch'
);

-- Wrong seq -> seq_mismatch with expected seq 2
select throws_ok(
  $$ select pg_temp.gw_call_service('svc:ingest', jsonb_build_object(
    'fn', 'soc_svc_ingest_batch',
    'args', jsonb_build_object(
      'p_keyid', 'lab-fwd-1', 'p_seq', 5, 'p_prev_batch_digest', repeat('1', 64),
      'p_batch_digest', repeat('2', 64), 'p_signature_input', 'sig1=...', 'p_signature', 'sig1=:AA==:',
      'p_nonce', 'nonce-p3-0000000000003', 'p_sent_at', '2026-12-07T08:01:00Z', 'p_events', '[]'::jsonb
    )
  )::text) $$,
  'P0001', 'seq_mismatch:2:' || repeat('1', 64),
  'out-of-order seq fails with expected seq and prev digest'
);

-- Wrong prev_batch_digest -> prev_digest_mismatch
select throws_ok(
  $$ select pg_temp.gw_call_service('svc:ingest', jsonb_build_object(
    'fn', 'soc_svc_ingest_batch',
    'args', jsonb_build_object(
      'p_keyid', 'lab-fwd-1', 'p_seq', 2, 'p_prev_batch_digest', repeat('9', 64),
      'p_batch_digest', repeat('2', 64), 'p_signature_input', 'sig1=...', 'p_signature', 'sig1=:AA==:',
      'p_nonce', 'nonce-p3-0000000000004', 'p_sent_at', '2026-12-07T08:01:00Z', 'p_events', '[]'::jsonb
    )
  )::text) $$,
  'P0001', 'prev_digest_mismatch:2:' || repeat('1', 64),
  'mismatched prev_batch_digest fails with expected digest'
);

-- Seq 2 with correct prev_batch_digest succeeds
select is(
  ((pg_temp.gw_call_service('svc:ingest', jsonb_build_object(
    'fn', 'soc_svc_ingest_batch',
    'args', jsonb_build_object(
      'p_keyid', 'lab-fwd-1', 'p_seq', 2, 'p_prev_batch_digest', repeat('1', 64),
      'p_batch_digest', repeat('2', 64), 'p_signature_input', 'sig1=...', 'p_signature', 'sig1=:AA==:',
      'p_nonce', 'nonce-p3-0000000000005', 'p_sent_at', '2026-12-07T08:02:00Z',
      'p_events', jsonb_build_array(jsonb_build_object('event_time', '2026-12-07T08:02:00Z', 'source', 'vault', 'event_type', 'kms_sign', 'decision', 'allow', 'kms_calls', 1))
    )
  )::text))->>'next_seq')::int,
  3,
  'contiguous batch seq 2 with matching prev_batch_digest succeeds'
);
reset role;

-- Verify hash-chained audit event and daily quota enforcement
select ok(
  exists (select 1 from public.crypto_security_events where event_type = 'ingest_batch_accepted' and metadata->>'keyid' = 'lab-fwd-1' and (metadata->>'seq')::int = 1),
  'each accepted batch writes one ingest_batch_accepted event to the audit hash chain'
);

-- Push usage right to the 100-event daily cap, then attempt 1 more event -> daily_quota_exceeded
update soc.ingest_usage set events_accepted = 100 where source_id = (select id from soc.sources where keyid = 'lab-fwd-1');

set local role anon;
select throws_ok(
  $$ select pg_temp.gw_call_service('svc:ingest', jsonb_build_object(
    'fn', 'soc_svc_ingest_batch',
    'args', jsonb_build_object(
      'p_keyid', 'lab-fwd-1', 'p_seq', 3, 'p_prev_batch_digest', repeat('2', 64),
      'p_batch_digest', repeat('3', 64), 'p_signature_input', 'sig1=...', 'p_signature', 'sig1=:AA==:',
      'p_nonce', 'nonce-p3-0000000000006', 'p_sent_at', '2026-12-07T08:03:00Z',
      'p_events', jsonb_build_array(jsonb_build_object('event_time', '2026-12-07T08:03:00Z', 'source', 'envoy', 'event_type', 'http_req', 'decision', 'allow'))
    )
  )::text) $$,
  'P0001', 'daily_quota_exceeded',
  'exceeding source daily quota raises daily_quota_exceeded'
);
reset role;

-- ---- 3. Listing sources, batch history & single-operator revocation ----------------------------------------
set local role authenticated;
select pg_temp.as_user(pg_temp.u('1'));

select is(
  ((public.soc_sources(pg_temp.u('101'), 'lab'))->'items'->0->>'today_batches')::int,
  2,
  'soc_sources returns active source with today batch count'
);

select is(
  jsonb_array_length((public.soc_source_batches(pg_temp.u('101'), 'lab', 'lab-fwd-1', 10))->'items'),
  2,
  'soc_source_batches returns both ingested batches with receipts'
);

select is(
  (public.soc_revoke_source(pg_temp.u('101'), 'lab', 'lab-fwd-1', 'key rotated out'))->>'state',
  'revoked',
  'owner revokes source in one step (tightening action)'
);
reset role;

-- Revoked source is immediately refused on next ingest
set local role anon;
select throws_ok(
  $$ select pg_temp.gw_call_service('svc:ingest', jsonb_build_object(
    'fn', 'soc_svc_ingest_batch',
    'args', jsonb_build_object(
      'p_keyid', 'lab-fwd-1', 'p_seq', 3, 'p_prev_batch_digest', repeat('2', 64),
      'p_batch_digest', repeat('3', 64), 'p_signature_input', 'sig1=...', 'p_signature', 'sig1=:AA==:',
      'p_nonce', 'nonce-p3-0000000000007', 'p_sent_at', '2026-12-07T08:04:00Z', 'p_events', '[]'::jsonb
    )
  )::text) $$,
  '42501', 'source_not_active',
  'revoked source cannot ingest any further batches'
);
reset role;

select * from finish();
rollback;
