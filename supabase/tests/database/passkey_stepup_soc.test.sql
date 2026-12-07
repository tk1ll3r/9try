-- Disposable local database only; all fixtures roll back.
-- Tests 0135_passkey_stepup_soc_sessions.sql (P1e):
--   * bootstrap window control (crypto_open_passkey_bootstrap / crypto_set_passkey_required)
--   * passkey enrollment closed outside bootstrap without aal2 session; rejects private JWK ("d")
--   * 8-hour SOC session with 30-minute idle timeout bound to DPoP jkt
--   * idle timeout blocks assert_crypto_admin / assert_gateway_admin; crypto_touch_session refreshes it
--   * passkey signCount monotonicity rejects rollback (cloned authenticator)
--   * two-person approval requires fresh passkey confirmation (<= 5 min) when passkeys are enrolled
--   * cannot revoke last passkey while passkey_required = true
begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

update private.crypto_settings set attestation_mode = 'dual' where singleton;

create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000e5' || lpad(p, 3, '0'))::uuid $$;

insert into auth.users(id, instance_id, aud, role, email, created_at) values
  (pg_temp.u('1'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin1-e5@example.invalid', now() - interval '60 days'),
  (pg_temp.u('2'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin2-e5@example.invalid', now() - interval '60 days');

update public.profiles set display_name = 'Admin1 E5', username = 'admin1_e5' where id = pg_temp.u('1');
update public.profiles set display_name = 'Admin2 E5', username = 'admin2_e5' where id = pg_temp.u('2');

insert into public.admin_roles(user_id, role, scope, granted_at) values
  (pg_temp.u('1'), 'crypto_admin', '*', now() - interval '30 days'),
  (pg_temp.u('2'), 'crypto_admin', '*', now() - interval '30 days');

-- ---- 1. Registration blocked outside bootstrap without an aal2 session ------------------------------------
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
select throws_ok(
  $$ select public.crypto_register_passkey('cred-e5-0000000000000001', '{"kty":"EC","crv":"P-256","x":"x","y":"y"}'::jsonb, 'ES256', array['internal'], 'Laptop', null) $$,
  '42501', 'passkey_bootstrap_closed',
  'passkey enrollment is refused when bootstrap window is closed and caller has no aal2 session'
);
reset role;

-- Owner opens a 30-minute bootstrap window.
select is((public.crypto_open_passkey_bootstrap(30)->>'open')::boolean, true, 'owner opens 30-minute passkey bootstrap window');

set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
select throws_ok(
  $$ select public.crypto_register_passkey('cred-e5-bad-private-0001', '{"kty":"EC","crv":"P-256","d":"secret","x":"x","y":"y"}'::jsonb, 'ES256', array['internal'], 'Bad', null) $$,
  '22023', 'malformed passkey public key',
  'private JWK material ("d") is rejected during passkey enrollment'
);

create temp table pk1 as
select (public.crypto_register_passkey('cred-e5-0000000000000001', '{"kty":"EC","crv":"P-256","x":"x","y":"y"}'::jsonb, 'ES256', array['internal'], 'YubiKey 5', null)->>'id')::uuid as id;
grant select on pk1 to authenticated;
select ok((select id is not null from pk1), 'admin registers first passkey during bootstrap window');
select is(jsonb_array_length(public.crypto_list_passkeys()->'items'), 1, 'crypto_list_passkeys returns the enrolled passkey');

-- ---- 2. Sign count monotonicity ---------------------------------------------------------------------------
select is((public.crypto_use_passkey('cred-e5-0000000000000001', 1)->>'sign_count')::bigint, 1::bigint, 'first assertion advances sign_count to 1');
select is((public.crypto_use_passkey('cred-e5-0000000000000001', 2)->>'sign_count')::bigint, 2::bigint, 'subsequent assertion advances sign_count to 2');
select throws_ok(
  $$ select public.crypto_use_passkey('cred-e5-0000000000000001', 2) $$,
  '42501', 'passkey_sign_count_rollback',
  'reused or rolled-back sign_count is refused'
);

-- ---- 3. 8-hour SOC session bound to DPoP jkt + 30-minute idle timeout ------------------------------------
select is(
  (public.crypto_open_soc_session(pg_temp.u('11'), 'jkt-browser-A-00000000000001', (select id from pk1), '0123456789abcdef', 'fedcba9876543210', 13335, 'VN')->>'acr'),
  'aal2-passkey',
  'crypto_open_soc_session creates an aal2-passkey session'
);
select is(
  (public.crypto_find_soc_session('jkt-browser-A-00000000000001')->'session'->>'id')::uuid,
  pg_temp.u('11'),
  'crypto_find_soc_session finds the active SOC session for matching DPoP jkt'
);
select is(
  (public.crypto_find_soc_session('jkt-attacker-B-0000000000002')->'session'),
  'null'::jsonb,
  'crypto_find_soc_session returns null for a different DPoP jkt (stolen token protection)'
);
select lives_ok($$ select public.crypto_overview(pg_temp.u('11')) $$, 'active aal2-passkey session accesses crypto_overview');
reset role;

-- Close bootstrap window: adding a second passkey still works with the active aal2 session.
select is((public.crypto_open_passkey_bootstrap(0)->>'open')::boolean, false, 'owner closes bootstrap window');
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
create temp table pk2 as
select (public.crypto_register_passkey('cred-e5-0000000000000002', '{"kty":"OKP","crv":"Ed25519","x":"abcd"}'::jsonb, 'EdDSA', array['usb'], 'Backup Key', pg_temp.u('11'))->>'id')::uuid as id;
grant select on pk2 to authenticated;
select ok((select id is not null from pk2), 'admin can enroll a backup passkey from an active aal2 session after bootstrap closes');
reset role;

-- Force idle_expires_at into the past -> session immediately expires even though expires_at is ~8h away.
update public.crypto_admin_sessions set idle_expires_at = now() - interval '1 minute' where id = pg_temp.u('11');
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
select throws_ok($$ select public.crypto_overview(pg_temp.u('11')) $$, '42501', 'session expired', 'idle-expired SOC session is refused by assert_crypto_admin');
select is((public.crypto_find_soc_session('jkt-browser-A-00000000000001')->'session'), 'null'::jsonb, 'idle-expired session is not returned by crypto_find_soc_session');
reset role;

-- Restore idle window & test crypto_touch_session extends idle_expires_at.
update public.crypto_admin_sessions set idle_expires_at = now() + interval '5 minutes' where id = pg_temp.u('11');
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
select public.crypto_touch_session(pg_temp.u('11'));
reset role;
select ok(
  (select idle_expires_at > now() + interval '25 minutes' from public.crypto_admin_sessions where id = pg_temp.u('11')),
  'crypto_touch_session extends idle_expires_at toward 30 minutes'
);

-- ---- 4. Fresh passkey confirmation (<= 5 min) on two-person approvals ------------------------------------
-- Admin 2 requests disabling H6; Admin 1 tries to approve with stale stepup_at (> 5 min ago).
insert into public.crypto_admin_sessions(id, user_id, jkt, expires_at) values
  (pg_temp.u('22'), pg_temp.u('2'), 'jkt-admin2-000000000000000001', now() + interval '1 hour');
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('2')::text, true);
create temp table appr1 as
select (public.crypto_request_approval(pg_temp.u('22'), 'rule_disable', 'H6', 'maintenance window test')->>'id')::uuid as id;
grant select on appr1 to authenticated;
reset role;

update public.crypto_admin_sessions set stepup_at = now() - interval '10 minutes' where id = pg_temp.u('11');
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
select throws_ok(
  $$ select public.crypto_decide_approval(pg_temp.u('11'), (select id from appr1), 'approve', 'verified change') $$,
  '42501', 'stepup_fresh_required',
  'approving with stale stepup_at (> 5 min) is refused with stepup_fresh_required'
);
select ok(
  (public.crypto_reauth_soc_session(pg_temp.u('11'), (select id from pk1))->>'stepup_at') is not null,
  'crypto_reauth_soc_session refreshes stepup_at on the active session'
);
select is(
  (public.crypto_decide_approval(pg_temp.u('11'), (select id from appr1), 'approve', 'verified after fresh passkey')->>'status'),
  'approved',
  'approving succeeds immediately after fresh passkey reauth'
);
reset role;

-- ---- 5. Enforcement & last-passkey revocation guard -------------------------------------------------------
select is((public.crypto_set_passkey_required(true)->>'passkey_required')::boolean, true, 'owner enables passkey_required policy');
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
select is((public.crypto_revoke_passkey(pg_temp.u('11'), (select id from pk2))->>'revoked')::boolean, true, 'admin can revoke backup passkey while another remains');
select throws_ok(
  $$ select public.crypto_revoke_passkey(pg_temp.u('11'), (select id from pk1)) $$,
  '22023', 'cannot revoke your last passkey while passkeys are required',
  'revoking the last passkey is refused while passkey_required = true'
);
reset role;

select is((private.crypto_chain_status()->>'ok')::boolean, true, 'hash chain remains intact after all passkey and SOC session events');

select * from finish();
rollback;
