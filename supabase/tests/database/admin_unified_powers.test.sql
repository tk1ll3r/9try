-- Disposable local database only; all fixtures roll back.
-- Tests 0126_admin_unified_powers.sql: unified account powers in /admin (roles, friendships,
-- blocks, member content deletion), feed/channel pinning & official announcements, and strict privilege boundaries.
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);
-- These calls stand for the gateway: dual mode inside this rolled-back transaction (0131 makes v3 the default;
-- the signed door itself is tested in gateway_attestation_v3.test.sql).
update private.crypto_settings set attestation_mode = 'dual' where singleton;

insert into auth.users(id, instance_id, aud, role, email)
values
 ('00000000-0000-4000-8000-000000006001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','super-admin@example.invalid'),
 ('00000000-0000-4000-8000-000000006002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','sub-admin@example.invalid'),
 ('00000000-0000-4000-8000-000000006003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','member-one@example.invalid'),
 ('00000000-0000-4000-8000-000000006004','00000000-0000-0000-0000-000000000000','authenticated','authenticated','member-two@example.invalid');

update public.profiles set display_name = 'Super Admin', username = 'super_adm' where id = '00000000-0000-4000-8000-000000006001';
update public.profiles set display_name = 'Sub Admin', username = 'sub_adm' where id = '00000000-0000-4000-8000-000000006002';
update public.profiles set display_name = 'Member One', username = 'mem_one' where id = '00000000-0000-4000-8000-000000006003';
update public.profiles set display_name = 'Member Two', username = 'mem_two' where id = '00000000-0000-4000-8000-000000006004';

-- Grant app_admin to 6001 & 6002, and crypto_admin ONLY to 6001.
select private.grant_feature('00000000-0000-4000-8000-000000006001', 'app_admin');
select private.grant_feature('00000000-0000-4000-8000-000000006002', 'app_admin');
insert into public.admin_roles(user_id, role, scope, granted_by)
values ('00000000-0000-4000-8000-000000006001', 'crypto_admin', '*', '00000000-0000-4000-8000-000000006001')
on conflict (user_id, role, scope) do update set revoked_at = null;

-- Seed a feed post, comment, moment, and block for member 6003.
insert into public.feed_posts(id, author_id, body)
values ('00000000-0000-4000-8000-000000006101', '00000000-0000-4000-8000-000000006003', 'Bài viết thử nghiệm của Member One');
insert into public.feed_comments(id, post_id, author_id, body)
values ('00000000-0000-4000-8000-000000006102', '00000000-0000-4000-8000-000000006101', '00000000-0000-4000-8000-000000006003', 'Bình luận thử nghiệm');
insert into public.moments(id, owner_id, path, width, height, caption, audience, expires_at)
values ('00000000-0000-4000-8000-000000006103', '00000000-0000-4000-8000-000000006003', '6003/test.jpg', 800, 800, 'Ảnh thử 24h', 'friends', now() + interval '1 day');
insert into public.blocks(blocker_id, blocked_id)
values ('00000000-0000-4000-8000-000000006003', '00000000-0000-4000-8000-000000006004');

-- 1. Non-admin is refused new RPCs.
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000006003', true);
select throws_ok($$ select * from public.admin_recent_feed_posts() $$, 'P0001', 'not allowed', 'non-admin cannot list admin feed posts');
select throws_ok($$ select public.admin_pin_content('feed_post', '00000000-0000-4000-8000-000000006101', true, 'test') $$, 'P0001', 'not allowed', 'non-admin cannot pin globally');
select throws_ok($$ select public.admin_post_public_message('Hello', false, 'test') $$, 'P0001', 'not allowed', 'non-admin cannot post official channel announcement');

-- 2. Sub-admin (app_admin WITHOUT crypto_admin) cannot grant/revoke crypto_admin (no cross-plane escalation).
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000006002', true);
select throws_ok(
  $$ select public.admin_account_action('00000000-0000-4000-8000-000000006002', 'role.grant', '{"role":"crypto_admin"}'::jsonb, 'try escalate') $$,
  'P0001', 'crypto_admin role required', 'app_admin without crypto_admin cannot escalate to crypto_admin'
);

-- 3. Super admin (app_admin + crypto_admin) grants and revokes crypto_admin, and cannot remove own role.
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000006001', true);
select throws_ok(
  $$ select public.admin_account_action('00000000-0000-4000-8000-000000006001', 'role.revoke', '{"role":"crypto_admin"}'::jsonb, 'self revoke') $$,
  'P0001', 'an admin cannot remove their own admin role', 'admin cannot revoke own crypto_admin role'
);
reset role;
insert into public.crypto_approvals (kind, target, args, reason, status, requested_by, decided_by, decided_at, decision_note, execute_by)
values ('role_grant', '00000000-0000-4000-8000-000000006002', '{"role":"crypto_admin"}'::jsonb, 'promote sec ops', 'approved', '00000000-0000-4000-8000-000000006001', '00000000-0000-4000-8000-000000006002', now(), 'approved in test', now() + interval '1 hour');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000006001', true);
select lives_ok(
  $$ select public.admin_account_action('00000000-0000-4000-8000-000000006002', 'role.grant', '{"role":"crypto_admin"}'::jsonb, 'promote sec ops') $$,
  'crypto_admin can grant crypto_admin role from /admin'
);
reset role;
insert into public.crypto_admin_sessions(id, user_id, jkt, expires_at)
values ('00000000-0000-4000-8000-000000006201', '00000000-0000-4000-8000-000000006002', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', now() + interval '1 hour');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000006001', true);
select lives_ok(
  $$ select public.admin_account_action('00000000-0000-4000-8000-000000006002', 'role.revoke', '{"role":"crypto_admin"}'::jsonb, 'end rotation') $$,
  'crypto_admin can revoke crypto_admin role from /admin'
);
reset role;
select ok(
  exists(select 1 from public.crypto_admin_sessions where id = '00000000-0000-4000-8000-000000006201' and revoked_at is not null),
  'revoking crypto_admin immediately revokes active crypto_admin_sessions'
);

-- 4. Enriched admin_member returns posts, comments, moments, blocks_list, roles, auth_sessions.
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000006001', true);
select is(jsonb_array_length((public.admin_member('00000000-0000-4000-8000-000000006003')->'posts')), 1, 'admin_member returns member posts');
select is(jsonb_array_length((public.admin_member('00000000-0000-4000-8000-000000006003')->'blocks_list')), 1, 'admin_member returns member blocks');

-- 5. Friend add blocked until block removed; then friend add & remove succeed.
select throws_ok(
  $$ select public.admin_account_action('00000000-0000-4000-8000-000000006003', 'friend.add', '{"other_id":"00000000-0000-4000-8000-000000006004"}'::jsonb, 'support ticket') $$,
  'P0001', 'one of the two accounts blocks the other; remove the block first', 'friend.add respects existing block'
);
select lives_ok(
  $$ select public.admin_account_action('00000000-0000-4000-8000-000000006003', 'block.remove', '{"other_id":"00000000-0000-4000-8000-000000006004"}'::jsonb, 'clear accidental block') $$,
  'block.remove lifts block'
);
select lives_ok(
  $$ select public.admin_account_action('00000000-0000-4000-8000-000000006003', 'friend.add', '{"other_id":"00000000-0000-4000-8000-000000006004"}'::jsonb, 'reconnect friends') $$,
  'friend.add connects accounts'
);
select lives_ok(
  $$ select public.admin_account_action('00000000-0000-4000-8000-000000006003', 'friend.remove', '{"other_id":"00000000-0000-4000-8000-000000006004"}'::jsonb, 'disconnect per request') $$,
  'friend.remove disconnects accounts'
);

-- 6. Feed listing, global pin/unpin, comment & moment & post deletion from /admin.
select ok(
  exists(select 1 from public.admin_recent_feed_posts() p where p.id = '00000000-0000-4000-8000-000000006101'),
  'admin_recent_feed_posts lists recent feed posts'
);
select lives_ok(
  $$ select public.admin_pin_content('feed_post', '00000000-0000-4000-8000-000000006101', true, 'pin important post') $$,
  'admin_pin_content pins feed post globally'
);
select is(
  (select p.pinned_everyone from public.admin_recent_feed_posts() p where p.id = '00000000-0000-4000-8000-000000006101'),
  true, 'globally pinned post reflected in admin_recent_feed_posts'
);
select lives_ok(
  $$ select public.admin_account_action('00000000-0000-4000-8000-000000006003', 'comment.delete', '{"comment_id":"00000000-0000-4000-8000-000000006102"}'::jsonb, 'remove off-topic comment') $$,
  'comment.delete removes member comment'
);
select lives_ok(
  $$ select public.admin_account_action('00000000-0000-4000-8000-000000006003', 'moment.delete', '{"moment_id":"00000000-0000-4000-8000-000000006103"}'::jsonb, 'remove reported moment') $$,
  'moment.delete removes member moment'
);

-- 7. Official Public Channel announcement with immediate pin + admin_health runtime snapshot.
select ok(
  public.admin_post_public_message('Thông báo chính thức từ ban quản trị', true, 'thong bao tuan moi') is not null,
  'admin_post_public_message posts and pins official message in public channel'
);
select ok(
  (public.admin_health()->'runtime'->>'public_chat_mode') = 'open',
  'admin_health includes live runtime posture snapshot'
);

select * from finish();
rollback;
