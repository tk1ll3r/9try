-- Disposable local database only; all fixtures roll back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(40);
-- These calls stand for the gateway: dual mode inside this rolled-back transaction (0131 makes v3 the default;
-- the signed door itself is tested in gateway_attestation_v3.test.sql).
update private.crypto_settings set attestation_mode = 'dual' where singleton;

insert into auth.users(id, instance_id, aud, role, email)
values
 ('00000000-0000-4000-8000-000000006001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','crypto-admin@example.invalid'),
 ('00000000-0000-4000-8000-000000006002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','crypto-user@example.invalid');

update public.profiles set username='crypto_admin_test' where id='00000000-0000-4000-8000-000000006001';
update public.profiles set username='crypto_user_test' where id='00000000-0000-4000-8000-000000006002';

insert into public.admin_roles(user_id, role, scope)
values ('00000000-0000-4000-8000-000000006001', 'crypto_admin', '*');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000006001',true);
select is((select count(*) from public.my_admin_roles()),1::bigint,'the admin sees the active role');
select is((select count(*) from public.my_features() as f where f = 'crypto_admin'),1::bigint,'the admin feature gate is on');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000006002',true);
select is((select count(*) from public.my_admin_roles()),0::bigint,'a normal account has no admin role');
select is((select count(*) from public.my_features() as f where f = 'crypto_admin'),0::bigint,'a normal account has no admin feature gate');
reset role;

select is(has_function_privilege('anon','public.crypto_overview(uuid)','EXECUTE'),false,'anonymous callers cannot call the dashboard RPC');
select is(has_function_privilege('authenticated','public.crypto_overview(uuid)','EXECUTE'),true,'signed-in users can reach the RPC, which still checks the role');
select is(has_table_privilege('authenticated','public.crypto_security_events','SELECT'),false,'signed-in users cannot read the security log directly');
select is(has_table_privilege('authenticated','public.crypto_requirements','SELECT'),false,'signed-in users cannot read evaluation tables directly');
select is(to_regprocedure('public.crypto_ingest_events(jsonb)') is null,true,'the uncalled ingest function is gone (0132)');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000006001',true);
select lives_ok($$ select public.crypto_register_session('00000000-0000-4000-8000-000000006101','abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-', now() + interval '5 minutes') $$,'an admin can register a short DPoP session');
select is((select count(*) from public.crypto_list_sessions('00000000-0000-4000-8000-000000006101') where id='00000000-0000-4000-8000-000000006101'),1::bigint,'the session row exists');
select lives_ok($$ select public.crypto_register_session('00000000-0000-4000-8000-000000006102','abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-', now() + interval '5 minutes') $$,'an admin can register a second short DPoP session');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000006002',true);
select throws_ok($$ select public.crypto_overview('00000000-0000-4000-8000-000000006101') $$,'42501','not authorized','a normal account is denied by the database, not only by the UI');
select throws_ok($$ select public.crypto_register_session('00000000-0000-4000-8000-000000006102','abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-', now() + interval '5 minutes') $$,'42501','not authorized','a normal account cannot mint an admin session');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000006001',true);
select lives_ok($$ select public.crypto_overview('00000000-0000-4000-8000-000000006101') $$,'the admin reads the overview');
select lives_ok($$ select public.crypto_telemetry('00000000-0000-4000-8000-000000006101') $$,'the admin reads telemetry with default bounds');
select lives_ok($$ select public.crypto_access('00000000-0000-4000-8000-000000006101') $$,'the admin reads access state');
select lives_ok($$ select public.crypto_detections('00000000-0000-4000-8000-000000006101') $$,'the admin reads detections with default bounds');
select is((select jsonb_array_length(public.crypto_detections('00000000-0000-4000-8000-000000006101')->'rules')),14,'the detection rule catalogue is visible');
select lives_ok($$ select public.crypto_lab('00000000-0000-4000-8000-000000006101') $$,'the admin reads lab results');
select lives_ok($$ select public.crypto_benchmarks('00000000-0000-4000-8000-000000006101') $$,'the admin reads benchmarks');
select lives_ok($$ select public.crypto_traceability('00000000-0000-4000-8000-000000006101') $$,'the admin reads traceability');
select is((select (public.crypto_traceability('00000000-0000-4000-8000-000000006101')->'coverage'->>'total')::integer),32,'all seeded requirements are visible');
select lives_ok($$ select public.crypto_audit('00000000-0000-4000-8000-000000006101') $$,'the admin reads the audit view');
select lives_ok($$ select public.crypto_evidence('00000000-0000-4000-8000-000000006101') $$,'the admin reads evidence');
select lives_ok($$ select public.crypto_log_event('00000000-0000-4000-8000-000000006101','client.export_checked', '{"format":"csv"}'::jsonb) $$,'the admin can record an audited action (client.* from the console)');
select is((select (public.crypto_verify_chain('00000000-0000-4000-8000-000000006101')->>'ok')::boolean),true,'the append-only chain verifies');

reset role;
insert into public.crypto_detections(id, event_id, rule_id, title, severity, confidence)
values (6001, null, 'H1', 'Test detection', 'high', 0.9);
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000006001',true);
select lives_ok($$ select public.crypto_ack_detection('00000000-0000-4000-8000-000000006101', 6001) $$,'the admin acknowledges a detection');
select is((select (public.crypto_detections('00000000-0000-4000-8000-000000006101')->'items'->0->>'status')),'acknowledged','the detection is acknowledged');

reset role;
select ok(exists(select 1 from private.append_crypto_event('{"source":"edge","event_type":"probe","decision":"allow","route":"/crypto/api/overview","status":200}'::jsonb)),'an edge event is appended to the chain');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000006001',true);
select is((select (public.crypto_verify_chain('00000000-0000-4000-8000-000000006101')->>'ok')::boolean),true,'the append-only chain still verifies after ingest');

select throws_ok(
  $$ update public.crypto_security_events set reason = 'tampered' where id = (select max(id) from public.crypto_security_events) $$,
  '42501', 'the security log is append-only',
  'the append-only trigger blocks direct edits to the security log'
);
alter table public.crypto_security_events disable trigger crypto_events_append_only;
update public.crypto_security_events set reason = 'tampered' where id = (select max(id) from public.crypto_security_events);
alter table public.crypto_security_events enable trigger crypto_events_append_only;
select is((select (public.crypto_verify_chain('00000000-0000-4000-8000-000000006101')->>'ok')::boolean),false,'the chain verifier detects a changed event');

select lives_ok($$ select public.crypto_revoke_session('00000000-0000-4000-8000-000000006102','00000000-0000-4000-8000-000000006101') $$,'the admin revokes a second session');
select throws_ok($$ select public.crypto_revoke_session('00000000-0000-4000-8000-000000006101','00000000-0000-4000-8000-000000006102') $$,'42501','session expired','a revoked actor session cannot revoke another session');
select lives_ok($$ select public.crypto_revoke_session('00000000-0000-4000-8000-000000006101','00000000-0000-4000-8000-000000006101') $$,'the admin revokes the current session');
select throws_ok($$ select public.crypto_overview('00000000-0000-4000-8000-000000006101') $$,'42501','session expired','the old session cannot read the dashboard');
select throws_ok($$ select public.crypto_register_session('00000000-0000-4000-8000-000000006101','abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-', now() + interval '5 minutes') $$,'42501','session revoked','a revoked session cannot be re-registered');
reset role;

update public.admin_roles set revoked_at = now() where user_id='00000000-0000-4000-8000-000000006001' and role='crypto_admin';
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000006001',true);
select is((select count(*) from public.my_admin_roles()),0::bigint,'revoking the role removes it immediately');
select throws_ok($$ select public.crypto_overview(null) $$,'42501','not authorized','revoking the role denies every dashboard RPC');
reset role;

select * from finish();
rollback;
