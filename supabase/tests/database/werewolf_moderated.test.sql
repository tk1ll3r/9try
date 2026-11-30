-- Disposable local database only; all fixtures roll back.
-- k1 hosts; k2…k6 join; k6 becomes the game master; k7 comes later.
begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

insert into auth.users(id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-0000000003b' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'gm-' || n || '@example.invalid'
from generate_series(1, 7) n;
update public.profiles set display_name = 'gm-' || right(id::text, 1) where id::text like '00000000-0000-4000-8000-0000000003b%';
create function pg_temp.as(p_user text) returns void language sql as $$ select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000003b' || p_user, true) $$;
create function pg_temp.u(p_user text) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-0000000003b' || p_user)::uuid $$;
create function pg_temp.game() returns uuid language sql stable as $$ select current_setting('test.game')::uuid $$;
create function pg_temp.state(p_user text) returns jsonb language sql as $$ select pg_temp.as(p_user); select public.werewolf_state(pg_temp.game()) $$;
create function pg_temp.role_of(p_user text) returns text language sql stable as $$ select role from public.werewolf_players where game_id = pg_temp.game() and user_id = pg_temp.u(p_user) $$;

set local role authenticated;
select pg_temp.as('1');
select set_config('test.game', public.werewolf_create('Bàn ngồi cùng nhau')::text, true);
select pg_temp.as(n::text), public.werewolf_join(pg_temp.game()) from generate_series(2, 6) n;
select pg_temp.as('1');

-- 1. Cards and the game master.
select throws_ok($$select public.werewolf_configure(pg_temp.game(), 'moderated', '{"wolf": 1, "seer": 1, "hunter": 1, "villager": 2}')$$, 'P0001', 'too many players',
  'five cards cannot be dealt to six people');
select throws_ok($$select public.werewolf_configure(pg_temp.game(), 'auto', '{"wolf": 1, "hunter": 1, "villager": 3}')$$, 'P0001', 'invalid roles',
  'the server as game master cannot run a hunter');
select throws_ok($$select public.werewolf_configure(pg_temp.game(), 'moderated', '{"seer": 1, "villager": 5}')$$, 'P0001', 'invalid roles', 'a game needs a wolf');
select throws_ok($$select public.werewolf_configure(pg_temp.game(), 'moderated', '{"wolf": 1, "dragon": 1, "villager": 4}')$$, 'P0001', 'invalid roles', 'only cards of the catalogue');
select pg_temp.as('2');
select throws_ok($$select public.werewolf_set_moderator(pg_temp.game(), pg_temp.u('6'))$$, 'P0001', 'not the host', 'only the host names the game master');
select pg_temp.as('1');
select lives_ok($$select public.werewolf_set_moderator(pg_temp.game(), pg_temp.u('6'))$$, 'the host names person 6 game master');
select is((select (pg_temp.state('1')->>'mode') || ' ' || jsonb_array_length(pg_temp.state('1')->'players')), 'moderated 5', 'who leaves the table; the game is now run by a person');
select pg_temp.as('1');
select lives_ok($$select public.werewolf_configure(pg_temp.game(), 'moderated', '{"wolf": 1, "seer": 1, "hunter": 1, "villager": 2}')$$, 'five cards for five players');
select pg_temp.as('7');
select throws_ok($$select public.werewolf_join(pg_temp.game())$$, 'P0001', 'game full', 'the table is full when every card has a player');
select is((select capacity || ' ' || moderator_name from public.werewolf_list() where id = pg_temp.game()), '5 gm-6', 'the list says how many seats and who runs it');

-- 2. Dealing, and what each one sees.
select pg_temp.as('1');
select lives_ok($$select public.werewolf_start(pg_temp.game())$$, 'the host starts');
reset role;
select is((select string_agg(role || ':' || n, ',' order by role) from (select role, count(*) n from public.werewolf_players where game_id = pg_temp.game() group by role) x),
  'hunter:1,seer:1,villager:2,wolf:1', 'exactly the chosen cards are dealt');
select is((select count(*)::integer from public.werewolf_players where game_id = pg_temp.game() and user_id = pg_temp.u('6')), 0, 'and none to the game master');
select is((select phase_ends_at from public.werewolf_games where id = pg_temp.game()), null, 'no clock: the game master leads');
-- Known cards for the rest: k1 wolf, k2 seer, k3 hunter, k4 and k5 villagers.
update public.werewolf_players set role = case right(user_id::text, 1) when '1' then 'wolf' when '2' then 'seer' when '3' then 'hunter' else 'villager' end where game_id = pg_temp.game();
set local role authenticated;
select is((pg_temp.state('6')->>'is_moderator'), 'true', 'the game master knows they are');
select is((select count(*)::integer from jsonb_array_elements(pg_temp.state('6')->'players') p where p->>'role' is not null), 5, 'and sees every card');
select is((select count(*)::integer from jsonb_array_elements(pg_temp.state('3')->'players') p where p->>'role' is not null), 1, 'a player sees their own');

-- 3. A night that waits for the game master.
select pg_temp.as('1'); select public.werewolf_act(pg_temp.game(), 'bite', pg_temp.u('4'));
select pg_temp.as('2'); select public.werewolf_act(pg_temp.game(), 'see', pg_temp.u('1'));
select is(pg_temp.state('6')->>'status', 'night', 'every choice made, the night still waits');
select is((select string_agg(c->>'kind', ',' order by c->>'kind') from jsonb_array_elements(pg_temp.state('6')->'choices') c), 'bite,see', 'the game master sees the choices');
select is((pg_temp.state('6')->>'victim')::uuid, pg_temp.u('4'), 'and who the wolves chose');
select pg_temp.as('3');
select throws_ok($$select public.werewolf_moderate(pg_temp.game(), 'next')$$, 'P0001', 'not the moderator', 'a player does not lead');
select pg_temp.as('6');
select lives_ok($$select public.werewolf_say(gen_random_uuid(), pg_temp.game(), 'village', 'Cả làng đi ngủ')$$, 'the game master speaks at night');
select lives_ok($$select public.werewolf_moderate(pg_temp.game(), 'kill', pg_temp.u('4'))$$, 'and takes out the wolves'' victim');
select lives_ok($$select public.werewolf_moderate(pg_temp.game(), 'next')$$, 'then brings the day');
select is((select pg_temp.state('5')->>'status' || ' ' || (p->>'role') from jsonb_array_elements(pg_temp.state('5')->'players') p where (p->>'user_id')::uuid = pg_temp.u('4')),
  'day villager', 'it is day, and the card of who died is turned over');
select pg_temp.as('6');
select lives_ok($$select public.werewolf_moderate(pg_temp.game(), 'revive', pg_temp.u('4'))$$, 'a mistake can be undone');
select lives_ok($$select public.werewolf_moderate(pg_temp.game(), 'announce', null, 'Thợ săn bắn người số 1')$$, 'the game master tells everyone something');
select lives_ok($$select public.werewolf_moderate(pg_temp.game(), 'end', null, 'village')$$, 'and declares the winners');
select is((select pg_temp.state('4')->>'status' || ' ' || (pg_temp.state('4')->>'winner')), 'ended village', 'the game is over');

-- 4. The next game with the same table.
select pg_temp.as('1');
select set_config('test.next', public.werewolf_rematch(pg_temp.game())::text, true);
select is((pg_temp.state('2')->>'next_game_id')::uuid, current_setting('test.next')::uuid, 'the old game points to the next one');
select set_config('test.game', current_setting('test.next'), true);
select is((select (pg_temp.state('1')->>'mode') || ' ' || jsonb_array_length(pg_temp.state('1')->'players') || ' ' || (pg_temp.state('1')->>'moderator_id')),
  'moderated 5 ' || pg_temp.u('6')::text, 'with the same five players, cards and game master');

select * from finish();
rollback;
