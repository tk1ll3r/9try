-- Disposable local database only; all fixtures roll back.
-- Seven accounts e1…e7. e1 hosts a game for e1…e6; the roles are then set by hand so the game can be
-- played to its end: e1 and e2 wolves, e3 seer, e4 guard, e5 witch, e6 villager. e7 comes too late.
begin;
create extension if not exists pgtap with schema extensions;
select plan(52);

insert into auth.users(id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000000e0' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'wolf-' || n || '@example.invalid'
from generate_series(1, 7) n;
update public.profiles set display_name = 'Người ' || right(id::text, 1) where id::text like '00000000-0000-4000-8000-000000000e0%';
create function pg_temp.as(p_user text) returns void language sql as $$ select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000e0' || p_user, true) $$;
create function pg_temp.u(p_user text) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-000000000e0' || p_user)::uuid $$;
create function pg_temp.game() returns uuid language sql stable as $$ select current_setting('test.game')::uuid $$;
create function pg_temp.state(p_user text) returns jsonb language sql as $$ select pg_temp.as(p_user); select public.werewolf_state(pg_temp.game()) $$;

set local role authenticated;

-- 1. The lobby.
select pg_temp.as('1');
select set_config('test.game', public.werewolf_create('Ma sói tối thứ Sáu', 45, 120)::text, true);
select is((pg_temp.state('1')->>'host_id')::uuid, pg_temp.u('1'), 'whoever opens a game is its host');
select pg_temp.as('2');
select is((select players || ' ' || joined::text from public.werewolf_list() where id = pg_temp.game()), '1 false', 'an open game is listed for others to join');
select pg_temp.as('1');
select throws_ok($$select public.werewolf_start(pg_temp.game())$$, 'P0001', 'not enough players', 'a game needs four people');
select pg_temp.as('2'); select public.werewolf_join(pg_temp.game());
select lives_ok($$select public.werewolf_join(pg_temp.game())$$, 'joining twice changes nothing');
select pg_temp.as('3'); select public.werewolf_join(pg_temp.game());
select pg_temp.as('4'); select public.werewolf_join(pg_temp.game());
select pg_temp.as('5'); select public.werewolf_join(pg_temp.game());
select pg_temp.as('7'); select public.werewolf_join(pg_temp.game());
select pg_temp.as('1');
select lives_ok($$select public.werewolf_kick(pg_temp.game(), pg_temp.u('7'))$$, 'the host can take someone out of the lobby');
select pg_temp.as('6'); select public.werewolf_join(pg_temp.game());
select is(jsonb_array_length(pg_temp.state('6')->'players'), 6, 'six people are in');
select pg_temp.as('2');
select throws_ok($$select public.werewolf_start(pg_temp.game())$$, 'P0001', 'not the host', 'only the host starts');
select throws_ok($$select public.werewolf_say(gen_random_uuid(), pg_temp.game(), 'wolves', 'hú')$$, 'P0001', 'cannot speak now', 'nobody whispers as a wolf in the lobby');
select lives_ok($$select public.werewolf_say(gen_random_uuid(), pg_temp.game(), 'village', 'Chào cả làng')$$, 'everyone talks in the lobby');

-- 2. The start deals the roles.
select pg_temp.as('1');
select lives_ok($$select public.werewolf_start(pg_temp.game())$$, 'the host starts the game');
reset role;
select is((select string_agg(role || ':' || n, ',' order by role) from (select role, count(*) n from public.werewolf_players where game_id = pg_temp.game() group by role) x),
  'guard:1,seer:1,villager:1,witch:1,wolf:2', 'six players: two wolves, a seer, a guard, a witch and a villager');
select is((select count(*)::integer from public.notifications where category = 'werewolf' and user_id = pg_temp.u('2')), 1, 'the players are told it began');
select is((select count(*)::integer from public.notifications where category = 'werewolf' and user_id = pg_temp.u('1')), 0, 'but not the host who started it');
select ok((select count(*) from realtime.messages where topic = 'werewolf:' || pg_temp.game()::text) > 0, 'changes are told on the game''s topic');
update public.werewolf_players set role = case right(user_id::text, 1) when '1' then 'wolf' when '2' then 'wolf' when '3' then 'seer' when '4' then 'guard' when '5' then 'witch' else 'villager' end
where game_id = pg_temp.game();
set local role authenticated;
select pg_temp.as('7');
select throws_ok($$select public.werewolf_join(pg_temp.game())$$, 'P0001', 'game already started', 'nobody joins a game that has begun');

select is((select pg_temp.state('1')->>'status' || ' ' || (pg_temp.state('1')->>'round')), 'night 1', 'it begins with the first night');
select is((select count(*)::integer from jsonb_array_elements(pg_temp.state('3')->'players') p where p->>'role' is not null), 1, 'the seer knows only their own role');
select is((select string_agg(p->>'role', ',') from jsonb_array_elements(pg_temp.state('1')->'players') p where p->>'role' is not null), 'wolf,wolf', 'a wolf knows the other wolf');

-- 3. The first night.
select pg_temp.as('6');
select throws_ok($$select public.werewolf_act(pg_temp.game(), 'bite', pg_temp.u('3'))$$, 'P0001', 'not your turn', 'a villager has nothing to do at night');
select throws_ok($$select public.werewolf_say(gen_random_uuid(), pg_temp.game(), 'village', 'Ai là sói?')$$, 'P0001', 'cannot speak now', 'the village sleeps at night');
select pg_temp.as('1');
select throws_ok($$select public.werewolf_act(pg_temp.game(), 'bite', pg_temp.u('2'))$$, 'P0001', 'invalid target', 'a wolf does not bite a wolf');
select lives_ok($$select public.werewolf_say(gen_random_uuid(), pg_temp.game(), 'wolves', 'Cắn người 6 nhé')$$, 'the wolves whisper at night');
select pg_temp.as('5');
select throws_ok($$select public.werewolf_act(pg_temp.game(), 'heal', pg_temp.u('6'))$$, 'P0001', 'not your turn', 'the witch waits until every wolf has chosen');
select pg_temp.as('3');
select public.werewolf_act(pg_temp.game(), 'see', pg_temp.u('1'));
select is((select e->'payload'->>'wolf' from jsonb_array_elements(pg_temp.state('3')->'events') e where e->>'kind' = 'seen'), 'true', 'the seer learns that person 1 is a wolf');
select is((select count(*)::integer from jsonb_array_elements(pg_temp.state('6')->'events') e where e->>'kind' = 'seen'), 0, 'nobody else learns it');
select is((select count(*)::integer from jsonb_array_elements(pg_temp.state('6')->'messages') m where m->>'channel' = 'wolves'), 0, 'nor hears the wolves');
select pg_temp.as('1'); select public.werewolf_act(pg_temp.game(), 'bite', pg_temp.u('6'));
select pg_temp.as('2'); select public.werewolf_act(pg_temp.game(), 'bite', pg_temp.u('6'));
select is((pg_temp.state('5')->>'victim')::uuid, pg_temp.u('6'), 'once both wolves chose, the witch sees who would die');
select is(pg_temp.state('4')->>'victim', null, 'and the guard does not');
select pg_temp.as('4'); select public.werewolf_act(pg_temp.game(), 'guard', pg_temp.u('3'));
select pg_temp.as('5');
select throws_ok($$select public.werewolf_act(pg_temp.game(), 'heal', pg_temp.u('4'))$$, 'P0001', 'invalid target', 'the witch can only save the victim');
select lives_ok($$select public.werewolf_act(pg_temp.game(), 'heal', pg_temp.u('6'))$$, 'the witch saves the victim, and the night is over');
select is((select pg_temp.state('6')->>'status' || ' ' || (pg_temp.state('6')->>'round')), 'day 1', 'the day comes as soon as everyone has played');
select is((select string_agg(e->>'kind', ',') from jsonb_array_elements(pg_temp.state('6')->'events') e where e->>'kind' in ('died', 'quiet_night')), 'quiet_night', 'and nobody died');

-- 4. The first day: four vote before the time is up.
select pg_temp.as('6');
select throws_ok($$select public.werewolf_act(pg_temp.game(), 'vote', pg_temp.u('6'))$$, 'P0001', 'invalid target', 'nobody votes for themselves');
select lives_ok($$select public.werewolf_say(gen_random_uuid(), pg_temp.game(), 'village', 'Người 1 là sói!')$$, 'the living talk by day');
select public.werewolf_act(pg_temp.game(), 'vote', pg_temp.u('1'));
select pg_temp.as('3'); select public.werewolf_act(pg_temp.game(), 'vote', pg_temp.u('1'));
select pg_temp.as('4'); select public.werewolf_act(pg_temp.game(), 'vote', pg_temp.u('1'));
select pg_temp.as('5'); select public.werewolf_act(pg_temp.game(), 'vote', pg_temp.u('1'));
select is(jsonb_array_length(pg_temp.state('2')->'votes'), 4, 'the votes are open to all');
select pg_temp.as('6');
select throws_ok($$select public.werewolf_tick(pg_temp.game(), true)$$, 'P0001', 'not the host', 'only the host moves on before the time is up');
select lives_ok($$select public.werewolf_tick(pg_temp.game())$$, 'a tick before the time is up');
select is(pg_temp.state('6')->>'status', 'day', 'changes nothing');
reset role;
update public.werewolf_games set phase_ends_at = now() - interval '1 second' where id = pg_temp.game();
set local role authenticated;
select pg_temp.as('6');
select lives_ok($$select public.werewolf_tick(pg_temp.game())$$, 'once the time is up, a tick ends the day');
select is((select p->>'role' || ' ' || (p->>'alive') from jsonb_array_elements(pg_temp.state('6')->'players') p where (p->>'user_id')::uuid = pg_temp.u('1')), 'wolf false',
  'the village voted out person 1, whose role is now shown');
select is((select pg_temp.state('6')->>'status' || ' ' || (pg_temp.state('6')->>'round')), 'night 2', 'and the second night begins');
select pg_temp.as('1');
select lives_ok($$select public.werewolf_say(gen_random_uuid(), pg_temp.game(), 'dead', 'Tiếc quá')$$, 'the dead talk among themselves');
select is((select count(*)::integer from jsonb_array_elements(pg_temp.state('6')->'messages') m where m->>'channel' = 'dead'), 0, 'and the living do not hear them');

-- 5. The second night ends the game.
select pg_temp.as('4');
select throws_ok($$select public.werewolf_act(pg_temp.game(), 'guard', pg_temp.u('3'))$$, 'P0001', 'guard same target', 'the guard does not protect the same person two nights running');
select public.werewolf_act(pg_temp.game(), 'guard', pg_temp.u('4'));
select pg_temp.as('2'); select public.werewolf_act(pg_temp.game(), 'bite', pg_temp.u('4'));
select pg_temp.as('3'); select public.werewolf_act(pg_temp.game(), 'see', pg_temp.u('2'));
select pg_temp.as('5');
select throws_ok($$select public.werewolf_act(pg_temp.game(), 'heal', pg_temp.u('4'))$$, 'P0001', 'potion used', 'the potion that saves is used once a game');
select lives_ok($$select public.werewolf_act(pg_temp.game(), 'poison', pg_temp.u('2'))$$, 'the witch poisons person 2');
select is((select pg_temp.state('6')->>'status' || ' ' || (pg_temp.state('6')->>'winner')), 'ended village', 'the last wolf is dead: the village wins');
select is((select p->>'alive' from jsonb_array_elements(pg_temp.state('6')->'players') p where (p->>'user_id')::uuid = pg_temp.u('4')), 'true', 'the guard saved themselves from the bite');
select is((select count(*)::integer from jsonb_array_elements(pg_temp.state('6')->'players') p where p->>'role' is not null), 6, 'at the end everyone''s role is shown');
select is((select count(*)::integer from jsonb_array_elements(pg_temp.state('6')->'messages') m where m->>'channel' in ('wolves', 'dead')), 2, 'and every word that was said');

-- 6. Leaving the lobby: the host's part passes on, and the last one out closes the game.
select pg_temp.as('3');
select set_config('test.game', public.werewolf_create(null)::text, true);
select pg_temp.as('4'); select public.werewolf_join(pg_temp.game());
select pg_temp.as('3'); select public.werewolf_leave(pg_temp.game());
select is((pg_temp.state('4')->>'host_id')::uuid, pg_temp.u('4'), 'when the host leaves the lobby, the next seat hosts');
select pg_temp.as('4'); select public.werewolf_leave(pg_temp.game());
select throws_ok($$select public.werewolf_state(pg_temp.game())$$, 'P0001', 'game not found', 'and the last one out closes it');

select * from finish();
rollback;
