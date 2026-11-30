-- Disposable local database only; fixtures roll back.
-- a = 901 (sits), b = 902 (a's friend), c = 903 (stranger), d = 904 (blocked by a), e = 905 (in a's group).
-- now() does not move inside a transaction, so time passes here by moving the session's clocks back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(46);

insert into auth.users(id, instance_id, aud, role, email) values
 ('00000000-0000-4000-8000-000000000901','00000000-0000-0000-0000-000000000000','authenticated','authenticated','med-a@example.invalid'),
 ('00000000-0000-4000-8000-000000000902','00000000-0000-0000-0000-000000000000','authenticated','authenticated','med-b@example.invalid'),
 ('00000000-0000-4000-8000-000000000903','00000000-0000-0000-0000-000000000000','authenticated','authenticated','med-c@example.invalid'),
 ('00000000-0000-4000-8000-000000000904','00000000-0000-0000-0000-000000000000','authenticated','authenticated','med-d@example.invalid'),
 ('00000000-0000-4000-8000-000000000905','00000000-0000-0000-0000-000000000000','authenticated','authenticated','med-e@example.invalid');
update public.profiles set display_name = 'An' where id = '00000000-0000-4000-8000-000000000901';
insert into public.friendships(requester_id, addressee_id, status) values ('00000000-0000-4000-8000-000000000901','00000000-0000-4000-8000-000000000902','accepted');
insert into public.blocks(blocker_id, blocked_id) values ('00000000-0000-4000-8000-000000000901','00000000-0000-4000-8000-000000000904');
insert into public.groups(id, owner_id, name, member_count) values ('00000000-0000-4000-8000-0000000009a1','00000000-0000-4000-8000-000000000901','Lớp thiền',2);
insert into public.group_memberships(group_id, user_id, role) values
 ('00000000-0000-4000-8000-0000000009a1','00000000-0000-4000-8000-000000000901','owner'),
 ('00000000-0000-4000-8000-0000000009a1','00000000-0000-4000-8000-000000000905','member');
insert into public.activity_modes(user_id, mode, updated_at, expires_at) values ('00000000-0000-4000-8000-000000000901','reading', now(), now() + interval '3 hours');
delete from realtime.messages;

set local role anon;
select throws_ok($$ select public.meditation_start('00000000-0000-4000-8000-0000000009b1', 600) $$, '42501', null, 'a visitor cannot start a sit');
reset role;

-- A sit in the shared room.
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000901',true);
select lives_ok($$ select public.meditation_start('00000000-0000-4000-8000-0000000009b1', 600) $$, 'a starts a ten-minute sit');
select lives_ok($$ select public.meditation_start('00000000-0000-4000-8000-0000000009b1', 600) $$, 'a start sent twice is the same sit');
select throws_ok($$ select public.meditation_start('00000000-0000-4000-8000-0000000009b9', 30) $$, 'P0001', 'invalid meditation length', 'a sit is at least one minute');
reset role;
select is((select count(*) from public.meditation_sessions where user_id = '00000000-0000-4000-8000-000000000901'), 1::bigint, 'one open sit');
select is((select mode from public.activity_modes where user_id = '00000000-0000-4000-8000-000000000901'), 'meditating', 'friends see "meditating" as the mode');
select ok((select count(*) from realtime.messages where topic = 'user:00000000-0000-4000-8000-000000000903' and event = 'meditation') >= 1, 'the board of a stranger hears that a started');

set local role authenticated;
select is((public.meditation_beat('00000000-0000-4000-8000-0000000009b1', 'focus')->>'credited_seconds')::integer, 0, 'a beat right after the start counts nothing');
reset role;
update public.meditation_sessions set last_beat_at = now() - interval '30 seconds' where id = '00000000-0000-4000-8000-0000000009b1';
set local role authenticated;
select is((public.meditation_beat('00000000-0000-4000-8000-0000000009b1', 'focus')->>'credited_seconds')::integer, 30, '30 s of focus between two beats count');
reset role;
update public.meditation_sessions set last_beat_at = now() - interval '100 seconds' where id = '00000000-0000-4000-8000-0000000009b1';
set local role authenticated;
select is((public.meditation_beat('00000000-0000-4000-8000-0000000009b1', 'focus')->>'credited_seconds')::integer, 130, 'a focus sit that goes quiet for 100 s still counts them');
reset role;
select is((select interruptions from public.meditation_sessions where id = '00000000-0000-4000-8000-0000000009b1'), 0, 'and that quiet stretch is not thrown away');
update public.meditation_sessions set last_beat_at = now() - interval '20 seconds' where id = '00000000-0000-4000-8000-0000000009b1';
set local role authenticated;
select is((public.meditation_beat('00000000-0000-4000-8000-0000000009b1', 'paused')->>'credited_seconds')::integer, 150, 'leaving the app counts the focus up to that moment');
reset role;
update public.meditation_sessions set paused_at = now() - interval '8 seconds', last_beat_at = now() - interval '8 seconds' where id = '00000000-0000-4000-8000-0000000009b1';
set local role authenticated;
select is((public.meditation_beat('00000000-0000-4000-8000-0000000009b1', 'focus')->>'credited_seconds')::integer, 158, 'coming back counts the short leave');
reset role;
update public.meditation_sessions set last_beat_at = now() - interval '6 seconds' where id = '00000000-0000-4000-8000-0000000009b1';
set local role authenticated;
select public.meditation_beat('00000000-0000-4000-8000-0000000009b1', 'paused');
reset role;
update public.meditation_sessions set paused_at = now() - interval '60 seconds', last_beat_at = now() - interval '60 seconds' where id = '00000000-0000-4000-8000-0000000009b1';
set local role authenticated;
select is((public.meditation_beat('00000000-0000-4000-8000-0000000009b1', 'focus')->>'credited_seconds')::integer, 224, 'a minute away while the sit is still open still counts');
reset role;
select is((select seconds from public.meditation_days where user_id = '00000000-0000-4000-8000-000000000901'), 224, 'the day holds what the sit counted');

-- Who sees a on the board.
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000903',true);
select is((select seconds from public.list_meditation_board('day', 'all') where user_id = '00000000-0000-4000-8000-000000000901'), 224, 'a stranger sees a on the whole-app board');
select is((select live_state from public.list_meditation_board('day', 'all') where user_id = '00000000-0000-4000-8000-000000000901'), 'focus', 'with a live sit to tick');
select is((select count(*) from public.list_meditation_board('day', 'friends') where user_id = '00000000-0000-4000-8000-000000000901'), 0::bigint, 'but not among their friends');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000904',true);
select is((select count(*) from public.list_meditation_board('week', 'all') where user_id = '00000000-0000-4000-8000-000000000901'), 0::bigint, 'a blocked account never sees a');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000901',true);
select lives_ok($$ select public.set_meditation_on_board(false) $$, 'a hides from the board');
select is((select is_me from public.list_meditation_board('day', 'all') where user_id = '00000000-0000-4000-8000-000000000901'), true, 'a still sees themself');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000902',true);
select is((select count(*) from public.list_meditation_board('day', 'all') where user_id = '00000000-0000-4000-8000-000000000901'), 0::bigint, 'nobody else sees a hidden account, friends included');
select is((select count(*) from public.list_meditation_room(null) where user_id = '00000000-0000-4000-8000-000000000901'), 1::bigint, 'a friend still sees a in the shared room');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000901',true);
select public.set_meditation_on_board(true);

-- Ending, completing, and the mode coming back.
select is((public.meditation_end('00000000-0000-4000-8000-0000000009b1')->>'completed')::boolean, false, 'a sit ended early is not completed');
reset role;
select is((select mode from public.activity_modes where user_id = '00000000-0000-4000-8000-000000000901'), 'reading', 'the mode from before the sit comes back');
set local role authenticated;
select lives_ok($$ select public.meditation_start('00000000-0000-4000-8000-0000000009b2', 60) $$, 'a starts a one-minute sit');
reset role;
update public.meditation_sessions set last_beat_at = now() - interval '40 seconds' where id = '00000000-0000-4000-8000-0000000009b2';
set local role authenticated;
select public.meditation_beat('00000000-0000-4000-8000-0000000009b2', 'focus');
reset role;
update public.meditation_sessions set last_beat_at = now() - interval '40 seconds' where id = '00000000-0000-4000-8000-0000000009b2';
set local role authenticated;
select is((public.meditation_beat('00000000-0000-4000-8000-0000000009b2', 'focus')->>'done')::boolean, true, 'a sit ends itself at its planned length');
reset role;
select is((select credited_seconds from public.meditation_sessions where id = '00000000-0000-4000-8000-0000000009b2'), 60, 'and never counts more than planned');
select is((select end_reason from public.meditation_sessions where id = '00000000-0000-4000-8000-0000000009b2'), 'completed', 'it is completed');
set local role authenticated;
select ok((public.get_meditation_profile()->'badges') ? 'first_sit', 'a completed sit earns the first badge');
select throws_ok($$ select public.meditation_end('00000000-0000-4000-8000-0000000009b9') $$, 'P0001', 'session not found', 'an unknown sit cannot be ended');

-- A group's room.
select lives_ok($$ select public.meditation_start('00000000-0000-4000-8000-0000000009b3', 600, '00000000-0000-4000-8000-0000000009a1') $$, 'a sits in their group''s room');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000905',true);
select is((select count(*) from public.list_meditation_room('00000000-0000-4000-8000-0000000009a1')), 1::bigint, 'a member sees who sits in the group room');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000903',true);
select throws_ok($$ select * from public.list_meditation_room('00000000-0000-4000-8000-0000000009a1') $$, 'P0001', 'group not found', 'someone outside the group does not');
select throws_ok($$ select public.meditation_start('00000000-0000-4000-8000-0000000009c1', 600, '00000000-0000-4000-8000-0000000009a1') $$, 'P0001', 'group not found', 'nor sits in it');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000901',true);
select lives_ok($$ select public.meditation_start('00000000-0000-4000-8000-0000000009b4', 600) $$, 'a new sit');
reset role;
select is((select end_reason from public.meditation_sessions where id = '00000000-0000-4000-8000-0000000009b3'), 'replaced', 'replaces the open one');

-- A phone that goes quiet. The plan keeps counting; a day keeps counting past four hours.
update public.meditation_sessions set last_beat_at = now() - interval '3 minutes' where id = '00000000-0000-4000-8000-0000000009b4';
select private.meditation_reap();
select is((select ended_at is null from public.meditation_sessions where id = '00000000-0000-4000-8000-0000000009b4'), true, 'a focus sit inside its plan stays open while the machine is quiet');
update public.meditation_sessions
  set state = 'paused', paused_at = now() - interval '20 minutes', last_beat_at = now() - interval '20 minutes', credited_seconds = 100
  where id = '00000000-0000-4000-8000-0000000009b4';
select private.meditation_reap();
select is((select end_reason from public.meditation_sessions where id = '00000000-0000-4000-8000-0000000009b4'), 'completed', 'the reaper completes a paused sit once its plan has run');
select is((select credited_seconds from public.meditation_sessions where id = '00000000-0000-4000-8000-0000000009b4'), 600, 'and counts the hang up to the plan');
update public.meditation_days set seconds = 14390 where user_id = '00000000-0000-4000-8000-000000000901';
set local role authenticated;
select public.meditation_start('00000000-0000-4000-8000-0000000009b5', 600);
reset role;
update public.meditation_sessions set last_beat_at = now() - interval '30 seconds' where id = '00000000-0000-4000-8000-0000000009b5';
set local role authenticated;
select is((public.meditation_beat('00000000-0000-4000-8000-0000000009b5', 'focus')->>'credited_seconds')::integer, 30, 'a day keeps counting past four hours');
reset role;

-- The hall of fame.
insert into public.meditation_days(user_id, day, seconds) values
 ('00000000-0000-4000-8000-000000000902', (date_trunc('week', private.meditation_day(now())) - interval '6 days')::date, 1800),
 ('00000000-0000-4000-8000-000000000903', (date_trunc('week', private.meditation_day(now())) - interval '5 days')::date, 900);
select private.meditation_crown();
select private.meditation_crown();
select is((select user_id from public.meditation_honors where period = 'week' and rank = 1), '00000000-0000-4000-8000-000000000902'::uuid, 'the week''s champion is crowned');
select is((select count(*) from public.meditation_honors where period = 'week'), 2::bigint, 'once, however often the job runs');
select ok((select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-000000000902' and category = 'meditation') >= 1, 'and is told');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000904',true);
select is(jsonb_array_length(public.get_meditation_hall()->'honors') >= 1, true, 'the hall shows the champions');
reset role;
select is((select count(*) from cron.job where jobname in ('meditation-reap', 'meditation-crown')), 2::bigint, 'both jobs run on a schedule');

select * from finish();
rollback;
