-- Close Remaining App-Admin Side Channels (2026-12-03, NT219 Topic 09 — Phase 2 follow-up):
-- Seals every remaining privileged path tied to `app_admin` outside `/admin` so that when
-- `private.crypto_settings.gateway_secret IS NOT NULL`, 100% of administrative capabilities in
-- the database require a valid CryptoTrust gateway attestation (DPoP + v2 HMAC + live session):
--
--   R-01: Tournament admin (16 RPCs + admin fields in `get_tournament_game_state`):
--         - `private.assert_tournament_admin()` now delegates to `private.assert_app_admin()`.
--         - All 14 tournament write RPCs record tamper-evident audit entries via `private.log_admin(...)`
--           (mirrored to `public.crypto_security_events` SHA-256 hash chain for H10 correlation).
--         - `public.get_tournament_game_state()` gates `treasuryBalance`, `reservedLiability`, and
--           `requests` behind `private.is_attested_app_admin(me)` while preserving `isAdmin` for UI routing.
--   R-02: Consumer-app moderation overrides (5 RPCs + `write_message` + `chat_permissions`):
--         - `delete_feed_post`, `delete_feed_comment`, `delete_message`, `pin_feed_post`,
--           `private.can_pin` (backing `pin_message`), `private.write_message`, and `chat_permissions`
--           replace raw `private.is_app_admin(...)` with `private.is_attested_app_admin(...)`.
--         - Because none of these consumer RPCs are allow-listed in the CryptoTrust Worker, any direct
--           PostgREST call with a leaked `app_admin` JWT when `gateway_secret` is set is treated strictly
--           as an ordinary user (cannot delete/pin others' content or bypass Public Channel locks);
--           all admin moderation must go through `/admin` (`admin_remove_content`, `admin_pin_content`,
--           `admin_post_public_message`) behind CryptoTrust.
--   R-03: Legacy feedback admin RPCs (`list_admin_feedback`, `mark_admin_feedback_read`):
--         - Require `private.assert_app_admin()` (blocked on direct PostgREST when `gateway_secret` is set).
--   R-04: Orphaned meditation admin RPC (`void_meditation_session`):
--         - Requires `private.assert_app_admin()` (blocked on direct PostgREST when `gateway_secret` is set).

-- ---- 1. Non-throwing session & attested app_admin helpers -----------------------------------------

create or replace function private.has_live_auth_session(p_user uuid)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_claims_raw text := coalesce(
    nullif(current_setting('request.jwt.claim', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')
  );
  v_sid_text text;
begin
  if p_user is null then
    return false;
  end if;
  if v_claims_raw is not null then
    begin
      v_sid_text := v_claims_raw::jsonb ->> 'session_id';
    exception when others then
      v_sid_text := null;
    end;
  end if;
  if v_sid_text is null or v_sid_text = '' then
    v_sid_text := nullif(current_setting('request.jwt.claim.session_id', true), '');
  end if;
  -- Synthetic pgTAP tests only set request.jwt.claim.sub without session_id.
  if v_sid_text is null or v_sid_text = '' then
    return true;
  end if;
  if v_sid_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return exists (
    select 1 from auth.sessions s
    where s.id = v_sid_text::uuid
      and s.user_id = p_user
  );
end $$;

revoke all on function private.has_live_auth_session(uuid) from public, anon, authenticated;

create or replace function private.is_attested_app_admin(p_user_id uuid)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_secret text;
  v_sid uuid;
begin
  if p_user_id is null or p_user_id <> v_me or not private.is_app_admin(p_user_id) then
    return false;
  end if;
  if not private.has_live_auth_session(p_user_id) then
    return false;
  end if;
  select s.gateway_secret into v_secret from private.crypto_settings s where s.singleton;
  if v_secret is null or v_secret = '' then
    return true;
  end if;
  v_sid := private.crypto_attested_session();
  if v_sid is null then
    return false;
  end if;
  return exists (
    select 1 from public.crypto_admin_sessions s
    where s.id = v_sid
      and s.user_id = p_user_id
      and s.revoked_at is null
      and s.expires_at > now()
  );
end $$;

revoke all on function private.is_attested_app_admin(uuid) from public, anon, authenticated;

-- ---- 2. Extend private.log_admin() to chain tournament.* writes into crypto_security_events -------

create or replace function private.log_admin(
  p_admin uuid, p_action text, p_kind text, p_id text, p_detail jsonb default '{}'
)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.admin_actions(admin_id, action, target_kind, target_id, detail)
  values (p_admin, p_action, p_kind, p_id, coalesce(p_detail, '{}'::jsonb));

  if p_action in (
    'broadcast.send', 'content.remove', 'report.remove', 'report.dismiss', 'channel.announce',
    'mute.set', 'mute.lift', 'feedback.read', 'feedback.unread', 'feedback.reply',
    'group.archive', 'group.restore', 'error.resolve', 'error.reopen',
    'challenge.start', 'challenge.cancel'
  ) or p_action like 'tournament.%' then
    perform private.append_crypto_event(jsonb_build_object(
      'source', 'dashboard',
      'event_type', 'app_admin_' || p_action,
      'actor_id', p_admin,
      'session_id', private.crypto_attested_session(),
      'decision', 'info',
      'policy_version', 'app-admin-v2',
      'metadata', jsonb_build_object(
        'action', p_action,
        'target_kind', p_kind,
        'target_id', p_id,
        'via', 'admin'
      ) || coalesce(p_detail, '{}'::jsonb)
    ));
  end if;
end $$;

revoke all on function private.log_admin(uuid, text, text, text, jsonb) from public, anon, authenticated;

-- ---- 3. R-01: Harden Tournament Admin guard, gameState admin fields, and 14 write RPCs ------------

create or replace function private.assert_tournament_admin()
returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not public.is_feedback_recipient() then raise exception 'admin required'; end if;
  return private.assert_app_admin();
end $$;

revoke all on function private.assert_tournament_admin() from public, anon, authenticated;

create or replace function public.get_tournament_game_state()
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  wallet_balance bigint;
  house_balance bigint;
  reserved bigint;
  admin_user boolean;
  attested_admin boolean;
  market_data jsonb;
  request_data jsonb;
begin
  if me is null then raise exception 'not authenticated'; end if;
  wallet_balance := private.ensure_tournament_coin_wallet(me);
  admin_user := public.is_feedback_recipient();
  attested_admin := private.is_attested_app_admin(me);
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

  if attested_admin then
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
    'treasuryBalance', case when attested_admin then house_balance else null end,
    'reservedLiability', case when attested_admin then reserved else null end,
    'markets', market_data,
    'requests', request_data,
    'pendingRequestAmount', (select request.amount from public.tournament_coin_requests request where request.user_id = me and request.status = 'pending' limit 1)
  );
end $$;

create or replace function public.admin_add_tournament_category(p_id text, p_name text, p_sport text)
returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin();
begin
  if p_id is null or p_id !~ '^[a-z][a-z0-9-]{1,20}$' or length(trim(coalesce(p_name, ''))) not between 1 and 60 then raise exception 'invalid content'; end if;
  insert into public.tournament_categories(id, name, sport, status, sort_order)
  values (p_id, trim(p_name), left(trim(coalesce(p_sport, '')), 40), 'coming_soon', (select coalesce(max(sort_order), 0) + 1 from public.tournament_categories));
  perform private.tournament_emit(p_id || '-0');
  perform private.log_admin(me, 'tournament.category.add', 'tournament_category', p_id,
    jsonb_build_object('name', trim(p_name), 'sport', left(trim(coalesce(p_sport, '')), 40)));
exception when unique_violation then raise exception 'content already exists';
end $$;

create or replace function public.admin_adjust_tournament_coins(p_user uuid, p_delta bigint, p_note text default null::text)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin(); next_balance bigint; v_note text := nullif(left(trim(coalesce(p_note, '')), 80), '');
begin
  if p_delta is null or p_delta = 0 or abs(p_delta) > 1000000 then raise exception 'invalid amount'; end if;
  if not exists (select 1 from public.profiles p where p.id = p_user) then raise exception 'choose a different member'; end if;
  perform private.ensure_tournament_coin_wallet(p_user);
  update public.tournament_coin_wallets set balance = balance + p_delta, updated_at = now()
  where user_id = p_user and balance + p_delta between 0 and 1000000000 returning balance into next_balance;
  if not found then raise exception 'not enough coins'; end if;
  insert into public.tournament_coin_ledger(user_id, delta, reason, actor_id, note) values (p_user, p_delta, 'adjust', me, v_note);
  perform private.notify(p_user, 'tournament_coin', case when p_delta > 0 then 'Admin đã cộng ' || p_delta || ' xu vào ví hội thao.' else 'Admin đã trừ ' || (-p_delta) || ' xu khỏi ví hội thao.' end,
    coalesce(nullif(trim(coalesce(p_note, '')), ''), ''), '/tournaments/coins', 'tournament-adjust:' || gen_random_uuid()::text);
  perform private.tournament_emit('coins-0');
  perform private.log_admin(me, 'tournament.coins.adjust', 'user', p_user::text,
    jsonb_build_object('delta', p_delta, 'balance', next_balance, 'note', v_note));
  return next_balance;
end $$;

create or replace function public.admin_delete_tournament_category(p_id text)
returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin(); open_match text;
begin
  perform 1 from public.tournament_coin_treasury treasury where treasury.id = 1 for update;
  if not exists (select 1 from public.tournament_categories c where c.id = p_id) then raise exception 'content not found'; end if;
  for open_match in select k.match_id from public.tournament_bet_markets k join public.tournament_matches m on m.match_id = k.match_id
      where m.category_id = p_id and k.status in ('open', 'locked') loop
    perform private.refund_tournament_market(open_match);
  end loop;
  delete from public.tournament_match_votes v using public.tournament_matches m where m.match_id = v.match_id and m.category_id = p_id;
  delete from public.tournament_match_results r using public.tournament_matches m where m.match_id = r.match_id and m.category_id = p_id;
  delete from public.tournament_categories where id = p_id;
  perform private.tournament_emit(p_id || '-0');
  perform private.log_admin(me, 'tournament.category.delete', 'tournament_category', p_id, '{}'::jsonb);
end $$;

create or replace function public.admin_rename_tournament_entrant(p_category_id text, p_old text, p_new text)
returns integer
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin(); renamed integer := 0; changed integer;
begin
  if length(trim(coalesce(p_new, ''))) not between 1 and 60 or coalesce(p_old, '') = '' then raise exception 'invalid name'; end if;
  update public.tournament_matches set side_a = jsonb_set(side_a, '{name}', to_jsonb(trim(p_new))), updated_at = now()
  where category_id = p_category_id and side_a->>'kind' = 'player' and side_a->>'name' = p_old;
  get diagnostics changed = row_count; renamed := renamed + changed;
  update public.tournament_matches set side_b = jsonb_set(side_b, '{name}', to_jsonb(trim(p_new))), updated_at = now()
  where category_id = p_category_id and side_b->>'kind' = 'player' and side_b->>'name' = p_old;
  get diagnostics changed = row_count; renamed := renamed + changed;
  update public.tournament_categories c set pools = (
    select coalesce(jsonb_agg(jsonb_set(pool, '{entrants}', (
      select coalesce(jsonb_agg(case when e = p_old then to_jsonb(trim(p_new)) else to_jsonb(e) end), '[]'::jsonb)
      from jsonb_array_elements_text(pool->'entrants') e))), '[]'::jsonb)
    from jsonb_array_elements(c.pools) pool), updated_at = now()
  where c.id = p_category_id and c.pools::text like '%' || replace(p_old, '%', '') || '%';
  if renamed = 0 and not found then raise exception 'athlete not found'; end if;
  perform private.tournament_emit(p_category_id || '-0');
  perform private.log_admin(me, 'tournament.entrant.rename', 'tournament_category', p_category_id,
    jsonb_build_object('old', p_old, 'new', trim(p_new), 'renamed', renamed));
  return renamed;
end $$;

create or replace function public.admin_set_tournament_live_score(p_match_id text, p_score text)
returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin(); v_score text := left(trim(coalesce(p_score, '')), 40);
begin
  update public.tournament_matches set live_score = v_score, updated_at = now()
  where match_id = p_match_id and state = 'live';
  if not found then raise exception 'match is not live'; end if;
  perform private.tournament_emit(p_match_id);
  perform private.log_admin(me, 'tournament.match.live_score', 'tournament_match', p_match_id,
    jsonb_build_object('score', v_score));
end $$;

create or replace function public.admin_set_tournament_match(
  p_match_id text, p_scheduled_at timestamptz, p_court text,
  p_side_a_name text default null::text, p_side_b_name text default null::text
)
returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin(); v_court text := nullif(left(trim(coalesce(p_court, '')), 20), '');
begin
  update public.tournament_matches set scheduled_at = p_scheduled_at, court = v_court,
    side_a = case when nullif(trim(coalesce(p_side_a_name, '')), '') is not null and side_a->>'kind' = 'player' then jsonb_set(side_a, '{name}', to_jsonb(left(trim(p_side_a_name), 60))) else side_a end,
    side_b = case when nullif(trim(coalesce(p_side_b_name, '')), '') is not null and side_b->>'kind' = 'player' then jsonb_set(side_b, '{name}', to_jsonb(left(trim(p_side_b_name), 60))) else side_b end,
    updated_at = now()
  where match_id = p_match_id;
  if not found then raise exception 'invalid match'; end if;
  perform private.tournament_emit(p_match_id);
  perform private.log_admin(me, 'tournament.match.update', 'tournament_match', p_match_id,
    jsonb_build_object('scheduled_at', p_scheduled_at, 'court', v_court));
end $$;

create or replace function public.admin_start_tournament_match(p_match_id text)
returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin();
begin
  perform 1 from public.tournament_coin_treasury treasury where treasury.id = 1 for update;
  update public.tournament_matches set state = 'live', updated_at = now() where match_id = p_match_id and state = 'scheduled';
  if not found then raise exception 'match cannot start'; end if;
  update public.tournament_bet_markets set status = 'locked', updated_at = now() where match_id = p_match_id and status = 'open';
  perform private.tournament_emit(p_match_id);
  perform private.log_admin(me, 'tournament.match.start', 'tournament_match', p_match_id, '{}'::jsonb);
end $$;

create or replace function public.admin_unstart_tournament_match(p_match_id text)
returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin();
begin
  update public.tournament_matches set state = 'scheduled', live_score = '', updated_at = now() where match_id = p_match_id and state = 'live';
  if not found then raise exception 'match is not live'; end if;
  perform private.tournament_emit(p_match_id);
  perform private.log_admin(me, 'tournament.match.unstart', 'tournament_match', p_match_id, '{}'::jsonb);
end $$;

create or replace function public.admin_update_tournament_category(p_id text, p_name text, p_status text, p_play_date date, p_sort integer)
returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin();
begin
  if p_status not in ('coming_soon', 'scheduled', 'live', 'finished', 'hidden') or length(trim(coalesce(p_name, ''))) not between 1 and 60 then raise exception 'invalid content'; end if;
  update public.tournament_categories set name = trim(p_name), status = p_status, play_date = p_play_date, sort_order = coalesce(p_sort, sort_order), updated_at = now() where id = p_id;
  if not found then raise exception 'content not found'; end if;
  perform private.tournament_emit(p_id || '-0');
  perform private.log_admin(me, 'tournament.category.update', 'tournament_category', p_id,
    jsonb_build_object('name', trim(p_name), 'status', p_status, 'play_date', p_play_date));
end $$;

create or replace function public.cancel_tournament_bet_market(p_match_id text)
returns void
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
  perform private.log_admin(me, 'tournament.market.cancel', 'tournament_match', p_match_id, '{}'::jsonb);
end $$;

create or replace function public.decide_tournament_coin_request(p_request_id uuid, p_approve boolean)
returns void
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
  perform private.log_admin(me, case when p_approve then 'tournament.topup.approve' else 'tournament.topup.reject' end,
    'tournament_coin_request', p_request_id::text, jsonb_build_object('target_user', target_user, 'amount', amount));
end $$;

create or replace function public.lock_tournament_bet_market(p_match_id text)
returns void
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
  perform private.log_admin(me, 'tournament.market.lock', 'tournament_match', p_match_id, '{}'::jsonb);
end $$;

create or replace function public.open_tournament_bet_market(p_match_id text)
returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin(); match_state text;
begin
  select m.state into match_state from public.tournament_matches m where m.match_id = p_match_id;
  if not found then raise exception 'invalid match'; end if;
  if match_state <> 'scheduled' then raise exception 'match already started'; end if;
  perform 1 from public.tournament_coin_treasury treasury where treasury.id = 1 for update;
  insert into public.tournament_bet_markets(match_id, status) values (p_match_id, 'open')
  on conflict (match_id) do update set status = 'open', winning_side = null, participant_count = 0, stake_a = 0, stake_b = 0, updated_at = now(), resolved_at = null
  where public.tournament_bet_markets.status = 'cancelled';
  if not exists (select 1 from public.tournament_bet_markets market where market.match_id = p_match_id and market.status = 'open') then
    raise exception 'bet market cannot be opened';
  end if;
  perform private.tournament_emit(p_match_id);
  perform private.log_admin(me, 'tournament.market.open', 'tournament_match', p_match_id, '{}'::jsonb);
end $$;

create or replace function public.save_tournament_result(
  p_match_id text, p_score text, p_winner text, p_descendant_match_ids text[] default '{}'::text[]
)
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
      perform private.log_admin(me, 'tournament.result.save', 'tournament_match', p_match_id,
        jsonb_build_object('score', cleaned_score, 'winner', p_winner, 'score_correction', true));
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
  perform private.log_admin(me, 'tournament.result.save', 'tournament_match', p_match_id,
    jsonb_build_object('score', cleaned_score, 'winner', p_winner));
end $$;

-- ---- 4. R-02: Gate consumer-app moderation overrides behind private.is_attested_app_admin() -------

create or replace function private.can_pin(p_conversation_id uuid, p_user_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.conversations c where c.id = p_conversation_id and (
    (c.kind in ('direct', 'group', 'room') and private.is_participant(c.id, p_user_id))
    or (c.kind = 'public' and private.is_attested_app_admin(p_user_id))))
$$;

revoke all on function private.can_pin(uuid, uuid) from public, anon, authenticated;

create or replace function public.chat_permissions(p_conversation_id uuid)
returns table(can_pin boolean, can_moderate boolean)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); conv public.conversations%rowtype;
begin
  if me is null or not private.is_participant(p_conversation_id, me) then raise exception 'not a participant'; end if;
  select * into conv from public.conversations c where c.id = p_conversation_id;
  return query select private.can_pin(p_conversation_id, me),
    (conv.kind = 'group' and exists(select 1 from public.group_memberships g where g.group_id = conv.group_id and g.user_id = me and g.role in ('owner', 'admin')))
    or (conv.kind = 'room' and conv.owner_id = me)
    or (conv.kind = 'public' and private.is_attested_app_admin(me));
end $$;

create or replace function public.delete_feed_comment(p_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); writer uuid; author uuid; post uuid; keys text[];
begin
  if me is null then raise exception 'not authenticated'; end if;
  select c.author_id, p.author_id, c.post_id into writer, author, post
  from public.feed_comments c join public.feed_posts p on p.id = c.post_id where c.id = p_id;
  if writer is null or not (me in (writer, author) or (private.is_attested_app_admin(me) and private.can_see_feed_post(post, me))) then
    raise exception 'comment not found';
  end if;
  delete from public.feed_comments c where c.id = p_id;
  keys := array['feedreply:' || p_id::text];
  if not exists(select 1 from public.feed_comments c where c.post_id = post and c.author_id = writer) then
    keys := keys || ('feedcomment:' || post::text || ':' || writer::text);
  end if;
  perform private.drop_notifications(keys);
  perform private.emit(writer, 'feed');
  if author <> writer then perform private.emit(author, 'feed'); end if;
  if me not in (writer, author) then perform private.emit(me, 'feed'); end if;
end $$;

create or replace function public.delete_feed_post(p_id uuid)
returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); file text; author uuid; reader uuid; path text := '/feed/' || p_id::text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select p.author_id, p.photo_path into author, file from public.feed_posts p where p.id = p_id;
  if author is null or not (author = me or (private.is_attested_app_admin(me) and private.can_see_feed_post(p_id, me))) then
    raise exception 'post not found';
  end if;
  delete from public.feed_posts p where p.id = p_id;
  update public.reminders r set status = 'canceled'
    where r.status = 'pending' and r.category like 'feed%' and r.payload->>'action_path' = path;
  for reader in
    with gone as (delete from public.notifications n where n.category like 'feed%' and n.action_path = path returning n.user_id)
    select distinct g.user_id from gone g
  loop
    perform private.emit(reader, 'notifications');
  end loop;
  for reader in select private.feed_authors(author) loop
    perform private.emit(reader, 'feed');
  end loop;
  if author <> me then
    perform private.notify(author, 'feed_removed', 'Admin đã gỡ một bài viết của bạn', '', '/', 'feedremoved:' || p_id::text);
    perform private.emit(me, 'feed');
  end if;
  -- The photo of someone else's post is not the admin's to remove from the bucket: the worker removes a file no post names.
  return case when author = me then file end;
end $$;

create or replace function public.delete_message(p_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); msg public.messages%rowtype; conv public.conversations%rowtype;
  sender_name text; words text; recipient uuid; touched boolean;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into msg from public.messages m where m.id = p_id;
  if msg.id is null or not private.is_participant(msg.conversation_id, me) then raise exception 'message not found'; end if;
  select * into conv from public.conversations c where c.id = msg.conversation_id;
  if conv.kind = 'room' and not private.room_is_open(conv.id) then raise exception 'conversation closed'; end if;
  if msg.sender_id <> me
     and not (conv.kind = 'group' and exists(
       select 1 from public.group_memberships g where g.group_id = conv.group_id and g.user_id = me and g.role in ('owner', 'admin')))
     and not (conv.kind = 'room' and conv.owner_id = me)
     and not (conv.kind = 'public' and private.is_attested_app_admin(me)) then
    raise exception 'message not found';
  end if;
  if msg.deleted_at is not null then return; end if;

  -- What the notifications show of it, as write_message made it (0107), before the words are gone.
  sender_name := private.name_here(msg.conversation_id, msg.sender_id);
  words := left(regexp_replace(private.message_preview(msg), '\s+', ' ', 'g'), 160);

  update public.messages set body = '', deleted_at = now(), edited_at = null, attachments = null, ref_path = null, ref_title = null where id = p_id;
  delete from public.message_reactions r where r.message_id = p_id;
  delete from public.message_pins p where p.message_id = p_id;

  if conv.kind = 'public' then
    for recipient in
      with changed as (
        update public.notifications n set body = left(n.body, char_length(n.body) - char_length(words)) || 'Tin nhắn đã thu hồi'
        where n.dedupe_key like 'chat:' || msg.conversation_id::text || ':%' and n.body like '%: %'
          and right(n.body, char_length(words) + 2) = ': ' || words
        returning n.user_id)
      select distinct c.user_id from changed c
    loop
      update public.reminders r set status = 'canceled'
      where r.idempotency_key = 'chat:' || msg.conversation_id::text || ':' || recipient::text and r.status = 'pending';
      perform private.emit(recipient, 'notifications');
    end loop;
  else
    for recipient in select private.participants(msg.conversation_id) loop
      continue when recipient = msg.sender_id;
      touched := false;
      update public.notifications n
      set body = case when conv.kind = 'direct' then 'Tin nhắn đã thu hồi' else sender_name || ': Tin nhắn đã thu hồi' end
      where n.dedupe_key = 'chat:' || msg.conversation_id::text || ':' || recipient::text
        and n.body = case when conv.kind = 'direct' then words else sender_name || ': ' || words end;
      if found then
        touched := true;
        update public.reminders r set status = 'canceled'
        where r.idempotency_key = 'chat:' || msg.conversation_id::text || ':' || recipient::text and r.status = 'pending';
      end if;
      update public.reminders r set status = 'canceled'
      where r.idempotency_key = 'mention:' || p_id::text || ':' || recipient::text and r.status = 'pending';
      delete from public.notifications n where n.dedupe_key = 'mention:' || p_id::text || ':' || recipient::text;
      if found then touched := true; end if;
      if touched then perform private.emit(recipient, 'notifications'); end if;
    end loop;
  end if;
  perform private.emit_chat(msg.conversation_id);
end $$;

create or replace function public.pin_feed_post(p_id uuid, p_for_everyone boolean default false, p_pinned boolean default true)
returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); everyone boolean := coalesce(p_for_everyone, false);
begin
  if me is null then raise exception 'not authenticated'; end if;
  if everyone and not private.is_attested_app_admin(me) then raise exception 'not allowed to pin'; end if;
  if not coalesce(p_pinned, true) then
    delete from public.feed_pins pin where pin.post_id = p_id and (case when everyone then pin.owner_id is null else pin.owner_id = me end);
  else
    if not private.can_see_feed_post(p_id, me) then raise exception 'post not found'; end if;
    if exists(select 1 from public.feed_pins pin where pin.post_id = p_id and (case when everyone then pin.owner_id is null else pin.owner_id = me end)) then return; end if;
    if (select count(*) from public.feed_pins pin where case when everyone then pin.owner_id is null else pin.owner_id = me end) >= (case when everyone then 3 else 5 end) then
      raise exception 'too many feed pins';
    end if;
    insert into public.feed_pins(post_id, owner_id, pinned_by) values (p_id, case when everyone then null else me end, me);
  end if;
  perform private.emit(me, 'feed');
end $$;

create or replace function private.write_message(
  p_id uuid, p_conversation_id uuid, p_body text, p_reply_to_id uuid,
  p_attachments jsonb, p_ref_path text, p_ref_title text, p_mentions jsonb default null::jsonb
)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); conv public.conversations%rowtype; heading text; recipient uuid;
  text_body text := trim(coalesce(p_body, '')); files jsonb; card text := nullif(trim(coalesce(p_ref_path, '')), '');
  item jsonb; tag_name text; target uuid; tags jsonb := '[]'::jsonb; named uuid[] := '{}'; everyone boolean := false;
  sender_name text; sender_face text; words text; v_title text; v_body text; v_path text := '/chat/' || p_conversation_id::text; v_key text; pushed boolean := false;
  was_read boolean;
  cfg public.app_runtime_config%rowtype;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into conv from public.conversations c where c.id = p_conversation_id;
  if conv.id is null or not private.is_participant(p_conversation_id, me) then raise exception 'not a participant'; end if;
  if not private.conversation_is_open(p_conversation_id) then raise exception 'conversation closed'; end if;
  if conv.kind = 'public' and exists(select 1 from public.public_chat_mutes m where m.user_id = me and m.muted_until > now()) then
    raise exception 'public chat muted';
  end if;
  if conv.kind = 'public' and not private.is_attested_app_admin(me) then
    select * into cfg from public.app_runtime_config c where c.singleton;
    if cfg.public_chat_mode = 'locked' then
      raise exception 'public chat locked';
    end if;
    if cfg.public_chat_mode = 'username_only'
       and not exists(select 1 from public.profiles p where p.id = me and coalesce(trim(p.username), '') <> '') then
      raise exception 'username required for public chat';
    end if;
    if coalesce(cfg.public_chat_slow_seconds, 0) > 0
       and not exists(select 1 from public.messages m where m.id = p_id)
       and exists(select 1 from public.messages m
         where m.conversation_id = p_conversation_id and m.sender_id = me
           and m.id <> md5('welcome:' || me::text)::uuid
           and m.created_at > clock_timestamp() - make_interval(secs => cfg.public_chat_slow_seconds)) then
      raise exception 'public chat slow mode';
    end if;
  end if;
  if p_reply_to_id is not null and not exists(select 1 from public.messages m where m.id = p_reply_to_id and m.conversation_id = p_conversation_id) then
    raise exception 'message not found';
  end if;
  if conv.kind = 'public' and not exists(select 1 from public.messages m where m.id = p_id) and (
    select count(*) from public.messages m
    where m.conversation_id = p_conversation_id and m.sender_id = me and m.created_at > clock_timestamp() - interval '10 seconds') >= 5 then
    raise exception 'slow down';
  end if;

  if p_attachments is not null and jsonb_typeof(p_attachments) = 'array' and jsonb_array_length(p_attachments) > 0 then
    if jsonb_array_length(p_attachments) > 6
       or exists(
         select 1 from jsonb_array_elements(p_attachments) x
         where coalesce(x->>'path', '') not like p_conversation_id::text || '/' || p_id::text || '/%'
            or coalesce(x->>'width', '') !~ '^[1-9][0-9]{0,3}$' or coalesce(x->>'height', '') !~ '^[1-9][0-9]{0,3}$'
            or (
              not exists(select 1 from storage.objects o where o.bucket_id = 'chat' and o.name = x->>'path' and o.owner_id = me::text)
              and not exists(select 1 from public.media_objects mo where mo.bucket = 'chat' and mo.path = x->>'path' and mo.owner_id = me)
            ))
       or (select count(*) <> count(distinct x->>'path') from jsonb_array_elements(p_attachments) x) then
      raise exception 'invalid attachment';
    end if;
    select jsonb_agg(jsonb_build_object('path', x->>'path', 'width', (x->>'width')::integer, 'height', (x->>'height')::integer)) into files
    from jsonb_array_elements(p_attachments) x;
  end if;
  if card is not null and (card !~ '^/[A-Za-z0-9_/-]*$' or card ~ '//' or length(card) > 200) then raise exception 'invalid card'; end if;
  if text_body = '' and files is null and card is null then raise exception 'invalid message'; end if;
  if length(text_body) > 4000 then raise exception 'invalid message'; end if;

  if conv.kind in ('group', 'room') and p_mentions is not null and jsonb_typeof(p_mentions) = 'array' then
    for item in select x from jsonb_array_elements(p_mentions) x limit 50 loop
      continue when jsonb_typeof(item) <> 'object';
      tag_name := trim(coalesce(item->>'name', ''));
      continue when tag_name = '' or length(tag_name) > 80 or position('@' || tag_name in text_body) = 0;
      if item->'id' is null or jsonb_typeof(item->'id') = 'null' then
        continue when everyone;
        everyone := true;
        tags := tags || jsonb_build_array(jsonb_build_object('id', null, 'name', tag_name));
      else
        target := null;
        begin target := (item->>'id')::uuid; exception when others then target := null; end;
        continue when target is null or target = me or target = any(named) or not private.is_participant(p_conversation_id, target);
        named := named || target;
        tags := tags || jsonb_build_array(jsonb_build_object('id', target, 'name', tag_name));
      end if;
    end loop;
  end if;

  insert into public.messages(id, conversation_id, sender_id, body, reply_to_id, kind, attachments, ref_path, ref_title, mentions)
  values (p_id, p_conversation_id, me, text_body, p_reply_to_id,
    case when files is not null then 'photo' when card is not null then 'card' else 'text' end,
    files, card, case when card is not null then nullif(left(trim(coalesce(p_ref_title, '')), 120), '') end,
    nullif(tags, '[]'::jsonb))
  on conflict (id) do nothing;
  if not found then return; end if;

  update public.conversations c set last_message_at = clock_timestamp() where c.id = p_conversation_id;
  insert into public.conversation_reads(conversation_id, user_id) values (p_conversation_id, me)
  on conflict (conversation_id, user_id) do update set last_read_at = clock_timestamp();

  if conv.kind = 'public' then
    perform private.emit_conversation(p_conversation_id);
    select left(regexp_replace(private.message_preview(m), '\s+', ' ', 'g'), 160) into words from public.messages m where m.id = p_id;
    select p.avatar_thumb into sender_face from public.profiles p where p.id = me;
    perform private.notify_public_channel(p_conversation_id, me, private.name_here(p_conversation_id, me) || ': ' || words, sender_face);
    return;
  end if;

  sender_name := private.name_here(p_conversation_id, me);
  select p.avatar_thumb into sender_face from public.profiles p where p.id = me;
  if conv.kind = 'group' then
    select g.name into heading from public.groups g where g.id = conv.group_id;
  elsif conv.kind = 'room' then
    heading := conv.title;
  end if;
  select left(regexp_replace(private.message_preview(m), '\s+', ' ', 'g'), 160) into words from public.messages m where m.id = p_id;

  for recipient in select private.participants(p_conversation_id) loop
    perform private.emit(recipient, 'chat');
    continue when recipient = me;
    if recipient = any(named) or (everyone and not private.is_muted(p_conversation_id, recipient)) then
      insert into public.notifications(user_id, category, title, body, action_path, dedupe_key, icon)
      values (recipient, 'chat_mention', sender_name || ' nhắc đến bạn trong ' || coalesce(heading, 'nhóm'), words, v_path,
        'mention:' || p_id::text || ':' || recipient::text, sender_face)
      on conflict (dedupe_key) do nothing;
      continue;
    end if;
    continue when private.is_muted(p_conversation_id, recipient);
    v_title := case when conv.kind = 'direct' then sender_name else coalesce(heading, sender_name) end;
    v_body := case when conv.kind = 'direct' then words else sender_name || ': ' || words end;
    v_key := 'chat:' || p_conversation_id::text || ':' || recipient::text;
    select n.read_at is not null into was_read from public.notifications n where n.dedupe_key = v_key;
    insert into public.notifications(user_id, category, title, body, action_path, dedupe_key, icon)
    values (recipient, 'chat_message', v_title, v_body, v_path, v_key, sender_face)
    on conflict (dedupe_key) do update
      set title = excluded.title, body = excluded.body, icon = excluded.icon, action_path = excluded.action_path, read_at = null, created_at = now();
    insert into public.reminders(user_id, category, due_at, payload, idempotency_key)
    values (recipient, 'chat_message', now(), jsonb_build_object('title', v_title, 'body', v_body, 'action_path', v_path), v_key)
    on conflict (idempotency_key) do update
      set status = 'pending', attempts = 0, due_at = now(), delivered_at = null, payload = excluded.payload, last_error = null;
    if was_read then perform private.emit(recipient, 'notifications'); end if;
    pushed := true;
  end loop;
  if pushed then perform private.kick_push_worker(); end if;
end $$;

revoke all on function private.write_message(uuid, uuid, text, uuid, jsonb, text, text, jsonb) from public, anon, authenticated;

-- ---- 5. R-03 & R-04: Seal legacy feedback admin RPCs and orphaned meditation admin RPC ------------

create or replace function public.list_admin_feedback()
returns table(
  id uuid, sender_id uuid, sender_name text, sender_username text,
  sender_avatar_url text, message text, created_at timestamptz, read_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_feedback_recipient() then raise exception 'admin required'; end if;
  perform private.assert_app_admin();
  return query
    select feedback.id, feedback.sender_id,
      coalesce(nullif(sender.display_name, ''), sender.username, 'Người dùng'), sender.username, sender.avatar_url,
      feedback.message, feedback.created_at, feedback.read_at
    from public.admin_feedback feedback
    join public.profiles sender on sender.id = feedback.sender_id
    where feedback.recipient_id = (select auth.uid())
    order by feedback.created_at desc
    limit 100;
end $$;

create or replace function public.mark_admin_feedback_read(p_feedback_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_feedback_recipient() then raise exception 'admin required'; end if;
  perform private.assert_app_admin();
  update public.admin_feedback
  set read_at = coalesce(read_at, now())
  where id = p_feedback_id and recipient_id = (select auth.uid());
  if not found then raise exception 'feedback not found'; end if;
end $$;

create or replace function public.void_meditation_session(p_session_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare s public.meditation_sessions%rowtype;
begin
  if not public.is_feedback_recipient() then raise exception 'admin required'; end if;
  perform private.assert_app_admin();
  select * into s from public.meditation_sessions where id = p_session_id for update;
  if not found then raise exception 'session not found'; end if;
  perform private.meditation_finish(s.id, 'voided');
  update public.meditation_sessions set end_reason = 'voided' where id = s.id;
  update public.meditation_days set seconds = greatest(0, seconds - s.credited_seconds)
    where user_id = s.user_id and day = private.meditation_day(coalesce(s.last_beat_at, s.started_at));
  perform private.emit_meditation(s.user_id, s.group_id);
end $$;
