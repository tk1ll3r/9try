-- Disposable local database only; all fixtures roll back.
-- h1 posts; h2 becomes h1's friend today; h3 has been h1's friend since before 0102.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

insert into auth.users(id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-0000000005a' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'hist-' || n || '@example.invalid'
from generate_series(1, 3) n;
create function pg_temp.u(p text) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-0000000005a' || p)::uuid $$;
create function pg_temp.p(p text) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-0000000005b' || p)::uuid $$;
create function pg_temp.as(p text) returns void language sql as $$ select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000005a' || p, true) $$;

-- The old friendship, as one made before 0102: no start recorded.
insert into public.friendships(requester_id, addressee_id, status) values (pg_temp.u('3'), pg_temp.u('1'), 'accepted');
update public.friendships set history_since = null where requester_id = pg_temp.u('3');
-- A request accepted today.
insert into public.friendships(requester_id, addressee_id, status) values (pg_temp.u('2'), pg_temp.u('1'), 'pending');
update public.friendships set status = 'accepted', responded_at = now() where requester_id = pg_temp.u('2');

insert into public.feed_posts(id, author_id, body, created_at) values
  (pg_temp.p('1'), pg_temp.u('1'), 'Tháng trước', now() - interval '30 days'),
  (pg_temp.p('2'), pg_temp.u('1'), 'Ba ngày trước', now() - interval '3 days'),
  (pg_temp.p('3'), pg_temp.u('1'), 'Hôm nay', now());
insert into public.moments(id, owner_id, path, width, height, audience, created_at, expires_at) values
  (pg_temp.p('4'), pg_temp.u('1'), pg_temp.u('1') || '/' || pg_temp.p('4') || '.jpg', 10, 10, 'friends', now() - interval '30 days', now() - interval '29 days'),
  (pg_temp.p('5'), pg_temp.u('1'), pg_temp.u('1') || '/' || pg_temp.p('5') || '.jpg', 10, 10, 'friends', now() - interval '2 days', now() - interval '1 day');
create function pg_temp.feed() returns text language sql stable as $$
  select coalesce(string_agg(body, ',' order by created_at), '') from public.list_feed() where author_id = '00000000-0000-4000-8000-0000000005a1'
$$;

select isnt((select history_since from public.friendships where requester_id = pg_temp.u('2')), null, 'a friendship accepted now records when it began');
select is((select new_friend_history from public.profiles where id = pg_temp.u('1')), 'week', 'by default a new friend sees one week back');

set local role authenticated;
-- 1. The default: the 7 days before the friendship.
select pg_temp.as('2');
select is(pg_temp.feed(), 'Ba ngày trước,Hôm nay', 'a new friend sees the posts of the last 7 days and on');
select throws_ok($$select * from public.get_feed_post(pg_temp.p('1'))$$, 'P0001', 'post not found', 'and cannot open an older one');
reset role;
select ok(not private.can_see_moment_archive(pg_temp.p('4'), pg_temp.u('2')), 'nor see an older photo in the archive');
set local role authenticated;
reset role;
select ok(private.can_see_moment_archive(pg_temp.p('5'), pg_temp.u('2')), 'a photo of two days ago is seen');
set local role authenticated;
select pg_temp.as('3');
select is(pg_temp.feed(), 'Tháng trước,Ba ngày trước,Hôm nay', 'a friend from before sees everything, as before');

-- 2. Only from today.
select pg_temp.as('1');
select throws_ok($$select public.set_new_friend_history('forever')$$, 'P0001', 'invalid choice', 'only the three choices');
select lives_ok($$select public.set_new_friend_history('none')$$, 'the author chooses: only from the day of the friendship');
select is(public.my_new_friend_history(), 'none', 'and reads the choice back');
select pg_temp.as('2');
select is(pg_temp.feed(), 'Hôm nay', 'the new friend now sees only today''s');
reset role;
-- A row from before 0104, when nothing checked the name.
alter table public.profiles drop constraint profiles_timezone_known;
update public.profiles set timezone = 'Not/AZone' where id = pg_temp.u('1');
set local role authenticated;
select is(pg_temp.feed(), 'Hôm nay', 'a time zone Postgres does not know counts as UTC, and the friend''s feed still works');

-- 3. Everything.
select pg_temp.as('1');
select public.set_new_friend_history('all');
select pg_temp.as('2');
select is(pg_temp.feed(), 'Tháng trước,Ba ngày trước,Hôm nay', 'with "all" the new friend sees everything');
reset role;
select ok(private.can_see_moment_archive(pg_temp.p('4'), pg_temp.u('2')), 'old photos too');
set local role authenticated;

-- 0104: a new name must be one Postgres knows.
reset role;
alter table public.profiles add constraint profiles_timezone_known check (public.is_known_time_zone(timezone)) not valid;
select throws_ok($$update public.profiles set timezone = 'Mars/Olympus' where id = '00000000-0000-4000-8000-0000000005a2'$$, '23514', null, 'an unknown time zone is refused');
select lives_ok($$update public.profiles set timezone = 'Europe/Paris' where id = '00000000-0000-4000-8000-0000000005a2'$$, 'a real one is kept');

select * from finish();
rollback;
