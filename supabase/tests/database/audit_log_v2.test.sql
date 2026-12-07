-- Disposable local database only; all fixtures roll back.
-- Tests 0134_audit_log_v2_transparency.sql (P1d):
--   * JS <-> SQL shared vectors (worker/crypto/vectors/merkle-v1.json): v2 payload, metadata digest,
--     RFC 6962 Merkle roots 1..8, inclusion paths, consistency proofs
--   * append-only triggers (UPDATE / DELETE / TRUNCATE blocked with 42501)
--   * v2 metadata redaction (crypto_redact_event) keeps chain intact and counts redacted rows
--   * tail truncation detection (head_mismatch) and H6 recording without NULL fingerprint
--   * private.actor_refs (ON DELETE CASCADE) & account deletion with audit history leaving chain intact
--   * STH recording + public transparency RPCs through gw as svc:public (direct calls refused)
begin;
create extension if not exists pgtap with schema extensions;
select plan(35);

-- ---- 1. Shared v2 event payload & metadata digest vector (merkle-v1.json) ---------------------------------
select is(
  private.crypto_metadata_digest('00112233445566778899aabbccddeeff', '{"alg": "EdDSA", "kid": "gw-eddsa-2"}'::jsonb),
  '35eb2cfd50fa80f7df78ba3c9d8232308d3a8e88dc4f27b9345e7af471bee83f',
  'vector: metadata_digest matches JS transparency.js'
);

create temp table v2_vec as
select jsonb_populate_record(null::public.crypto_security_events, jsonb_build_object(
  'event_time', to_timestamp(1764900000.123456),
  'source', 'dashboard',
  'event_type', 'key_rotated',
  'request_id', 'req-1',
  'session_id', '0b9e3c52-0000-4000-8000-000000000001',
  'route', '/crypto/api/keys/rotate',
  'method', 'POST',
  'status', 200,
  'decision', 'allow',
  'reason', E'tab\tand "quote" é',
  'policy_version', 'crypto-gateway-v3',
  'token_alg', 'ES256',
  'token_kid', 'gw-es256-1',
  'hash_version', 2,
  'leaf_index', 41,
  'actor_ref', repeat('a', 64),
  'metadata_salt', '00112233445566778899aabbccddeeff',
  'metadata_digest', '35eb2cfd50fa80f7df78ba3c9d8232308d3a8e88dc4f27b9345e7af471bee83f'
)) as e;

select is(
  (select private.crypto_event_payload_v2(e) from v2_vec),
  '{"actor_ref":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","body_hash":null,"decision":"allow","dpop_status":null,"event_time_us":1764900000123456,"event_type":"key_rotated","leaf_index":41,"metadata_digest":"35eb2cfd50fa80f7df78ba3c9d8232308d3a8e88dc4f27b9345e7af471bee83f","method":"POST","policy_version":"crypto-gateway-v3","reason":"tab\tand \"quote\" é","request_id":"req-1","route":"/crypto/api/keys/rotate","session_id":"0b9e3c52-0000-4000-8000-000000000001","source":"dashboard","status":200,"token_alg":"ES256","token_kid":"gw-es256-1","v":2}',
  'vector: canonical v2 JSON payload equals JS JSON.stringify'
);

select is(
  (select encode(extensions.digest(repeat('f', 64) || private.crypto_event_payload_v2(e), 'sha256'), 'hex') from v2_vec),
  '8322485d59e39f341b34362979d2574a84f91e2015bd17ecd45cd8a4b405cd2a',
  'vector: v2 event_hash equals JS eventHash()'
);

-- ---- 2. Shared RFC 6962 Merkle vectors over 8 leaves (merkle-v1.json) -------------------------------------
-- Run against a clean Merkle node table inside this rolled-back transaction so leaf indices 0..7 match.
delete from private.crypto_merkle_nodes;
select private.crypto_merkle_append(0, '5beeaf427ee0bfcd1a7b6f63010f2745110cf23ae088b859275cd0aad369561b');
select private.crypto_merkle_append(1, 'fb378474af5953bec611fcb2602c5b61271c1f233b60c0adba76d5d6f47a50c4');
select private.crypto_merkle_append(2, '7f1ee17eb6d4b1815c8c0580dfb7ca0d3d5c3cde523da817ef7d3b1e96f6d5b8');
select private.crypto_merkle_append(3, '6c5cd6775eb412207f7f71f11f09047f1475b2b7526063195b777a230fe4c2a6');
select private.crypto_merkle_append(4, '2d245d477b973c0895afc098b46762967f728e5aec8555d81ceaf1996d4c33e0');
select private.crypto_merkle_append(5, '83f7ef85cb0d5e50e4ff823f62961cc134c90fa0619b8a76606d89382a12bcf9');
select private.crypto_merkle_append(6, '8d616aa7daf6b2f324c5eaaab30dad97fcdabefbcdf27c6e54c8169c3cd4855c');
select private.crypto_merkle_append(7, '15e98ed480b8f8ba9c9b3b94eb7a12a19c5dec19db4e4a5ed9a63ac5c65c1447');

select is(private.crypto_merkle_root(1), 'fc7916dc7fb38243495ad6a5fc584290e076f9cfcb00641f86546f4a8e27028d', 'merkle vector: root(1)');
select is(private.crypto_merkle_root(3), 'b5878acbf363bd1829743b285936426203732a0ca2f05971ca9f268a2f24872a', 'merkle vector: root(3)');
select is(private.crypto_merkle_root(5), '4a8fe0d81faa6ef3d0d0b5a5df4d1292678b75514da768820615856c5614b055', 'merkle vector: root(5)');
select is(private.crypto_merkle_root(7), '0c81987f75d6996491309991da68af48923adde91de36c6936de0364747d588d', 'merkle vector: root(7)');
select is(private.crypto_merkle_root(8), '1ec6deba4fe67c0c1a46665c64244f9a2086f9b6656e64c165510b957edecf4a', 'merkle vector: root(8)');

select is(
  private.crypto_merkle_inclusion(0, 3),
  array['390145b17c0eb81ab29689daccd7c7973096d862d1fc20f13c6a50a867547057', '844a329ebe8751c7fefa6a46cac076e69401ad5b04f8ddd016d23e4a2d8e10e7'],
  'merkle vector: inclusion(0, 3)'
);
select is(
  private.crypto_merkle_consistency(5, 8),
  array[
    '5a303f540cf9422b15446a945c7c78d27242002e9974b99f6cc3934ba71a64e6',
    'f0a9582f38fff587292f3850ce5bfb145ef0c7a3ff1cfd928aa7e671b2292657',
    '1a787555cce0c4cf1308949c43759945621d008029dc7e1ff66e48bb191bd240',
    '794483d587dd2112ccf15e0e15988629c1a8894eb7c51eee8700f4c069037083'
  ],
  'merkle vector: consistency(5, 8)'
);
select is(private.crypto_merkle_consistency(8, 8), array[]::text[], 'merkle vector: consistency(8, 8) is empty');

-- Rebuild Merkle nodes from the actual events table before continuing with live tests.
delete from private.crypto_merkle_nodes;
insert into private.crypto_merkle_nodes(level, idx, hash)
select 0, e.leaf_index, private.crypto_merkle_leaf(e.event_hash) from public.crypto_security_events e;
do $$
declare v_level smallint := 0; v_added integer;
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

-- ---- 3. Fixtures: pseudonym key, service key, admin, auditor, former admin -------------------------------
update private.crypto_settings set attestation_mode = 'dual' where singleton;
select is((public.crypto_install_pseudonym_key('pseudonym-key-test-0123456789abcdef0123')->>'installed')::boolean, true, 'owner installs pseudonym key in Vault');
select public.crypto_install_gw_key('s-transp', 'service', 'service-key-transparency-0123456789abcd');

create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000d4' || lpad(p, 3, '0'))::uuid $$;

insert into auth.users(id, instance_id, aud, role, email, created_at) values
  (pg_temp.u('1'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin-d4@example.invalid', now() - interval '60 days'),
  (pg_temp.u('2'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'auditor-d4@example.invalid', now() - interval '60 days'),
  (pg_temp.u('3'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'former-d4@example.invalid', now() - interval '60 days');

update public.profiles set display_name = 'Admin D4', username = 'admin_d4' where id = pg_temp.u('1');
update public.profiles set display_name = 'Auditor D4', username = 'auditor_d4' where id = pg_temp.u('2');
update public.profiles set display_name = 'Former D4', username = 'former_d4' where id = pg_temp.u('3');

insert into public.admin_roles(user_id, role, scope, granted_at) values
  (pg_temp.u('1'), 'crypto_admin', '*', now() - interval '30 days'),
  (pg_temp.u('2'), 'security_auditor', '*', now() - interval '30 days');
select private.grant_feature(pg_temp.u('1'), 'app_admin');

insert into public.crypto_admin_sessions(id, user_id, jkt, expires_at) values
  (pg_temp.u('11'), pg_temp.u('1'), 'jkt-d4-admin-0000000000000001', now() + interval '1 hour'),
  (pg_temp.u('12'), pg_temp.u('2'), 'jkt-d4-auditor-00000000000002', now() + interval '1 hour');

-- Append a v2 event for user 3 with PII metadata.
create temp table ev_pii as
select event_id, event_hash from private.append_crypto_event(jsonb_build_object(
  'source', 'dashboard', 'event_type', 'pii_test_event', 'actor_id', pg_temp.u('3'),
  'decision', 'info', 'metadata', jsonb_build_object('email', 'former-d4@example.invalid')
));
grant select on ev_pii to authenticated, anon;

select is(
  (select hash_version from public.crypto_security_events where id = (select event_id from ev_pii)),
  2::smallint,
  'new events are written with hash_version = 2'
);
select is(
  (select actor_ref from public.crypto_security_events where id = (select event_id from ev_pii)),
  encode(extensions.hmac('actor:' || pg_temp.u('3')::text, 'pseudonym-key-test-0123456789abcdef0123', 'sha256'), 'hex'),
  'v2 event stores keyed HMAC actor_ref matching private.crypto_pseudonym'
);
select ok(
  exists (select 1 from private.actor_refs where user_id = pg_temp.u('3')),
  'private.actor_refs maps actor_ref to user_id while the account exists'
);
select is((private.crypto_chain_status()->>'ok')::boolean, true, 'v1+v2 mixed chain verifies cleanly');

-- ---- 4. Append-only triggers block UPDATE, DELETE and TRUNCATE --------------------------------------------
select throws_ok(
  $$ update public.crypto_security_events set reason = 'tampered' where id = (select event_id from ev_pii) $$,
  '42501', 'the security log is append-only',
  'append-only trigger blocks direct UPDATE on crypto_security_events'
);
select throws_ok(
  $$ delete from public.crypto_security_events where id = (select event_id from ev_pii) $$,
  '42501', 'the security log is append-only',
  'append-only trigger blocks direct DELETE on crypto_security_events'
);
select throws_ok(
  $$ truncate public.crypto_security_events cascade $$,
  '42501', 'the security log is append-only',
  'append-only trigger blocks TRUNCATE CASCADE on crypto_security_events'
);

-- ---- 5. Metadata redaction preserves chain validity -------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('2')::text, true);
select is(
  (public.crypto_redact_event(pg_temp.u('12'), (select event_id from ev_pii), 'GDPR erasure request')->>'redacted')::boolean,
  true,
  'security_auditor with audit capability can redact metadata of a v2 event'
);
reset role;

select is(
  (select metadata from public.crypto_security_events where id = (select event_id from ev_pii)),
  '{"redacted": true}'::jsonb,
  'redacted event metadata is erased'
);
select ok(
  (private.crypto_chain_status()->>'ok')::boolean
    and (private.crypto_chain_status()->>'redacted_metadata')::integer >= 1,
  'chain remains valid after v2 metadata redaction and reports redacted_metadata count'
);

-- ---- 6. Deleting an account with audit history cascades actor_refs and keeps chain intact -----------------
delete from auth.users where id = pg_temp.u('3');
select ok(
  not exists (select 1 from private.actor_refs where user_id = pg_temp.u('3')),
  'deleting user cascades private.actor_refs so the pseudonym is no longer linked'
);
select is(
  (private.crypto_chain_status()->>'ok')::boolean,
  true,
  'chain stays 100% intact after deleting an account referenced in audit history'
);

-- ---- 7. STH recording, audit export, and public transparency RPCs via gw (svc:public) ---------------------
select is(has_function_privilege('anon', 'public.crypto_public_sth()', 'execute'), false, 'anon cannot call crypto_public_sth directly');
select is(has_function_privilege('authenticated', 'public.crypto_public_sth()', 'execute'), false, 'authenticated cannot call crypto_public_sth directly');

set local role authenticated;
select set_config('crypto.gw', '', true);
select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
create temp table head1 as select public.crypto_merkle_head(pg_temp.u('11'), null) as h;
grant select on head1 to anon;
select ok(
  (select (h->>'tree_size')::bigint >= 1 and h->>'root_hash' ~ '^[0-9a-f]{64}$' from head1),
  'crypto_merkle_head returns current tree_size and root_hash'
);
select throws_ok(
  $$ select public.crypto_record_sth(pg_temp.u('11'), (h->>'tree_size')::bigint, repeat('0', 64), 1764900000000, repeat('A', 80), 'audit-k1', 'ES256') from head1 $$,
  '22023', 'root does not match the log',
  'crypto_record_sth refuses a root hash that does not match the database Merkle tree'
);
select ok(
  (select (public.crypto_record_sth(pg_temp.u('11'), (h->>'tree_size')::bigint, h->>'root_hash', 1764900000000, repeat('A', 80), 'audit-k1', 'ES256')->>'id') is not null from head1),
  'crypto_record_sth stores a matching tree head and chains sth_signed'
);
select is(
  (public.crypto_audit(pg_temp.u('11'))->'sth'->>'root_hash'),
  (select h->>'root_hash' from head1),
  'crypto_audit exposes the latest signed tree head'
);
select is(
  (public.crypto_audit_export(pg_temp.u('11'), 0, 500)->>'schema'),
  'crypto-audit-export/v2',
  'crypto_audit_export returns v2 export schema with events and sths'
);
reset role;

-- Call crypto_public_sth and crypto_public_inclusion through gw as svc:public (no auth.uid()).
create function pg_temp.svc_headers(p_body text, p_nonce text) returns text language plpgsql as $$
declare
  v_created bigint := extract(epoch from now())::bigint;
  v_digest text := private.gw_content_digest(p_body);
  v_params text := '("@method" "content-digest" "x-crypto-request-id" "x-crypto-session" "x-crypto-subject");created=' || v_created
    || ';nonce="' || p_nonce || '";keyid="s-transp";alg="hmac-sha256";tag="9try-gw-db-v3"';
begin
  return jsonb_build_object(
    'content-digest', v_digest,
    'x-crypto-request-id', 'req-transp-1',
    'x-crypto-session', '-',
    'x-crypto-subject', 'svc:public',
    'signature-input', 'gw=' || v_params,
    'signature', 'gw=:' || encode(extensions.hmac(private.gw_signature_base('POST', v_digest, 'req-transp-1', '-', 'svc:public', v_params), 'service-key-transparency-0123456789abcd', 'sha256'), 'base64') || ':'
  )::text;
end $$;

select set_config('request.jwt.claim.sub', '', true),
       set_config('request.method', 'POST', true),
       set_config('request.headers', pg_temp.svc_headers('{"fn":"crypto_public_sth","args":{}}', 'nonce-transp-000000001'), true),
       set_config('crypto.gw', '', true);
set local role anon;
select is(
  public.gw('{"fn":"crypto_public_sth","args":{}}')->>'sha256_root_hash',
  (select h->>'root_hash' from head1),
  'svc:public reads latest STH through public.gw'
);
reset role;

create temp table incl_body as
select jsonb_build_object('fn', 'crypto_public_inclusion', 'args', jsonb_build_object(
  'p_hash', (select event_hash from ev_pii),
  'p_tree_size', (select (h->>'tree_size')::bigint from head1)
))::text as body;
grant select on incl_body to anon;

select set_config('request.jwt.claim.sub', '', true),
       set_config('request.method', 'POST', true),
       set_config('request.headers', pg_temp.svc_headers((select body from incl_body), 'nonce-transp-000000002'), true),
       set_config('crypto.gw', '', true);
set local role anon;
select ok(
  public.gw((select body from incl_body)) ? 'audit_path',
  'svc:public fetches an inclusion proof for an event hash through public.gw'
);
reset role;

-- ---- 8. Tail truncation detection (head_mismatch) and H6 raising without NULL fingerprint -----------------
alter table public.crypto_security_events disable trigger crypto_events_append_only;
delete from public.crypto_security_events where id = (select max(id) from public.crypto_security_events);
alter table public.crypto_security_events enable trigger crypto_events_append_only;

select is(
  jsonb_build_object('ok', (private.crypto_chain_status()->>'ok')::boolean, 'problem', private.crypto_chain_status()->>'problem'),
  jsonb_build_object('ok', false, 'problem', 'head_mismatch'),
  'deleting the tail event is caught as head_mismatch (stored_head <> computed_head)'
);

set local role authenticated;
select set_config('crypto.gw', '', true);
select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
select ok(
  (select (r->'rules' ? 'H6') and (r->'chain'->>'problem') = 'head_mismatch'
   from (select public.crypto_record_detections(pg_temp.u('11'), '[]'::jsonb) as r) q),
  'crypto_record_detections raises H6 cleanly when tail is truncated (first_bad_event_id is null)'
);
reset role;

select * from finish();
rollback;
