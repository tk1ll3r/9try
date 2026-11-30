-- Disposable local database only; all fixtures roll back.
-- Verifies card_games lifecycle (create, join, bot seating, start, move optimistic locking, rematch, find_board_game prefixes).
begin;
create extension if not exists pgtap with schema extensions;
select plan(32);

insert into auth.users(id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-0000000005c' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cg-' || n || '@example.invalid'
from generate_series(1, 3) n;
update public.profiles set display_name = case id
  when '00000000-0000-4000-8000-0000000005c1' then 'An'
  when '00000000-0000-4000-8000-0000000005c2' then 'Bình'
  else 'Chi' end;

create function pg_temp.as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000005c' || p_user, true)
$$;

set local role authenticated;
select pg_temp.as('1');

-- 1. Create Tiến Lên table and check room code prefix.
select set_config('test.tl', public.card_game_create('tien_len', 'Bàn Tiến Lên vui', '{"instantWin": true}'::jsonb)::text, true);
select ok((select code like 'TL-%' from public.card_game_list('tien_len') where id = current_setting('test.tl')::uuid), 'Tiến Lên room code starts with TL-');
select is((select game from public.find_board_game((select code from public.card_game_list('tien_len') where id = current_setting('test.tl')::uuid))), 'tien_len', 'find_board_game resolves TL- code');

-- 2. Cannot start with only 1 player.
select throws_ok($$select public.card_game_start(current_setting('test.tl')::uuid)$$, 'P0001', 'invalid player count', 'needs at least 2 players to start');

-- 3. Second human joins and host adds a bot.
select pg_temp.as('2');
select lives_ok($$select public.card_game_join(current_setting('test.tl')::uuid)$$, 'second player joins lobby');
select throws_ok($$select public.card_game_add_bot(current_setting('test.tl')::uuid, 'Bot Gà')$$, 'P0001', 'not host', 'non-host cannot add bot');

select pg_temp.as('1');
select is(public.card_game_add_bot(current_setting('test.tl')::uuid, 'Bot Mèo'), 3, 'host adds bot at seat 3');
select is((select players from public.card_game_list('tien_len') where id = current_setting('test.tl')::uuid), 3, 'lobby shows 3 seated players');

-- 4. Host starts the match.
select lives_ok($$select public.card_game_start(current_setting('test.tl')::uuid)$$, 'host starts the game');
select is((public.card_game_state(current_setting('test.tl')::uuid))->>'status', 'playing', 'game enters playing status');

-- 5. Moves enforce identity and optimistic version lock.
select is(public.card_game_move(current_setting('test.tl')::uuid, 0, '00000000-0000-4000-8000-0000000005c1', '{"type":"play","cards":["3S"]}'::jsonb), 1, 'host submits own move v0 -> v1');
select throws_ok($$select public.card_game_move(current_setting('test.tl')::uuid, 0, '00000000-0000-4000-8000-0000000005c1', '{"type":"pass"}'::jsonb)$$, 'P0001', 'stale version', 'stale version is rejected');
select throws_ok($$select public.card_game_move(current_setting('test.tl')::uuid, 1, '00000000-0000-4000-8000-0000000005c2', '{"type":"pass"}'::jsonb)$$, 'P0001', 'not your seat', 'cannot forge another human seat move');
select is(public.card_game_move(current_setting('test.tl')::uuid, 1, 'bot:3', '{"type":"pass"}'::jsonb), 2, 'host can commit bot move');

select pg_temp.as('2');
select throws_ok($$select public.card_game_move(current_setting('test.tl')::uuid, 2, 'bot:3', '{"type":"pass"}'::jsonb)$$, 'P0001', 'not host', 'non-host cannot commit bot move');
select is(public.card_game_move(current_setting('test.tl')::uuid, 2, '00000000-0000-4000-8000-0000000005c2', '{"type":"play","cards":["2H"]}'::jsonb, true, 'Bình'), 3, 'player 2 submits winning move');
select is((public.card_game_state(current_setting('test.tl')::uuid))->>'status', 'ended', 'match ends cleanly');
select is((public.card_game_state(current_setting('test.tl')::uuid))->>'winner_name', 'Bình', 'winner name recorded');

-- 6. UNO and Mèo Nổ prefixes work too.
select pg_temp.as('1');
select set_config('test.un', public.card_game_create('uno', 'UNO tối nay', '{}'::jsonb)::text, true);
select set_config('test.mn', public.card_game_create('meo_no', 'Mèo Nổ', '{}'::jsonb)::text, true);
select ok((select code like 'UN-%' from public.card_game_list('uno') where id = current_setting('test.un')::uuid), 'UNO room code starts with UN-');
select ok((select code like 'MN-%' from public.card_game_list('meo_no') where id = current_setting('test.mn')::uuid), 'Mèo Nổ room code starts with MN-');

-- 7. The host can cancel a lobby, including one a guest has joined. A guest cannot.
-- A match in progress stays. A finished match can be left, and the host can close it.
select pg_temp.as('2');
select lives_ok($$select public.card_game_join(current_setting('test.mn')::uuid)$$, 'a guest sits at Mèo Nổ');
select throws_ok($$select public.card_game_cancel(current_setting('test.mn')::uuid)$$, 'P0001', 'not host', 'a guest cannot cancel the room');
select pg_temp.as('1');
select lives_ok($$select public.card_game_cancel(current_setting('test.mn')::uuid)$$, 'the host cancels the lobby');
select is((select count(*)::integer from public.card_game_list('meo_no') where id = current_setting('test.mn')::uuid), 0, 'the cancelled room leaves the list');
select throws_ok($$select public.card_game_state(current_setting('test.mn')::uuid)$$, 'P0001', 'room not found', 'the cancelled room cannot be opened');
select pg_temp.as('2');
select lives_ok($$select public.card_game_join(current_setting('test.un')::uuid)$$, 'a second player sits so UNO can start');
select pg_temp.as('1');
select lives_ok($$select public.card_game_start(current_setting('test.un')::uuid)$$, 'host starts UNO');
select throws_ok($$select public.card_game_cancel(current_setting('test.un')::uuid)$$, 'P0001', 'game already started', 'a match in progress cannot be cancelled');
select throws_ok($$select public.card_game_leave(current_setting('test.un')::uuid)$$, 'P0001', 'game already started', 'a player cannot leave a match in progress');
select pg_temp.as('2');
select throws_ok($$select public.card_game_cancel(current_setting('test.tl')::uuid)$$, 'P0001', 'not host', 'a guest cannot close a finished match');
select lives_ok($$select public.card_game_leave(current_setting('test.tl')::uuid)$$, 'a guest leaves after the match');
select pg_temp.as('1');
select lives_ok($$select public.card_game_cancel(current_setting('test.tl')::uuid)$$, 'the host closes the room after the match');
select throws_ok($$select public.card_game_state(current_setting('test.tl')::uuid)$$, 'P0001', 'room not found', 'a room closed after the match is gone');

select * from finish();
rollback;
