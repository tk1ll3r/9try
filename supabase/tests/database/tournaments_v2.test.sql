-- Disposable local database only; fixtures roll back.
-- adm = c01 (holds app_admin), p1..p6 = c11..c16 players, x = c17 blocked by p1.
begin;
create extension if not exists pgtap with schema extensions;
select plan(38);
-- These calls stand for the gateway: dual mode inside this rolled-back transaction (0131 makes v3 the default;
-- the signed door itself is tested in gateway_attestation_v3.test.sql).
update private.crypto_settings set attestation_mode = 'dual' where singleton;

insert into auth.users(id, instance_id, aud, role, email) values
 ('00000000-0000-4000-8000-000000000c01','00000000-0000-0000-0000-000000000000','authenticated','authenticated','t2-admin@example.invalid'),
 ('00000000-0000-4000-8000-000000000c11','00000000-0000-0000-0000-000000000000','authenticated','authenticated','t2-p1@example.invalid'),
 ('00000000-0000-4000-8000-000000000c12','00000000-0000-0000-0000-000000000000','authenticated','authenticated','t2-p2@example.invalid'),
 ('00000000-0000-4000-8000-000000000c17','00000000-0000-0000-0000-000000000000','authenticated','authenticated','t2-x@example.invalid');
update public.feature_grants set revoked_at = now() where feature = 'app_admin' and revoked_at is null;
insert into public.feature_grants(user_id, feature) values ('00000000-0000-4000-8000-000000000c01', 'app_admin');
insert into public.blocks(blocker_id, blocked_id) values ('00000000-0000-4000-8000-000000000c11','00000000-0000-4000-8000-000000000c17');
create function pg_temp.as(p_user text) returns void language sql as $$ select set_config('request.jwt.claim.sub', p_user, true) $$;

-- The structure is in the database, with tomorrow's three contents scheduled.
select is((select count(*) from public.tournament_categories), 7::bigint, 'seven contents are seeded');
select is((select string_agg(id, ',' order by sort_order) from public.tournament_categories where status = 'scheduled' and play_date = date '2026-11-08'), 'bd-ms,bd-ws,bd-xd', 'Đơn nam, Đơn nữ and Đôi nam nữ are played on 2026-11-08');
select is((select count(*) from public.tournament_matches where category_id = 'bd-ms'), 28::bigint, 'Đơn nam has its 28 matches');
set local role anon;
select throws_ok($$ select public.get_tournament_structure() $$, '42501', null, 'a visitor cannot read the structure');
reset role;
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000c11');
select is(jsonb_array_length(public.get_tournament_structure()), 7, 'a member reads every content');
select is(public.get_tournament_structure()->0->>'status', 'scheduled', 'contents come in their order');

-- Betting needs the admin to open the match, and a bet is final.
select throws_ok($$ select public.place_tournament_bet('bd-ms-2', 'a', 10) $$, 'P0001', 'betting is closed', 'no bet before the admin opens the match');
select throws_ok($$ select public.open_tournament_bet_market('bd-ms-2') $$, 'P0001', 'admin required', 'a member cannot open betting');
select pg_temp.as('00000000-0000-4000-8000-000000000c01');
select lives_ok($$ select public.open_tournament_bet_market('bd-ms-2') $$, 'the admin opens betting');
select pg_temp.as('00000000-0000-4000-8000-000000000c11');
select lives_ok($$ select public.place_tournament_bet('bd-ms-2', 'a', 10) $$, 'a member bets once');
select throws_ok($$ select public.place_tournament_bet('bd-ms-2', 'b', 5) $$, 'P0001', 'bet already placed', 'a bet cannot be changed');
select throws_ok($$ select public.place_tournament_bet('bd-ms-2', 'a', 0) $$, 'P0001', 'invalid bet', 'nor withdrawn');
select is((public.get_tournament_game_state()->>'balance')::integer, 90, 'the stake left the wallet');
select pg_temp.as('00000000-0000-4000-8000-000000000c01');
select lives_ok($$ select public.place_tournament_bet('bd-ms-2', 'b', 5) $$, 'outside the desk the admin bets like a member');
select pg_temp.as('00000000-0000-4000-8000-000000000c11');

-- The admin runs the match: start (betting locks), live score, result.
select throws_ok($$ select public.admin_start_tournament_match('bd-ms-2') $$, 'P0001', 'admin required', 'a member cannot start a match');
select pg_temp.as('00000000-0000-4000-8000-000000000c01');
select lives_ok($$ select public.admin_start_tournament_match('bd-ms-2') $$, 'the admin starts the match');
select is(public.get_tournament_game_state()->'markets'->'bd-ms-2'->>'status', 'locked', 'starting locks betting');
select lives_ok($$ select public.admin_set_tournament_live_score('bd-ms-2', '11-8') $$, 'the admin posts a live score');
select throws_ok($$ select public.admin_set_tournament_live_score('bd-ms-3', '1-0') $$, 'P0001', 'match is not live', 'a match that did not start has no live score');
select pg_temp.as('00000000-0000-4000-8000-000000000c12');
select throws_ok($$ select public.place_tournament_bet('bd-ms-2', 'b', 5) $$, 'P0001', 'betting is closed', 'nobody bets once the match is live');
select throws_ok($$ select public.vote_tournament_match('bd-ms-2', 'b') $$, 'P0001', 'voting is closed', 'nor predicts');
select is((select m->>'liveScore' from jsonb_array_elements(public.get_tournament_structure()->0->'matches') m where (m->>'number')::int = 2), '11-8', 'members see the live score');
select pg_temp.as('00000000-0000-4000-8000-000000000c01');
select lives_ok($$ select public.save_tournament_result('bd-ms-2', '21-15', 'a') $$, 'the admin records the winner');
reset role;
select is((select state from public.tournament_matches where match_id = 'bd-ms-2'), 'finished', 'the match is finished');
select is((select balance from public.tournament_coin_wallets where user_id = '00000000-0000-4000-8000-000000000c11'), 100::bigint, 'with fewer than six bettors the stake comes back');

-- Coins between members.
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000c11');
select lives_ok($$ select public.send_tournament_coins('00000000-0000-4000-8000-000000000c12', 30, 'Cảm ơn') $$, 'a member sends coins');
select throws_ok($$ select public.send_tournament_coins('00000000-0000-4000-8000-000000000c12', 1000) $$, 'P0001', 'not enough coins', 'not more than they have');
select throws_ok($$ select public.send_tournament_coins('00000000-0000-4000-8000-000000000c17', 1) $$, 'P0001', 'choose a different member', 'nor to someone blocked');
select lives_ok($$ select public.ask_tournament_coins('00000000-0000-4000-8000-000000000c12', 20, 'Cho mượn') $$, 'a member asks another for coins');
select throws_ok($$ select public.ask_tournament_coins('00000000-0000-4000-8000-000000000c12', 5) $$, 'P0001', 'a request is already pending', 'one ask at a time per person');
select pg_temp.as('00000000-0000-4000-8000-000000000c12');
select lives_ok(format('select public.answer_tournament_coin_ask(%L, true)', (select t->>'id' from jsonb_array_elements(public.list_tournament_coin_transfers()) t where t->>'status' = 'pending')), 'the person asked agrees');
reset role;
select is((select string_agg(balance::text, ',' order by user_id) from public.tournament_coin_wallets where user_id in ('00000000-0000-4000-8000-000000000c11','00000000-0000-4000-8000-000000000c12')),
  '90,110', 'the coins moved both ways');
set local role authenticated;
select is((select (b->>'rank')::int from jsonb_array_elements(public.list_tournament_coin_board()) b where b->>'userId' = '00000000-0000-4000-8000-000000000c12'), 1, 'the board puts the richest first');

-- The admin's hand on wallets and contents.
select throws_ok($$ select public.admin_adjust_tournament_coins('00000000-0000-4000-8000-000000000c11', 50) $$, 'P0001', 'admin required', 'a member cannot add coins');
select pg_temp.as('00000000-0000-4000-8000-000000000c01');
select is(public.admin_adjust_tournament_coins('00000000-0000-4000-8000-000000000c11', 50, 'Thưởng'), 140::bigint, 'the admin adds coins');
select throws_ok($$ select public.admin_adjust_tournament_coins('00000000-0000-4000-8000-000000000c11', -1000) $$, 'P0001', 'not enough coins', 'a wallet never goes below zero');
select is(public.admin_rename_tournament_entrant('bd-ms', 'Trương Bảo Duy', 'Trương B. Duy'), 1, 'the admin renames an athlete in every slot');
select lives_ok($$ select public.admin_delete_tournament_category('tt-women') $$, 'the admin deletes a content');

select * from finish();
rollback;
