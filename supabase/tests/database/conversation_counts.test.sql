-- Disposable local database only; all fixtures roll back.
-- 0112: the list of conversations counts each conversation's newest thousand messages at most.
-- a = 951, b = 952 (friends).
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

insert into auth.users(id, instance_id, aud, role, email)
values
 ('00000000-0000-4000-8000-000000000951','00000000-0000-0000-0000-000000000000','authenticated','authenticated','counts-a@example.invalid'),
 ('00000000-0000-4000-8000-000000000952','00000000-0000-0000-0000-000000000000','authenticated','authenticated','counts-b@example.invalid');
insert into public.friendships(requester_id, addressee_id, status)
values ('00000000-0000-4000-8000-000000000951','00000000-0000-4000-8000-000000000952','accepted');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000951',true);
select set_config('test.direct',public.open_direct_conversation('00000000-0000-4000-8000-000000000952')::text,true);
reset role;

-- A short run of messages from b: counted exactly.
insert into public.messages(id, conversation_id, sender_id, body, created_at)
select gen_random_uuid(), current_setting('test.direct')::uuid, '00000000-0000-4000-8000-000000000952', 'tin ' || n, now() - make_interval(secs => 2000 + n)
from generate_series(1, 7) n;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000951',true);
select is((select unread_count from public.list_conversations() where id = current_setting('test.direct')::uuid), 7, 'a few unread messages are counted exactly');
select is((select recent_messages from public.list_conversations() where id = current_setting('test.direct')::uuid), 7, 'and so are the fortnight''s');
reset role;

-- A flood of them: the counts stop at a thousand, the newest message still names the conversation.
insert into public.messages(id, conversation_id, sender_id, body, created_at)
select gen_random_uuid(), current_setting('test.direct')::uuid, '00000000-0000-4000-8000-000000000952', 'nhiều ' || n, now() - make_interval(secs => n)
from generate_series(1, 1200) n;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000951',true);
select is((select unread_count from public.list_conversations() where id = current_setting('test.direct')::uuid), 1000, 'many unread messages are counted up to a thousand');
select is((select recent_messages from public.list_conversations() where id = current_setting('test.direct')::uuid), 1000, 'the fortnight''s count stops there too');
select is((select last_message_body from public.list_conversations() where id = current_setting('test.direct')::uuid), 'nhiều 1', 'the newest message is the one shown');
-- Read: nothing unread, whatever the number before.
select public.mark_conversation_read(current_setting('test.direct')::uuid);
select is((select unread_count from public.list_conversations() where id = current_setting('test.direct')::uuid), 0, 'reading brings it to zero');

select * from finish();
rollback;
