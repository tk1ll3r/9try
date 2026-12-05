-- Disposable local database only; all fixtures roll back.
-- Tests 0133_crypto_alg_policy_keystore.sql: one algorithm policy, used where the database checks keys.
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);
update private.crypto_settings set attestation_mode = 'dual', gateway_secret = null where singleton;

select ok(private.crypto_alg_allowed('token', 'ES256') and private.crypto_alg_allowed('token', 'EdDSA'), 'tokens may be ES256 or EdDSA');
select ok(not private.crypto_alg_allowed('token', 'RS256') and not private.crypto_alg_allowed('token', 'HS256'), 'RS256 and HS256 are not in the policy');
select ok(not private.crypto_alg_allowed('action', 'EdDSA'), 'SOAR actions are ES256 only');

insert into auth.users(id, email) values ('00000000-0000-4000-8000-0000000e1001', 'alg-admin@alg.invalid');
insert into public.admin_roles(user_id, role, scope) values ('00000000-0000-4000-8000-0000000e1001', 'crypto_admin', '*')
on conflict (user_id, role, scope) do update set revoked_at = null;
insert into public.crypto_admin_sessions(id, user_id, jkt, expires_at)
values ('00000000-0000-4000-8000-0000000e1101', '00000000-0000-4000-8000-0000000e1001', 'jkt-alg-test-thumbprint-01', now() + interval '1 hour');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000e1001', true);
select throws_ok(
  $$ select public.crypto_register_keys('00000000-0000-4000-8000-0000000e1101', '[{"kid":"k-rs","alg":"RS256","purpose":"token","state":"active","public_jwk":{"kty":"RSA","n":"x","e":"AQAB"}}]'::jsonb) $$,
  '22023', 'malformed key', 'the key registry refuses an algorithm outside the policy');
select lives_ok(
  $$ select public.crypto_register_keys('00000000-0000-4000-8000-0000000e1101', '[{"kid":"k-ed","alg":"EdDSA","purpose":"audit","state":"active","public_jwk":{"kty":"OKP","crv":"Ed25519","x":"AAAA"}}]'::jsonb) $$,
  'and takes an audit key the policy allows');
select lives_ok(
  $$ select public.crypto_log_event('00000000-0000-4000-8000-0000000e1101', 'key_revoked', '{"kid":"gw-es256-1","reason":"exposure"}'::jsonb, 'operate') $$,
  'an emergency revocation is logged under the gateway''s own event name');
reset role;

select * from finish();
rollback;
