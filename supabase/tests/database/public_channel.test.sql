-- Disposable local database only; all fixtures roll back.
-- d1 is an app admin, d2 and d3 are ordinary accounts, d1 and d2 are friends.
begin;
create extension if not exists pgtap with schema extensions;
select plan(30);

insert into auth.users(id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000000d0' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pub-' || n || '@example.invalid'
from generate_series(1, 3) n;
update public.profiles set display_name = 'Quản trị' where id = '00000000-0000-4000-8000-000000000d01';
update public.profiles set display_name = 'Bình' where id = '00000000-0000-4000-8000-000000000d02';
update public.profiles set display_name = 'Châu' where id = '00000000-0000-4000-8000-000000000d03';
insert into public.feature_grants(user_id, feature) values ('00000000-0000-4000-8000-000000000d01', 'app_admin');
insert into public.friendships(requester_id, addressee_id, status) values ('00000000-0000-4000-8000-000000000d01', '00000000-0000-4000-8000-000000000d02', 'accepted');
create function pg_temp.as(p_user text) returns void language sql as $$ select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000d0' || p_user, true) $$;
-- Read once as the owner of the tables: an account reads conversations only through the functions.
select set_config('test.hall', (select id from public.conversations where kind = 'public')::text, true);
create function pg_temp.hall() returns uuid language sql stable as $$ select current_setting('test.hall')::uuid $$;
-- Whatever the channel already holds on this database (the transaction rolls back), so the counts are this file's own.
delete from public.messages where conversation_id = pg_temp.hall();
create function pg_temp.msg(p_n text) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-0000000d' || lpad(p_n, 4, '0'))::uuid $$;

select is((select count(*)::integer from public.conversations where kind = 'public'), 1, 'there is one public channel');
select throws_ok($$insert into public.conversations(kind, title) values ('public', 'Kênh thứ hai')$$, '23505', null, 'and never a second one');

-- 1. Everyone is in it.
set local role authenticated;
select pg_temp.as('3');
select is((select count(*)::integer from public.list_conversations() where kind = 'public'), 1, 'an account with no friends has the channel in its list');
select is((select title from public.list_conversations() where kind = 'public'), 'Kênh chung', 'under its name');
select pg_temp.as('2');
select lives_ok($$select public.post_message(pg_temp.msg('1'), pg_temp.hall(), 'Chào mọi người!')$$, 'anyone writes in it');
select pg_temp.as('3');
select is((select body from public.list_messages(pg_temp.hall()) where id = pg_temp.msg('1')), 'Chào mọi người!', 'and anyone reads it');
select is((select unread_count from public.list_conversations() where kind = 'public'), 1, 'a new line counts as unread');
select lives_ok($$select public.mark_conversation_read(pg_temp.hall())$$, 'and is read like any other conversation');
select is((select unread_count from public.list_conversations() where kind = 'public'), 0, 'after which nothing is unread');
reset role;
select is((select count(*)::integer from public.notifications where category = 'chat_message' and action_path = '/chat/' || pg_temp.hall()::text), 0, 'a line of the channel goes into nobody''s inbox');
select is((select count(*)::integer from realtime.messages where topic = 'public-chat:' || pg_temp.hall()::text), 1, 'it is told once, on the channel''s own topic');
select is((select count(*)::integer from realtime.messages where topic = 'user:00000000-0000-4000-8000-000000000d01' and event = 'chat'), 0, 'not to every person');
set local role authenticated;

-- An account that never opened it counts the last three days, not everything ever written.
reset role;
insert into public.messages(id, conversation_id, sender_id, body, created_at) values (pg_temp.msg('2'), pg_temp.hall(), '00000000-0000-4000-8000-000000000d02', 'Tin cũ', now() - interval '5 days');
set local role authenticated;
select pg_temp.as('1');
select is((select unread_count from public.list_conversations() where kind = 'public'), 1, 'an old line before the last three days does not count as unread');

-- The pace: five lines in ten seconds, then a wait. Sending the same line again is not a new line.
select pg_temp.as('3');
select public.post_message(pg_temp.msg(n::text), pg_temp.hall(), 'Dòng ' || n) from generate_series(10, 14) n;
select throws_ok($$select public.post_message(pg_temp.msg('15'), pg_temp.hall(), 'Dòng 15')$$, 'P0001', 'slow down', 'a sixth line within ten seconds waits');
select lives_ok($$select public.post_message(pg_temp.msg('14'), pg_temp.hall(), 'Dòng 14')$$, 'a line sent again after a lost answer is still fine');

-- 2. Pins: the admins pin in the channel.
select pg_temp.as('2');
select throws_ok($$select public.pin_message(pg_temp.msg('1'))$$, 'P0001', 'not allowed to pin', 'an ordinary account does not pin in the channel');
select is((select row(can_pin, can_moderate)::text from public.chat_permissions(pg_temp.hall())), '(f,f)', 'and is told so');
select pg_temp.as('1');
select is((select row(can_pin, can_moderate)::text from public.chat_permissions(pg_temp.hall())), '(t,t)', 'an admin may pin and look after the channel');
select lives_ok($$select public.post_message(pg_temp.msg('20'), pg_temp.hall(), 'Nội quy: tôn trọng nhau, không spam.')$$, 'the admin writes the rules');
select lives_ok($$select public.pin_message(pg_temp.msg('20'))$$, 'and pins them');
select lives_ok($$select public.pin_message(pg_temp.msg('20'))$$, 'pinning twice changes nothing');
select pg_temp.as('3');
select is((select body || ' · ' || pinned_by_name || ' · ' || can_pin::text from public.list_pinned_messages(pg_temp.hall())), 'Nội quy: tôn trọng nhau, không spam. · Quản trị · false', 'everyone sees the pinned rules and who pinned them');
select pg_temp.as('1');
reset role;
insert into public.messages(id, conversation_id, sender_id, body) select pg_temp.msg((30 + n)::text), pg_temp.hall(), '00000000-0000-4000-8000-000000000d01', 'Ghim ' || n from generate_series(1, 10) n;
set local role authenticated;
select pg_temp.as('1');
select public.pin_message(pg_temp.msg((30 + n)::text)) from generate_series(1, 9) n;
select throws_ok($$select public.pin_message(pg_temp.msg('40'))$$, 'P0001', 'too many pins', 'ten pins at most');

-- The admin takes back anyone's line in the channel; a line taken back is no longer pinned.
select lives_ok($$select public.delete_message(pg_temp.msg('1'))$$, 'an admin takes back someone else''s line');
select lives_ok($$select public.delete_message(pg_temp.msg('20'))$$, 'and their own pinned one');
select is((select count(*)::integer from public.list_pinned_messages(pg_temp.hall()) where id = pg_temp.msg('20')), 0, 'which leaves the pins');
select pg_temp.as('2');
select throws_ok($$select public.delete_message(pg_temp.msg('10'))$$, 'P0001', 'message not found', 'an ordinary account cannot take back someone else''s line');

-- Blocking: a person does not see the lines of someone they blocked.
reset role;
insert into public.blocks(blocker_id, blocked_id) values ('00000000-0000-4000-8000-000000000d02', '00000000-0000-4000-8000-000000000d03');
set local role authenticated;
select pg_temp.as('2');
select is((select count(*)::integer from public.list_messages(pg_temp.hall()) where sender_id = '00000000-0000-4000-8000-000000000d03'), 0, 'the lines of a blocked person are left out');

-- Pins in a direct conversation: either of the two.
select pg_temp.as('1');
select set_config('test.direct', public.open_direct_conversation('00000000-0000-4000-8000-000000000d02')::text, true);
select public.send_message(pg_temp.msg('50'), current_setting('test.direct')::uuid, 'Địa chỉ: 12 Lý Thường Kiệt');
select pg_temp.as('2');
select lives_ok($$select public.pin_message(pg_temp.msg('50'))$$, 'in a direct conversation either person pins');
select pg_temp.as('3');
select throws_ok($$select public.list_pinned_messages(current_setting('test.direct')::uuid)$$, 'P0001', 'not a participant', 'nobody else sees its pins');

select * from finish();
rollback;
