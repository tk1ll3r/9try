-- Disposable local database only; all fixtures roll back.
-- a = f01 asks for suggestions and posts. b = f02 is a friend, c = f03 has a request pending with a,
-- d = f04 blocked a, k = f05 is @kvie, z = f06 is suspended, n = f07 has no username,
-- e = f08 and g = f09 are strangers (e is also a friend of b).
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

insert into auth.users(id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000000f0' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'suggest-' || n || '@example.invalid'
from generate_series(1, 9) n;
update public.profiles p set display_name = x.name, username = x.username
from (values ('f01', 'An', 'an_test'), ('f02', 'Bình', 'binh_test'), ('f03', 'Chi', 'chi_test'), ('f04', 'Dũng', 'dung_test'),
  ('f05', 'Kvie', 'KVie'), ('f06', 'Zô', 'zo_test'), ('f07', 'Nam', null), ('f08', 'Em', 'em_test'), ('f09', 'Giang', 'giang_test')) x(id, name, username)
where p.id = ('00000000-0000-4000-8000-000000000' || x.id)::uuid;
update auth.users set banned_until = now() + interval '1 day' where id = '00000000-0000-4000-8000-000000000f06';
insert into public.friendships(requester_id, addressee_id, status) values
  ('00000000-0000-4000-8000-000000000f01', '00000000-0000-4000-8000-000000000f02', 'accepted'),
  ('00000000-0000-4000-8000-000000000f03', '00000000-0000-4000-8000-000000000f01', 'pending'),
  ('00000000-0000-4000-8000-000000000f02', '00000000-0000-4000-8000-000000000f08', 'accepted');
insert into public.blocks(blocker_id, blocked_id) values ('00000000-0000-4000-8000-000000000f04', '00000000-0000-4000-8000-000000000f01');

create function pg_temp.as(p_user text) returns void language sql as $$ select set_config('request.jwt.claim.sub', p_user, true) $$;

-- Suggestions.
select ok(private.never_suggested('kvie') and private.never_suggested('KVIE') and not private.never_suggested('kvie2'), '@kvie is kept out, in any case, and only that name');
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000f01');
select is((select array_agg(username order by username) from public.suggest_friends(10)), array['em_test', 'giang_test'],
  'only people with a username and no friendship, request, block or suspension are offered, never @kvie');
select is((select count(*) from public.suggest_friends()), 2::bigint, 'three at most by default, fewer when fewer are left');
select is((select count(*) from public.suggest_friends(1)), 1::bigint, 'the count is respected');
select is((select mutual from public.suggest_friends(10) where username = 'em_test'), 1, 'a friend in common is counted');
select is((select mutual from public.suggest_friends(10) where username = 'giang_test'), 0, 'and none is none');
select pg_temp.as('00000000-0000-4000-8000-000000000f09');
select ok(not exists(select 1 from public.suggest_friends(10) where lower(username) = 'kvie'), '@kvie is not offered to anyone else either');
select pg_temp.as('');
select throws_ok($$select * from public.suggest_friends()$$, 'P0001', 'not authenticated', 'nobody signed in gets no suggestions');
reset role;
select ok(not has_function_privilege('anon', 'public.suggest_friends(integer)', 'execute'), 'and the anonymous role cannot call it');

-- A new post tells the author's friends.
insert into public.friendships(requester_id, addressee_id, status) values ('00000000-0000-4000-8000-000000000f04', '00000000-0000-4000-8000-000000000f09', 'accepted');
delete from public.blocks;
insert into public.friendships(requester_id, addressee_id, status) values ('00000000-0000-4000-8000-000000000f01', '00000000-0000-4000-8000-000000000f04', 'accepted');
insert into public.blocks(blocker_id, blocked_id) values ('00000000-0000-4000-8000-000000000f04', '00000000-0000-4000-8000-000000000f01');
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000f01');
select lives_ok($$select public.post_to_feed('00000000-0000-4000-8000-0000000000f1', '  Ai   đi cà phê không?  ')$$, 'a post is made');
reset role;
select is((select title || ' | ' || body || ' | ' || action_path from public.notifications where user_id = '00000000-0000-4000-8000-000000000f02' and category = 'feed_post'),
  'An vừa đăng bài | Ai đi cà phê không? | /feed/00000000-0000-4000-8000-0000000000f1', 'a friend is told who posted, with the start of the words');
select is((select array_agg(distinct user_id) from public.notifications where category = 'feed_post'), array['00000000-0000-4000-8000-000000000f02'::uuid],
  'only friends hear of it: not the author, not someone with a pending request, not a friend who blocked them, not strangers');
select is((select count(*) from public.reminders where category = 'feed_post'), 1::bigint, 'and the friend gets it as a push too');

insert into storage.objects(bucket_id, name, owner_id) values ('feed', '00000000-0000-4000-8000-000000000f01/00000000-0000-4000-8000-0000000000f2.jpg', '00000000-0000-4000-8000-000000000f01');
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000f01');
select public.post_to_feed('00000000-0000-4000-8000-0000000000f2', '', 1080, 1350);
reset role;
select is((select body from public.notifications where dedupe_key = 'feedpost:00000000-0000-4000-8000-000000000f02'),
  'Đã đăng một tấm ảnh', 'a photo without words says a photo was posted (the friend''s one line about new posts, 0120)');

select * from finish();
rollback;
