-- Disposable local database only; coin balances and notifications roll back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(55);
-- These calls stand for the gateway: dual mode inside this rolled-back transaction (0131 makes v3 the default;
-- the signed door itself is tested in gateway_attestation_v3.test.sql).
update private.crypto_settings set attestation_mode = 'dual' where singleton;

insert into auth.users(id, instance_id, aud, role, email)
values
  ('00000000-0000-4000-8000-00000000a001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','coin-a@example.invalid'),
  ('00000000-0000-4000-8000-00000000a002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','coin-b@example.invalid'),
  ('00000000-0000-4000-8000-00000000a003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','coin-c@example.invalid'),
  ('00000000-0000-4000-8000-00000000a004','00000000-0000-0000-0000-000000000000','authenticated','authenticated','coin-d@example.invalid'),
  ('00000000-0000-4000-8000-00000000a005','00000000-0000-0000-0000-000000000000','authenticated','authenticated','coin-e@example.invalid'),
  ('00000000-0000-4000-8000-000000000a06','00000000-0000-0000-0000-000000000000','authenticated','authenticated','coin-f@example.invalid'),
  ('00000000-0000-4000-8000-00000000a007','00000000-0000-0000-0000-000000000000','authenticated','authenticated','coin-admin@example.invalid');
update public.profiles set username='coin_admin', display_name='Admin' where id='00000000-0000-4000-8000-00000000a007';
-- Admin rights are a grant, not a username; any holder in this database steps aside for the test.
update public.feature_grants set revoked_at = now() where feature = 'app_admin' and revoked_at is null;
insert into public.feature_grants(user_id, feature) values ('00000000-0000-4000-8000-00000000a007', 'app_admin') on conflict do nothing;
update public.profiles set username='coin_a', display_name='An' where id='00000000-0000-4000-8000-00000000a001';
update public.profiles set username='coin_b', display_name='Binh' where id='00000000-0000-4000-8000-00000000a002';
update public.profiles set username='coin_c', display_name='Chi' where id='00000000-0000-4000-8000-00000000a003';
update public.profiles set username='coin_d', display_name='Dung' where id='00000000-0000-4000-8000-00000000a004';
update public.profiles set username='coin_e', display_name='Em' where id='00000000-0000-4000-8000-00000000a005';
update public.profiles set username='coin_f', display_name='Phuc' where id='00000000-0000-4000-8000-000000000a06';

-- Since 0075 only the admin opens a market; these are the ones the admin opened.
insert into public.tournament_bet_markets(match_id, status) values ('bd-ms-1','open'),('bd-ms-3','open'),('bd-ms-4','open'),('bd-ms-6','open');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a001',true);
select is(public.get_tournament_game_state()->>'balance', '100', 'a new account gets 100 play coins');
select lives_ok($$select public.place_tournament_bet('bd-ms-1', 'a', 10)$$, 'a user stakes coins on side A');
select is(public.get_tournament_game_state()->>'balance', '90', 'a stake is removed from the available wallet');
select throws_ok($$select count(*) from public.tournament_coin_wallets$$, '42501', null, 'wallet rows cannot be read directly');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a002',true);
select lives_ok($$select public.place_tournament_bet('bd-ms-1', 'a', 10)$$, 'a second account joins the market');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a003',true);
select lives_ok($$select public.place_tournament_bet('bd-ms-1', 'a', 10)$$, 'a third account joins the market');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a004',true);
select lives_ok($$select public.place_tournament_bet('bd-ms-1', 'a', 10)$$, 'a fourth account joins the market');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a005',true);
select lives_ok($$select public.place_tournament_bet('bd-ms-1', 'a', 10)$$, 'a fifth account joins the market');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000a06',true);
select lives_ok($$select public.place_tournament_bet('bd-ms-1', 'b', 2)$$, 'a sixth account backs side B');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a001',true);
select throws_ok($$select public.save_tournament_result('bd-ms-1', '21-18', 'a')$$, 'P0001', 'admin required', 'a player cannot choose the winning result');
select throws_ok($$select public.lock_tournament_bet_market('bd-ms-1')$$, 'P0001', 'admin required', 'a player cannot lock their own market');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a007',true);
select is(public.get_tournament_game_state()->>'reservedLiability', '48', 'the house reserves the worst-case difference between sides');
select throws_ok($$select public.save_tournament_result('bd-ms-1', '21-18', 'a')$$, 'P0001', 'lock betting before result', 'admin must close an active market before recording the outcome');
select lives_ok($$select public.lock_tournament_bet_market('bd-ms-1')$$, 'admin can close betting before the match result');
select lives_ok($$select public.save_tournament_result('bd-ms-1', '21-18', 'a')$$, 'admin result settles a qualified six-person market');
select is(public.get_tournament_game_state()->>'treasuryBalance', '9952', 'the house pays only the reserved loss and stays positive');
select is(public.get_tournament_game_state()->>'reservedLiability', '0', 'settled exposure releases its reserve');
select is(public.get_tournament_game_state()->'markets'->'bd-ms-1'->>'status', 'settled', 'the market is marked settled');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a001',true);
select is(public.get_tournament_game_state()->>'balance', '110', 'a winning 10-coin bet returns 20 coins in total');
select is(public.get_tournament_game_state()->'markets'->'bd-ms-1'->>'participants', '6', 'the market records six distinct bettors');
select is(public.get_tournament_game_state()->'markets'->'bd-ms-1'->>'mySide', 'a', 'a player can see their own pick');
select throws_ok($$select public.place_tournament_bet('bd-ms-1', 'a', 1)$$, 'P0001', 'betting is closed', 'a settled match accepts no new bet');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a007',true);
select throws_ok($$select public.save_tournament_result('bd-ms-1', '21-18', 'b')$$, 'P0001', 'bet market already settled', 'a paid result cannot be edited to reverse payouts');
select lives_ok($$select public.save_tournament_result('bd-ms-1', '21-19', 'a')$$, 'the score of a paid match can be corrected while the winner stays');
select is((select score from public.get_tournament_state() where match_id = 'bd-ms-1'), '21-19', 'the corrected score is shown');
select is(public.get_tournament_game_state()->'markets'->'bd-ms-1'->>'status', 'settled', 'a score correction does not pay out again');
select throws_ok($$select public.place_tournament_bet('bd-ms-2', 'a', 1)$$, 'P0001', 'betting is closed', 'the admin bets like a member: not on a match that is not open');

reset role;
update public.tournament_coin_treasury set balance=1 where id=1;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a002',true);
select throws_ok($$select public.place_tournament_bet('bd-ms-3', 'a', 2)$$, 'P0001', 'house reserve limit reached', 'a wager is refused when its worst-case loss exceeds the house reserve');
select is(public.get_tournament_game_state()->>'balance', '110', 'a refused wager does not debit the wallet');
reset role;
update public.tournament_coin_treasury set balance=10000 where id=1;

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a001',true);
select lives_ok($$select public.place_tournament_bet('bd-ms-4', 'a', 5)$$, 'a first player bets on a second match');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a002',true);
select lives_ok($$select public.place_tournament_bet('bd-ms-4', 'a', 5)$$, 'a second player joins the second match');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a003',true);
select lives_ok($$select public.place_tournament_bet('bd-ms-4', 'a', 5)$$, 'a third player joins the second match');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a004',true);
select lives_ok($$select public.place_tournament_bet('bd-ms-4', 'a', 5)$$, 'a fourth player joins the second match');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a005',true);
select lives_ok($$select public.place_tournament_bet('bd-ms-4', 'a', 5)$$, 'a fifth player joins the second match');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a007',true);
select lives_ok($$select public.lock_tournament_bet_market('bd-ms-4')$$, 'admin locks the underfilled market before recording its result');
select lives_ok($$select public.save_tournament_result('bd-ms-4', '18-21', 'b')$$, 'a result closes a market with fewer than six participants');
select is(public.get_tournament_game_state()->>'treasuryBalance', '10000', 'an underfilled game cannot take anyone’s coins');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a001',true);
select is(public.get_tournament_game_state()->>'balance', '110', 'a player is refunded when fewer than six people bet');
select is(public.get_tournament_game_state()->'markets'->'bd-ms-4'->>'status', 'refunded', 'an underfilled market is marked refunded');
select is(public.get_tournament_game_state()->'markets'->'bd-ms-4'->>'participants', '5', 'the refunded market records its participant count');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a007',true);
select lives_ok($$select public.lock_tournament_bet_market('bd-ms-5')$$, 'admin can lock a match before play starts');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a001',true);
select throws_ok($$select public.place_tournament_bet('bd-ms-5', 'a', 3)$$, 'P0001', 'betting is closed', 'a locked market rejects new bets');
select lives_ok($$select public.place_tournament_bet('bd-ms-6', 'a', 4)$$, 'a player can stake on another open match');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a007',true);
select lives_ok($$select public.cancel_tournament_bet_market('bd-ms-6')$$, 'admin can cancel a market and refund it');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a001',true);
select is(public.get_tournament_game_state()->>'balance', '110', 'market cancellation returns the stake immediately');

select lives_ok($$select public.request_tournament_coin_topup(500)$$, 'a player sends a coin request to the admin inbox');
select throws_ok($$select public.request_tournament_coin_topup(200)$$, 'P0001', 'a request is already pending', 'only one top-up request can be pending per account');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a007',true);
select is(public.get_tournament_game_state()->'requests'->0->>'amount', '500', 'admin can see the requested amount and sender');
select lives_ok(format('select public.decide_tournament_coin_request(%L::uuid, true)', public.get_tournament_game_state()->'requests'->0->>'id'), 'admin approves and credits a request');
select is(jsonb_array_length(public.get_tournament_game_state()->'requests'), 0, 'processed requests leave the pending inbox');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a001',true);
select is(public.get_tournament_game_state()->>'balance', '610', 'an approved request increases only the requested wallet');

reset role;
update public.profiles set username='old_admin' where id='00000000-0000-4000-8000-00000000a007';
update public.profiles set username='coin_admin' where id='00000000-0000-4000-8000-00000000a002';
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a002',true);
select is(public.is_feedback_recipient(), false, 'taking the old admin username gives no admin rights');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000a007',true);
select is(public.is_feedback_recipient(), true, 'a renamed admin keeps the granted capability');
reset role;
select is((select bool_and(private) from realtime.messages where topic = 'tournaments'), true, 'tournament updates go out on a private topic');
set local role anon;
select throws_ok($$select public.get_tournament_game_state()$$, '42501', null, 'anonymous visitors cannot read coin balances');
reset role;
select * from finish();
rollback;
