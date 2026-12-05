-- Disposable local database only; all fixtures roll back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);
-- These calls stand for the gateway: dual mode inside this rolled-back transaction (0131 makes v3 the default;
-- the signed door itself is tested in gateway_attestation_v3.test.sql).
update private.crypto_settings set attestation_mode = 'dual' where singleton;

insert into auth.users(id, instance_id, aud, role, email)
values
 ('00000000-0000-4000-8000-000000008701','00000000-0000-0000-0000-000000000000','authenticated','authenticated','runs-admin@example.invalid'),
 ('00000000-0000-4000-8000-000000008702','00000000-0000-0000-0000-000000000000','authenticated','authenticated','runs-user@example.invalid');
insert into public.admin_roles(user_id, role, scope) values ('00000000-0000-4000-8000-000000008701', 'crypto_admin', '*');

select is((select count(*) from public.crypto_requirements where id ~ '^(SR-(0[1-9]|1[0-2])|CR-0[4-8])$'),17::bigint,'the requirements of the brief (SR-01..12) and the product controls CR-04..08 are seeded (renamed by 0132)');
select is(has_function_privilege('authenticated','public.crypto_import_run(jsonb)','EXECUTE'),false,'a signed-in user cannot import a lab run');
select is(has_function_privilege('service_role','public.crypto_import_run(jsonb)','EXECUTE'),true,'a lab script may import a run');
select is(has_function_privilege('anon','public.crypto_record_run(uuid, jsonb)','EXECUTE'),false,'anonymous callers cannot record a run');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000008701',true);
select public.crypto_register_session('00000000-0000-4000-8000-000000008711','abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-', now() + interval '5 minutes');

select lives_ok($$ select public.crypto_record_run('00000000-0000-4000-8000-000000008711', '{
  "id": "00000000-0000-4000-8000-000000008721",
  "experiment": "security-suite",
  "title": "Request variants",
  "environment": "browser",
  "metadata": {"profile": "p1", "seed": 7},
  "samples": [{"variant": "replay", "status": 401, "ms": 12}, {"variant": "valid", "status": 200, "ms": 9}],
  "checks": [
    {"test_id": "dpop.replay", "requirement_id": "T9-SR-04", "status": "pass", "expected": "401 dpop_replayed", "observed": "401 dpop_replayed"},
    {"test_id": "dpop.wrong_key", "requirement_id": "T9-SR-04", "status": "pass", "expected": "401", "observed": "401"},
    {"test_id": "token.alg", "requirement_id": "T9-SR-02", "status": "fail", "expected": "401", "observed": "200"},
    {"test_id": "unknown.requirement", "requirement_id": "NOPE-1", "status": "pass", "expected": "x", "observed": "x"}
  ],
  "benchmarks": [{"algorithm": "ES256", "operation": "verify", "iterations": 200, "p50_ms": 0.11, "p95_ms": 0.2, "p99_ms": 0.31, "mean_ms": 0.12, "ops_per_sec": 8300}]
}'::jsonb) $$,'an admin records a run');

reset role;
select is((select status from public.crypto_requirements where id = 'SR-04'),'pass','a requirement whose checks all passed is marked pass, its old id T9-SR-04 resolved through the aliases');
select is((select status from public.crypto_requirements where id = 'SR-02'),'fail','a requirement with a failed check is marked fail');
select is((select status from public.crypto_requirements where id = 'SR-01'),'pending','a requirement the run did not test is untouched');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000008701',true);
select is((select (public.crypto_run('00000000-0000-4000-8000-000000008711','00000000-0000-4000-8000-000000008721')->>'passed')::integer),3,'the run counts its passed checks');
select is((select jsonb_array_length(public.crypto_run('00000000-0000-4000-8000-000000008711','00000000-0000-4000-8000-000000008721')->'samples')),2,'the raw samples come back as recorded');
select is((select public.crypto_run('00000000-0000-4000-8000-000000008711','00000000-0000-4000-8000-000000008721')->'checks'->3->>'requirement_id'),null,'a check naming an unknown requirement is kept without the link');
select is((select public.crypto_run('00000000-0000-4000-8000-000000008711','00000000-0000-4000-8000-000000008721')->'benchmarks'->0->>'algorithm'),'ES256','the benchmark row belongs to the run');
select is((select (public.crypto_runs('00000000-0000-4000-8000-000000008711')->'items'->0->>'sample_count')::integer),2,'the list reports the sample count');
select is((select public.crypto_runs('00000000-0000-4000-8000-000000008711')->'items'->0->'samples'),null,'the list leaves the raw samples out');

select throws_ok($$ select public.crypto_record_run('00000000-0000-4000-8000-000000008711', '{"experiment": "bad name!"}'::jsonb) $$,'22023','run experiment is invalid','a run needs a plain experiment name');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000008702',true);
select throws_ok($$ select public.crypto_record_run('00000000-0000-4000-8000-000000008711', '{"experiment": "E1"}'::jsonb) $$,'42501','not authorized','a normal account cannot record a run');
select throws_ok($$ select public.crypto_run('00000000-0000-4000-8000-000000008711','00000000-0000-4000-8000-000000008721') $$,'42501','not authorized','a normal account cannot read a run');
reset role;

select * from finish();
rollback;
