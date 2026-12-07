-- Disposable local database only; all fixtures roll back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(43);
-- These calls stand for the gateway: dual mode inside this rolled-back transaction (0131 makes v3 the default;
-- the signed door itself is tested in gateway_attestation_v3.test.sql).
update private.crypto_settings set attestation_mode = 'dual' where singleton;

insert into auth.users(id, instance_id, aud, role, email)
values
 ('00000000-0000-4000-8000-000000009001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','ops-admin@example.invalid'),
 ('00000000-0000-4000-8000-000000009002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','ops-user@example.invalid');
insert into public.admin_roles(user_id, role, scope) values ('00000000-0000-4000-8000-000000009001', 'crypto_admin', '*');

-- Grants: the new functions are for signed-in admins (checked inside), attestation for the owner only.
select is(has_function_privilege('anon','public.crypto_record_detections(uuid, jsonb, jsonb)','EXECUTE'),false,'anonymous callers cannot record detections');
select is(has_function_privilege('service_role','public.crypto_set_gateway_secret(text)','EXECUTE'),true,'the owner may turn gateway attestation on');
select is(has_function_privilege('authenticated','public.crypto_set_gateway_secret(text)','EXECUTE'),false,'a signed-in account cannot change gateway attestation');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000009001',true);
select public.crypto_register_session('00000000-0000-4000-8000-000000009101','abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-', now() + interval '5 minutes');
select public.crypto_register_session('00000000-0000-4000-8000-000000009102','abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-', now() + interval '5 minutes');
select public.crypto_register_session('00000000-0000-4000-8000-000000009103','abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-', now() + interval '5 minutes');

-- ---- detections ----
select is((select jsonb_array_length(public.crypto_detections('00000000-0000-4000-8000-000000009101')->'rules')),14,'rules H1 to H14 are catalogued');
select is((select (public.crypto_record_detections('00000000-0000-4000-8000-000000009101', '[
  {"rule_id":"H1","fingerprint":"ops-test|H1|a","title":"Token used with another key","confidence":0.9,"evidence":{"count":1,"guard_key":"api:0123456789abcdef"}},
  {"rule_id":"H11","fingerprint":"ops-test|H11|a","confidence":0.8,"evidence":{"count":2}}
]'::jsonb, '{"edge_events":40}'::jsonb)->>'inserted')::integer),2,'a sweep records two new detections');
select is((select (public.crypto_record_detections('00000000-0000-4000-8000-000000009101', '[
  {"rule_id":"H1","fingerprint":"ops-test|H1|a","evidence":{"count":1}},
  {"rule_id":"H11","fingerprint":"ops-test|H11|a","evidence":{"count":2}}
]'::jsonb)->>'skipped')::integer),2,'the same fingerprints are not recorded twice');
select is((select (public.crypto_record_detections('00000000-0000-4000-8000-000000009101', '[
  {"rule_id":"H11","fingerprint":"ops-test|H11|a","evidence":{"count":5,"last_seen":"2026-11-18T12:00:00Z"}}
]'::jsonb)->>'updated')::integer),1,'a burst that grew updates its detection instead of adding one');
select is((select d->'evidence'->>'technique' from jsonb_array_elements(public.crypto_detections('00000000-0000-4000-8000-000000009101')->'items') d where d->>'fingerprint' = 'ops-test|H1|a'),'T1550.001','the rule''s ATT&CK technique is copied into the detection');
select lives_ok($$ select public.crypto_set_detection_rule('00000000-0000-4000-8000-000000009101','H12',false) $$,'an admin switches a rule off');
select is((select (public.crypto_record_detections('00000000-0000-4000-8000-000000009101', '[{"rule_id":"H12","fingerprint":"ops-test|H12|a","evidence":{}}]'::jsonb)->>'inserted')::integer),0,'a rule that is off raises nothing');
select throws_ok($$ select public.crypto_record_detections('00000000-0000-4000-8000-000000009101', '[{"rule_id":"H1","evidence":{}}]'::jsonb) $$,'22023',null,'a detection without a fingerprint is refused');
select throws_ok($$ select public.crypto_close_detections('00000000-0000-4000-8000-000000009101', array[1]::bigint[], 'ok') $$,'22023',null,'closing needs a reason of at least three characters');
select is((select (public.crypto_close_detections('00000000-0000-4000-8000-000000009101', array(select (d->>'id')::bigint from jsonb_array_elements(public.crypto_detections('00000000-0000-4000-8000-000000009101')->'items') d where d->>'fingerprint' like 'ops-test|%'), 'Raised by my own test suite')->>'closed')::integer),2,'an admin closes both detections with a note');
select is((select d->>'resolution' from jsonb_array_elements(public.crypto_detections('00000000-0000-4000-8000-000000009101','closed')->'items') d where d->>'fingerprint' = 'ops-test|H11|a'),'Raised by my own test suite','the note is kept with the closed detection');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000009002',true);
select throws_ok($$ select public.crypto_record_detections(null, '[]'::jsonb) $$,'42501','not authorized','a normal account cannot record detections');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000009001',true);

-- ---- correlation: the gateway's request id lands in the chain ----
select set_config('request.headers','{"x-crypto-request-id":"ops-test-request-1"}',true);
select public.crypto_log_event('00000000-0000-4000-8000-000000009101','client.ops_probe','{}'::jsonb,'operate');
select set_config('request.headers','',true);
select is((select e->>'request_id' from jsonb_array_elements(public.crypto_sweep_input('00000000-0000-4000-8000-000000009101', now() - interval '1 hour', now() + interval '1 hour')->'events') e where e->>'event_type' = 'client.ops_probe'),'ops-test-request-1','a chained event carries the gateway request id');
select is((select (public.crypto_verify_chain('00000000-0000-4000-8000-000000009101')->>'ok')::boolean),true,'the request id is part of the hashed payload, so the chain still verifies');

-- ---- signed audit batches ----
create temp table ops_pending as select public.crypto_audit_pending('00000000-0000-4000-8000-000000009101') as p;
select ok((select (p->>'count')::integer > 0 and p->>'head_hash' ~ '^[0-9a-f]{64}$' from ops_pending),'pending events are listed with the head hash');
select throws_ok($$ select public.crypto_record_batch('00000000-0000-4000-8000-000000009101', (p->>'from_event_id')::bigint + 1, (p->>'to_event_id')::bigint, (p->>'count')::integer - 1, repeat('a',64), p->>'head_hash', repeat('s',40), 'ops-audit-key', 'ES256', '{"kty":"EC","crv":"P-256","x":"x","y":"y"}'::jsonb) from ops_pending $$,'22023','the batch must start right after the last sealed batch','a batch that leaves a gap is refused');
select throws_ok($$ select public.crypto_record_batch('00000000-0000-4000-8000-000000009101', (p->>'from_event_id')::bigint, (p->>'to_event_id')::bigint, (p->>'count')::integer, repeat('a',64), repeat('b',64), repeat('s',40), 'ops-audit-key', 'ES256', '{"kty":"EC","crv":"P-256","x":"x","y":"y"}'::jsonb) from ops_pending $$,'22023','the batch head does not match the stored event','a batch whose head is not the stored event is refused');
select throws_ok($$ select public.crypto_record_batch('00000000-0000-4000-8000-000000009101', (p->>'from_event_id')::bigint, (p->>'to_event_id')::bigint, (p->>'count')::integer, repeat('a',64), p->>'head_hash', repeat('s',40), 'ops-audit-key', 'ES256', '{"kty":"EC","crv":"P-256","d":"secret","x":"x","y":"y"}'::jsonb) from ops_pending $$,'22023','malformed batch','a private key is never accepted as the batch key');
create temp table ops_batch as select (public.crypto_record_batch('00000000-0000-4000-8000-000000009101', (p->>'from_event_id')::bigint, (p->>'to_event_id')::bigint, (p->>'count')::integer, repeat('a',64), p->>'head_hash', repeat('s',40), 'ops-audit-key', 'ES256', '{"kty":"EC","crv":"P-256","x":"x","y":"y"}'::jsonb)->>'id')::uuid as id from ops_pending;
select ok((select id is not null from ops_batch),'a contiguous batch is sealed');
select is((select (public.crypto_audit_pending('00000000-0000-4000-8000-000000009101')->>'pending_total')::integer),1,'only the sealing event itself is left to seal');
select throws_ok($$ select public.crypto_record_batch('00000000-0000-4000-8000-000000009101', (p->>'from_event_id')::bigint, (p->>'to_event_id')::bigint, (p->>'count')::integer, repeat('a',64), p->>'head_hash', repeat('s',40), 'ops-audit-key', 'ES256', '{"kty":"EC","crv":"P-256","x":"x","y":"y"}'::jsonb) from ops_pending $$,'22023','the batch must start right after the last sealed batch','a batch overlapping a sealed one is refused');
select is((select jsonb_array_length(public.crypto_audit_batch('00000000-0000-4000-8000-000000009101', (select id from ops_batch))->'hashes')),(select (p->>'count')::integer from ops_pending),'the batch returns the hashes stored now for its range');
select ok((select (public.crypto_mark_batch('00000000-0000-4000-8000-000000009101', (select id from ops_batch), false, '{"root":false}'::jsonb)->>'detection_id') is not null),'a failed batch check raises an H6 detection');
select lives_ok($$ select public.crypto_mark_batch('00000000-0000-4000-8000-000000009101', (select id from ops_batch), true) $$,'a passed check is recorded');
select is((select (public.crypto_overview('00000000-0000-4000-8000-000000009101')->'audit'->>'batches')::integer >= 1),true,'the overview counts sealed batches');

-- ---- keys, sessions, evidence ----
select is((select jsonb_array_length(public.crypto_register_keys('00000000-0000-4000-8000-000000009101', '[
  {"kid":"ops-k1","alg":"ES256","state":"active","origin":"env","public_jwk":{"kty":"EC","crv":"P-256","x":"a","y":"b"}},
  {"kid":"ops-k2","alg":"EdDSA","state":"verify","origin":"rotated","public_jwk":{"kty":"OKP","crv":"Ed25519","x":"c"}}
]'::jsonb)->'changed')),2,'two keys are registered');
select is((select jsonb_array_length(public.crypto_register_keys('00000000-0000-4000-8000-000000009101', '[
  {"kid":"ops-k1","alg":"ES256","state":"active","origin":"env","public_jwk":{"kty":"EC","crv":"P-256","x":"a","y":"b"}}
]'::jsonb)->'changed')),0,'an unchanged key is not written again');
select throws_ok($$ select public.crypto_register_keys('00000000-0000-4000-8000-000000009101', '[{"kid":"ops-k3","alg":"ES256","state":"active","public_jwk":{"kty":"EC","d":"secret"}}]'::jsonb) $$,'22023','malformed key','a private key is never registered');
select is((select (public.crypto_revoke_other_sessions('00000000-0000-4000-8000-000000009101')->>'revoked')::integer),2,'every other session of the admin ends');
select throws_ok($$ select public.crypto_overview('00000000-0000-4000-8000-000000009102') $$,'42501','session expired','an ended session can no longer read');
select ok((select (public.crypto_record_evidence('00000000-0000-4000-8000-000000009101','bundle','Evidence bundle','bundle:ops-test.zip',repeat('c',64),'{"files":3}'::jsonb)->>'event_id') is not null),'a bundle checksum is recorded in the chain');
select throws_ok($$ select public.crypto_record_evidence('00000000-0000-4000-8000-000000009101','bundle','Bad','bundle:bad.zip','not-a-hash') $$,'22023','malformed evidence record','a checksum must be a SHA-256 hex digest');
-- 0131 can only be applied with a v3 key installed, so in dual mode the overview says "dual" (0130).
select is((select public.crypto_overview('00000000-0000-4000-8000-000000009101')->>'attestation'),'dual','in dual mode with a v3 key installed, the overview says dual');

-- ---- a changed event raises H6 in the next sweep ----
reset role;
alter table public.crypto_security_events disable trigger crypto_events_append_only;
update public.crypto_security_events set reason = 'tampered' where id = (select (p->>'from_event_id')::bigint from ops_pending);
alter table public.crypto_security_events enable trigger crypto_events_append_only;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000009001',true);
select ok((select r->'rules' ? 'H6' and not (r->'chain'->>'ok')::boolean from (select public.crypto_record_detections('00000000-0000-4000-8000-000000009101','[]'::jsonb) as r) x),'the sweep finds the changed event and raises H6');
reset role;

-- ---- gateway attestation ----
select is((public.crypto_set_gateway_secret('ops-test-gateway-secret-0123456789abcdef')->>'enforced')::boolean,true,'the owner turns attestation on');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000009001',true);
select throws_ok($$ select public.crypto_overview('00000000-0000-4000-8000-000000009101') $$,'42501','not authorized: gateway attestation missing','a direct call with a valid session is refused');
reset role;
select set_config('request.path','/rpc/crypto_overview',true);
select set_config('request.headers', json_build_object('x-crypto-gateway', 'v1.' || extract(epoch from now())::bigint || '.' || encode(extensions.hmac('v1.' || extract(epoch from now())::bigint || '.00000000-0000-4000-8000-000000009001.crypto_overview', 'ops-test-gateway-secret-0123456789abcdef', 'sha256'), 'hex'))::text, true);
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000009001',true);
select is((select public.crypto_overview('00000000-0000-4000-8000-000000009101')->>'attestation'),'enforced','a call with a fresh attestation for this function passes');
select set_config('request.path','/rpc/crypto_audit',true);
select throws_ok($$ select public.crypto_audit('00000000-0000-4000-8000-000000009101') $$,'42501','not authorized: gateway attestation missing','an attestation for another function is refused');
reset role;
select set_config('request.path','/rpc/crypto_overview',true);
select set_config('request.headers', json_build_object('x-crypto-gateway', 'v1.' || (extract(epoch from now())::bigint - 120) || '.' || encode(extensions.hmac('v1.' || (extract(epoch from now())::bigint - 120) || '.00000000-0000-4000-8000-000000009001.crypto_overview', 'ops-test-gateway-secret-0123456789abcdef', 'sha256'), 'hex'))::text, true);
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000009001',true);
select throws_ok($$ select public.crypto_overview('00000000-0000-4000-8000-000000009101') $$,'42501','not authorized: gateway attestation missing','an attestation older than a minute is refused');
reset role;

select is((select count(*) from public.crypto_requirements where id ~ '^(SR-(0[1-9]|1[0-2])|CR-0[4-8])$'),17::bigint,'the brief''s SR-01..12 and the product controls CR-04..08 (signed batches, no bypass, detection, app admin) are seeded');

select * from finish();
rollback;
