-- Disposable local database only; all fixtures roll back.
-- r1 opens a game; r2 finds it by its code; r3 is signed out.
begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

insert into auth.users(id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-0000000006a' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'room-' || n || '@example.invalid'
from generate_series(1, 2) n;
create function pg_temp.as(p_user text) returns void language sql as $$ select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000006a' || p_user, true) $$;
create function pg_temp.game() returns uuid language sql stable as $$ select current_setting('test.game')::uuid $$;

set local role authenticated;
select pg_temp.as('1');
select set_config('test.game', public.werewolf_create('Bàn mã phòng')::text, true);
select set_config('test.code', public.werewolf_state(pg_temp.game())->>'code', true);
select ok(current_setting('test.code') ~ '^MS-[A-HJKMNP-Z2-9]{6}$', 'a new game has a room code: the game, then the room');
select is((public.werewolf_state(pg_temp.game())->>'title'), 'Bàn mã phòng', 'and the rest of the state is as before');

select pg_temp.as('2');
select is((select game || ' ' || id::text || ' ' || status from public.find_board_game(current_setting('test.code'))), 'werewolf ' || pg_temp.game()::text || ' lobby',
  'the code finds the game and the room');
select is((select id from public.find_board_game(lower(replace(current_setting('test.code'), '-', ' ')))), pg_temp.game(), 'in lower case, with a space');
select is((select id from public.find_board_game(substr(current_setting('test.code'), 4))), pg_temp.game(), 'and without "MS"');
select throws_ok($$select * from public.find_board_game('MS-AAAAA')$$, 'P0001', 'room not found', 'a code too short is not found');
select throws_ok($$select * from public.find_board_game('ZZZZZZ')$$, 'P0001', 'room not found', 'nor one that names no room');
select lives_ok($$select public.werewolf_join(pg_temp.game())$$, 'whoever found it may join the room');

-- The next game of a table has a code of its own.
reset role;
select is((select count(distinct code)::integer from public.werewolf_games where id = pg_temp.game()), 1, 'one code per game');
select throws_ok($$update public.werewolf_games set code = 'abc' where id = '$$ || pg_temp.game() || $$'$$, '23514', null, 'a code has its shape');
set local role anon;
select throws_ok($$select * from public.find_board_game('ZZZZZZ')$$, '42501', null, 'nobody signed out looks codes up');

select * from finish();
rollback;
