-- Disposable local database only; all fixtures roll back.
-- h1 is an app admin and h2's friend; h2 and h3 are friends; h4 knows nobody. A group g with h3 (member) and h2 (owner).
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

insert into auth.users(id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-0000000001a' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pin-' || n || '@example.invalid'
from generate_series(1, 4) n;
insert into public.feature_grants(user_id, feature) values ('00000000-0000-4000-8000-0000000001a1', 'app_admin');
insert into public.friendships(requester_id, addressee_id, status) values
  ('00000000-0000-4000-8000-0000000001a1', '00000000-0000-4000-8000-0000000001a2', 'accepted'),
  ('00000000-0000-4000-8000-0000000001a2', '00000000-0000-4000-8000-0000000001a3', 'accepted');
insert into public.groups(id, owner_id, name, member_count) values ('00000000-0000-4000-8000-0000000001b1', '00000000-0000-4000-8000-0000000001a2', 'Nhóm', 2);
insert into public.group_memberships(group_id, user_id, role) values
  ('00000000-0000-4000-8000-0000000001b1', '00000000-0000-4000-8000-0000000001a2', 'owner'),
  ('00000000-0000-4000-8000-0000000001b1', '00000000-0000-4000-8000-0000000001a3', 'member');
create function pg_temp.as(p_user text) returns void language sql as $$ select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000001a' || p_user, true) $$;
create function pg_temp.id(p_n text) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-0000000002' || lpad(p_n, 2, '0'))::uuid $$;

set local role authenticated;
select pg_temp.as('2');
select public.post_to_feed(pg_temp.id('1'), 'Thông báo họp lớp tối nay');
select public.post_to_feed(pg_temp.id('2'), 'Bài thứ hai');

-- 1. Pinning for oneself.
select pg_temp.as('3');
select lives_ok($$select public.pin_feed_post(pg_temp.id('1'))$$, 'a friend pins a post for themselves');
select is((select for_me::text || ' ' || for_everyone::text from public.list_feed_pins() where id = pg_temp.id('1')), 'true false', 'and finds it at the top of their feed');
select pg_temp.as('2');
select is((select count(*)::integer from public.list_feed_pins()), 0, 'nobody else does');
select pg_temp.as('4');
select throws_ok($$select public.pin_feed_post(pg_temp.id('1'))$$, 'P0001', 'post not found', 'nobody pins a post they cannot see');
select throws_ok($$select public.pin_feed_post(pg_temp.id('1'), true)$$, 'P0001', 'not allowed to pin', 'only an admin pins for everyone');

-- 2. Pinning for everyone.
select pg_temp.as('1');
select lives_ok($$select public.pin_feed_post(pg_temp.id('1'), true)$$, 'the admin pins a post for everyone');
select pg_temp.as('4');
select is((select for_everyone::text || ' ' || for_me::text from public.list_feed_pins() where id = pg_temp.id('1')), 'true false', 'it stands at the top of a stranger''s feed');
select is((select body from public.get_feed_post(pg_temp.id('1'))), 'Thông báo họp lớp tối nay', 'who may then open it');
select lives_ok($$select public.comment_on_feed_post(pg_temp.id('11'), pg_temp.id('1'), 'Tôi đi được')$$, 'and comment on it');
select throws_ok($$select public.get_feed_post(pg_temp.id('2'))$$, 'P0001', 'post not found', 'the author''s other posts stay with their friends');
select pg_temp.as('1');
select lives_ok($$select public.pin_feed_post(pg_temp.id('1'), true, false)$$, 'the admin takes the pin off');
select pg_temp.as('4');
select is((select count(*)::integer from public.list_feed_pins()), 0, 'and the stranger no longer sees it');

-- 3. Taking down.
select pg_temp.as('3');
select throws_ok($$select public.delete_feed_post(pg_temp.id('2'))$$, 'P0001', 'post not found', 'a friend cannot take down someone''s post');
select pg_temp.as('1');
select is(public.delete_feed_post(pg_temp.id('2')), null, 'the admin takes down any post they can see, and leaves its file to the worker');
reset role;
select is((select count(*)::integer from public.notifications where user_id = '00000000-0000-4000-8000-0000000001a2' and category = 'feed_removed'), 1, 'the author is told');
set local role authenticated;

-- 4. Chat: every member of a group pins now.
select pg_temp.as('3');
select set_config('test.group', public.open_group_conversation('00000000-0000-4000-8000-0000000001b1')::text, true);
select public.send_message(pg_temp.id('30'), current_setting('test.group')::uuid, 'Địa chỉ: 12 Lý Thường Kiệt');
select lives_ok($$select public.pin_message(pg_temp.id('30'))$$, 'a member of a group pins a message');
select is((select can_pin::text from public.chat_permissions(current_setting('test.group')::uuid)), 'true', 'and is told they may');

-- 5. At most 3 pins for everyone: a fourth is refused with its own code (not the chat's "too many pins").
select pg_temp.as('2');
select public.post_to_feed(pg_temp.id(n::text), 'Bài ' || n) from generate_series(41, 44) n;
select pg_temp.as('1');
select public.pin_feed_post(pg_temp.id(n::text), true) from generate_series(41, 43) n;
select is((select count(*)::integer from public.list_feed_pins() where for_everyone), 3, 'the admin pins three posts for everyone');
select throws_ok($$select public.pin_feed_post(pg_temp.id('44'), true)$$, 'P0001', 'too many feed pins', 'and not a fourth');

select * from finish();
rollback;
