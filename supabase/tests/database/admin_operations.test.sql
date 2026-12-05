-- Disposable local database only; all fixtures roll back.
-- 0124: account operations from /admin (kept in the admin log and in CryptoTrust's chain), preparing a deletion,
-- what starts being counted (landing visits a day, mode days, invites), and the analytics.
begin;
create extension if not exists pgtap with schema extensions;
select plan(53);
-- These calls stand for the gateway: dual mode inside this rolled-back transaction (0131 makes v3 the default;
-- the signed door itself is tested in gateway_attestation_v3.test.sql).
update private.crypto_settings set attestation_mode = 'dual' where singleton;

create temp table kicks(id serial);
create or replace function private.kick_push_worker() returns void language sql as $$ insert into pg_temp.kicks default values $$;
select set_config('test.hall', (select id from public.conversations where kind = 'public')::text, true);
create function pg_temp.hall() returns uuid language sql stable as $$ select current_setting('test.hall')::uuid $$;
create function pg_temp.u(p text) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-00000000e00' || p)::uuid $$;
create function pg_temp.as(p text) returns void language sql as $$ select set_config('request.jwt.claim.sub', pg_temp.u(p)::text, true) $$;
create function pg_temp.act(p_user text, p_action text, p_args jsonb default '{}') returns jsonb language sql as $$
  select public.admin_account_action(pg_temp.u(p_user), p_action, p_args, 'kiểm tra')
$$;

-- An admin (1), a second admin (2), Bình (3), Chi (4), and Dũng (5) who owns a group with Chi in it.
insert into auth.users(id, instance_id, aud, role, email)
select pg_temp.u(n::text), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'e' || n || '@ops.invalid'
from generate_series(1, 5) n;
update public.profiles set display_name = 'Quản trị', username = 'quantri_e' where id = pg_temp.u('1');
update public.profiles set display_name = 'Phó', username = 'pho_e' where id = pg_temp.u('2');
update public.profiles set display_name = 'Bình', username = 'binh_e', avatar_url = '/media/avatars/users/00000000-0000-4000-8000-00000000e003/00000000-0000-4000-8000-00000000e0d1.webp' where id = pg_temp.u('3');
update public.profiles set display_name = 'Chi', username = 'chi_e' where id = pg_temp.u('4');
update public.profiles set display_name = 'Dũng', username = 'dung_e' where id = pg_temp.u('5');
insert into public.feature_grants(user_id, feature) values (pg_temp.u('1'), 'app_admin'), (pg_temp.u('2'), 'app_admin');
insert into auth.sessions(id, user_id) values (gen_random_uuid(), pg_temp.u('3')), (gen_random_uuid(), pg_temp.u('3'));
insert into public.push_subscriptions(user_id, endpoint, p256dh, auth) values (pg_temp.u('3'), 'https://fcm.googleapis.com/fcm/send/e3', 'k', 'a');
insert into public.active_days(user_id, day) values
  (pg_temp.u('1'), (now() at time zone 'Asia/Ho_Chi_Minh')::date), (pg_temp.u('3'), (now() at time zone 'Asia/Ho_Chi_Minh')::date)
on conflict do nothing;
insert into public.groups(id, owner_id, name, member_count) values ('00000000-0000-4000-8000-00000000e0a1', pg_temp.u('5'), 'Nhóm Dũng', 2);
insert into public.group_memberships(group_id, user_id, role) values
  ('00000000-0000-4000-8000-00000000e0a1', pg_temp.u('5'), 'owner'), ('00000000-0000-4000-8000-00000000e0a1', pg_temp.u('4'), 'member');

-- Bình writes twice in Kênh chung and hangs a public wish.
set local role authenticated;
select pg_temp.as('3');
select public.post_message('00000000-0000-4000-8000-00000000e0b1', pg_temp.hall(), 'Mua hàng giá rẻ');
select public.post_message('00000000-0000-4000-8000-00000000e0b2', pg_temp.hall(), 'Vào link này');
reset role;
insert into public.bodhi_wishes(id, user_id, body, visibility, author_level, grant_source, grant_key)
values ('00000000-0000-4000-8000-00000000e0c1', pg_temp.u('3'), 'Điều ước quảng cáo', 'public', 1, 'daily_monk', 'e-1');

-- 1. Only an app admin, always with a reason.
set local role authenticated;
select pg_temp.as('4');
select throws_ok($$select pg_temp.act('3', 'account.sign_out')$$, 'P0001', 'not allowed', 'an ordinary account cannot act on others');
select throws_ok($$select public.admin_prepare_account_deletion(pg_temp.u('3'), 'binh_e', 'spam')$$, 'P0001', 'not allowed', 'nor prepare a deletion');
select throws_ok($$select public.admin_dashboard(30)$$, 'P0001', 'not allowed', 'nor read the dashboard');
select throws_ok($$select public.admin_analytics(30)$$, 'P0001', 'not allowed', 'nor the analysis');
select throws_ok($$select public.admin_cohorts(8)$$, 'P0001', 'not allowed', 'nor the cohorts');
select pg_temp.as('1');
select throws_ok($$select public.admin_account_action(pg_temp.u('3'), 'account.sign_out', '{}', 'x')$$, 'P0001', 'a reason of 3 to 300 characters is required', 'a reason is required');
select throws_ok($$select pg_temp.act('3', 'account.fly')$$, 'P0001', 'unknown account action', 'an unknown action is refused');

-- 2. Suspending, signing out, lifting.
select throws_ok($$select pg_temp.act('1', 'account.suspend', '{"hours": 24}')$$, 'P0001', 'not on your own account', 'not one''s own account');
select throws_ok($$select pg_temp.act('2', 'account.suspend', '{"hours": 24}')$$, 'P0001', 'remove the admin role first', 'nor another admin');
select throws_ok($$select pg_temp.act('3', 'account.suspend', '{"hours": 5}')$$, 'P0001', 'invalid suspension', 'only the offered lengths');
select is((pg_temp.act('3', 'account.suspend', '{"hours": 24}')->'after'->>'sessions_ended')::integer, 2, 'a suspension ends every session');
reset role;
select ok((select u.banned_until between now() + interval '23 hours' and now() + interval '25 hours' from auth.users u where u.id = pg_temp.u('3')), 'for a day');
set local role authenticated;
select pg_temp.as('1');
select lives_ok($$select pg_temp.act('3', 'account.unsuspend')$$, 'and is lifted');
reset role;
select is((select u.banned_until from auth.users u where u.id = pg_temp.u('3')), null, 'Bình can sign in again');
insert into auth.sessions(id, user_id) values (gen_random_uuid(), pg_temp.u('3'));
set local role authenticated;
select pg_temp.as('1');
select is((pg_temp.act('3', 'account.sign_out')->'after'->>'sessions_ended')::integer, 1, 'signing out ends the sessions');

-- 3. The profile and the features.
select throws_ok($$select pg_temp.act('3', 'profile.update', '{"username": "chi_e"}')$$, 'P0001', 'username already taken', 'a taken @username is refused');
select is(pg_temp.act('3', 'profile.update', '{"display_name": "Bình An", "username": "@BinhAn_E"}')->'after'->>'username', 'binhan_e', 'a profile is edited, the @username kept lowercase');
select lives_ok($$select pg_temp.act('3', 'profile.clear_avatar')$$, 'a profile picture is taken down');
reset role;
select is((select p.avatar_url from public.profiles p where p.id = pg_temp.u('3')), null, 'and is gone');
set local role authenticated;
select pg_temp.as('1');
select throws_ok($$select pg_temp.act('3', 'feature.grant', '{"feature": "crypto_admin"}')$$, 'P0001', 'unknown feature', 'only the admin and expense features');
select lives_ok($$select pg_temp.act('3', 'feature.grant', '{"feature": "couple_expenses"}')$$, 'the expense book is granted');
select throws_ok($$select pg_temp.act('1', 'feature.revoke', '{"feature": "app_admin"}')$$, 'P0001', 'an admin cannot remove their own admin role', 'one''s own admin role stays');
select lives_ok($$select pg_temp.act('2', 'feature.revoke', '{"feature": "app_admin"}')$$, 'another admin''s role can be taken back');
reset role;
select ok(not private.is_app_admin(pg_temp.u('2')), 'and is gone');

-- 4. Clearing public writing, a notice, forgetting devices.
select is((select n.body from public.notifications n where n.dedupe_key = 'chat:' || pg_temp.hall() || ':' || pg_temp.u('1')), 'Bình: Vào link này', 'the channel''s line carries the latest words, under the name they were written with');
set local role authenticated;
select pg_temp.as('1');
select is(pg_temp.act('3', 'content.purge_public', '{"days": 7}')->'after', '{"days": 7, "wishes": 1, "messages": 2}'::jsonb, 'a person''s public writing goes at once');
reset role;
select is((select count(*)::integer from public.messages m where m.conversation_id = pg_temp.hall() and m.sender_id = pg_temp.u('3') and m.deleted_at is null), 0, 'no message of theirs is left in Kênh chung');
select is((select n.body from public.notifications n where n.dedupe_key = 'chat:' || pg_temp.hall() || ':' || pg_temp.u('1')), 'Bình: Tin nhắn đã thu hồi', 'nor their words in anyone''s inbox, though they changed their name since');
select isnt((select w.removed_at from public.bodhi_wishes w where w.id = '00000000-0000-4000-8000-00000000e0c1'), null, 'and their wish is off the tree');
set local role authenticated;
select pg_temp.as('1');
select throws_ok($$select pg_temp.act('3', 'content.purge_public', '{"days": 400}')$$, 'P0001', 'invalid purge', 'at most 90 days back');
select lives_ok($$select pg_temp.act('3', 'notify.send', '{"title": "Nhắc nhở", "body": "Đừng quảng cáo ở Kênh chung nhé."}')$$, 'a notice reaches the person');
reset role;
select is((select count(*)::integer from public.notifications n where n.user_id = pg_temp.u('3') and n.category = 'announcement' and n.title = 'Nhắc nhở'), 1, 'in their inbox');
set local role authenticated;
select pg_temp.as('1');
select pg_temp.act('3', 'notify.send', jsonb_build_object('title', 'Lần ' || n)) from generate_series(2, 5) n;
select throws_ok($$select pg_temp.act('3', 'notify.send', '{"title": "Lần 6"}')$$, 'P0001', 'notice limit reached', 'five a day to one person');
select is((pg_temp.act('3', 'push.reset')->'after'->>'devices_removed')::integer, 1, 'their devices are forgotten');

-- 5. Kept twice: the admin log, and CryptoTrust's chain, without a session.
reset role;
select ok((select count(*) from private.admin_actions a where a.target_id = pg_temp.u('3')::text and a.detail->>'reason' = 'kiểm tra') >= 10, 'every operation is in the admin log with its reason');
select ok((select count(*) from public.crypto_security_events e where e.policy_version = 'app-admin-v1' and e.session_id is null
  and e.metadata->>'target_user' = pg_temp.u('3')::text and e.metadata ? 'before') >= 10, 'and in the hash chain with its before and after');
select is((select e.event_hash from public.crypto_security_events e order by e.id desc limit 1), (select c.last_hash from private.crypto_event_chain c where c.singleton), 'the chain''s head is the last of them');

-- 6. A deletion prepared (requires an approved two-person request since 0129).
reset role;
insert into public.crypto_approvals (kind, target, args, reason, status, requested_by, decided_by, decided_at, decision_note, execute_by)
values ('account_delete', pg_temp.u('5')::text, '{}'::jsonb, 'tài khoản rác', 'approved', pg_temp.u('1'), pg_temp.u('2'), now(), 'approved in test', now() + interval '1 hour');
set local role authenticated;
select pg_temp.as('1');
select throws_ok($$select public.admin_prepare_account_deletion(pg_temp.u('5'), 'chi_e', 'tài khoản rác')$$, 'P0001', 'confirmation does not match', 'the @username must be typed back');
select throws_ok($$select public.admin_prepare_account_deletion(pg_temp.u('1'), 'quantri_e', 'thử')$$, 'P0001', 'not on your own account', 'not one''s own');
select is((public.admin_prepare_account_deletion(pg_temp.u('5'), '@Dung_E', 'tài khoản rác')->>'groups_handed_over')::integer, 1, 'a group with others in it is handed over');
reset role;
select is((select g.owner_id from public.groups g where g.id = '00000000-0000-4000-8000-00000000e0a1'), pg_temp.u('4'), 'to its earliest member');
select is((select count(*)::integer from public.group_memberships m where m.user_id = pg_temp.u('5')), 0, 'and the person is out of every group');

-- 7. What starts being counted.
select set_config('request.headers', '{"cf-connecting-ip": "203.0.113.9"}', true);
select public.record_public_landing_view();
select is((select l.views from private.landing_days l where l.day = (now() at time zone 'Asia/Ho_Chi_Minh')::date), 1, 'a visit of the landing page is counted for its day');
select public.record_public_landing_view();
select is((select l.views from private.landing_days l where l.day = (now() at time zone 'Asia/Ho_Chi_Minh')::date), 1, 'once per half hour from one address');
insert into public.activity_modes(user_id, mode, updated_at, expires_at) values (pg_temp.u('4'), 'studying', now(), now() + interval '2 hours');
select ok(exists(select 1 from private.mode_days m where m.user_id = pg_temp.u('4')), 'a mode turned on is remembered for the day');
insert into public.friend_invites(owner_id, token_hash, expires_at) values (pg_temp.u('1'), encode(sha256(convert_to('tok-e', 'UTF8')), 'hex'), now() + interval '1 day');
set local role authenticated;
select pg_temp.as('4');
select is(public.claim_friend_invite('tok-e'), pg_temp.u('1'), 'a friend link still works');
reset role;
select is((select i.inviter_id from private.invite_claims i where i.user_id = pg_temp.u('4')), pg_temp.u('1'), 'and the invite is remembered');

-- 8. The analytics.
set local role authenticated;
select pg_temp.as('1');
select throws_ok($$select public.admin_dashboard(14)$$, 'P0001', 'invalid period', 'a period of 7, 30 or 90 days');
select is(jsonb_array_length(public.admin_dashboard(7)->'series'), 7, 'a day for each day of the period');
select is(jsonb_array_length(public.admin_dashboard(90)->'series'), 90, 'ninety of them too');
select ok(public.admin_dashboard(30)->'current' ? 'new_members' and public.admin_dashboard(30)->'previous' ? 'dau', 'figures for the period and the one before');
select ok(public.admin_analytics(30)->'funnel' ? 'joined' and public.admin_analytics(30)->'reach' ? 'mode', 'the funnel and what each part of the app reaches');
select is(jsonb_array_length(public.admin_cohorts(8)->'cohorts'), 8, 'eight weekly cohorts');
reset role;

select * from finish();
rollback;
