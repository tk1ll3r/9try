-- Disposable local database only; all fixtures roll back.
-- Tests 0127_app_admin_gateway_protection.sql:
--   * v2 session-bound HMAC attestation in assert_app_admin() + unified guards on admin_health, admin_list_reports, admin_start_challenge
--   * closure of p_session_id IS NULL bypass in assert_crypto_admin() (A-02)
--   * live auth.sessions enforcement across both /admin and /crypto (closes S4b)
--   * strict plane isolation (app_admin vs crypto_admin) with shared session lifecycle
--   * immediate crypto_admin_sessions revocation on feature.revoke('app_admin') and account.sign_out (A-04)
--   * audit hash-chain protection preventing hard deletion of historical audit actors (A-06)
--   * full hash-chained audit coverage with session_id + request_id for /admin writes & admin_member PII reads (A-03)
begin;
create extension if not exists pgtap with schema extensions;
select plan(50);
-- These calls stand for the gateway: dual mode inside this rolled-back transaction (0131 makes v3 the default;
-- the signed door itself is tested in gateway_attestation_v3.test.sql).
update private.crypto_settings set attestation_mode = 'dual' where singleton;

create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-000000007' || lpad(p, 3, '0'))::uuid
$$;
create function pg_temp.s(p text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-00000000b' || lpad(p, 3, '0'))::uuid
$$;
create function pg_temp.v2_header(p_secret text, p_user uuid, p_fn text, p_sid uuid, p_offset bigint default 0) returns text language sql as $$
  select json_build_object(
    'x-crypto-gateway',
    'v2.' || (extract(epoch from now())::bigint + p_offset) || '.' || p_sid::text || '.' ||
      encode(extensions.hmac(
        'v2.' || (extract(epoch from now())::bigint + p_offset) || '.' || p_user::text || '.' || p_fn || '.' || p_sid::text,
        p_secret, 'sha256'), 'hex'),
    'x-crypto-request-id', 'gw-test-req-001'
  )::text
$$;
create function pg_temp.v1_header(p_secret text, p_user uuid, p_fn text) returns text language sql as $$
  select json_build_object(
    'x-crypto-gateway',
    'v1.' || extract(epoch from now())::bigint || '.' ||
      encode(extensions.hmac(
        'v1.' || extract(epoch from now())::bigint || '.' || p_user::text || '.' || p_fn,
        p_secret, 'sha256'), 'hex')
  )::text
$$;

-- Provision 5 accounts:
--   1: app_admin ONLY
--   2: crypto_admin ONLY
--   3: super admin (both app_admin + crypto_admin)
--   4: normal victim user
--   5: second app_admin (for revocation & audit-history delete guard tests)
insert into auth.users(id, instance_id, aud, role, email)
values
  (pg_temp.u('1'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'app-only@gw.invalid'),
  (pg_temp.u('2'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'crypto-only@gw.invalid'),
  (pg_temp.u('3'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'super-gw@gw.invalid'),
  (pg_temp.u('4'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'victim-gw@gw.invalid'),
  (pg_temp.u('5'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'app-two@gw.invalid');

update public.profiles set display_name = 'App Only', username = 'app_only_gw' where id = pg_temp.u('1');
update public.profiles set display_name = 'Crypto Only', username = 'crypto_only_gw' where id = pg_temp.u('2');
update public.profiles set display_name = 'Super GW', username = 'super_gw' where id = pg_temp.u('3');
update public.profiles set display_name = 'Victim GW', username = 'victim_gw' where id = pg_temp.u('4');
update public.profiles set display_name = 'App Two', username = 'app_two_gw' where id = pg_temp.u('5');

select private.grant_feature(pg_temp.u('1'), 'app_admin');
select private.grant_feature(pg_temp.u('3'), 'app_admin');
select private.grant_feature(pg_temp.u('5'), 'app_admin');
insert into public.admin_roles(user_id, role, scope)
values
  (pg_temp.u('2'), 'crypto_admin', '*'),
  (pg_temp.u('3'), 'crypto_admin', '*')
on conflict (user_id, role, scope) do update set revoked_at = null;

insert into auth.sessions(id, user_id)
values
  ('00000000-0000-4000-8000-00000000a001', pg_temp.u('1')),
  ('00000000-0000-4000-8000-00000000a002', pg_temp.u('2'));

-- ---- 1. Closure of p_session_id IS NULL bypass in assert_crypto_admin (A-02) ----
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('2')::text, true);
select throws_ok(
  $$ select public.crypto_overview(null) $$,
  '42501', 'session expired',
  'A-02: active crypto_admin cannot bypass session check with p_session_id = null'
);

-- ---- 2. my_gateway_roles & strict plane isolation ----
select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
select is(
  (select array_agg(role order by role) from public.my_gateway_roles()),
  array['app_admin']::text[],
  'app_admin-only account sees app_admin in my_gateway_roles'
);
select set_config('request.jwt.claim.sub', pg_temp.u('3')::text, true);
select is(
  (select array_agg(role order by role) from public.my_gateway_roles()),
  array['app_admin', 'crypto_admin']::text[],
  'super admin sees both app_admin and crypto_admin in my_gateway_roles'
);
select set_config('request.jwt.claim.sub', pg_temp.u('4')::text, true);
select is(
  (select count(*) from public.my_gateway_roles()),
  0::bigint,
  'normal user has no gateway roles'
);

select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
select lives_ok(
  $$ select public.crypto_register_session(pg_temp.s('1'), 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-', now() + interval '5 minutes') $$,
  'app_admin-only user registers a gateway session'
);
select lives_ok(
  $$ select public.crypto_touch_session(pg_temp.s('1')) $$,
  'app_admin-only user touches their own gateway session'
);
select lives_ok(
  $$ select public.crypto_log_event(pg_temp.s('1'), 'token_issued', '{"roles":["app_admin"]}'::jsonb, 'read') $$,
  'app_admin-only user can log token_issued during mint'
);
select throws_ok(
  $$ select public.crypto_overview(pg_temp.s('1')) $$,
  '42501', 'not authorized',
  'plane isolation: app_admin-only user cannot call crypto_overview'
);
select throws_ok(
  $$ select public.crypto_log_event(pg_temp.s('1'), 'forged_event', '{}'::jsonb, 'operate') $$,
  '42501', 'not authorized',
  'plane isolation: app_admin-only user cannot write arbitrary SOC events'
);

select set_config('request.jwt.claim.sub', pg_temp.u('2')::text, true);
select throws_ok(
  $$ select public.admin_health() $$,
  'P0001', 'not allowed',
  'plane isolation: crypto_admin-only user cannot call admin_health'
);
select lives_ok(
  $$ select public.crypto_register_session(pg_temp.s('2'), 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-', now() + interval '5 minutes') $$,
  'crypto_admin-only user registers a gateway session'
);

select set_config('request.jwt.claim.sub', pg_temp.u('4')::text, true);
select throws_ok(
  $$ select public.crypto_register_session(pg_temp.s('4'), 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-', now() + interval '5 minutes') $$,
  '42501', 'not authorized',
  'normal user cannot register a gateway session'
);

-- ---- 3. Live auth.sessions enforcement (closes S4b revoked JWT reuse) ----
select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('1'), 'session_id', '00000000-0000-4000-8000-00000000a001')::text, true);
select lives_ok(
  $$ select public.admin_health() $$,
  'S4b: app_admin with live auth.sessions row passes admin_health'
);
reset role;
delete from auth.sessions where id = '00000000-0000-4000-8000-00000000a001';
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('1'), 'session_id', '00000000-0000-4000-8000-00000000a001')::text, true);
select throws_ok(
  $$ select public.admin_health() $$,
  '42501', 'session expired',
  'S4b: deleting auth.sessions immediately invalidates old JWT on admin_health'
);
select throws_ok(
  $$ select public.crypto_register_session(pg_temp.s('11'), 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-', now() + interval '5 minutes') $$,
  '42501', 'session expired',
  'S4b: deleting auth.sessions immediately blocks minting a new gateway session with old JWT'
);

reset role;
delete from auth.sessions where id = '00000000-0000-4000-8000-00000000a002';
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('2')::text, true);
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('2'), 'session_id', '00000000-0000-4000-8000-00000000a002')::text, true);
select throws_ok(
  $$ select public.crypto_overview(pg_temp.s('2')) $$,
  '42501', 'session expired',
  'S4b: deleting auth.sessions immediately invalidates old JWT on crypto_overview'
);
select set_config('request.jwt.claims', '', true);
reset role;

-- ---- 4. v2 Session-Bound Gateway Attestation on ALL /admin RPCs ----
select is(
  (public.crypto_set_gateway_secret('app-admin-test-gateway-secret-0123456789abcdef')->>'enforced')::boolean,
  true,
  'owner enables gateway attestation secret'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
select set_config('request.headers', '', true);
select set_config('request.path', '/rpc/admin_health', true);
select throws_ok($$ select public.admin_health() $$, '42501', 'not authorized: gateway attestation missing', 'direct admin_health blocked without attestation');
select set_config('request.path', '/rpc/admin_list_reports', true);
select throws_ok($$ select * from public.admin_list_reports('open') $$, '42501', 'not authorized: gateway attestation missing', 'direct admin_list_reports blocked without attestation');
select set_config('request.path', '/rpc/admin_start_challenge', true);
select throws_ok($$ select public.admin_start_challenge(current_date + 2, 'Test') $$, '42501', 'not authorized: gateway attestation missing', 'direct admin_start_challenge blocked without attestation');
select set_config('request.path', '/rpc/admin_account_action', true);
select throws_ok($$ select public.admin_account_action(pg_temp.u('4'), 'profile.update', '{"bio":"hack"}'::jsonb, 'direct test') $$, '42501', 'not authorized: gateway attestation missing', 'direct admin_account_action blocked without attestation');
select set_config('request.path', '/rpc/admin_prepare_account_deletion', true);
select throws_ok($$ select public.admin_prepare_account_deletion(pg_temp.u('4'), 'victim_gw', 'direct test') $$, '42501', 'not authorized: gateway attestation missing', 'direct admin_prepare_account_deletion blocked without attestation');

-- v1 (non-session) attestation is NOT enough for /admin (requires v2 session-bound attestation)
reset role;
select set_config('request.path', '/rpc/admin_health', true);
select set_config('request.headers', pg_temp.v1_header('app-admin-test-gateway-secret-0123456789abcdef', pg_temp.u('1'), 'admin_health'), true);
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
select throws_ok($$ select public.admin_health() $$, '42501', 'not authorized: gateway attestation missing', 'v1 attestation without session_id is refused by assert_app_admin');

-- Fresh v2 attestation passes admin_health
reset role;
select set_config('request.path', '/rpc/admin_health', true);
select set_config('request.headers', pg_temp.v2_header('app-admin-test-gateway-secret-0123456789abcdef', pg_temp.u('1'), 'admin_health', pg_temp.s('1')), true);
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
select lives_ok($$ select public.admin_health() $$, 'fresh v2 session-bound attestation passes admin_health');

-- Reusing admin_health's v2 header on admin_list_members fails
select set_config('request.path', '/rpc/admin_list_members', true);
select throws_ok($$ select * from public.admin_list_members('', 'all', 'new', 5, 0) $$, '42501', 'not authorized: gateway attestation missing', 'v2 attestation for another RPC is refused');

-- Stale v2 attestation (-120s) fails
reset role;
select set_config('request.path', '/rpc/admin_health', true);
select set_config('request.headers', pg_temp.v2_header('app-admin-test-gateway-secret-0123456789abcdef', pg_temp.u('1'), 'admin_health', pg_temp.s('1'), -120), true);
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
select throws_ok($$ select public.admin_health() $$, '42501', 'not authorized: gateway attestation missing', 'stale v2 attestation (>60s) is refused');

-- ---- 5. Full hash-chained audit with session_id + request_id (A-03) ----
reset role;
select set_config('request.path', '/rpc/admin_member', true);
select set_config('request.headers', pg_temp.v2_header('app-admin-test-gateway-secret-0123456789abcdef', pg_temp.u('1'), 'admin_member', pg_temp.s('1')), true);
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
select public.admin_member(pg_temp.u('4'));
reset role;
select ok(
  exists(select 1 from public.crypto_security_events e where e.event_type = 'app_admin_member_viewed' and e.session_id = pg_temp.s('1') and e.request_id = 'gw-test-req-001' and e.metadata->>'target_user' = pg_temp.u('4')::text),
  'A-03: admin_member PII view via gateway lands in hash chain with session_id and request_id'
);

select set_config('request.path', '/rpc/mute_public_chat_user', true);
select set_config('request.headers', pg_temp.v2_header('app-admin-test-gateway-secret-0123456789abcdef', pg_temp.u('1'), 'mute_public_chat_user', pg_temp.s('1')), true);
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
select public.mute_public_chat_user(pg_temp.u('4'), 60, 'spam test');
reset role;
select ok(
  exists(select 1 from public.crypto_security_events e where e.event_type = 'app_admin_mute.set' and e.session_id = pg_temp.s('1') and e.request_id = 'gw-test-req-001'),
  'A-03: mute_public_chat_user (via log_admin) lands in hash chain with session_id and request_id'
);

select set_config('request.path', '/rpc/admin_account_action', true);
select set_config('request.headers', pg_temp.v2_header('app-admin-test-gateway-secret-0123456789abcdef', pg_temp.u('1'), 'admin_account_action', pg_temp.s('1')), true);
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
select public.admin_account_action(pg_temp.u('4'), 'profile.update', '{"bio":"attested bio"}'::jsonb, 'attested edit');
reset role;
select ok(
  exists(select 1 from public.crypto_security_events e where e.event_type = 'account_profile.update' and e.session_id = pg_temp.s('1') and e.request_id = 'gw-test-req-001'),
  'A-03: admin_account_action via gateway populates session_id and request_id in hash chain'
);

-- ---- 6. Revoked crypto_admin_sessions immediately blocks v2-attested /admin RPC ----
update public.crypto_admin_sessions set revoked_at = now() where id = pg_temp.s('1');
select set_config('request.path', '/rpc/admin_health', true);
select set_config('request.headers', pg_temp.v2_header('app-admin-test-gateway-secret-0123456789abcdef', pg_temp.u('1'), 'admin_health', pg_temp.s('1')), true);
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('1')::text, true);
select throws_ok($$ select public.admin_health() $$, '42501', 'session expired', 'revoked gateway session immediately blocks v2-attested admin_health');

-- ---- 7. A-04 (revoking app_admin / sign_out kills gateway sessions) & A-06 (audit history delete guard) ----
reset role;
insert into public.crypto_admin_sessions(id, user_id, jkt, expires_at)
values
  (pg_temp.s('3'), pg_temp.u('3'), 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', now() + interval '5 minutes'),
  (pg_temp.s('5'), pg_temp.u('5'), 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', now() + interval '5 minutes'),
  (pg_temp.s('41'), pg_temp.u('4'), 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC', now() + interval '5 minutes');
-- Let user 5 record one historical audit event so user 5 is referenced by crypto_security_events.actor_id
select set_config('request.path', '/rpc/admin_account_action', true);
select set_config('request.headers', pg_temp.v2_header('app-admin-test-gateway-secret-0123456789abcdef', pg_temp.u('5'), 'admin_account_action', pg_temp.s('5')), true);
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('5')::text, true);
select public.admin_account_action(pg_temp.u('4'), 'profile.update', '{"bio":"by user 5"}'::jsonb, 'historical action');

-- Super admin 3 revokes app_admin of user 5 -> user 5's gateway session must be revoked immediately
reset role;
select set_config('request.path', '/rpc/admin_account_action', true);
select set_config('request.headers', pg_temp.v2_header('app-admin-test-gateway-secret-0123456789abcdef', pg_temp.u('3'), 'admin_account_action', pg_temp.s('3')), true);
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('3')::text, true);
select public.admin_account_action(pg_temp.u('5'), 'feature.revoke', '{"feature":"app_admin"}'::jsonb, 'revoke app admin');
reset role;
select ok(
  exists(select 1 from public.crypto_admin_sessions where id = pg_temp.s('5') and revoked_at is not null),
  'A-04: revoking app_admin immediately revokes active crypto_admin_sessions'
);

-- Super admin 3 signs out user 4 -> user 4's gateway session must be revoked immediately
select set_config('request.path', '/rpc/admin_account_action', true);
select set_config('request.headers', pg_temp.v2_header('app-admin-test-gateway-secret-0123456789abcdef', pg_temp.u('3'), 'admin_account_action', pg_temp.s('3')), true);
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('3')::text, true);
select public.admin_account_action(pg_temp.u('4'), 'account.sign_out', '{}'::jsonb, 'force sign out');
reset role;
select ok(
  exists(select 1 from public.crypto_admin_sessions where id = pg_temp.s('41') and revoked_at is not null),
  'A-04: account.sign_out immediately revokes active crypto_admin_sessions'
);

-- Super admin 3 tries to hard-delete former admin user 5 (now non-admin, referenced in audit history):
-- With 0134 (v2 chain hashes actor_ref, actor_id FK dropped), accounts with audit history can be
-- deleted again once approved (so without approval it fails with approval_required, not audit history).
select set_config('request.path', '/rpc/admin_prepare_account_deletion', true);
select set_config('request.headers', pg_temp.v2_header('app-admin-test-gateway-secret-0123456789abcdef', pg_temp.u('3'), 'admin_prepare_account_deletion', pg_temp.s('3')), true);
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('3')::text, true);
select throws_ok(
  $$ select public.admin_prepare_account_deletion(pg_temp.u('5'), 'app_two_gw', 'try delete former admin') $$,
  '42501', 'approval_required',
  '0134: hard deletion of former admin requires two-person approval instead of refusing on audit history'
);

-- ---- 8. Migration 0128: Seal all remaining side channels outside /admin (R-01 .. R-04) ----
reset role;
-- Fixtures for R-02: u3 (super admin) and u4 (normal user) are friends; u4 creates a feed post, comment, and public channel message.
delete from public.public_chat_mutes where user_id = pg_temp.u('4');
insert into public.friendships(requester_id, addressee_id, status, responded_at)
values (pg_temp.u('3'), pg_temp.u('4'), 'accepted', now()) on conflict do nothing;
select set_config('test.hall', (select id from public.conversations where kind = 'public')::text, true);

set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('4')::text, true);
select set_config('request.headers', '', true);
select public.post_to_feed('00000000-0000-4000-8000-000000008f01'::uuid, 'Victim feed post for 0128');
select public.comment_on_feed_post('00000000-0000-4000-8000-000000008c01'::uuid, '00000000-0000-4000-8000-000000008f01'::uuid, 'Victim comment');
select public.post_message('00000000-0000-4000-8000-000000008e01'::uuid, current_setting('test.hall')::uuid, 'Victim public line');

-- R-01: Tournament admin RPCs blocked directly without gateway attestation
select set_config('request.jwt.claim.sub', pg_temp.u('3')::text, true);
select set_config('request.headers', '', true);
select set_config('request.path', '/rpc/admin_list_tournament_wallets', true);
select throws_ok($$ select * from public.admin_list_tournament_wallets() $$, '42501', 'not authorized: gateway attestation missing', 'R-01: direct admin_list_tournament_wallets blocked without attestation');
select set_config('request.path', '/rpc/admin_adjust_tournament_coins', true);
select throws_ok($$ select public.admin_adjust_tournament_coins(pg_temp.u('4'), 50, 'bypass') $$, '42501', 'not authorized: gateway attestation missing', 'R-01: direct admin_adjust_tournament_coins blocked without attestation');
select set_config('request.path', '/rpc/open_tournament_bet_market', true);
select throws_ok($$ select public.open_tournament_bet_market('bd-ms-2') $$, '42501', 'not authorized: gateway attestation missing', 'R-01: direct open_tournament_bet_market blocked without attestation');

-- R-01: get_tournament_game_state hides admin treasury & requests without gateway attestation
select set_config('request.path', '/rpc/get_tournament_game_state', true);
select is(
  (select jsonb_build_object(
    'isAdmin', s->>'isAdmin',
    'treasuryNull', (s->'treasuryBalance' = 'null'::jsonb),
    'requestsCount', jsonb_array_length(s->'requests')
  ) from (select public.get_tournament_game_state() as s) q),
  jsonb_build_object('isAdmin', 'true', 'treasuryNull', true, 'requestsCount', 0),
  'R-01: unattested get_tournament_game_state keeps isAdmin flag but hides treasuryBalance and requests'
);

-- R-01: Valid v2 gateway attestation succeeds on tournament admin write AND chains into crypto_security_events
reset role;
select set_config('request.path', '/rpc/admin_adjust_tournament_coins', true);
select set_config('request.headers', pg_temp.v2_header('app-admin-test-gateway-secret-0123456789abcdef', pg_temp.u('3'), 'admin_adjust_tournament_coins', pg_temp.s('3')), true);
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('3')::text, true);
select lives_ok($$ select public.admin_adjust_tournament_coins(pg_temp.u('4'), 25, 'attested reward') $$, 'R-01: v2-attested admin_adjust_tournament_coins succeeds');
reset role;
select ok(
  exists(select 1 from public.crypto_security_events e where e.event_type = 'app_admin_tournament.coins.adjust' and e.session_id = pg_temp.s('3') and e.request_id = 'gw-test-req-001'),
  'R-01: attested tournament write lands in SHA-256 hash chain with session_id and request_id (H10 compliant)'
);

-- R-02: Consumer-app moderation overrides refused without gateway attestation (caller treated as ordinary user)
update public.app_runtime_config set public_chat_mode = 'locked' where singleton;
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u('3')::text, true);
select set_config('request.headers', '', true);
select set_config('request.path', '/rpc/pin_feed_post', true);
select throws_ok($$ select public.pin_feed_post('00000000-0000-4000-8000-000000008f01'::uuid, true, true) $$, 'P0001', 'not allowed to pin', 'R-02: unattested app_admin cannot globally pin feed post');
select set_config('request.path', '/rpc/delete_feed_post', true);
select throws_ok($$ select public.delete_feed_post('00000000-0000-4000-8000-000000008f01'::uuid) $$, 'P0001', 'post not found', 'R-02: unattested app_admin cannot delete another user''s feed post');
select set_config('request.path', '/rpc/delete_feed_comment', true);
select throws_ok($$ select public.delete_feed_comment('00000000-0000-4000-8000-000000008c01'::uuid) $$, 'P0001', 'comment not found', 'R-02: unattested app_admin cannot delete another user''s feed comment');
select set_config('request.path', '/rpc/pin_message', true);
select throws_ok($$ select public.pin_message('00000000-0000-4000-8000-000000008e01'::uuid, true) $$, 'P0001', 'not allowed to pin', 'R-02: unattested app_admin cannot pin public channel message');
select set_config('request.path', '/rpc/delete_message', true);
select throws_ok($$ select public.delete_message('00000000-0000-4000-8000-000000008e01'::uuid) $$, 'P0001', 'message not found', 'R-02: unattested app_admin cannot delete another user''s public channel message');
select set_config('request.path', '/rpc/chat_permissions', true);
select is((select row(can_pin, can_moderate)::text from public.chat_permissions(current_setting('test.hall')::uuid)), '(f,f)', 'R-02: unattested app_admin sees (f,f) public channel permissions');
select set_config('request.path', '/rpc/post_message', true);
select throws_ok($$ select public.post_message('00000000-0000-4000-8000-000000008e02'::uuid, current_setting('test.hall')::uuid, 'Bypass lock') $$, 'P0001', 'public chat locked', 'R-02: unattested app_admin cannot bypass locked public channel');

-- R-03 & R-04: Legacy feedback admin RPCs and orphaned meditation admin RPC blocked without gateway attestation
select set_config('request.path', '/rpc/list_admin_feedback', true);
select throws_ok($$ select * from public.list_admin_feedback() $$, '42501', 'not authorized: gateway attestation missing', 'R-03: direct list_admin_feedback blocked without attestation');
select set_config('request.path', '/rpc/mark_admin_feedback_read', true);
select throws_ok($$ select public.mark_admin_feedback_read(gen_random_uuid()) $$, '42501', 'not authorized: gateway attestation missing', 'R-03: direct mark_admin_feedback_read blocked without attestation');
select set_config('request.path', '/rpc/void_meditation_session', true);
select throws_ok($$ select public.void_meditation_session(gen_random_uuid()) $$, '42501', 'not authorized: gateway attestation missing', 'R-04: direct void_meditation_session blocked without attestation');

-- ---- 9. Hash chain remains 100% intact ----
reset role;
select is(
  (private.crypto_chain_status()->>'ok')::boolean,
  true,
  'SHA-256 audit hash chain stays 100% intact after all /admin gateway events'
);

select * from finish();
rollback;
