-- Disposable local database only; fixtures roll back.
-- a = 951 and b = 952 are friends; c = 953 is a's friend too; s = 954 is a stranger.
begin;
create extension if not exists pgtap with schema extensions;
select plan(22);

insert into auth.users(id, instance_id, aud, role, email) values
 ('00000000-0000-4000-8000-000000000951','00000000-0000-0000-0000-000000000000','authenticated','authenticated','rel-a@example.invalid'),
 ('00000000-0000-4000-8000-000000000952','00000000-0000-0000-0000-000000000000','authenticated','authenticated','rel-b@example.invalid'),
 ('00000000-0000-4000-8000-000000000953','00000000-0000-0000-0000-000000000000','authenticated','authenticated','rel-c@example.invalid'),
 ('00000000-0000-4000-8000-000000000954','00000000-0000-0000-0000-000000000000','authenticated','authenticated','rel-s@example.invalid');
insert into public.friendships(requester_id, addressee_id, status) values
 ('00000000-0000-4000-8000-000000000951','00000000-0000-4000-8000-000000000952','accepted'),
 ('00000000-0000-4000-8000-000000000951','00000000-0000-4000-8000-000000000953','accepted');
create function pg_temp.as(p_user text) returns void language sql as $$ select set_config('request.jwt.claim.sub', p_user, true) $$;

set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000951');
select throws_ok($$ select public.propose_relationship('00000000-0000-4000-8000-000000000954', 'friend') $$, 'P0001', 'both people must be your friends', 'no relationship with a stranger');
select throws_ok($$ select public.propose_relationship('00000000-0000-4000-8000-000000000952', 'enemy') $$, 'P0001', 'invalid relationship', 'only the known kinds');
select throws_ok($$ select public.propose_relationship('00000000-0000-4000-8000-000000000952', 'custom') $$, 'P0001', 'relationship label must be 1 to 40 characters', 'a kind of their own needs a name');
select lives_ok($$ select public.propose_relationship('00000000-0000-4000-8000-000000000952', 'close_friend') $$, 'a proposes "close friends" to b');
select is((select purpose || ' ' || kind from public.list_friend_relationship_invites()), 'create close_friend', 'it is a new relationship');

select pg_temp.as('00000000-0000-4000-8000-000000000952');
select lives_ok(format('select public.respond_friend_relationship_invite(%L, true)', (select id from public.list_friend_relationship_invites())), 'b accepts');
select is((select kind || ' ' || relationship from public.list_my_friend_relationships()), 'close_friend Bạn thân', 'both share it, with the old text kept for older builds');

-- A change needs the other person's yes.
select lives_ok($$ select public.propose_relationship('00000000-0000-4000-8000-000000000951', 'love') $$, 'b proposes a change to "love"');
select throws_ok($$ select public.propose_relationship('00000000-0000-4000-8000-000000000951', 'family') $$, 'P0001', 'relationship invite already pending', 'one proposal at a time');
select is((select kind from public.list_my_friend_relationships()), 'close_friend', 'nothing changes before a says yes');
select pg_temp.as('00000000-0000-4000-8000-000000000951');
select is((select purpose from public.list_friend_relationship_invites()), 'change', 'a sees it as a change');
select lives_ok(format('select public.respond_friend_relationship_invite(%L, true)', (select id from public.list_friend_relationship_invites())), 'a accepts the change');
select is((select kind from public.list_my_friend_relationships() where friend_id = '00000000-0000-4000-8000-000000000952'), 'love', 'now it is love');
select throws_ok($$ select public.propose_relationship('00000000-0000-4000-8000-000000000952', 'love') $$, 'P0001', 'relationship unchanged', 'proposing the same kind again is refused');
select is((select string_agg(event, ',' order by created_at) from public.list_relationship_history('00000000-0000-4000-8000-000000000952')), 'started,changed', 'the history has both steps');

-- Either person ends it, without asking.
select pg_temp.as('00000000-0000-4000-8000-000000000952');
select lives_ok($$ select public.end_relationship('00000000-0000-4000-8000-000000000951') $$, 'b ends it');
select is((select count(*) from public.list_my_friend_relationships()), 0::bigint, 'it is gone for b');
select pg_temp.as('00000000-0000-4000-8000-000000000951');
select is((select by_me from public.list_relationship_history('00000000-0000-4000-8000-000000000952') where event = 'ended'), false, 'a reads in the history that b ended it');

-- Unfriending ends one, and an older build that still sends a word gets a kind.
select lives_ok($$ select public.send_friend_relationship_invite('00000000-0000-4000-8000-000000000953', 'Gia đình') $$, 'an older build proposes with a word');
select is((select kind from public.list_friend_relationship_invites()), 'family', 'the word becomes the kind "family"');
reset role;
insert into public.friend_relationships(user_a_id, user_b_id, relationship, created_by)
values ('00000000-0000-4000-8000-000000000951','00000000-0000-4000-8000-000000000953','Đồng nghiệp','00000000-0000-4000-8000-000000000951');
select is((select kind from public.friend_relationships where user_b_id = '00000000-0000-4000-8000-000000000953'), 'work', 'a word written directly becomes a kind too');
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000951');
select public.remove_friend('00000000-0000-4000-8000-000000000953');
reset role;
select is((select count(*) from public.friend_relationships where user_b_id = '00000000-0000-4000-8000-000000000953')
  + (select count(*) from public.friend_relationship_invites where status = 'pending' and recipient_id = '00000000-0000-4000-8000-000000000953'), 0::bigint,
  'unfriending ends the relationship and its pending proposal');

select * from finish();
rollback;
