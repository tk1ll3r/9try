-- Disposable local database only; all fixtures roll back.
-- 0121: focus sessions count as practice and show "Học bài"; the week in numbers; the Sunday evening line.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

insert into auth.users(id, instance_id, aud, role, email)
values ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'focus@example.invalid');
update public.profiles set timezone = 'Asia/Ho_Chi_Minh' where id = '00000000-0000-4000-8000-0000000000b1';
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000b1', true);

set local role authenticated;
select lives_ok($$select public.meditation_start('00000000-0000-4000-8000-0000000000c1', 1500, null, 'study')$$, 'a focus session of 25 minutes starts');
reset role;
select is((select kind from public.meditation_sessions where id = '00000000-0000-4000-8000-0000000000c1'), 'study', 'kept as focus');
select is((select mode from public.activity_modes where user_id = '00000000-0000-4000-8000-0000000000b1'), 'studying', 'friends see "Học bài"');
set local role authenticated;
select throws_ok($$select public.meditation_start('00000000-0000-4000-8000-0000000000c2', 1500, null, 'gaming')$$, 'P0001', 'invalid meditation kind', 'other kinds are refused');

-- The week in numbers.
reset role;
insert into public.meditation_days(user_id, day, seconds) values ('00000000-0000-4000-8000-0000000000b1', (now() at time zone 'Asia/Ho_Chi_Minh')::date - 2, 1200)
on conflict (user_id, day) do update set seconds = excluded.seconds;
insert into public.meditation_days(user_id, day, seconds) values ('00000000-0000-4000-8000-0000000000b1', (now() at time zone 'Asia/Ho_Chi_Minh')::date - 9, 9999)
on conflict (user_id, day) do update set seconds = excluded.seconds;
set local role authenticated;
select ok((public.my_week_recap()->>'practice_seconds')::integer >= 1200 and (public.my_week_recap()->>'practice_seconds')::integer < 9999, 'practice counts the last seven days only');
select is((public.my_week_recap()->>'moments')::integer, 0, 'no photos this week');
reset role;

-- Sunday 19:00 on the person's clock: one line, once a week.
insert into public.active_days(user_id, day) values ('00000000-0000-4000-8000-0000000000b1', current_date) on conflict do nothing;
create temp table clock(at timestamptz);
select private.send_weekly_recaps();
select ok((select count(*) from public.notifications where category = 'weekly_recap' and user_id = '00000000-0000-4000-8000-0000000000b1')
  = case when extract(isodow from now() at time zone 'Asia/Ho_Chi_Minh') = 7 and extract(hour from now() at time zone 'Asia/Ho_Chi_Minh') = 19 then 1 else 0 end,
  'told only on Sunday at 19:00 of their own time');
update public.profiles set timezone = (
  select z.name from pg_timezone_names z
  where extract(isodow from now() at time zone z.name) = 7 and extract(hour from now() at time zone z.name) = 19 and z.name like 'Etc/GMT%'
  limit 1) where id = '00000000-0000-4000-8000-0000000000b1'
  and exists(select 1 from pg_timezone_names z where extract(isodow from now() at time zone z.name) = 7 and extract(hour from now() at time zone z.name) = 19 and z.name like 'Etc/GMT%');
select private.send_weekly_recaps();
select private.send_weekly_recaps();
select ok((select count(*) from public.notifications where category = 'weekly_recap' and user_id = '00000000-0000-4000-8000-0000000000b1') <= 1, 'never twice in a week');
select is(has_function_privilege('anon', 'public.my_week_recap()', 'EXECUTE'), false, 'only for the person signed in');

select * from finish();
rollback;
