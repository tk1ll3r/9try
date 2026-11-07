-- A small, non-cash coin game for the Cỏ May tournament. Wagers are escrowed,
-- the house reserves the maximum possible loss on every open market, and the
-- treasury update is serialized with bets and settlements.

create table public.tournament_coin_wallets (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  balance bigint not null default 0 check (balance between 0 and 1000000000),
  updated_at timestamptz not null default now()
);

create table public.tournament_coin_treasury (
  id smallint primary key check (id = 1),
  balance bigint not null check (balance >= 0),
  updated_at timestamptz not null default now()
);
insert into public.tournament_coin_treasury(id, balance) values (1, 10000)
on conflict (id) do nothing;

create table public.tournament_bet_markets (
  match_id text primary key check (private.valid_tournament_match_id(match_id)),
  status text not null default 'open' check (status in ('open', 'locked', 'settled', 'refunded', 'cancelled')),
  winning_side text check (winning_side in ('a', 'b')),
  participant_count integer not null default 0 check (participant_count >= 0),
  stake_a bigint not null default 0 check (stake_a >= 0),
  stake_b bigint not null default 0 check (stake_b >= 0),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);

create table public.tournament_bets (
  match_id text not null references public.tournament_bet_markets(match_id) on delete cascade,
  user_id uuid not null references public.tournament_coin_wallets(user_id) on delete cascade,
  side text not null check (side in ('a', 'b')),
  stake bigint not null check (stake between 1 and 1000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (match_id, user_id)
);
create index tournament_bets_by_user on public.tournament_bets(user_id, updated_at desc);

create table public.tournament_coin_ledger (
  id bigserial primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  delta bigint not null check (delta <> 0),
  reason text not null check (reason in ('starter', 'wager', 'refund', 'payout', 'topup')),
  match_id text,
  request_id uuid,
  actor_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.tournament_house_ledger (
  id bigserial primary key,
  match_id text not null,
  delta bigint not null,
  created_at timestamptz not null default now()
);

create table public.tournament_coin_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  amount bigint not null check (amount between 1 and 10000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  processed_by uuid references public.profiles(id) on delete set null
);
create unique index tournament_one_pending_coin_request_per_user
  on public.tournament_coin_requests(user_id) where status = 'pending';
create index tournament_coin_requests_pending on public.tournament_coin_requests(created_at) where status = 'pending';

alter table public.tournament_coin_wallets enable row level security;
alter table public.tournament_coin_treasury enable row level security;
alter table public.tournament_bet_markets enable row level security;
alter table public.tournament_bets enable row level security;
alter table public.tournament_coin_ledger enable row level security;
alter table public.tournament_house_ledger enable row level security;
alter table public.tournament_coin_requests enable row level security;
revoke all on public.tournament_coin_wallets, public.tournament_coin_treasury,
  public.tournament_bet_markets, public.tournament_bets, public.tournament_coin_ledger,
  public.tournament_house_ledger, public.tournament_coin_requests from public, anon, authenticated;
revoke all on sequence public.tournament_coin_ledger_id_seq, public.tournament_house_ledger_id_seq from public, anon, authenticated;

create function private.ensure_tournament_coin_wallet(p_user_id uuid) returns bigint
language plpgsql security definer set search_path = '' as $$
declare created_user uuid; current_balance bigint;
begin
  insert into public.tournament_coin_wallets(user_id, balance) values (p_user_id, 100)
  on conflict (user_id) do nothing returning user_id into created_user;
  if created_user is not null then
    insert into public.tournament_coin_ledger(user_id, delta, reason) values (p_user_id, 100, 'starter');
  end if;
  select wallet.balance into current_balance from public.tournament_coin_wallets wallet where wallet.user_id = p_user_id;
  return current_balance;
end $$;

-- The app admin is a capability given by account id, not a username: a renamed account, or someone who
-- takes the old name later, must not carry admin rights with it. The account that is tk1ll3r today gets it.
insert into public.feature_grants(user_id, feature)
select profile.id, 'app_admin' from public.profiles profile where lower(profile.username) = 'tk1ll3r'
on conflict (user_id, feature) do nothing;

create or replace function public.is_feedback_recipient() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_feature('app_admin')
$$;

create function private.app_admin_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select g.user_id from public.feature_grants g where g.feature = 'app_admin' and g.revoked_at is null order by g.granted_at, g.user_id
$$;
revoke all on function private.app_admin_ids() from public, anon, authenticated;

-- Feedback goes to the first account that holds the capability.
create or replace function public.submit_admin_feedback(p_message text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); admin_id uuid; feedback_id uuid; sender_name text; body text := trim(coalesce(p_message, ''));
begin
  if me is null then raise exception 'not authenticated'; end if;
  if length(body) not between 1 and 3000 then raise exception 'feedback must be 1 to 3000 characters'; end if;
  select private.app_admin_ids() into admin_id limit 1;
  if admin_id is null then raise exception 'feedback recipient not found'; end if;
  insert into public.admin_feedback(sender_id, recipient_id, message)
  values (me, admin_id, body) returning id into feedback_id;
  select coalesce(nullif(profile.display_name, ''), profile.username, 'Người dùng') into sender_name
  from public.profiles profile where profile.id = me;
  perform private.notify(admin_id, 'admin_feedback', 'Góp ý mới', coalesce(sender_name, 'Người dùng'), '/feedback', 'admin-feedback:' || feedback_id::text);
  return feedback_id;
end $$;

create function private.assert_tournament_admin() returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not public.is_feedback_recipient() then raise exception 'admin required'; end if;
  return me;
end $$;

create function private.refund_tournament_market(p_match_id text) returns void
language plpgsql security definer set search_path = '' as $$
declare wager record;
begin
  for wager in
    select bet.user_id, bet.stake from public.tournament_bets bet
    where bet.match_id = p_match_id order by bet.user_id for update
  loop
    update public.tournament_coin_wallets wallet
      set balance = wallet.balance + wager.stake, updated_at = now()
      where wallet.user_id = wager.user_id;
    insert into public.tournament_coin_ledger(user_id, delta, reason, match_id)
      values (wager.user_id, wager.stake, 'refund', p_match_id);
  end loop;
  delete from public.tournament_bets where match_id = p_match_id;
  update public.tournament_bet_markets market
  set status = 'cancelled', winning_side = null, participant_count = 0, stake_a = 0, stake_b = 0,
      updated_at = now(), resolved_at = now()
  where market.match_id = p_match_id;
end $$;

create function private.settle_tournament_market(p_match_id text, p_winner text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  market_status text;
  participants integer;
  total_a bigint;
  total_b bigint;
  winner_stake bigint;
  house_delta bigint;
  house_balance bigint;
  wager record;
begin
  select market.status into market_status
  from public.tournament_bet_markets market where market.match_id = p_match_id for update;
  if not found then return; end if;
  if market_status in ('settled', 'refunded') then
    raise exception 'bet market already settled';
  end if;

  select count(*)::integer,
    coalesce(sum(bet.stake) filter (where bet.side = 'a'), 0),
    coalesce(sum(bet.stake) filter (where bet.side = 'b'), 0)
  into participants, total_a, total_b
  from public.tournament_bets bet where bet.match_id = p_match_id;

  select treasury.balance into house_balance from public.tournament_coin_treasury treasury where treasury.id = 1;
  winner_stake := case when p_winner = 'a' then total_a else total_b end;
  house_delta := total_a + total_b - 2 * winner_stake;

  if participants >= 6 then
    if house_balance + house_delta < 0 then raise exception 'house reserve unavailable'; end if;
    update public.tournament_coin_treasury
    set balance = balance + house_delta, updated_at = now() where id = 1;
    insert into public.tournament_house_ledger(match_id, delta) values (p_match_id, house_delta);

    for wager in
      select bet.user_id, bet.stake from public.tournament_bets bet
      where bet.match_id = p_match_id and bet.side = p_winner order by bet.user_id for update
    loop
      update public.tournament_coin_wallets wallet
      set balance = wallet.balance + (2 * wager.stake), updated_at = now()
      where wallet.user_id = wager.user_id;
      insert into public.tournament_coin_ledger(user_id, delta, reason, match_id)
      values (wager.user_id, 2 * wager.stake, 'payout', p_match_id);
    end loop;
  else
    for wager in
      select bet.user_id, bet.stake from public.tournament_bets bet
      where bet.match_id = p_match_id order by bet.user_id for update
    loop
      update public.tournament_coin_wallets wallet
      set balance = wallet.balance + wager.stake, updated_at = now()
      where wallet.user_id = wager.user_id;
      insert into public.tournament_coin_ledger(user_id, delta, reason, match_id)
      values (wager.user_id, wager.stake, 'refund', p_match_id);
    end loop;
  end if;

  update public.tournament_bet_markets
  set status = case when participants >= 6 or participants = 0 then 'settled' else 'refunded' end,
      winning_side = p_winner, participant_count = participants, stake_a = total_a, stake_b = total_b,
      updated_at = now(), resolved_at = now()
  where match_id = p_match_id;
end $$;

create function public.get_tournament_game_state() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  wallet_balance bigint;
  house_balance bigint;
  reserved bigint;
  admin_user boolean;
  market_data jsonb;
  request_data jsonb;
begin
  if me is null then raise exception 'not authenticated'; end if;
  wallet_balance := private.ensure_tournament_coin_wallet(me);
  admin_user := public.is_feedback_recipient();
  select treasury.balance into house_balance from public.tournament_coin_treasury treasury where treasury.id = 1;
  select coalesce(sum(abs(exposure.stake_a - exposure.stake_b)), 0) into reserved
  from (
    select market.match_id,
      coalesce(sum(bet.stake) filter (where bet.side = 'a'), 0) as stake_a,
      coalesce(sum(bet.stake) filter (where bet.side = 'b'), 0) as stake_b
    from public.tournament_bet_markets market
    left join public.tournament_bets bet on bet.match_id = market.match_id
    where market.status in ('open', 'locked')
    group by market.match_id
  ) exposure;

  select coalesce(jsonb_object_agg(summary.match_id, jsonb_build_object(
    'status', summary.status,
    'participants', case when summary.status in ('settled', 'refunded') then summary.participant_count else summary.live_participants end,
    'totalA', case when summary.status in ('settled', 'refunded') then summary.stake_a else summary.live_a end,
    'totalB', case when summary.status in ('settled', 'refunded') then summary.stake_b else summary.live_b end,
    'mySide', summary.my_side,
    'myStake', summary.my_stake,
    'winningSide', summary.winning_side
  )), '{}'::jsonb) into market_data
  from (
    select market.match_id, market.status, market.participant_count, market.stake_a, market.stake_b,
      market.winning_side,
      count(bet.user_id)::integer as live_participants,
      coalesce(sum(bet.stake) filter (where bet.side = 'a'), 0) as live_a,
      coalesce(sum(bet.stake) filter (where bet.side = 'b'), 0) as live_b,
      max(bet.side) filter (where bet.user_id = me) as my_side,
      max(bet.stake) filter (where bet.user_id = me) as my_stake
    from public.tournament_bet_markets market
    left join public.tournament_bets bet on bet.match_id = market.match_id
    group by market.match_id
  ) summary;

  if admin_user then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', request.id, 'userId', request.user_id, 'name', coalesce(nullif(profile.display_name, ''), profile.username, 'Người dùng'),
      'username', profile.username, 'amount', request.amount, 'createdAt', request.created_at
    ) order by request.created_at), '[]'::jsonb) into request_data
    from public.tournament_coin_requests request
    join public.profiles profile on profile.id = request.user_id
    where request.status = 'pending';
  else
    request_data := '[]'::jsonb;
  end if;

  return jsonb_build_object(
    'balance', wallet_balance,
    'isAdmin', admin_user,
    'treasuryBalance', case when admin_user then house_balance else null end,
    'reservedLiability', case when admin_user then reserved else null end,
    'markets', market_data,
    'requests', request_data,
    'pendingRequestAmount', (select request.amount from public.tournament_coin_requests request where request.user_id = me and request.status = 'pending' limit 1)
  );
end $$;

create function public.place_tournament_bet(p_match_id text, p_side text, p_stake bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  house_balance bigint;
  wallet_balance bigint;
  old_side text;
  old_stake bigint := 0;
  old_a bigint := 0;
  old_b bigint := 0;
  next_a bigint;
  next_b bigint;
  reserved bigint;
  current_match_risk bigint;
  next_match_risk bigint;
  next_wallet_balance bigint;
  market_status text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if public.is_feedback_recipient() then raise exception 'admin cannot bet'; end if;
  if not private.valid_tournament_match_id(p_match_id) then raise exception 'invalid match'; end if;
  if p_stake is null or p_stake < 0 or p_stake > 1000000 or (p_stake > 0 and (p_side is null or p_side not in ('a', 'b'))) then raise exception 'invalid bet'; end if;
  select treasury.balance into house_balance from public.tournament_coin_treasury treasury where treasury.id = 1 for update;
  if exists (select 1 from public.tournament_match_results result where result.match_id = p_match_id and result.winner is not null) then
    raise exception 'match has a result';
  end if;
  perform private.ensure_tournament_coin_wallet(me);
  select wallet.balance into wallet_balance from public.tournament_coin_wallets wallet where wallet.user_id = me for update;

  insert into public.tournament_bet_markets(match_id, status) values (p_match_id, 'open') on conflict (match_id) do nothing;
  select market.status into market_status from public.tournament_bet_markets market where market.match_id = p_match_id for update;
  if market_status <> 'open' then raise exception 'betting is closed'; end if;

  select bet.side, bet.stake into old_side, old_stake
  from public.tournament_bets bet where bet.match_id = p_match_id and bet.user_id = me for update;
  old_stake := coalesce(old_stake, 0);
  if p_stake = 0 and old_stake = 0 then raise exception 'no bet to withdraw'; end if;
  if p_stake > 0 and wallet_balance + old_stake - p_stake < 0 then raise exception 'not enough coins'; end if;

  select coalesce(sum(bet.stake) filter (where bet.side = 'a'), 0),
    coalesce(sum(bet.stake) filter (where bet.side = 'b'), 0)
  into old_a, old_b from public.tournament_bets bet where bet.match_id = p_match_id;
  next_a := old_a - case when old_side = 'a' then old_stake else 0 end + case when p_stake > 0 and p_side = 'a' then p_stake else 0 end;
  next_b := old_b - case when old_side = 'b' then old_stake else 0 end + case when p_stake > 0 and p_side = 'b' then p_stake else 0 end;

  select coalesce(sum(abs(exposure.stake_a - exposure.stake_b)), 0) into reserved
  from (
    select market.match_id,
      coalesce(sum(bet.stake) filter (where bet.side = 'a'), 0) as stake_a,
      coalesce(sum(bet.stake) filter (where bet.side = 'b'), 0) as stake_b
    from public.tournament_bet_markets market
    left join public.tournament_bets bet on bet.match_id = market.match_id
    where market.status in ('open', 'locked') group by market.match_id
  ) exposure;
  current_match_risk := abs(old_a - old_b);
  next_match_risk := abs(next_a - next_b);
  if reserved - current_match_risk + next_match_risk > house_balance then raise exception 'house reserve limit reached'; end if;

  next_wallet_balance := wallet_balance + old_stake - p_stake;
  update public.tournament_coin_wallets set balance = next_wallet_balance, updated_at = now() where user_id = me;
  if next_wallet_balance <> wallet_balance then
    insert into public.tournament_coin_ledger(user_id, delta, reason, match_id)
    values (me, old_stake - p_stake, 'wager', p_match_id);
  end if;
  if p_stake = 0 then
    delete from public.tournament_bets where match_id = p_match_id and user_id = me;
  else
    insert into public.tournament_bets(match_id, user_id, side, stake)
    values (p_match_id, me, p_side, p_stake)
    on conflict (match_id, user_id) do update set side = excluded.side, stake = excluded.stake, updated_at = now();
  end if;
  update public.tournament_bet_markets set updated_at = now() where match_id = p_match_id;
  perform realtime.send(jsonb_build_object('match_id', p_match_id), 'updated', 'tournaments', true);
end $$;

create function public.lock_tournament_bet_market(p_match_id text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin();
begin
  if not private.valid_tournament_match_id(p_match_id) then raise exception 'invalid match'; end if;
  perform 1 from public.tournament_coin_treasury treasury where treasury.id = 1 for update;
  if exists (select 1 from public.tournament_match_results result where result.match_id = p_match_id and result.winner is not null) then raise exception 'match has a result'; end if;
  insert into public.tournament_bet_markets(match_id, status) values (p_match_id, 'locked')
  on conflict (match_id) do update set status = 'locked', updated_at = now()
  where public.tournament_bet_markets.status = 'open';
  if not exists (select 1 from public.tournament_bet_markets market where market.match_id = p_match_id and market.status = 'locked') then
    raise exception 'bet market cannot be locked';
  end if;
  perform realtime.send(jsonb_build_object('match_id', p_match_id), 'updated', 'tournaments', true);
end $$;

create function public.open_tournament_bet_market(p_match_id text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin();
begin
  if not private.valid_tournament_match_id(p_match_id) then raise exception 'invalid match'; end if;
  perform 1 from public.tournament_coin_treasury treasury where treasury.id = 1 for update;
  if exists (select 1 from public.tournament_match_results result where result.match_id = p_match_id and result.winner is not null) then raise exception 'match has a result'; end if;
  insert into public.tournament_bet_markets(match_id, status) values (p_match_id, 'open')
  on conflict (match_id) do update set status = 'open', winning_side = null, participant_count = 0, stake_a = 0, stake_b = 0, updated_at = now(), resolved_at = null
  where public.tournament_bet_markets.status = 'cancelled';
  if not exists (select 1 from public.tournament_bet_markets market where market.match_id = p_match_id and market.status = 'open') then
    raise exception 'bet market cannot be opened';
  end if;
  perform realtime.send(jsonb_build_object('match_id', p_match_id), 'updated', 'tournaments', true);
end $$;

create function public.cancel_tournament_bet_market(p_match_id text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_tournament_admin();
  market_status text;
begin
  if not private.valid_tournament_match_id(p_match_id) then raise exception 'invalid match'; end if;
  perform 1 from public.tournament_coin_treasury treasury where treasury.id = 1 for update;
  select market.status into market_status from public.tournament_bet_markets market where market.match_id = p_match_id for update;
  if market_status in ('settled', 'refunded') and exists(select 1 from public.tournament_bets bet where bet.match_id = p_match_id) then
    raise exception 'bet market already settled';
  end if;
  if market_status is null then
    insert into public.tournament_bet_markets(match_id, status) values (p_match_id, 'cancelled');
  else
    perform private.refund_tournament_market(p_match_id);
  end if;
  perform realtime.send(jsonb_build_object('match_id', p_match_id), 'updated', 'tournaments', true);
end $$;

create function public.request_tournament_coin_topup(p_amount bigint) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); request_id uuid; admin_id uuid; sender_name text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if public.is_feedback_recipient() then raise exception 'admin cannot request coins'; end if;
  if p_amount is null or p_amount not between 1 and 10000 then raise exception 'amount must be 1 to 10000'; end if;
  if exists(select 1 from public.tournament_coin_requests request where request.user_id = me and request.status = 'pending') then raise exception 'a request is already pending'; end if;
  insert into public.tournament_coin_requests(user_id, amount) values (me, p_amount) returning id into request_id;
  select coalesce(nullif(profile.display_name, ''), profile.username, 'Người dùng') into sender_name from public.profiles profile where profile.id = me;
  for admin_id in select private.app_admin_ids() loop
    perform private.notify(admin_id, 'tournament_coin', 'Yêu cầu nạp xu', sender_name || ' muốn nhận ' || p_amount::text || ' xu', '/tournaments', 'tournament-coin-request:' || request_id::text);
  end loop;
  return request_id;
end $$;

create function public.decide_tournament_coin_request(p_request_id uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_tournament_admin();
  target_user uuid;
  amount bigint;
  request_status text;
begin
  select request.user_id, request.amount, request.status into target_user, amount, request_status
  from public.tournament_coin_requests request where request.id = p_request_id for update;
  if not found then raise exception 'coin request not found'; end if;
  if request_status <> 'pending' then raise exception 'coin request already processed'; end if;
  if p_approve is null then raise exception 'choose approve or reject'; end if;
  if p_approve then
    perform private.ensure_tournament_coin_wallet(target_user);
    update public.tournament_coin_wallets set balance = balance + amount, updated_at = now()
    where user_id = target_user and balance + amount <= 1000000000;
    if not found then raise exception 'wallet balance limit reached'; end if;
    insert into public.tournament_coin_ledger(user_id, delta, reason, request_id, actor_id)
      values (target_user, amount, 'topup', p_request_id, me);
  end if;
  update public.tournament_coin_requests set status = case when p_approve then 'approved' else 'rejected' end,
    processed_at = now(), processed_by = me where id = p_request_id;
  perform private.notify(target_user, 'tournament_coin', case when p_approve then 'Đã cộng xu' else 'Yêu cầu xu đã đóng' end,
    case when p_approve then 'Admin đã cộng ' || amount::text || ' xu vào ví hội thao.' else 'Admin đã từ chối yêu cầu nhận xu.' end,
    '/tournaments', 'tournament-coin-decision:' || p_request_id::text);
  perform realtime.send(jsonb_build_object('request_id', p_request_id), 'updated', 'tournaments', true);
end $$;

-- Results control money, so only the designated app admin may publish them.
create or replace function public.save_tournament_result(p_match_id text, p_score text, p_winner text, p_descendant_match_ids text[] default '{}'::text[])
returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_tournament_admin();
  cleaned_score text := left(trim(coalesce(p_score, '')), 40);
  previous_winner text;
  market_status text;
  participant_count integer;
  child_match text;
begin
  if not private.valid_tournament_match_id(p_match_id) then raise exception 'invalid match'; end if;
  if p_winner is not null and p_winner not in ('a', 'b') then raise exception 'invalid winner'; end if;
  if p_winner is null and cleaned_score <> '' then raise exception 'clear the score with the result'; end if;
  if cardinality(coalesce(p_descendant_match_ids, '{}'::text[])) > 50
    or p_match_id = any(coalesce(p_descendant_match_ids, '{}'::text[]))
    or exists (
      select 1 from unnest(coalesce(p_descendant_match_ids, '{}'::text[])) as child(match_id)
      where not private.valid_tournament_match_id(child.match_id)
        or regexp_replace(child.match_id, '-[0-9]+$', '') <> regexp_replace(p_match_id, '-[0-9]+$', '')
    ) then raise exception 'invalid downstream matches'; end if;

  -- A single row lock makes bet exposure checks and result settlement serializable.
  perform 1 from public.tournament_coin_treasury treasury where treasury.id = 1 for update;
  select result.winner into previous_winner from public.tournament_match_results result where result.match_id = p_match_id;
  select market.status, market.participant_count into market_status, participant_count
  from public.tournament_bet_markets market where market.match_id = p_match_id for update;
  if market_status in ('settled', 'refunded') and coalesce(participant_count, 0) > 0 then
    -- The bets are paid. The score can still be corrected while the winner stays the same.
    if p_winner is not null and p_winner is not distinct from previous_winner then
      update public.tournament_match_results set score = cleaned_score, updated_by = me, updated_at = now() where match_id = p_match_id;
      perform realtime.send(jsonb_build_object('match_id', p_match_id), 'updated', 'tournaments', true);
      return;
    end if;
    raise exception 'bet market already settled';
  end if;
  if p_winner is not null and market_status = 'open'
    and exists (select 1 from public.tournament_bets bet where bet.match_id = p_match_id) then
    raise exception 'lock betting before result';
  end if;

  if previous_winner is distinct from p_winner then
    if exists (
      select 1 from public.tournament_bet_markets market
      where market.match_id = any(coalesce(p_descendant_match_ids, '{}'::text[]))
        and market.status in ('settled', 'refunded') and market.participant_count > 0
    ) then raise exception 'a dependent match already settled its bets'; end if;
    foreach child_match in array coalesce(p_descendant_match_ids, '{}'::text[]) loop
      if exists(select 1 from public.tournament_bet_markets market where market.match_id = child_match) then
        perform private.refund_tournament_market(child_match);
      end if;
    end loop;
    delete from public.tournament_match_votes where match_id = any(coalesce(p_descendant_match_ids, '{}'::text[]));
    delete from public.tournament_match_results where match_id = any(coalesce(p_descendant_match_ids, '{}'::text[]));
  end if;

  if p_winner is null then
    if market_status is not null then perform private.refund_tournament_market(p_match_id); end if;
    delete from public.tournament_match_results where match_id = p_match_id;
  else
    insert into public.tournament_match_results(match_id, score, winner, updated_by, updated_at)
    values (p_match_id, cleaned_score, p_winner, me, now())
    on conflict (match_id) do update
      set score = excluded.score, winner = excluded.winner, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
    if market_status in ('settled', 'refunded') and coalesce(participant_count, 0) = 0 then
      update public.tournament_bet_markets set status = 'locked', winning_side = null, participant_count = 0,
        stake_a = 0, stake_b = 0, resolved_at = null where match_id = p_match_id;
      market_status := 'locked';
    end if;
    perform private.settle_tournament_market(p_match_id, p_winner);
  end if;
  perform realtime.send(jsonb_build_object('match_id', p_match_id), 'updated', 'tournaments', true);
end $$;

revoke all on function private.ensure_tournament_coin_wallet(uuid) from public, anon, authenticated;
revoke all on function private.assert_tournament_admin() from public, anon, authenticated;
revoke all on function private.refund_tournament_market(text) from public, anon, authenticated;
revoke all on function private.settle_tournament_market(text, text) from public, anon, authenticated;
revoke all on function public.get_tournament_game_state() from public, anon;
revoke all on function public.place_tournament_bet(text, text, bigint) from public, anon;
revoke all on function public.lock_tournament_bet_market(text) from public, anon;
revoke all on function public.open_tournament_bet_market(text) from public, anon;
revoke all on function public.cancel_tournament_bet_market(text) from public, anon;
revoke all on function public.request_tournament_coin_topup(bigint) from public, anon;
revoke all on function public.decide_tournament_coin_request(uuid, boolean) from public, anon;
revoke all on function public.save_tournament_result(text, text, text, text[]) from public, anon;
grant execute on function public.get_tournament_game_state() to authenticated;
grant execute on function public.place_tournament_bet(text, text, bigint) to authenticated;
grant execute on function public.lock_tournament_bet_market(text) to authenticated;
grant execute on function public.open_tournament_bet_market(text) to authenticated;
grant execute on function public.cancel_tournament_bet_market(text) to authenticated;
grant execute on function public.request_tournament_coin_topup(bigint) to authenticated;
grant execute on function public.decide_tournament_coin_request(uuid, boolean) to authenticated;
grant execute on function public.save_tournament_result(text, text, text, text[]) to authenticated;
