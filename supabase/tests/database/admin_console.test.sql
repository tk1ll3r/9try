-- Disposable local database only; all fixtures roll back.
-- 0123: the admin's console (members, the public spaces, mutes, push, a notification to everyone, the system,
-- seasons, trends, the log), a message taken back in Kênh chung, and the week's photos.
begin;
create extension if not exists pgtap with schema extensions;
select plan(62);
-- These calls stand for the gateway: dual mode inside this rolled-back transaction (0131 makes v3 the default;
-- the signed door itself is tested in gateway_attestation_v3.test.sql).
update private.crypto_settings set attestation_mode = 'dual' where singleton;

create temp table kicks(id serial);
create or replace function private.kick_push_worker() returns void language sql as $$ insert into pg_temp.kicks default values $$;
select set_config('test.hall', (select id from public.conversations where kind = 'public')::text, true);
select set_config('test.today', private.challenge_day(now())::text, true);
create function pg_temp.hall() returns uuid language sql stable as $$ select current_setting('test.hall')::uuid $$;
create function pg_temp.u(p text) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-00000000c00' || p)::uuid $$;
create function pg_temp.as(p text) returns void language sql as $$ select set_config('request.jwt.claim.sub', pg_temp.u(p)::text, true) $$;
create function pg_temp.line(p text) returns text language sql stable as $$ select 'chat:' || pg_temp.hall()::text || ':' || pg_temp.u(p)::text $$;
delete from public.messages where conversation_id = pg_temp.hall();

-- The admin, Bình and Chi (friends), a crowd account and a test account. Made-up addresses: nobody is greeted.
insert into auth.users(id, instance_id, aud, role, email)
select pg_temp.u(n::text), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
  case when n = 5 then 'c5@test.invalid' else 'c' || n || '@club.invalid' end
from generate_series(1, 5) n;
update public.profiles set display_name = 'Quản trị', username = 'quantri_c' where id = pg_temp.u('1');
update public.profiles set display_name = 'Bình', username = 'binh_c' where id = pg_temp.u('2');
update public.profiles set display_name = 'Chi', username = 'chi_c' where id = pg_temp.u('3');
update public.profiles set display_name = 'Máy', username = 'crowd_c4' where id = pg_temp.u('4');
insert into public.feature_grants(user_id, feature) values (pg_temp.u('1'), 'app_admin');
insert into public.friendships(requester_id, addressee_id, status) values (pg_temp.u('2'), pg_temp.u('3'), 'accepted');
insert into public.active_days(user_id, day) values
  (pg_temp.u('1'), (now() at time zone 'Asia/Ho_Chi_Minh')::date),
  (pg_temp.u('2'), (now() at time zone 'Asia/Ho_Chi_Minh')::date),
  (pg_temp.u('3'), (now() at time zone 'Asia/Ho_Chi_Minh')::date - 20)
on conflict do nothing;
insert into public.push_subscriptions(user_id, endpoint, p256dh, auth) values (pg_temp.u('2'), 'https://fcm.googleapis.com/fcm/send/c2', 'k', 'a');
-- Bình's photo this week, which Chi liked; a public wish of Bình's and a private one of Chi's; a message between them.
insert into public.moments(id, owner_id, path, width, height, caption)
values ('00000000-0000-4000-8000-00000000c0b1', pg_temp.u('2'), pg_temp.u('2') || '/00000000-0000-4000-8000-00000000c0b1.jpg', 1080, 1350, 'Cà phê sáng');
insert into public.moment_reactions(moment_id, user_id, reaction) values ('00000000-0000-4000-8000-00000000c0b1', pg_temp.u('3'), 'heart');
insert into public.bodhi_wishes(id, user_id, body, visibility, author_level, grant_source, grant_key) values
  ('00000000-0000-4000-8000-00000000c0c1', pg_temp.u('2'), 'Mong cả lớp đỗ hết', 'public', 1, 'daily_monk', 'c-1'),
  ('00000000-0000-4000-8000-00000000c0c2', pg_temp.u('3'), 'Điều riêng của Chi', 'private', 1, 'daily_monk', 'c-2');
insert into public.conversations(id, kind, user_a, user_b) values ('00000000-0000-4000-8000-00000000c0d1', 'direct', pg_temp.u('2'), pg_temp.u('3'));
insert into public.messages(id, conversation_id, sender_id, body) values ('00000000-0000-4000-8000-00000000c0d2', '00000000-0000-4000-8000-00000000c0d1', pg_temp.u('2'), 'Riêng hai đứa');

-- Bình writes in Kênh chung; the admin, around today, gets the line with the words.
set local role authenticated;
select pg_temp.as('2');
select lives_ok($$select public.post_message('00000000-0000-4000-8000-00000000c0a1', pg_temp.hall(), 'Mua hàng giá rẻ ở đây')$$, 'Bình writes in Kênh chung');

-- 1. Only an app admin.
select throws_ok($$select * from public.admin_list_members()$$, 'P0001', 'not allowed', 'an ordinary account cannot list the members');
select throws_ok($$select public.admin_member(pg_temp.u('2'))$$, 'P0001', 'not allowed', 'nor read one');
select throws_ok($$select * from public.admin_recent_public('message')$$, 'P0001', 'not allowed', 'nor list Kênh chung');
select throws_ok($$select public.admin_remove_content('message', '00000000-0000-4000-8000-00000000c0a1')$$, 'P0001', 'not allowed', 'nor take a message down');
select throws_ok($$select * from public.admin_list_mutes()$$, 'P0001', 'not allowed', 'nor see who is muted');
select throws_ok($$select public.admin_push_stats()$$, 'P0001', 'not allowed', 'nor the push numbers');
select throws_ok($$select public.admin_broadcast('Xin chào', '', '/', 'all')$$, 'P0001', 'not allowed', 'nor tell everyone');
select throws_ok($$select * from public.admin_list_broadcasts()$$, 'P0001', 'not allowed', 'nor list what was sent');
select throws_ok($$select public.admin_system()$$, 'P0001', 'not allowed', 'nor the system');
select throws_ok($$select * from public.admin_list_client_errors()$$, 'P0001', 'not allowed', 'nor the device errors');
select throws_ok($$select public.admin_resolve_error('x')$$, 'P0001', 'not allowed', 'nor mark one handled');
select throws_ok($$select * from public.admin_list_challenges()$$, 'P0001', 'not allowed', 'nor the seasons');
select throws_ok($$select public.admin_cancel_challenge(gen_random_uuid())$$, 'P0001', 'not allowed', 'nor cancel one');
select throws_ok($$select public.admin_trends()$$, 'P0001', 'not allowed', 'nor the trends');
select throws_ok($$select * from public.admin_list_actions()$$, 'P0001', 'not allowed', 'nor the log');

-- 2. Members.
select pg_temp.as('1');
select is((select array_agg(m.user_id) from public.admin_list_members('bình') m where m.user_id::text like '%c00_'), array[pg_temp.u('2')], 'a member is found by name');
select is((select array_agg(m.user_id) from public.admin_list_members('@BINH_C') m where m.user_id::text like '%c00_'), array[pg_temp.u('2')], 'or by @username, in any case');
select is((select array_agg(m.user_id order by m.user_id) from public.admin_list_members('', 'bots') m where m.user_id::text like '%c00_'),
  array[pg_temp.u('4'), pg_temp.u('5')], 'crowd and test accounts are told apart');
select ok(exists(select 1 from public.admin_list_members('', 'inactive') m where m.user_id = pg_temp.u('4'))
  and not exists(select 1 from public.admin_list_members('', 'inactive') m where m.user_id = pg_temp.u('3')), 'away a month or never seen');
select is((select m.friends from public.admin_list_members('chi_c') m where m.user_id = pg_temp.u('3')), 1, 'with each one''s number of friends');
select is((select m.push_devices from public.admin_list_members('binh_c') m where m.user_id = pg_temp.u('2')), 1, 'and devices');
select is(public.admin_member(pg_temp.u('2'))->'devices'->0->>'service', 'google', 'one member''s devices by service');
select is((public.admin_member(pg_temp.u('2'))->'last30'->>'moments')::integer, 1, 'and what they made in 30 days');
select ok(public.admin_member(pg_temp.u('2'))::text not like '%Mua hàng%' and public.admin_member(pg_temp.u('2'))::text not like '%Riêng hai%',
  'in counts, never what they wrote');
select throws_ok($$select public.admin_member(gen_random_uuid())$$, 'P0001', 'account not found', 'an account that is not there');

-- 3. The public spaces, as they are written.
select ok(exists(select 1 from public.admin_recent_public('message') r where r.id = '00000000-0000-4000-8000-00000000c0a1' and r.author_name = 'Bình'),
  'Kênh chung is listed with its writers');
select is((select array_agg(r.id) from public.admin_recent_public('wish') r where r.author_id in (pg_temp.u('2'), pg_temp.u('3'))),
  array['00000000-0000-4000-8000-00000000c0c1'::uuid], 'the tree lists only wishes everyone can read');
reset role;
select is((select n.body from public.notifications n where n.dedupe_key = pg_temp.line('1')), 'Bình: Mua hàng giá rẻ ở đây', 'the channel''s line carries the words');
set local role authenticated;
select pg_temp.as('1');
select lives_ok($$select public.admin_remove_content('message', '00000000-0000-4000-8000-00000000c0a1', 'spam')$$, 'the admin takes the message down');
select throws_ok($$select public.admin_remove_content('message', '00000000-0000-4000-8000-00000000c0d2')$$, 'P0001', 'content not found', 'a private conversation is not the admin''s');
select throws_ok($$select public.admin_remove_content('wish', '00000000-0000-4000-8000-00000000c0c2')$$, 'P0001', 'content not found', 'nor a private wish');
select lives_ok($$select public.admin_remove_content('wish', '00000000-0000-4000-8000-00000000c0c1', 'không phù hợp')$$, 'a wish on the tree can go');
reset role;
select isnt((select m.deleted_at from public.messages m where m.id = '00000000-0000-4000-8000-00000000c0a1'), null, 'the message is gone');
select is((select n.body from public.notifications n where n.dedupe_key = pg_temp.line('1')), 'Bình: Tin nhắn đã thu hồi', 'and so are its words in everyone''s inbox');
select isnt((select w.removed_at from public.bodhi_wishes w where w.id = '00000000-0000-4000-8000-00000000c0c1'), null, 'the wish is off the tree');

-- 4. Mutes.
set local role authenticated;
select pg_temp.as('1');
select lives_ok($$select public.mute_public_chat_user(pg_temp.u('2'), 60, 'spam')$$, 'Bình is muted for an hour');
select is((select array_agg(m.user_id) from public.admin_list_mutes() m), array[pg_temp.u('2')], 'the list says who is muted');
select is((select count(*)::integer from public.admin_list_members('', 'muted') m where m.user_id = pg_temp.u('2')), 1, 'and so do the members');
select lives_ok($$select public.mute_public_chat_user(pg_temp.u('2'), 0)$$, 'the mute is lifted');
select is((select count(*)::integer from public.admin_list_mutes()), 0, 'and nobody is muted');

-- 5. Telling everyone.
select set_config('test.told', public.admin_broadcast('Chào cả nhà', 'Tuần sau có thử thách mới.', '/', 'active14')::text, true);
reset role;
select is((select count(*)::integer from public.notifications n where n.category = 'announcement'), current_setting('test.told')::integer, 'each one counted is told once');
select is((select array_agg(n.user_id order by n.user_id) from public.notifications n where n.category = 'announcement' and n.user_id::text like '%c00_'),
  array[pg_temp.u('1'), pg_temp.u('2')], 'those around in two weeks, never a test or a crowd account');
set local role authenticated;
select pg_temp.as('1');
select throws_ok($$select public.admin_broadcast('Ra ngoài', '', 'https://example.com', 'all')$$, 'P0001', 'invalid broadcast', 'only a path inside the app');
select lives_ok($$select public.admin_broadcast('Lần hai', '', '/meditate', 'all'); select public.admin_broadcast('Lần ba', '', '/', 'active30')$$, 'two more');
select throws_ok($$select public.admin_broadcast('Lần bốn', '', '/', 'all')$$, 'P0001', 'broadcast limit reached', 'three a day at most');
select is((select count(*)::integer from public.admin_list_broadcasts()), 3, 'the three are listed');

-- 6. Device errors.
select public.report_client_error('error', 'Boom ở dòng 1');
select set_config('test.print', (select e.fingerprint from public.admin_list_client_errors() e where e.message = 'Boom ở dòng 1'), true);
select lives_ok($$select public.admin_resolve_error(current_setting('test.print'))$$, 'an error is marked handled');
select is((select count(*)::integer from public.admin_list_client_errors() e where e.message = 'Boom ở dòng 1'), 0, 'and leaves the open list');
select public.report_client_error('error', 'Boom ở dòng 1');
select is((select count(*)::integer from public.admin_list_client_errors() e where e.message = 'Boom ở dòng 1'), 1, 'when it comes back it is open again');

-- 7. Seasons.
select set_config('test.season', public.admin_start_challenge(current_setting('test.today')::date + 3, 'Mùa thử')::text, true);
reset role;
select is((select n.title from public.notifications n where n.dedupe_key = 'challenge:' || current_setting('test.season') || ':' || pg_temp.u('2')),
  'Thử thách 7 ngày bắt đầu ngày ' || to_char(current_setting('test.today')::date + 3, 'FMDD/FMMM'), 'a season starting later says the day');
set local role authenticated;
select pg_temp.as('1');
select is((select c.state from public.admin_list_challenges() c where c.id = current_setting('test.season')::uuid), 'upcoming', 'the seasons are listed with their state');
select lives_ok($$select public.admin_cancel_challenge(current_setting('test.season')::uuid)$$, 'a season not begun can be cancelled');
reset role;
select is((select count(*)::integer from public.notifications n where n.dedupe_key like 'challenge:' || current_setting('test.season') || ':%'), 0,
  'with the notice everyone had');
set local role authenticated;
select pg_temp.as('1');
select set_config('test.now', public.admin_start_challenge(current_setting('test.today')::date)::text, true);
select throws_ok($$select public.admin_cancel_challenge(current_setting('test.now')::uuid)$$, 'P0001', 'challenge already started', 'a season under way stays');

-- 8. The system, the trends, push.
select is(jsonb_array_length(public.admin_system()->'tables'), 12, 'the twelve largest tables');
select is(jsonb_array_length(public.admin_system()->'media_daily'), 14, 'new files over fourteen days');
select ok((public.admin_trends()->'daily'->13->>'moments')::integer >= 1, 'today''s photo is in the trends');
select ok((public.admin_push_stats()->'services'->>'google')::integer >= 1, 'devices by push service');

-- 9. The log.
select is((select array_agg(distinct a.action order by a.action) from public.admin_list_actions() a),
  array['broadcast.send', 'challenge.cancel', 'challenge.start', 'content.remove', 'error.resolve', 'mute.lift', 'mute.set'],
  'every step is in the log');

-- 10. The week's photos.
select pg_temp.as('2');
select is((public.my_week_recap()->'photos'->0->>'reactions')::integer, 1, 'the week lists its photos with their reactions');
select pg_temp.as('3');
select is(jsonb_array_length(public.my_week_recap()->'photos'), 0, 'and only one''s own');
reset role;

select * from finish();
rollback;
