-- Disposable local database only; fixtures roll back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(26);
-- These calls stand for the gateway: dual mode inside this rolled-back transaction (0131 makes v3 the default;
-- the signed door itself is tested in gateway_attestation_v3.test.sql).
update private.crypto_settings set attestation_mode = 'dual' where singleton;

insert into auth.users(id, instance_id, aud, role, email)
values
  ('00000000-0000-4000-8000-000000000a01','00000000-0000-0000-0000-000000000000','authenticated','authenticated','tournament-a@example.invalid'),
  ('00000000-0000-4000-8000-000000000a02','00000000-0000-0000-0000-000000000000','authenticated','authenticated','tournament-b@example.invalid');
update public.profiles set username = 'tour_admin' where id = '00000000-0000-4000-8000-000000000a01';
-- Admin rights are a grant, not a username; any holder in this database steps aside for the test.
update public.feature_grants set revoked_at = now() where feature = 'app_admin' and revoked_at is null;
insert into public.feature_grants(user_id, feature) values ('00000000-0000-4000-8000-000000000a01', 'app_admin') on conflict do nothing;
delete from realtime.messages;

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000a01',true);
select throws_ok($$select count(*) from public.tournament_match_votes$$, '42501', null, 'vote identities are not directly readable');
select lives_ok($$select public.vote_tournament_match('bd-ms-1', 'a')$$, 'a signed-in account votes for side A');
select is((select votes_a from public.get_tournament_state() where match_id = 'bd-ms-1'), 1::bigint, 'the aggregate shows one vote for A');
select lives_ok($$select public.vote_tournament_match('bd-ms-1', 'b')$$, 'the account can change its prediction');
select is((select votes_a from public.get_tournament_state() where match_id = 'bd-ms-1'), 0::bigint, 'changing a vote removes its earlier side');
select is((select votes_b from public.get_tournament_state() where match_id = 'bd-ms-1'), 1::bigint, 'changing a vote keeps one vote total');
select is((select my_vote from public.get_tournament_state() where match_id = 'bd-ms-1'), 'b', 'the aggregate returns the asking account''s choice');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000a02',true);
select lives_ok($$select public.vote_tournament_match('bd-ms-1', 'a')$$, 'a second account can vote');
select is((select votes_a from public.get_tournament_state() where match_id = 'bd-ms-1'), 1::bigint, 'the second account''s vote is counted for A');
select is((select votes_b from public.get_tournament_state() where match_id = 'bd-ms-1'), 1::bigint, 'the first account''s vote remains for B');
select throws_ok($$select public.save_tournament_result('bd-ms-1', '21-18', 'a')$$, 'P0001', 'admin required', 'only the app admin can publish a match result');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000a01',true);
select lives_ok($$select public.save_tournament_result('bd-ms-1', '21-18', 'a')$$, 'a signed-in account records the score and winner');
select is((select score || ':' || winner from public.get_tournament_state() where match_id = 'bd-ms-1'), '21-18:a', 'the saved score and winner are shared');
select throws_ok($$select public.vote_tournament_match('bd-ms-1', 'b')$$, 'P0001', 'voting is closed', 'predictions close when a result is recorded');
select throws_ok($$select public.vote_tournament_match('bd-ms-99', 'a')$$, 'P0001', 'invalid match', 'an unknown match cannot collect votes');
select throws_ok($$select public.save_tournament_result('bd-ms-2', '21-16', null)$$, 'P0001', 'clear the score with the result', 'a score cannot be saved without a winner');

select lives_ok($$select public.save_tournament_result('bd-ms-1', '', null)$$, 'the result can be cleared to correct it');
select lives_ok($$select public.vote_tournament_match('bd-ms-1', 'a')$$, 'clearing a result reopens predictions');
select lives_ok($$select public.save_tournament_result('bd-ms-1', '21-18', 'a', array['bd-ms-14'])$$, 'the first match result can be restored with its dependent match');
select lives_ok($$select public.vote_tournament_match('bd-ms-14', 'b')$$, 'friends can predict the dependent match');
select lives_ok($$select public.save_tournament_result('bd-ms-14', '21-17', 'a', array['bd-ms-22', 'bd-ms-26', 'bd-ms-28'])$$, 'a dependent result is recorded');
select lives_ok($$select public.save_tournament_result('bd-ms-1', '18-21', 'b', array['bd-ms-14', 'bd-ms-22', 'bd-ms-26', 'bd-ms-28'])$$, 'correcting a winner clears affected later results and votes');
select is((select count(*) from public.get_tournament_state() where match_id = 'bd-ms-14'), 0::bigint, 'a corrected bracket reopens its dependent match');
select is((select winner from public.get_tournament_state() where match_id = 'bd-ms-1'), 'b', 'the corrected result replaces the prior winner');
reset role;
select ok((select count(*) from realtime.messages where topic = 'tournaments' and event = 'updated') >= 1, 'changes notify open tournament pages');

set local role anon;
select throws_ok($$select public.get_tournament_state()$$, '42501', null, 'anonymous visitors cannot read tournament state');
reset role;
select * from finish();
rollback;
