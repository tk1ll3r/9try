-- Disposable local database only; all fixtures roll back.
-- When the database calls the push worker (0118). Each call is counted in a table here instead of sent.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into auth.users(id, instance_id, aud, role, email)
values ('00000000-0000-4000-8000-000000000e01','00000000-0000-0000-0000-000000000000','authenticated','authenticated','on-time@example.invalid');
create temp table kicks(id serial);
create or replace function private.kick_push_worker() returns void language sql as $$ insert into pg_temp.kicks default values $$;

-- Told at once: the worker is called, also when the same thing is told again (a second comment on a post).
select private.notify('00000000-0000-4000-8000-000000000e01', 'feed_comment', 'Kha bình luận bài viết của bạn', 'Đẹp', '/feed/p1', 'feedcomment:p1:kha');
select ok((select count(*) from pg_temp.kicks) >= 1, 'a new notification calls the worker');
delete from pg_temp.kicks;
select private.notify('00000000-0000-4000-8000-000000000e01', 'feed_comment', 'Kha bình luận bài viết của bạn', 'Đẹp quá', '/feed/p1', 'feedcomment:p1:kha');
select is((select count(*) from pg_temp.kicks), 1::bigint, 'telling again about the same thing calls it too');
select is((select status || ' ' || (due_at <= now()) from public.reminders where idempotency_key = 'feedcomment:p1:kha'), 'pending true', 'with its push due now');

-- Put off on purpose (a changed event: one push for a burst of changes): not called again until it is due.
select private.notify('00000000-0000-4000-8000-000000000e01', 'event_changed', 'An đã đổi một sự kiện', 'Học nhóm', '/calendar', 'evchange:e1', interval '1 minute');
delete from pg_temp.kicks;
select private.notify('00000000-0000-4000-8000-000000000e01', 'event_changed', 'An đã đổi một sự kiện', 'Học nhóm (phòng B)', '/calendar', 'evchange:e1', interval '1 minute');
select is((select count(*) from pg_temp.kicks), 0::bigint, 'a push put off is not sent at once');

-- The job of every five seconds calls the worker only when something is due.
update public.reminders set status = 'delivered' where idempotency_key = 'feedcomment:p1:kha';
delete from pg_temp.kicks;
select private.push_due();
select is((select count(*) from pg_temp.kicks), 0::bigint, 'with nothing due, the worker is not called');
update public.reminders set due_at = now() - interval '1 second' where idempotency_key = 'evchange:e1';
select private.push_due();
select is((select count(*) from pg_temp.kicks), 1::bigint, 'a push put off is sent once it is due');

-- An entry that has been tried five times is not worth a call.
update public.reminders set status = 'pending', attempts = 5 where idempotency_key = 'evchange:e1';
delete from pg_temp.kicks;
select private.push_due();
select is((select count(*) from pg_temp.kicks), 0::bigint, 'an entry given up on does not call the worker');

-- A reminder at a time ("Sắp diễn ra", a personal reminder) goes into the inbox and out as a push.
insert into public.reminders(user_id, category, due_at, payload, idempotency_key)
values ('00000000-0000-4000-8000-000000000e01', 'personal_reminder', now() - interval '3 seconds', '{"title":"Học bài","action_path":"/me/organizer"}', 'mine:1');
select private.push_due();
select is((select title from public.notifications where dedupe_key = 'mine:1'), 'Học bài', 'a reminder that came due reaches the inbox');
select ok((select count(*) from pg_temp.kicks) >= 1, 'and the worker is called for its push');

set local role authenticated;
select throws_ok($$ select private.push_due() $$, '42501', null, 'a signed-in user cannot run the job');
reset role;

select * from finish();
rollback;
