-- Disposable local database only; all fixtures roll back.
-- 0119: the landing page's hours, error reports, reports of content and the admin's answer, the public-channel
-- mute, and the location policies. f1 is an app admin, f2 and f3 ordinary accounts, f1 and f2 friends.
begin;
create extension if not exists pgtap with schema extensions;
select plan(34);
-- These calls stand for the gateway: dual mode inside this rolled-back transaction (0131 makes v3 the default;
-- the signed door itself is tested in gateway_attestation_v3.test.sql).
update private.crypto_settings set attestation_mode = 'dual' where singleton;

insert into auth.users(id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000000f0' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'safe-' || n || '@example.invalid'
from generate_series(1, 3) n;
insert into auth.users(id, instance_id, aud, role, email)
values ('00000000-0000-4000-8000-000000000f09', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'robot@test.invalid');
update public.profiles set display_name = 'Quản trị' where id = '00000000-0000-4000-8000-000000000f01';
update public.profiles set display_name = 'Bình' where id = '00000000-0000-4000-8000-000000000f02';
update public.profiles set display_name = 'Châu' where id = '00000000-0000-4000-8000-000000000f03';
insert into public.feature_grants(user_id, feature) values ('00000000-0000-4000-8000-000000000f01', 'app_admin');
insert into public.friendships(requester_id, addressee_id, status) values ('00000000-0000-4000-8000-000000000f01', '00000000-0000-4000-8000-000000000f02', 'accepted');
create function pg_temp.as(p_user text) returns void language sql as $$ select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000f0' || p_user, true) $$;
select set_config('test.hall', (select id from public.conversations where kind = 'public')::text, true);
create function pg_temp.hall() returns uuid language sql stable as $$ select current_setting('test.hall')::uuid $$;
create function pg_temp.msg(p_n text) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-0000000f' || lpad(p_n, 4, '0'))::uuid $$;

-- 1. The landing page's hours. Actions of a test account are not counted.
select private.refresh_public_hourly_activity();
select set_config('test.before', (select hourly_activity::text from public.public_site_metrics where singleton), true);
insert into public.messages(id, conversation_id, sender_id, body, created_at)
values (pg_temp.msg('901'), pg_temp.hall(), '00000000-0000-4000-8000-000000000f02', 'Chào', date_trunc('day', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh' - interval '1 day' + interval '21 hours 10 minutes'),
       (pg_temp.msg('902'), pg_temp.hall(), '00000000-0000-4000-8000-000000000f09', 'Bot', date_trunc('day', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh' - interval '1 day' + interval '21 hours 20 minutes');
select private.refresh_public_hourly_activity();
select is(array_length((select hourly_activity from public.public_site_metrics where singleton), 1), 24, 'one count for each hour of the day');
select is((select hourly_activity[22] from public.public_site_metrics where singleton) - (current_setting('test.before')::integer[])[22], 1,
  'a message at 21:10 Vietnam time counts in the 21h slot, and one of a test account does not');
set local role anon;
select is(array_length((select hourly_activity from public.get_public_site_metrics()), 1), 24, 'a visitor reads the hours with the other numbers');
reset role;

-- A page opening counts once per visitor per half hour; without an address it counts as before.
select set_config('test.visits', (select landing_page_views::text from public.public_site_metrics where singleton), true);
select set_config('request.headers', '{"x-forwarded-for": "203.0.113.7, 10.0.0.1"}', true);
set local role anon;
select is((select total_visits from public.record_public_landing_view()), current_setting('test.visits')::bigint + 1, 'a visitor''s first opening counts');
select is((select total_visits from public.record_public_landing_view()), current_setting('test.visits')::bigint + 1, 'opening again within half an hour does not');
reset role;
select set_config('request.headers', '{"x-forwarded-for": "198.51.100.4"}', true);
set local role anon;
select is((select total_visits from public.record_public_landing_view()), current_setting('test.visits')::bigint + 2, 'another visitor counts');
reset role;
select ok(not exists(select 1 from private.landing_view_marks where mark like '%203.0.113.7%'), 'the address itself is never kept');
select set_config('request.headers', '', true);

-- 2. Errors from devices: one line per kind of error, counted.
set local role anon;
select lives_ok($$select public.report_client_error('error', 'TypeError: x is undefined', 'at a (/assets/index.js:1:2)', '/chat/1?token=abc#x', 'b1', 'Safari · iPhone')$$, 'a visitor may report an error');
select lives_ok($$select public.report_client_error('error', 'TypeError:   x is undefined', 'at a (/assets/index.js:1:2)', '/chat/2', 'b1', 'Chrome · Android')$$, 'the same error again');
reset role;
select is((select count::integer from private.client_errors where message = 'TypeError: x is undefined'), 2, 'the same error is one line, counted twice');
select is((select path from private.client_errors where message = 'TypeError: x is undefined'), '/chat/2', 'its path is kept without a query');
select is(has_function_privilege('authenticated', 'public.report_client_error(text,text,text,text,text,text)', 'EXECUTE'), true, 'signed-in people report too');

-- 3. Reports.
set local role authenticated;
select pg_temp.as('3');
select lives_ok($$select public.post_message(pg_temp.msg('1'), pg_temp.hall(), 'Mua hàng giá rẻ tại spam.example')$$, 'Châu writes in the public channel');
select pg_temp.as('2');
select throws_ok($$select public.report_content('message', pg_temp.msg('1'), 'nonsense')$$, 'P0001', 'invalid report', 'a reason is one of the four');
select lives_ok($$select public.report_content('message', pg_temp.msg('1'), 'spam', 'Quảng cáo')$$, 'Bình reports the message');
select lives_ok($$select public.report_content('message', pg_temp.msg('1'), 'spam')$$, 'reporting it again changes nothing');
select pg_temp.as('3');
select throws_ok($$select public.report_content('message', pg_temp.msg('1'), 'spam')$$, 'P0001', 'invalid report', 'nobody reports their own words');
select throws_ok($$select public.admin_list_reports()$$, 'P0001', 'not allowed', 'only an admin reads the reports');
reset role;
select is((select count(*)::integer from public.content_reports where target_id = pg_temp.msg('1')), 1, 'one report is kept');
select is((select excerpt from public.content_reports where target_id = pg_temp.msg('1')), 'Mua hàng giá rẻ tại spam.example', 'with what the message said');
select is((select count(*)::integer from public.notifications where dedupe_key = 'report:message:' || pg_temp.msg('1')::text and user_id = '00000000-0000-4000-8000-000000000f01'), 1, 'the admin is told');
select ok(not exists(select 1 from public.notifications where dedupe_key like 'report:%' and user_id <> '00000000-0000-4000-8000-000000000f01'), 'and only the admin');

-- Ten a day at most.
insert into public.content_reports(reporter_id, target_kind, target_id, reason)
select '00000000-0000-4000-8000-000000000f02', 'wish', gen_random_uuid(), 'spam' from generate_series(1, 9);
set local role authenticated;
select pg_temp.as('2');
select throws_ok($$select public.report_content('message', pg_temp.msg('1'), 'other')$$, 'P0001', 'report limit reached', 'the eleventh report of a day is refused');

-- The admin: the list, then removal with a mute.
select pg_temp.as('1');
select is((select reports from public.admin_list_reports() where target_id = pg_temp.msg('1')), 1, 'the admin sees the reported message');
select is((select owner_name from public.admin_list_reports() where target_id = pg_temp.msg('1')), 'Châu', 'and who wrote it');
select lives_ok($$select public.admin_resolve_report('message', pg_temp.msg('1'), 'remove', 60)$$, 'the admin removes it and mutes the writer for an hour');
reset role;
select ok((select deleted_at is not null from public.messages where id = pg_temp.msg('1')), 'the message is taken back');
select is((select status from public.content_reports where target_id = pg_temp.msg('1')), 'removed', 'the report is closed');
select ok((select read_at is not null from public.notifications where dedupe_key = 'report:message:' || pg_temp.msg('1')::text), 'and leaves the admin''s unread');
set local role authenticated;
select pg_temp.as('3');
select throws_ok($$select public.post_message(pg_temp.msg('2'), pg_temp.hall(), 'Lại là tôi')$$, 'P0001', 'public chat muted', 'a muted writer cannot write in the public channel');
select pg_temp.as('1');
select lives_ok($$select public.mute_public_chat_user('00000000-0000-4000-8000-000000000f03', 0)$$, 'the admin lifts the mute');
select pg_temp.as('2');
select throws_ok($$select public.mute_public_chat_user('00000000-0000-4000-8000-000000000f03', 60)$$, 'P0001', 'not allowed', 'only an admin mutes');
select pg_temp.as('3');
select lives_ok($$select public.post_message(pg_temp.msg('3'), pg_temp.hall(), 'Xin lỗi mọi người')$$, 'and the writer is back');
reset role;

-- 4. Shared locations: each policy is the only one for its command.
select is((select count(*)::integer from pg_policies where schemaname = 'public' and tablename in ('location_sessions', 'location_positions', 'personal_notes')
  group by tablename, cmd order by count(*) desc limit 1), 1, 'one policy per command on the old tables');

select * from finish();
rollback;
