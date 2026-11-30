-- Disposable local database only; all fixtures roll back.
-- Tests: any active group member can rename the group and set/clear its avatar; non-members cannot;
-- group activity counters & 5-tier badges track messages, moments, and distinct active days without spam.
begin;
create extension if not exists pgtap with schema extensions;
select plan(18);

insert into auth.users(id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-0000000004a' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'gab-' || n || '@example.invalid'
from generate_series(1, 3) n;
update public.profiles set display_name = case id
  when '00000000-0000-4000-8000-0000000004a1' then 'An'
  when '00000000-0000-4000-8000-0000000004a2' then 'Bình'
  else 'Khách' end;

insert into public.groups(id, owner_id, name, member_count)
values ('00000000-0000-4000-8000-0000000004b1', '00000000-0000-4000-8000-0000000004a1', 'Nhóm Cà Phê', 2);
insert into public.group_memberships(group_id, user_id, role) values
  ('00000000-0000-4000-8000-0000000004b1', '00000000-0000-4000-8000-0000000004a1', 'owner'),
  ('00000000-0000-4000-8000-0000000004b1', '00000000-0000-4000-8000-0000000004a2', 'member');

create function pg_temp.as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000004a' || p_user, true)
$$;
create function pg_temp.g() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-0000000004b1'::uuid
$$;
create function pg_temp.pic() returns text language sql immutable as $$
  select 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA=='
$$;

set local role authenticated;

-- 1. Non-member cannot edit group name or avatar.
select pg_temp.as('3');
select throws_ok($$select public.update_group_profile(pg_temp.g(), 'Hack', null, false)$$, 'P0001', 'not allowed', 'a non-member cannot rename the group');

-- 2. Regular member CAN rename and set avatar!
select pg_temp.as('2');
select throws_ok($$select public.update_group_profile(pg_temp.g(), null, 'https://evil.example/a.png', true)$$, 'P0001', 'invalid avatar', 'remote URL avatar is rejected');
select lives_ok($$select public.update_group_profile(pg_temp.g(), '  Hội Cà Phê Sáng  ', pg_temp.pic(), true)$$, 'a regular member renames the group and sets its avatar');
select is((select name from public.list_my_groups() where id = pg_temp.g()), 'Hội Cà Phê Sáng', 'list_my_groups reflects the trimmed new name');
select is((select avatar_url from public.list_my_groups() where id = pg_temp.g()), pg_temp.pic(), 'list_my_groups exposes the new group avatar');

-- 3. Group conversation immediately exposes the new name, avatar, and posts a system notice card.
select set_config('test.chat', public.open_group_conversation(pg_temp.g())::text, true);
select is((select title from public.list_conversations() where id = current_setting('test.chat')::uuid), 'Hội Cà Phê Sáng', 'list_conversations shows updated group title');
select is((select avatar_url from public.list_conversations() where id = current_setting('test.chat')::uuid), pg_temp.pic(), 'list_conversations shows updated group avatar');
select is((select ref_title from public.list_messages(current_setting('test.chat')::uuid) limit 1), 'Đã đổi tên nhóm thành “Hội Cà Phê Sáng” và cập nhật ảnh nhóm', 'chat thread receives notice card');

-- 4. System card notice does NOT inflate message_count.
select is((select message_count from public.list_my_groups() where id = pg_temp.g()), 0, 'system notice card is not counted toward badge activity');

-- 5. Clearing group avatar works.
select lives_ok($$select public.update_group_profile(pg_temp.g(), null, null, true)$$, 'a member can clear the group avatar');
select is((select avatar_url from public.list_my_groups() where id = pg_temp.g()), null, 'avatar is cleared');

-- 6. Sending 10 messages on 1 single day does NOT unlock spark (anti-spam requires >= 2 active days).
select public.post_message(gen_random_uuid(), current_setting('test.chat')::uuid, 'Tin ' || n)
from generate_series(1, 10) n;
select is((select message_count || '/' || active_days || '/' || badge_tier from public.list_my_groups() where id = pg_temp.g()), '10/1/none', '10 messages in 1 day stays at none');

-- 7. Activity on a second distinct calendar day unlocks spark!
reset role;
update public.group_activity set last_active_day = ((now() at time zone 'Asia/Ho_Chi_Minh')::date - 1) where group_id = pg_temp.g();
set local role authenticated;
select pg_temp.as('1');
select lives_ok($$select public.post_message(gen_random_uuid(), current_setting('test.chat')::uuid, 'Chào ngày mới!')$$, 'owner sends message on day 2');
select is((select message_count || '/' || active_days || '/' || badge_tier from public.list_my_groups() where id = pg_temp.g()), '11/2/spark', 'day 2 unlocks spark badge');
select is((select group_badge from public.list_conversations() where id = current_setting('test.chat')::uuid), 'spark', 'list_conversations exposes unlocked group_badge');

-- 8. Verify tier function boundaries directly.
reset role;
select is(private.group_badge_tier(50, 0, 5), 'active', '50 msgs + 5 days -> active');
select is(private.group_badge_tier(0, 15, 14), 'close', '15 group moments + 14 days -> close');
select is(private.group_badge_tier(1500, 0, 60), 'legend', '1500 msgs + 60 days -> legend');

select * from finish();
rollback;
