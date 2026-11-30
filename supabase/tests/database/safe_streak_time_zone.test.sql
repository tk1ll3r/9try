-- Disposable local database only; all fixtures roll back.
-- z1 has a streak and a time zone stored before 0104 that Postgres does not know; z2 is z1's friend.
begin;
create extension if not exists pgtap with schema extensions;
select plan(2);

insert into auth.users(id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-0000000007a' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zone-' || n || '@example.invalid'
from generate_series(1, 2) n;
insert into public.friendships(requester_id, addressee_id, status) values ('00000000-0000-4000-8000-0000000007a1', '00000000-0000-4000-8000-0000000007a2', 'accepted');
insert into public.moment_post_days(owner_id, post_day)
select '00000000-0000-4000-8000-0000000007a1', (now() at time zone 'UTC')::date - n from generate_series(0, 3) n;
alter table public.profiles drop constraint profiles_timezone_known;
update public.profiles set timezone = 'Not/AZone' where id = '00000000-0000-4000-8000-0000000007a1';

select is(private.moment_streak_days('00000000-0000-4000-8000-0000000007a1'), 4, 'a wrong time zone counts as UTC: the streak is still counted');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000007a2', true);
select lives_ok($$select * from public.list_moment_streak_badges()$$, 'and a friend''s screen still loads the badges');

select * from finish();
rollback;
