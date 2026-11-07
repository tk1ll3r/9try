-- 0076: the admin plays too. Outside the admin's desk the admin is a member like any other and may bet;
-- every other rule of 0075 stays (the market must be open, the match not started, one final bet per match).
create or replace function public.place_tournament_bet(p_match_id text, p_side text, p_stake bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); house_balance bigint; wallet_balance bigint; market_status text; match_state text;
  old_a bigint; old_b bigint; next_a bigint; next_b bigint; reserved bigint;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_side is null or p_side not in ('a', 'b') or p_stake is null or p_stake < 1 or p_stake > 1000000 then raise exception 'invalid bet'; end if;
  select treasury.balance into house_balance from public.tournament_coin_treasury treasury where treasury.id = 1 for update;
  select m.state into match_state from public.tournament_matches m where m.match_id = p_match_id;
  if not found then raise exception 'invalid match'; end if;
  select market.status into market_status from public.tournament_bet_markets market where market.match_id = p_match_id for update;
  if market_status is null or market_status <> 'open' or match_state <> 'scheduled' then raise exception 'betting is closed'; end if;
  if exists (select 1 from public.tournament_bets bet where bet.match_id = p_match_id and bet.user_id = me) then raise exception 'bet already placed'; end if;
  perform private.ensure_tournament_coin_wallet(me);
  select wallet.balance into wallet_balance from public.tournament_coin_wallets wallet where wallet.user_id = me for update;
  if wallet_balance < p_stake then raise exception 'not enough coins'; end if;

  select coalesce(sum(bet.stake) filter (where bet.side = 'a'), 0), coalesce(sum(bet.stake) filter (where bet.side = 'b'), 0)
  into old_a, old_b from public.tournament_bets bet where bet.match_id = p_match_id;
  next_a := old_a + case when p_side = 'a' then p_stake else 0 end;
  next_b := old_b + case when p_side = 'b' then p_stake else 0 end;
  select coalesce(sum(abs(exposure.stake_a - exposure.stake_b)), 0) into reserved
  from (
    select market.match_id,
      coalesce(sum(bet.stake) filter (where bet.side = 'a'), 0) as stake_a,
      coalesce(sum(bet.stake) filter (where bet.side = 'b'), 0) as stake_b
    from public.tournament_bet_markets market
    left join public.tournament_bets bet on bet.match_id = market.match_id
    where market.status in ('open', 'locked') group by market.match_id
  ) exposure;
  if reserved - abs(old_a - old_b) + abs(next_a - next_b) > house_balance then raise exception 'house reserve limit reached'; end if;

  update public.tournament_coin_wallets set balance = balance - p_stake, updated_at = now() where user_id = me;
  insert into public.tournament_coin_ledger(user_id, delta, reason, match_id) values (me, -p_stake, 'wager', p_match_id);
  insert into public.tournament_bets(match_id, user_id, side, stake) values (p_match_id, me, p_side, p_stake);
  update public.tournament_bet_markets set updated_at = now() where match_id = p_match_id;
  perform private.tournament_emit(p_match_id);
end $$;
