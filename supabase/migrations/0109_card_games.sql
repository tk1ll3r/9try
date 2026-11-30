-- Local-only Board Games: Tiến Lên Miền Nam (TL), UNO (UN), and Mèo Nổ / Exploding Kittens (MN).
-- Kept local until ready for production release (withheld from remote Supabase push like 0097/0099/0105).
--
-- Architecture: Seeded Event-Sourced Card Tables.
-- Every table holds a random `seed`, its seated players (human + optional AI bots), room `options`,
-- and an append-only ordered list of `moves`. Every client deterministically derives the exact same
-- game state from `(seed, players, options, moves)` via pure TypeScript rule engines.
-- PostgreSQL enforces authentication, membership, host-only bot moves, seat limits, optimistic
-- concurrency (`expected_version`), and broadcasts `"changed"` on `card-game:<id>`.

create table public.card_games (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('tien_len', 'uno', 'meo_no')),
  code text not null check (code ~ '^[A-HJKMNP-Z2-9]{6}$'),
  host_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 60),
  status text not null default 'lobby' check (status in ('lobby', 'playing', 'ended')),
  seed bigint not null default ((floor(random() * 2147483646)::bigint) + 1),
  options jsonb not null default '{}'::jsonb,
  version integer not null default 0 check (version >= 0),
  winner_name text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz
);
create unique index card_games_by_code on public.card_games(code);
create index card_games_open on public.card_games(kind, created_at desc) where status = 'lobby';
create index card_games_by_host on public.card_games(host_id);
alter table public.card_games enable row level security;
revoke all on public.card_games from anon, authenticated;

create table public.card_game_players (
  game_id uuid not null references public.card_games(id) on delete cascade,
  seat integer not null check (seat between 1 and 10),
  player_id text not null,
  user_id uuid references public.profiles(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 40),
  is_bot boolean not null default false,
  joined_at timestamptz not null default now(),
  primary key (game_id, seat),
  unique (game_id, player_id),
  check ((is_bot and user_id is null) or (not is_bot and user_id is not null))
);
create index card_game_players_by_user on public.card_game_players(user_id) where user_id is not null;
alter table public.card_game_players enable row level security;
revoke all on public.card_game_players from anon, authenticated;

create table public.card_game_moves (
  game_id uuid not null references public.card_games(id) on delete cascade,
  seq integer not null check (seq >= 1),
  actor_id text not null,
  move jsonb not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (game_id, seq)
);
alter table public.card_game_moves enable row level security;
revoke all on public.card_game_moves from anon, authenticated;

-- Room code helpers across Werewolf (MS) and Card Games (TL, UN, MN).
create function private.card_game_prefix(p_kind text) returns text
language sql immutable set search_path = '' as $$
  select case p_kind
    when 'tien_len' then 'TL'
    when 'uno' then 'UN'
    when 'meo_no' then 'MN'
    else 'BG'
  end
$$;
revoke all on function private.card_game_prefix(text) from public, anon, authenticated;

create function private.card_game_limits(p_kind text, out min_p integer, out max_p integer)
language sql immutable set search_path = '' as $$
  select case p_kind
    when 'tien_len' then 2
    when 'uno' then 2
    when 'meo_no' then 2
    else 2
  end,
  case p_kind
    when 'tien_len' then 4
    when 'uno' then 10
    when 'meo_no' then 5
    else 4
  end
$$;
revoke all on function private.card_game_limits(text) from public, anon, authenticated;

create function private.new_card_room_code() returns text
language plpgsql volatile set search_path = '' as $$
declare alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; made text;
begin
  loop
    made := '';
    for i in 1..6 loop
      made := made || substr(alphabet, 1 + floor(random() * length(alphabet))::integer, 1);
    end loop;
    exit when not exists(select 1 from public.card_games g where g.code = made)
      and not exists(select 1 from public.werewolf_games w where w.code = made);
  end loop;
  return made;
end $$;
revoke all on function private.new_card_room_code() from public, anon, authenticated;

create function private.emit_card_game(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(jsonb_build_object('game_id', p_game), 'changed', 'card-game:' || p_game::text, true);
end $$;
revoke all on function private.emit_card_game(uuid) from public, anon, authenticated;

-- Allow authenticated users to subscribe to a card-game room broadcast channel.
create policy card_games_realtime_read on realtime.messages
  for select to authenticated
  using (extension = 'broadcast' and realtime.topic() ~ '^card-game:[0-9a-f-]{36}$');

-- 1. List rooms for a given card game kind.
create function public.card_game_list(p_kind text)
returns table(
  id uuid, kind text, code text, title text, status text, host_id uuid, host_name text,
  players integer, bots integer, capacity integer, joined boolean, winner_name text, created_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); lim record;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_kind not in ('tien_len', 'uno', 'meo_no') then raise exception 'invalid game kind'; end if;
  select * into lim from private.card_game_limits(p_kind);
  return query
  select
    g.id, g.kind, private.card_game_prefix(g.kind) || '-' || g.code,
    g.title, g.status, g.host_id, private.display_name_of(g.host_id),
    (select count(*)::integer from public.card_game_players p where p.game_id = g.id),
    (select count(*)::integer from public.card_game_players p where p.game_id = g.id and p.is_bot),
    lim.max_p,
    exists(select 1 from public.card_game_players p where p.game_id = g.id and p.user_id = me),
    g.winner_name,
    g.created_at
  from public.card_games g
  where g.kind = p_kind
    and (g.status = 'lobby'
      or exists(select 1 from public.card_game_players p where p.game_id = g.id and p.user_id = me))
  order by case g.status when 'playing' then 0 when 'lobby' then 1 else 2 end, g.created_at desc
  limit 40;
end $$;
revoke all on function public.card_game_list(text) from public, anon;
grant execute on function public.card_game_list(text) to authenticated;

-- 2. Create a room and seat the host at seat 1.
create function public.card_game_create(p_kind text, p_title text default null, p_options jsonb default '{}'::jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  v_id uuid;
  v_title text;
  v_host_name text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_kind not in ('tien_len', 'uno', 'meo_no') then raise exception 'invalid game kind'; end if;
  v_host_name := private.display_name_of(me);
  v_title := left(coalesce(nullif(trim(coalesce(p_title, '')), ''), 'Bàn của ' || v_host_name), 60);

  insert into public.card_games(kind, code, host_id, title, options)
  values (p_kind, private.new_card_room_code(), me, v_title, coalesce(p_options, '{}'::jsonb))
  returning id into v_id;

  insert into public.card_game_players(game_id, seat, player_id, user_id, name, is_bot)
  values (v_id, 1, me::text, me, left(v_host_name, 40), false);

  return v_id;
end $$;
revoke all on function public.card_game_create(text, text, jsonb) from public, anon;
grant execute on function public.card_game_create(text, text, jsonb) to authenticated;

-- 3. Join a lobby room.
create function public.card_game_join(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  g public.card_games%rowtype;
  lim record;
  next_seat integer;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into g from public.card_games where id = p_game for update;
  if g.id is null then raise exception 'room not found'; end if;
  if g.status <> 'lobby' then raise exception 'game already started'; end if;
  if exists(select 1 from public.card_game_players p where p.game_id = p_game and p.user_id = me) then return; end if;

  select * into lim from private.card_game_limits(g.kind);
  select s into next_seat
  from generate_series(1, lim.max_p) s
  where not exists(select 1 from public.card_game_players p where p.game_id = p_game and p.seat = s)
  order by s limit 1;
  if next_seat is null then raise exception 'room full'; end if;

  insert into public.card_game_players(game_id, seat, player_id, user_id, name, is_bot)
  values (p_game, next_seat, me::text, me, left(private.display_name_of(me), 40), false);
  perform private.emit_card_game(p_game);
end $$;
revoke all on function public.card_game_join(uuid) from public, anon;
grant execute on function public.card_game_join(uuid) to authenticated;

-- 4. Leave a lobby room (transfers host if needed, or deletes empty room).
create function public.card_game_leave(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  g public.card_games%rowtype;
  next_host uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into g from public.card_games where id = p_game for update;
  if g.id is null then return; end if;
  if g.status <> 'lobby' then raise exception 'game already started'; end if;

  delete from public.card_game_players where game_id = p_game and user_id = me;
  if not exists(select 1 from public.card_game_players where game_id = p_game and not is_bot) then
    delete from public.card_games where id = p_game;
    return;
  end if;
  if g.host_id = me then
    select user_id into next_host from public.card_game_players where game_id = p_game and not is_bot order by seat limit 1;
    update public.card_games set host_id = next_host where id = p_game;
  end if;
  perform private.emit_card_game(p_game);
end $$;
revoke all on function public.card_game_leave(uuid) from public, anon;
grant execute on function public.card_game_leave(uuid) to authenticated;

-- 5. Host adds an AI Bot seat in the lobby.
create function public.card_game_add_bot(p_game uuid, p_name text default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  g public.card_games%rowtype;
  lim record;
  next_seat integer;
  bot_label text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into g from public.card_games where id = p_game for update;
  if g.id is null then raise exception 'room not found'; end if;
  if g.host_id <> me then raise exception 'not host'; end if;
  if g.status <> 'lobby' then raise exception 'game already started'; end if;

  select * into lim from private.card_game_limits(g.kind);
  select s into next_seat
  from generate_series(1, lim.max_p) s
  where not exists(select 1 from public.card_game_players p where p.game_id = p_game and p.seat = s)
  order by s limit 1;
  if next_seat is null then raise exception 'room full'; end if;

  bot_label := left(coalesce(nullif(trim(coalesce(p_name, '')), ''), 'Bot ' || next_seat::text), 40);
  insert into public.card_game_players(game_id, seat, player_id, user_id, name, is_bot)
  values (p_game, next_seat, 'bot:' || next_seat::text, null, bot_label, true);
  perform private.emit_card_game(p_game);
  return next_seat;
end $$;
revoke all on function public.card_game_add_bot(uuid, text) from public, anon;
grant execute on function public.card_game_add_bot(uuid, text) to authenticated;

-- 6. Host removes a bot or kicks a player from the lobby.
create function public.card_game_remove_seat(p_game uuid, p_seat integer) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); g public.card_games%rowtype;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into g from public.card_games where id = p_game for update;
  if g.id is null then raise exception 'room not found'; end if;
  if g.host_id <> me then raise exception 'not host'; end if;
  if g.status <> 'lobby' then raise exception 'game already started'; end if;

  delete from public.card_game_players where game_id = p_game and seat = p_seat and coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid) <> me;
  perform private.emit_card_game(p_game);
end $$;
revoke all on function public.card_game_remove_seat(uuid, integer) from public, anon;
grant execute on function public.card_game_remove_seat(uuid, integer) to authenticated;

-- 7. Host updates room options in lobby.
create function public.card_game_configure(p_game uuid, p_options jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); g public.card_games%rowtype;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into g from public.card_games where id = p_game for update;
  if g.id is null then raise exception 'room not found'; end if;
  if g.host_id <> me then raise exception 'not host'; end if;
  if g.status <> 'lobby' then raise exception 'game already started'; end if;

  update public.card_games set options = coalesce(p_options, '{}'::jsonb) where id = p_game;
  perform private.emit_card_game(p_game);
end $$;
revoke all on function public.card_game_configure(uuid, jsonb) from public, anon;
grant execute on function public.card_game_configure(uuid, jsonb) to authenticated;

-- 8. Host starts the match (locks seats, sets fresh random seed, clears moves).
create function public.card_game_start(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  g public.card_games%rowtype;
  lim record;
  n integer;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into g from public.card_games where id = p_game for update;
  if g.id is null then raise exception 'room not found'; end if;
  if g.host_id <> me then raise exception 'not host'; end if;
  if g.status not in ('lobby', 'ended') then raise exception 'game already started'; end if;

  select * into lim from private.card_game_limits(g.kind);
  select count(*)::integer into n from public.card_game_players where game_id = p_game;
  if n < lim.min_p or n > lim.max_p then raise exception 'invalid player count'; end if;

  delete from public.card_game_moves where game_id = p_game;
  update public.card_games
  set status = 'playing',
      seed = (floor(random() * 2147483646)::bigint) + 1,
      version = 0,
      winner_name = null,
      started_at = now(),
      ended_at = null
  where id = p_game;

  perform private.emit_card_game(p_game);
end $$;
revoke all on function public.card_game_start(uuid) from public, anon;
grant execute on function public.card_game_start(uuid) to authenticated;

-- 9. Submit a move (optimistic concurrency on `version`, identity checked for human vs host-driven bot).
create function public.card_game_move(
  p_game uuid,
  p_expected_version integer,
  p_actor_id text,
  p_move jsonb,
  p_finished boolean default false,
  p_winner_name text default null
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  g public.card_games%rowtype;
  actor public.card_game_players%rowtype;
  next_ver integer;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into g from public.card_games where id = p_game for update;
  if g.id is null then raise exception 'room not found'; end if;
  if g.status <> 'playing' then raise exception 'game not playing'; end if;
  if g.version <> p_expected_version then raise exception 'stale version'; end if;

  select * into actor from public.card_game_players where game_id = p_game and player_id = p_actor_id;
  if actor.player_id is null then raise exception 'not seated'; end if;
  if actor.is_bot then
    if g.host_id <> me then raise exception 'not host'; end if;
  else
    if actor.user_id <> me then raise exception 'not your seat'; end if;
  end if;

  next_ver := g.version + 1;
  insert into public.card_game_moves(game_id, seq, actor_id, move)
  values (p_game, next_ver, p_actor_id, coalesce(p_move, '{}'::jsonb));

  update public.card_games
  set version = next_ver,
      status = case when p_finished then 'ended' else 'playing' end,
      winner_name = case when p_finished then left(nullif(trim(coalesce(p_winner_name, '')), ''), 60) else winner_name end,
      ended_at = case when p_finished then now() else ended_at end
  where id = p_game;

  perform private.emit_card_game(p_game);
  return next_ver;
end $$;
revoke all on function public.card_game_move(uuid, integer, text, jsonb, boolean, text) from public, anon;
grant execute on function public.card_game_move(uuid, integer, text, jsonb, boolean, text) to authenticated;

-- 10. Read complete room metadata, seats, and move log.
create function public.card_game_state(p_game uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  g public.card_games%rowtype;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into g from public.card_games where id = p_game;
  if g.id is null then raise exception 'room not found'; end if;

  return jsonb_build_object(
    'id', g.id,
    'kind', g.kind,
    'code', private.card_game_prefix(g.kind) || '-' || g.code,
    'title', g.title,
    'status', g.status,
    'host_id', g.host_id,
    'seed', g.seed,
    'options', g.options,
    'version', g.version,
    'winner_name', g.winner_name,
    'server_now', now(),
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'seat', p.seat,
        'id', p.player_id,
        'user_id', p.user_id,
        'name', case when p.is_bot then p.name else private.display_name_of(p.user_id) end,
        'avatar_url', pr.avatar_url,
        'is_bot', p.is_bot
      ) order by p.seat)
      from public.card_game_players p
      left join public.profiles pr on pr.id = p.user_id
      where p.game_id = g.id
    ), '[]'::jsonb),
    'moves', coalesce((
      select jsonb_agg(jsonb_build_object(
        'seq', m.seq,
        'actor_id', m.actor_id,
        'move', m.move,
        'at', m.created_at
      ) order by m.seq)
      from public.card_game_moves m
      where m.game_id = g.id
    ), '[]'::jsonb)
  );
end $$;
revoke all on function public.card_game_state(uuid) from public, anon;
grant execute on function public.card_game_state(uuid) to authenticated;

-- 11. Extend find_board_game (0105) so MS-, TL-, UN-, MN- room codes all resolve cleanly.
create or replace function public.find_board_game(p_code text)
returns table(game text, id uuid, status text, title text)
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  raw text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  prefix text := null;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if length(raw) = 8 and left(raw, 2) in ('MS', 'TL', 'UN', 'MN') then
    prefix := left(raw, 2);
    raw := substr(raw, 3);
  end if;
  if length(raw) <> 6 then raise exception 'room not found'; end if;

  if prefix is null or prefix = 'MS' then
    return query
      select 'werewolf'::text, g.id, g.status::text, g.title from public.werewolf_games g where g.code = raw;
    if found then return; end if;
  end if;

  if prefix is null or prefix in ('TL', 'UN', 'MN') then
    return query
      select g.kind::text, g.id, g.status::text, g.title
      from public.card_games g
      where g.code = raw
        and (prefix is null or private.card_game_prefix(g.kind) = prefix);
    if found then return; end if;
  end if;

  raise exception 'room not found';
end $$;
revoke all on function public.find_board_game(text) from public, anon;
grant execute on function public.find_board_game(text) to authenticated;
