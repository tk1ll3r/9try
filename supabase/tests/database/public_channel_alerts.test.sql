-- Disposable local database only; all fixtures roll back.
-- 0120: a Google account's name, the days people are around, the newcomer's greeting, the public channel's one
-- line per person with a push at most every 15 minutes, and friends' new posts as one line pushed hourly.
begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

create temp table kicks(id serial);
create or replace function private.kick_push_worker() returns void language sql as $$ insert into pg_temp.kicks default values $$;
select set_config('test.hall', (select id from public.conversations where kind = 'public')::text, true);
create function pg_temp.hall() returns uuid language sql stable as $$ select current_setting('test.hall')::uuid $$;
create function pg_temp.as(p_user text) returns void language sql as $$ select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000a' || p_user, true) $$;
create function pg_temp.key(p_user text) returns text language sql stable as $$ select 'chat:' || pg_temp.hall()::text || ':00000000-0000-4000-8000-0000000000a' || p_user $$;
delete from public.messages where conversation_id = pg_temp.hall();

-- 1. Three people who were around this week, made with test addresses (no greeting for those).
insert into auth.users(id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000a' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'alert-' || n || '@example.invalid',
  case when n = 1 then '{"full_name": "Lan Nguyễn"}'::jsonb else '{}'::jsonb end
from generate_series(1, 3) n;
select is((select display_name from public.profiles where id = '00000000-0000-4000-8000-0000000000a1'), 'Lan Nguyễn', 'a Google account starts with the name Google gives');
select is((select count(*)::integer from public.messages where conversation_id = pg_temp.hall()), 0, 'a made-up address is not greeted in the public channel');
update public.profiles set display_name = 'Bình' where id = '00000000-0000-4000-8000-0000000000a2';
update public.profiles set display_name = 'Châu' where id = '00000000-0000-4000-8000-0000000000a3';

-- 2. Being around.
set local role authenticated;
select pg_temp.as('1'); select public.touch_active_day(); select public.touch_active_day();
select pg_temp.as('2'); select public.touch_active_day();
reset role;
select is((select count(*)::integer from public.active_days where user_id in ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2')), 2, 'one line per person per day, however often the app opens');
insert into public.active_days(user_id, day) values ('00000000-0000-4000-8000-0000000000a3', current_date - 40);

-- 3. A real newcomer is greeted once, in their own name, and the people around are told.
insert into auth.users(id, instance_id, aud, role, email, raw_user_meta_data)
values ('00000000-0000-4000-8000-0000000000a9', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'newcomer@gmail.com', '{"name": "Duy"}');
select is((select count(*)::integer from public.messages where conversation_id = pg_temp.hall() and sender_id = '00000000-0000-4000-8000-0000000000a9'), 1, 'the newcomer''s greeting is in the public channel');
select is((select ref_path from public.messages where conversation_id = pg_temp.hall() and sender_id = '00000000-0000-4000-8000-0000000000a9'), '/chat/with/00000000-0000-4000-8000-0000000000a9', 'and opens a chat with them');
select is((select body from public.notifications where dedupe_key = pg_temp.key('1')), 'Duy vừa tham gia Gnouht Together', 'Lan, who was around, is told who joined');
select is((select count(*)::integer from public.notifications where dedupe_key = pg_temp.key('3')), 0, 'Châu, away for 40 days, is not');
select is((select status from public.reminders where idempotency_key = pg_temp.key('1')), 'pending', 'and Lan gets a push');

-- 4. A busy channel: the line keeps up, the push does not ring again within 15 minutes.
update public.reminders set status = 'delivered', delivered_at = now() where idempotency_key = pg_temp.key('1');
delete from pg_temp.kicks;
set local role authenticated;
select pg_temp.as('2');
select lives_ok($$select public.post_message('00000000-0000-4000-8000-0000000ab001', pg_temp.hall(), 'Chào Duy nha!')$$, 'Bình writes');
reset role;
select is((select body from public.notifications where dedupe_key = pg_temp.key('1')), 'Bình: Chào Duy nha!', 'Lan''s one line now shows Bình''s words');
select is((select count(*)::integer from public.notifications where user_id = '00000000-0000-4000-8000-0000000000a1' and category = 'public_chat'), 1, 'still one line for Lan');
select is((select status from public.reminders where idempotency_key = pg_temp.key('1')), 'delivered', 'and no second push within 15 minutes');
select is((select body from public.notifications where dedupe_key = pg_temp.key('2')), 'Duy vừa tham gia Gnouht Together', 'the writer is not told of their own words');

update public.reminders set delivered_at = now() - interval '16 minutes' where idempotency_key = pg_temp.key('1');
set local role authenticated;
select pg_temp.as('2');
select public.post_message('00000000-0000-4000-8000-0000000ab002', pg_temp.hall(), 'Có ai đi cà phê không?');
reset role;
select is((select status from public.reminders where idempotency_key = pg_temp.key('1')), 'pending', 'after 15 minutes a new line rings again');
select ok((select count(*) from pg_temp.kicks) >= 1, 'and the worker is called');

-- Read, then a new line: it rings at once.
update public.reminders set status = 'delivered', delivered_at = now() where idempotency_key = pg_temp.key('1');
set local role authenticated;
select pg_temp.as('1');
select public.mark_conversation_read(pg_temp.hall());
reset role;
select is((select count(*)::integer from public.notifications where dedupe_key = pg_temp.key('1')), 0, 'reading the channel removes its line');
set local role authenticated;
select pg_temp.as('2');
select public.post_message('00000000-0000-4000-8000-0000000ab003', pg_temp.hall(), 'Mình ở quán quen');
reset role;
select is((select status from public.reminders where idempotency_key = pg_temp.key('1')), 'pending', 'a line after reading rings at once');

-- Muting the channel keeps its lines out.
insert into public.conversation_settings(conversation_id, user_id, muted_until) values (pg_temp.hall(), '00000000-0000-4000-8000-0000000000a1', now() + interval '1 day')
on conflict (conversation_id, user_id) do update set muted_until = excluded.muted_until;
delete from public.notifications where dedupe_key = pg_temp.key('1');
set local role authenticated;
select pg_temp.as('2');
select public.post_message('00000000-0000-4000-8000-0000000ab004', pg_temp.hall(), 'Thêm một tin');
reset role;
select is((select count(*)::integer from public.notifications where dedupe_key = pg_temp.key('1')), 0, 'someone who muted the channel is not told');

-- 5. Friends' new posts: one line, pushed at most once an hour; looking at the feed reads it.
insert into public.friendships(requester_id, addressee_id, status) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2', 'accepted'),
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a3', 'accepted');
insert into public.feed_posts(id, author_id, body) values ('00000000-0000-4000-8000-0000000af001', '00000000-0000-4000-8000-0000000000a2', 'Bài một');
select is((select title from public.notifications where dedupe_key = 'feedpost:00000000-0000-4000-8000-0000000000a1'), 'Bình vừa đăng bài', 'a friend''s post is told');
update public.reminders set status = 'delivered', delivered_at = now() where idempotency_key = 'feedpost:00000000-0000-4000-8000-0000000000a1';
insert into public.feed_posts(id, author_id, body) values ('00000000-0000-4000-8000-0000000af002', '00000000-0000-4000-8000-0000000000a3', 'Bài hai');
select is((select title from public.notifications where dedupe_key = 'feedpost:00000000-0000-4000-8000-0000000000a1'), 'Châu vừa đăng bài', 'another friend''s post updates the same line');
select is((select status from public.reminders where idempotency_key = 'feedpost:00000000-0000-4000-8000-0000000000a1'), 'delivered', 'without a second push within the hour');
set local role authenticated;
select pg_temp.as('1');
select lives_ok($$select public.mark_feed_seen()$$, 'Lan looks at the feed');
reset role;
select ok((select read_at is not null from public.notifications where dedupe_key = 'feedpost:00000000-0000-4000-8000-0000000000a1'), 'and the line is read');
select is(has_function_privilege('anon', 'public.touch_active_day()', 'EXECUTE'), false, 'a visitor does not count as around');

select * from finish();
rollback;
