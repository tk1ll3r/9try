-- Disposable local database only; fixtures roll back.
-- 0078: habits and notes left the app. Nothing is read or written through the API, and the rows stay.
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

insert into auth.users(id, instance_id, aud, role, email)
values ('00000000-0000-4000-8000-000000000781','00000000-0000-0000-0000-000000000000','authenticated','authenticated','retired-habit@example.invalid');
-- What an older build left behind: a note, a habit and one day it was done. The owner's own rows, written
-- past the new rule the way they were written before it.
insert into public.personal_notes(id, owner_id, title, body) values ('00000000-0000-4000-8000-0000000078a1','00000000-0000-4000-8000-000000000781','Họp nhóm','Phòng B4.14');
alter table public.personal_tasks drop constraint personal_tasks_no_new_habits;
insert into public.personal_tasks(id, owner_id, title, priority, recurrence) values ('00000000-0000-4000-8000-0000000078b1','00000000-0000-4000-8000-000000000781','Đọc 20 phút','medium','daily');
alter table public.personal_tasks add constraint personal_tasks_no_new_habits check (recurrence = 'none') not valid;
insert into public.routine_completions(task_id, completion_date) values ('00000000-0000-4000-8000-0000000078b1', current_date);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000781',true);
select throws_ok($$ select * from public.list_notes_for_me() $$, '42501', null, 'notes are not listed');
select throws_ok($$ select public.share_note('00000000-0000-4000-8000-0000000078a1', '{}'::uuid[], '{}'::uuid[], 'view') $$, '42501', null, 'a note cannot be shared');
select throws_ok($$ select * from public.personal_notes $$, '42501', null, 'the notes table is not read directly');
select throws_ok($$ insert into public.personal_notes(owner_id, title, body) values ('00000000-0000-4000-8000-000000000781', 'x', 'y') $$, '42501', null, 'a note cannot be written');
select throws_ok($$ select public.complete_routine('00000000-0000-4000-8000-0000000078b1') $$, '42501', null, 'a habit cannot be marked done');
select throws_ok($$ select public.undo_routine_completion('00000000-0000-4000-8000-0000000078b1') $$, '42501', null, 'nor taken back');
select throws_ok($$ select * from public.routine_completions $$, '42501', null, 'the completions are not read directly');
select throws_ok($$ insert into public.personal_tasks(owner_id, title, priority, recurrence) values ('00000000-0000-4000-8000-000000000781', 'Chạy bộ', 'medium', 'weekly') $$, '23514', null, 'a new habit is refused');
select lives_ok($$ insert into public.personal_tasks(owner_id, title, priority) values ('00000000-0000-4000-8000-000000000781', 'Nộp bài', 'medium') $$, 'a one-off task is still added');
select is((select jsonb_array_length(public.export_my_data()->'notes')), 1, 'the export still gives the person their notes');
select is((select jsonb_array_length(public.export_my_data()->'routine_completions')), 1, 'and the days their habits were done');
reset role;
select is((select count(*) from public.personal_tasks where recurrence <> 'none' and owner_id = '00000000-0000-4000-8000-000000000781'), 1::bigint, 'the habit row itself stays');

select * from finish();
rollback;
