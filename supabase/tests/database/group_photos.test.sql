-- Disposable local database only; all fixtures roll back.
-- A group G: e1 owns it, e4 is a member who is nobody's friend. e2 and e5 are e1's friends outside the group;
-- e6 is a stranger. A photo for G is seen by its members, friends or not, and by nobody else.
begin;
create extension if not exists pgtap with schema extensions;
select plan(29);

insert into auth.users(id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-0000000003e' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'gp-' || n || '@example.invalid'
from generate_series(1, 6) n;
update public.profiles set display_name = case id
  when '00000000-0000-4000-8000-0000000003e1' then 'An' when '00000000-0000-4000-8000-0000000003e2' then 'Bình'
  when '00000000-0000-4000-8000-0000000003e4' then 'Dũng' else display_name end;
insert into public.friendships(requester_id, addressee_id, status) values
  ('00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-0000000003e2', 'accepted'),
  ('00000000-0000-4000-8000-0000000003e5', '00000000-0000-4000-8000-0000000003e1', 'accepted');
insert into public.groups(id, owner_id, name, member_count) values ('00000000-0000-4000-8000-0000000003b1', '00000000-0000-4000-8000-0000000003e1', 'Lớp 12A', 2);
insert into public.group_memberships(group_id, user_id, role) values
  ('00000000-0000-4000-8000-0000000003b1', '00000000-0000-4000-8000-0000000003e1', 'owner'),
  ('00000000-0000-4000-8000-0000000003b1', '00000000-0000-4000-8000-0000000003e4', 'member');
create function pg_temp.as(p_user text) returns void language sql as $$ select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000003e' || p_user, true) $$;
create function pg_temp.photo(p_n text) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-0000000003f' || p_n)::uuid $$;
create function pg_temp.upload(p_owner text, p_n text) returns void language sql as $$
  insert into storage.objects(bucket_id, name, owner_id) values ('moments', '00000000-0000-4000-8000-0000000003e' || p_owner || '/' || pg_temp.photo(p_n) || '.jpg', '00000000-0000-4000-8000-0000000003e' || p_owner)
$$;
create function pg_temp.readable(p_owner text, p_n text) returns bigint language sql stable as $$
  select count(*) from storage.objects where bucket_id = 'moments' and name = '00000000-0000-4000-8000-0000000003e' || p_owner || '/' || pg_temp.photo(p_n) || '.jpg'
$$;
create function pg_temp.sees(p_n text) returns boolean language sql stable as $$ select exists(select 1 from public.list_moments() where id = pg_temp.photo(p_n)) $$;
create function pg_temp.g() returns uuid language sql immutable as $$ select '00000000-0000-4000-8000-0000000003b1'::uuid $$;
select pg_temp.upload('1', '1'); select pg_temp.upload('1', '2'); select pg_temp.upload('1', '3'); select pg_temp.upload('5', '4');

set local role authenticated;

-- 1. A photo for the group.
select pg_temp.as('1');
select throws_ok($$select public.post_moment(pg_temp.photo('1'), 800, 600, null, '', array['00000000-0000-4000-8000-0000000003e2']::uuid[], false, 120, null, pg_temp.g())$$,
  'P0001', 'invalid audience', 'a photo is for a group or for chosen friends, not both');
select lives_ok($$select public.post_moment(pg_temp.photo('1'), 800, 600, null, '  Đi chơi cuối tuần  ', null, false, 120, null, pg_temp.g())$$, 'the owner posts a photo for the group');
select lives_ok($$select public.post_moment(pg_temp.photo('1'), 800, 600, null, 'lần hai', null, false, 120, null, pg_temp.g())$$, 'posting it again after a lost answer is no error');
select is((select audience || ' ' || group_name from public.list_moments() where id = pg_temp.photo('1')), 'group Lớp 12A', 'the owner sees it, marked for the group');

select pg_temp.as('4');
select ok(pg_temp.sees('1'), 'a member who is not a friend sees it');
select is((select group_name || ' ' || owner_name from public.list_moments() where id = pg_temp.photo('1')), 'Lớp 12A An', 'with the group it is for');
select is(pg_temp.readable('1', '1'), 1::bigint, 'and can load its file');
select is((select count(*)::integer from public.list_group_moments(pg_temp.g())), 1, 'it is among the group''s photos');
select pg_temp.as('5');
select ok(not pg_temp.sees('1'), 'a friend outside the group does not see it');
select is(pg_temp.readable('1', '1'), 0::bigint, 'nor its file');
select throws_ok($$select * from public.list_group_moments(pg_temp.g())$$, 'P0001', 'group unavailable', 'nor the group''s photos');
select throws_ok($$select public.post_moment(pg_temp.photo('4'), 800, 600, null, '', null, false, 120, null, pg_temp.g())$$, 'P0001', 'group unavailable', 'only a member posts for a group');

-- 2. The group's chat is told, with a card that opens the photo.
select pg_temp.as('4');
select set_config('test.chat', public.open_group_conversation(pg_temp.g())::text, true);
select is((select count(*)::integer from public.list_messages(current_setting('test.chat')::uuid)), 1, 'one message in the group''s chat, however many times it was posted');
select is((select kind || ' | ' || ref_path || ' | ' || ref_title || ' | ' || body from public.list_messages(current_setting('test.chat')::uuid)),
  'card | /moments/00000000-0000-4000-8000-0000000003e1/00000000-0000-4000-8000-0000000003f1 | Đã đăng một tấm ảnh | Đi chơi cuối tuần',
  'a card to the photo, with its caption as the words');
reset role;
select is((select string_agg(category, ',' order by category) from public.notifications where user_id = '00000000-0000-4000-8000-0000000003e4'), 'chat_message',
  'the member is told through the chat, not once more as a photo');
set local role authenticated;

-- 3. Photos for friends are as before.
select pg_temp.as('1');
select lives_ok($$select public.post_moment(pg_temp.photo('2'), 800, 600)$$, 'a photo for every friend');
select pg_temp.as('4');
select ok(not pg_temp.sees('2'), 'is not seen by a group member who is not a friend');
select pg_temp.as('5');
select ok(pg_temp.sees('2'), 'and is seen by a friend');

-- 4. Adding friends to the group.
select pg_temp.as('4');
select throws_ok($$select public.add_group_members(pg_temp.g(), array['00000000-0000-4000-8000-0000000003e5']::uuid[])$$, 'P0001', 'not allowed', 'a member does not add people');
select pg_temp.as('1');
select throws_ok($$select public.add_group_members(pg_temp.g(), array['00000000-0000-4000-8000-0000000003e6']::uuid[])$$, 'P0001', 'not a friend', 'the owner adds only friends');
select is(public.add_group_members(pg_temp.g(), array['00000000-0000-4000-8000-0000000003e2', '00000000-0000-4000-8000-0000000003e2', '00000000-0000-4000-8000-0000000003e4']::uuid[]), 1,
  'the owner adds a friend; one already in is skipped');
select is((select ref_title from public.list_messages(current_setting('test.chat')::uuid) where ref_path = '/groups/' || pg_temp.g()), 'Đã thêm Bình vào nhóm', 'the chat says who came in');
reset role;
select is((select title || ' ' || action_path from public.notifications where user_id = '00000000-0000-4000-8000-0000000003e2' and category = 'group'),
  'An đã thêm bạn vào nhóm Lớp 12A /groups/00000000-0000-4000-8000-0000000003b1', 'the one added is told');
set local role authenticated;
select pg_temp.as('2');
select ok(pg_temp.sees('1'), 'and sees the photos the group already has');

-- 5. The name and the description.
select throws_ok($$select public.update_group(pg_temp.g(), 'Lớp mới', '')$$, 'P0001', 'not allowed', 'a member does not rename the group');
select pg_temp.as('1');
select lives_ok($$select public.update_group(pg_temp.g(), '  Lớp 12A1  ', 'Họp lớp mỗi tháng')$$, 'the owner renames it');
select is((select name || ' / ' || description from public.groups where id = pg_temp.g()), 'Lớp 12A1 / Họp lớp mỗi tháng', 'trimmed');

-- 6. Leaving, and removing a photo.
select public.remove_group_member(pg_temp.g(), '00000000-0000-4000-8000-0000000003e4');
select pg_temp.as('4');
select ok(not pg_temp.sees('1'), 'one removed from the group no longer sees its photos');
select pg_temp.as('1');
select public.delete_moment(pg_temp.photo('1'));
select is((select count(*)::integer from public.list_messages(current_setting('test.chat')::uuid) where deleted and ref_path is null), 1, 'a removed photo takes its card in the chat with it');

select * from finish();
rollback;
