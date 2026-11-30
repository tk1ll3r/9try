-- Disposable local database only; all fixtures roll back.
-- n1 and n2 are friends with a direct chat. A group G: n1 owner, n3 member. n4 is outside everything.
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

insert into auth.users(id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-0000000004a' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'nick-' || n || '@example.invalid'
from generate_series(1, 4) n;
update public.profiles set display_name = case id
  when '00000000-0000-4000-8000-0000000004a1' then 'An' when '00000000-0000-4000-8000-0000000004a2' then 'Bình'
  when '00000000-0000-4000-8000-0000000004a3' then 'Chi' else 'Dũng' end
where id::text like '00000000-0000-4000-8000-0000000004a%';
insert into public.friendships(requester_id, addressee_id, status) values ('00000000-0000-4000-8000-0000000004a1', '00000000-0000-4000-8000-0000000004a2', 'accepted');
insert into public.groups(id, owner_id, name, member_count) values ('00000000-0000-4000-8000-0000000004b1', '00000000-0000-4000-8000-0000000004a1', 'Nhóm', 2);
insert into public.group_memberships(group_id, user_id, role) values
  ('00000000-0000-4000-8000-0000000004b1', '00000000-0000-4000-8000-0000000004a1', 'owner'),
  ('00000000-0000-4000-8000-0000000004b1', '00000000-0000-4000-8000-0000000004a3', 'member');
create function pg_temp.as(p_user text) returns void language sql as $$ select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000004a' || p_user, true) $$;
create function pg_temp.u(p_user text) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-0000000004a' || p_user)::uuid $$;

set local role authenticated;
select pg_temp.as('1');
select set_config('test.direct', public.open_direct_conversation(pg_temp.u('2'))::text, true);
select set_config('test.group', public.open_group_conversation('00000000-0000-4000-8000-0000000004b1')::text, true);
create function pg_temp.direct() returns uuid language sql stable as $$ select current_setting('test.direct')::uuid $$;
create function pg_temp.grp() returns uuid language sql stable as $$ select current_setting('test.group')::uuid $$;

-- 1. A nickname in a direct chat.
select lives_ok($$select public.set_chat_nickname(pg_temp.direct(), pg_temp.u('2'), '  Bin  ')$$, 'one names the other person in a direct chat');
select pg_temp.as('2');
select is((select nickname from public.list_chat_nicknames() where conversation_id = pg_temp.direct() and user_id = pg_temp.u('2')), 'Bin', 'the other person sees it, trimmed');
select lives_ok($$select public.set_chat_nickname(pg_temp.direct(), pg_temp.u('2'), 'Bình đẹp trai')$$, 'and may change their own');
select is((select nickname || ' / ' || nickname_set_by from public.list_conversation_people(pg_temp.direct()) where user_id = pg_temp.u('2')), 'Bình đẹp trai / Bình', 'with who gave it');
select throws_ok($$select public.set_chat_nickname(pg_temp.direct(), pg_temp.u('3'), 'X')$$, 'P0001', 'not a participant', 'nobody outside the chat is named in it');
select throws_ok($$select public.set_chat_nickname(pg_temp.direct(), pg_temp.u('1'), repeat('a', 41))$$, 'P0001', 'invalid nickname', 'a nickname is at most 40 characters');
select lives_ok($$select public.set_chat_nickname(pg_temp.direct(), pg_temp.u('2'), '')$$, 'an empty name takes it back');
select is((select count(*)::integer from public.list_chat_nicknames() where conversation_id = pg_temp.direct()), 0, 'and it is gone');

-- 2. A group: the people with their roles; a member names the owner.
select pg_temp.as('3');
select is((select string_agg(name || ':' || role, ',') from public.list_conversation_people(pg_temp.grp())), 'An:owner,Chi:member', 'the group''s people, the owner first');
select lives_ok($$select public.set_chat_nickname(pg_temp.grp(), pg_temp.u('1'), 'Trưởng nhóm')$$, 'a member names the owner');
select pg_temp.as('1');
select is((select nickname from public.list_chat_nicknames() where conversation_id = pg_temp.grp()), 'Trưởng nhóm', 'the owner sees it in the group');
select is((select count(*)::integer from public.list_chat_nicknames() where conversation_id = pg_temp.direct()), 0, 'a nickname stays in its own conversation');

-- 3. Outsiders.
select pg_temp.as('4');
select is((select count(*)::integer from public.list_chat_nicknames()), 0, 'someone outside sees no nickname');
select throws_ok($$select * from public.list_conversation_people(pg_temp.grp())$$, 'P0001', 'not a participant', 'nor the group''s people');

select * from finish();
rollback;
