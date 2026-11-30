-- Ma sói (Werewolf): a game for 4 to 16 people, played in the app.
--
-- Someone opens a game (they are its host), the others join from the list of open games or a link, and
-- the host starts it. The server deals the roles at random and keeps them: each person learns only their
-- own, the wolves learn each other, and a role is shown to everyone when its holder dies, and all of them
-- when the game ends. Everything goes through the functions below; the tables have no policies.
--
-- Roles, by the number of players: wolves 1 (4–5 players), 2 (6–8), 3 (9–11), 4 (12–16); always a seer;
-- a guard from 5 players; a witch from 6; villagers for the rest.
--
-- A night: the wolves each choose someone to bite (the one most chosen is the victim; on a tie, the one
-- chosen first); the guard protects someone, not the same person two nights running; the seer learns
-- whether one person is a wolf; the witch, once every wolf has chosen, may save the victim (once a game)
-- or poison someone (once a game), one of the two a night. The night ends when everyone with a part has
-- played, or when its time is up, or when the host moves on. The victim dies unless guarded or saved.
-- A day: everyone alive votes for someone or for nobody; when all have voted or the time is up, the one
-- with the most votes dies, unless the top is tied or no more people chose them than chose nobody.
-- The village wins when no wolf is left; the wolves win when they are as many as the others.
--
-- Time is kept by the clock: a player's app calls werewolf_tick when the time shown is up, and the
-- server moves on only if it really is. A change is told on the realtime topic werewolf:<id>, with no
-- content: each app then asks for the state, which is cut to what that person may know.

-- 1. ────────────────────────────────────────────────────────────────────────────────────────────────
create table public.werewolf_games (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 60),
  status text not null default 'lobby' check (status in ('lobby', 'night', 'day', 'ended')),
  -- Night n is followed by day n.
  round integer not null default 0 check (round >= 0),
  phase_ends_at timestamptz,
  night_seconds integer not null default 60 check (night_seconds between 20 and 300),
  day_seconds integer not null default 180 check (day_seconds between 30 and 600),
  winner text check (winner in ('village', 'wolves')),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz
);
create index werewolf_games_open on public.werewolf_games(created_at desc) where status = 'lobby';
create index werewolf_games_by_host on public.werewolf_games(host_id);

create table public.werewolf_players (
  game_id uuid not null references public.werewolf_games(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  seat integer not null check (seat between 1 and 16),
  role text check (role in ('wolf', 'seer', 'guard', 'witch', 'villager')),
  alive boolean not null default true,
  died_round integer,
  died_how text check (died_how in ('wolves', 'witch', 'vote', 'left')),
  -- The guard's choice of the night before, which may not be chosen again.
  last_guarded uuid references public.profiles(id) on delete set null,
  heal_used boolean not null default false,
  poison_used boolean not null default false,
  joined_at timestamptz not null default now(),
  primary key (game_id, user_id),
  unique (game_id, seat)
);
create index werewolf_players_by_user on public.werewolf_players(user_id);

create table public.werewolf_actions (
  game_id uuid not null references public.werewolf_games(id) on delete cascade,
  round integer not null,
  actor_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('bite', 'guard', 'see', 'heal', 'poison', 'skip_potion', 'vote')),
  -- Null: a vote for nobody, or the witch keeping her potions.
  target_id uuid references public.profiles(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  primary key (game_id, round, actor_id, kind)
);
create index werewolf_actions_by_target on public.werewolf_actions(target_id) where target_id is not null;
create index werewolf_actions_by_actor on public.werewolf_actions(actor_id);

-- What happened, for the game's log. `audience` names the one person an event is for (what the seer
-- learnt); `wolves_only` is for the wolves. Everything is shown to everyone once the game has ended.
create table public.werewolf_events (
  id bigint generated always as identity primary key,
  game_id uuid not null references public.werewolf_games(id) on delete cascade,
  round integer not null,
  phase text not null,
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  audience uuid references public.profiles(id) on delete cascade,
  wolves_only boolean not null default false,
  created_at timestamptz not null default clock_timestamp()
);
create index werewolf_events_by_game on public.werewolf_events(game_id, id);
create index werewolf_events_by_audience on public.werewolf_events(audience) where audience is not null;

-- What the players say: the village by day (everyone in the lobby and at the end), the wolves by night,
-- and the dead among themselves.
create table public.werewolf_messages (
  id uuid primary key,
  game_id uuid not null references public.werewolf_games(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  channel text not null check (channel in ('village', 'wolves', 'dead')),
  body text not null check (length(trim(body)) between 1 and 500),
  created_at timestamptz not null default clock_timestamp()
);
create index werewolf_messages_by_game on public.werewolf_messages(game_id, created_at desc);
create index werewolf_messages_by_sender on public.werewolf_messages(sender_id);

alter table public.werewolf_games enable row level security;
alter table public.werewolf_players enable row level security;
alter table public.werewolf_actions enable row level security;
alter table public.werewolf_events enable row level security;
alter table public.werewolf_messages enable row level security;
revoke all on public.werewolf_games, public.werewolf_players, public.werewolf_actions, public.werewolf_events, public.werewolf_messages from anon, authenticated;

-- 2. Helpers ─────────────────────────────────────────────────────────────────────────────────────────
create function private.werewolf_emit(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send('{}'::jsonb, 'changed', 'werewolf:' || p_game::text, true);
exception when others then
  raise warning 'werewolf event for % was not sent: %', p_game, sqlerrm;
end $$;

create function private.werewolf_event(p_game uuid, p_kind text, p_payload jsonb default '{}'::jsonb, p_audience uuid default null, p_wolves boolean default false) returns void
language sql security definer set search_path = '' as $$
  insert into public.werewolf_events(game_id, round, phase, kind, payload, audience, wolves_only)
  select g.id, g.round, g.status, p_kind, coalesce(p_payload, '{}'::jsonb), p_audience, p_wolves from public.werewolf_games g where g.id = p_game
$$;

-- The wolves' victim of a night so far: the one most chosen, the first chosen on a tie.
create function private.werewolf_victim(p_game uuid, p_round integer) returns uuid
language sql stable security definer set search_path = '' as $$
  select a.target_id from public.werewolf_actions a
  join public.werewolf_players w on w.game_id = a.game_id and w.user_id = a.actor_id and w.role = 'wolf' and w.alive
  where a.game_id = p_game and a.round = p_round and a.kind = 'bite' and a.target_id is not null
  group by a.target_id order by count(*) desc, min(a.created_at), a.target_id limit 1
$$;

create function private.werewolf_wolves_done(p_game uuid, p_round integer) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists(
    select 1 from public.werewolf_players w
    where w.game_id = p_game and w.role = 'wolf' and w.alive
      and not exists(select 1 from public.werewolf_actions a where a.game_id = p_game and a.round = p_round and a.actor_id = w.user_id and a.kind = 'bite'))
$$;

-- Every living player with a part in the night has played it.
create function private.werewolf_night_done(p_game uuid, p_round integer) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.werewolf_wolves_done(p_game, p_round) and not exists(
    select 1 from public.werewolf_players p
    where p.game_id = p_game and p.alive and p.role in ('guard', 'seer', 'witch')
      -- A witch with both potions used has nothing left to do.
      and not (p.role = 'witch' and p.heal_used and p.poison_used)
      and not exists(
        select 1 from public.werewolf_actions a
        where a.game_id = p_game and a.round = p_round and a.actor_id = p.user_id
          and a.kind = any(case p.role when 'guard' then array['guard'] when 'seer' then array['see'] else array['heal', 'poison', 'skip_potion'] end)))
$$;

create function private.werewolf_day_done(p_game uuid, p_round integer) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists(
    select 1 from public.werewolf_players p
    where p.game_id = p_game and p.alive
      and not exists(select 1 from public.werewolf_actions a where a.game_id = p_game and a.round = p_round and a.actor_id = p.user_id and a.kind = 'vote'))
$$;

-- Ends the game when one side has won. True when it did.
create function private.werewolf_finish_if_won(p_game uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare wolves integer; others integer; side text;
begin
  select count(*) filter (where p.role = 'wolf'), count(*) filter (where p.role <> 'wolf') into wolves, others
  from public.werewolf_players p where p.game_id = p_game and p.alive;
  side := case when wolves = 0 then 'village' when wolves >= others then 'wolves' end;
  if side is null then return false; end if;
  update public.werewolf_games g set status = 'ended', winner = side, ended_at = now(), phase_ends_at = null where g.id = p_game;
  perform private.werewolf_event(p_game, 'ended', jsonb_build_object('winner', side));
  return true;
end $$;

create function private.werewolf_kill(p_game uuid, p_user uuid, p_how text, p_kind text, p_extra jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare dead_role text;
begin
  update public.werewolf_players p set alive = false, died_round = (select g.round from public.werewolf_games g where g.id = p_game), died_how = p_how
  where p.game_id = p_game and p.user_id = p_user and p.alive
  returning p.role into dead_role;
  if dead_role is not null then
    perform private.werewolf_event(p_game, p_kind, jsonb_build_object('user_id', p_user, 'role', dead_role) || coalesce(p_extra, '{}'::jsonb));
  end if;
end $$;

-- The night's end: who dies, then the day, unless a side has won.
create function private.werewolf_resolve_night(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  game public.werewolf_games%rowtype; victim uuid; guarded uuid; healed boolean; poisoned uuid; deaths integer := 0;
begin
  select * into game from public.werewolf_games g where g.id = p_game;
  victim := private.werewolf_victim(p_game, game.round);
  select a.target_id into guarded from public.werewolf_actions a
  join public.werewolf_players p on p.game_id = a.game_id and p.user_id = a.actor_id and p.alive and p.role = 'guard'
  where a.game_id = p_game and a.round = game.round and a.kind = 'guard' limit 1;
  healed := victim is not null and exists(
    select 1 from public.werewolf_actions a join public.werewolf_players p on p.game_id = a.game_id and p.user_id = a.actor_id and p.alive and p.role = 'witch'
    where a.game_id = p_game and a.round = game.round and a.kind = 'heal' and a.target_id = victim);
  select a.target_id into poisoned from public.werewolf_actions a
  join public.werewolf_players p on p.game_id = a.game_id and p.user_id = a.actor_id and p.alive and p.role = 'witch'
  where a.game_id = p_game and a.round = game.round and a.kind = 'poison' limit 1;

  update public.werewolf_players p set last_guarded = guarded where p.game_id = p_game and p.role = 'guard';

  if victim is not null and victim is distinct from guarded and not healed then
    perform private.werewolf_kill(p_game, victim, 'wolves', 'died');
    deaths := deaths + 1;
  end if;
  if poisoned is not null and exists(select 1 from public.werewolf_players p where p.game_id = p_game and p.user_id = poisoned and p.alive) then
    perform private.werewolf_kill(p_game, poisoned, 'witch', 'died');
    deaths := deaths + 1;
  end if;
  if deaths = 0 then perform private.werewolf_event(p_game, 'quiet_night'); end if;

  if private.werewolf_finish_if_won(p_game) then return; end if;
  update public.werewolf_games g set status = 'day', phase_ends_at = now() + make_interval(secs => g.day_seconds) where g.id = p_game;
  perform private.werewolf_event(p_game, 'phase');
end $$;

-- The day's end: the vote, then the next night, unless a side has won.
create function private.werewolf_resolve_day(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare game public.werewolf_games%rowtype; top uuid; top_votes integer; second_votes integer; nobody integer;
begin
  select * into game from public.werewolf_games g where g.id = p_game;
  select count(*) into nobody from public.werewolf_actions a
  join public.werewolf_players v on v.game_id = a.game_id and v.user_id = a.actor_id and v.alive
  where a.game_id = p_game and a.round = game.round and a.kind = 'vote' and a.target_id is null;
  select x.target_id, x.total into top, top_votes from (
    select a.target_id, count(*)::integer as total from public.werewolf_actions a
    join public.werewolf_players v on v.game_id = a.game_id and v.user_id = a.actor_id and v.alive
    join public.werewolf_players t on t.game_id = a.game_id and t.user_id = a.target_id and t.alive
    where a.game_id = p_game and a.round = game.round and a.kind = 'vote' and a.target_id is not null
    group by a.target_id order by count(*) desc, a.target_id limit 1) x;
  select x.total into second_votes from (
    select count(*)::integer as total from public.werewolf_actions a
    join public.werewolf_players v on v.game_id = a.game_id and v.user_id = a.actor_id and v.alive
    join public.werewolf_players t on t.game_id = a.game_id and t.user_id = a.target_id and t.alive
    where a.game_id = p_game and a.round = game.round and a.kind = 'vote' and a.target_id is not null and a.target_id <> top
    group by a.target_id order by count(*) desc limit 1) x;

  if top is null or top_votes = coalesce(second_votes, 0) or top_votes <= nobody then
    perform private.werewolf_event(p_game, 'no_lynch', jsonb_build_object('votes', coalesce(top_votes, 0), 'nobody', nobody));
  else
    perform private.werewolf_kill(p_game, top, 'vote', 'lynched', jsonb_build_object('votes', top_votes));
  end if;

  if private.werewolf_finish_if_won(p_game) then return; end if;
  update public.werewolf_games g set status = 'night', round = g.round + 1, phase_ends_at = now() + make_interval(secs => g.night_seconds) where g.id = p_game;
  perform private.werewolf_event(p_game, 'phase');
end $$;

-- Moves on when the phase is over: everyone has played, or the time is up, or `p_force`.
create function private.werewolf_maybe_advance(p_game uuid, p_force boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare game public.werewolf_games%rowtype;
begin
  select * into game from public.werewolf_games g where g.id = p_game;
  if game.status = 'night' and (p_force or now() >= game.phase_ends_at or private.werewolf_night_done(p_game, game.round)) then
    perform private.werewolf_resolve_night(p_game);
  elsif game.status = 'day' and (p_force or now() >= game.phase_ends_at or private.werewolf_day_done(p_game, game.round)) then
    perform private.werewolf_resolve_day(p_game);
  end if;
end $$;

revoke all on function private.werewolf_emit(uuid), private.werewolf_event(uuid, text, jsonb, uuid, boolean), private.werewolf_victim(uuid, integer),
  private.werewolf_wolves_done(uuid, integer), private.werewolf_night_done(uuid, integer), private.werewolf_day_done(uuid, integer),
  private.werewolf_finish_if_won(uuid), private.werewolf_kill(uuid, uuid, text, text, jsonb), private.werewolf_resolve_night(uuid),
  private.werewolf_resolve_day(uuid), private.werewolf_maybe_advance(uuid, boolean) from public, anon, authenticated;

-- 3. The lobby ──────────────────────────────────────────────────────────────────────────────────────
create function public.werewolf_create(p_title text default null, p_night_seconds integer default 60, p_day_seconds integer default 180) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); game_id uuid; name text := nullif(trim(coalesce(p_title, '')), '');
begin
  if me is null then raise exception 'not authenticated'; end if;
  if (select count(*) from public.werewolf_games g where g.host_id = me and g.created_at > now() - interval '1 hour') >= 10 then raise exception 'slow down'; end if;
  insert into public.werewolf_games(host_id, title, night_seconds, day_seconds)
  values (me, left(coalesce(name, 'Ma sói · ' || private.display_name_of(me)), 60), coalesce(p_night_seconds, 60), coalesce(p_day_seconds, 180))
  returning id into game_id;
  insert into public.werewolf_players(game_id, user_id, seat) values (game_id, me, 1);
  perform private.werewolf_event(game_id, 'joined', jsonb_build_object('user_id', me));
  return game_id;
end $$;

create function public.werewolf_join(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); game public.werewolf_games%rowtype;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into game from public.werewolf_games g where g.id = p_game for update;
  if game.id is null then raise exception 'game not found'; end if;
  if exists(select 1 from public.werewolf_players p where p.game_id = p_game and p.user_id = me) then return; end if;
  if game.status <> 'lobby' then raise exception 'game already started'; end if;
  if (select count(*) from public.werewolf_players p where p.game_id = p_game) >= 16 then raise exception 'game full'; end if;
  insert into public.werewolf_players(game_id, user_id, seat)
  select p_game, me, min(s) from generate_series(1, 16) s
  where not exists(select 1 from public.werewolf_players p where p.game_id = p_game and p.seat = s);
  perform private.werewolf_event(p_game, 'joined', jsonb_build_object('user_id', me));
  perform private.werewolf_emit(p_game);
end $$;

-- Leaving: from the lobby, the seat is freed (the host's part goes to the next seat; the last one out
-- closes the game). During the game, the player is out and their role is shown, as for a death.
create function public.werewolf_leave(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); game public.werewolf_games%rowtype; mine public.werewolf_players%rowtype; heir uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into game from public.werewolf_games g where g.id = p_game for update;
  if game.id is null then raise exception 'game not found'; end if;
  select * into mine from public.werewolf_players p where p.game_id = p_game and p.user_id = me;
  if mine.user_id is null or game.status = 'ended' then return; end if;

  if game.status = 'lobby' then
    delete from public.werewolf_players p where p.game_id = p_game and p.user_id = me;
    perform private.werewolf_event(p_game, 'left', jsonb_build_object('user_id', me));
  elsif mine.alive then
    perform private.werewolf_kill(p_game, me, 'left', 'left');
  end if;

  if game.host_id = me then
    select p.user_id into heir from public.werewolf_players p where p.game_id = p_game and p.user_id <> me order by p.alive desc, p.seat limit 1;
    if heir is null then
      delete from public.werewolf_games g where g.id = p_game;
      return;
    end if;
    update public.werewolf_games g set host_id = heir where g.id = p_game;
  end if;
  if game.status in ('night', 'day') and not private.werewolf_finish_if_won(p_game) then perform private.werewolf_maybe_advance(p_game); end if;
  perform private.werewolf_emit(p_game);
end $$;

create function public.werewolf_kick(p_game uuid, p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); game public.werewolf_games%rowtype;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into game from public.werewolf_games g where g.id = p_game for update;
  if game.id is null then raise exception 'game not found'; end if;
  if game.host_id <> me then raise exception 'not the host'; end if;
  if game.status <> 'lobby' then raise exception 'game already started'; end if;
  if p_user_id = me then raise exception 'invalid target'; end if;
  delete from public.werewolf_players p where p.game_id = p_game and p.user_id = p_user_id;
  if found then
    perform private.werewolf_event(p_game, 'left', jsonb_build_object('user_id', p_user_id, 'kicked', true));
    perform private.werewolf_emit(p_game);
  end if;
end $$;

create function public.werewolf_start(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); game public.werewolf_games%rowtype; n integer; roles text[]; person record; i integer := 0;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into game from public.werewolf_games g where g.id = p_game for update;
  if game.id is null then raise exception 'game not found'; end if;
  if game.host_id <> me then raise exception 'not the host'; end if;
  if game.status <> 'lobby' then raise exception 'game already started'; end if;
  select count(*) into n from public.werewolf_players p where p.game_id = p_game;
  if n < 4 then raise exception 'not enough players'; end if;

  roles := array_fill('wolf'::text, array[case when n <= 5 then 1 when n <= 8 then 2 when n <= 11 then 3 else 4 end]) || array['seer'];
  if n >= 5 then roles := roles || array['guard']; end if;
  if n >= 6 then roles := roles || array['witch']; end if;
  if n > array_length(roles, 1) then roles := roles || array_fill('villager'::text, array[n - array_length(roles, 1)]); end if;

  for person in select p.user_id from public.werewolf_players p where p.game_id = p_game order by random() loop
    i := i + 1;
    update public.werewolf_players p set role = roles[i], alive = true where p.game_id = p_game and p.user_id = person.user_id;
  end loop;

  update public.werewolf_games g set status = 'night', round = 1, started_at = now(), phase_ends_at = now() + make_interval(secs => g.night_seconds) where g.id = p_game;
  perform private.werewolf_event(p_game, 'phase', jsonb_build_object('players', n));
  perform private.notify(p.user_id, 'werewolf', 'Ván Ma sói đã bắt đầu', game.title, '/games/werewolf/' || p_game::text, 'werewolf:' || p_game::text || ':' || p.user_id::text)
  from public.werewolf_players p where p.game_id = p_game and p.user_id <> me;
  perform private.werewolf_emit(p_game);
end $$;

-- 4. Playing ─────────────────────────────────────────────────────────────────────────────────────────
create function public.werewolf_act(p_game uuid, p_kind text, p_target uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); game public.werewolf_games%rowtype; mine public.werewolf_players%rowtype; target public.werewolf_players%rowtype;
  potion boolean;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into game from public.werewolf_games g where g.id = p_game for update;
  if game.id is null then raise exception 'game not found'; end if;
  select * into mine from public.werewolf_players p where p.game_id = p_game and p.user_id = me;
  if mine.user_id is null then raise exception 'not in game'; end if;
  if not mine.alive or game.status not in ('night', 'day') then raise exception 'not your turn'; end if;
  if p_target is not null then
    select * into target from public.werewolf_players p where p.game_id = p_game and p.user_id = p_target;
    if target.user_id is null or not target.alive then raise exception 'invalid target'; end if;
  end if;

  if game.status = 'night' then
    potion := exists(select 1 from public.werewolf_actions a where a.game_id = p_game and a.round = game.round and a.actor_id = me and a.kind in ('heal', 'poison', 'skip_potion'));
    if p_kind = 'bite' and mine.role = 'wolf' then
      if p_target is null or target.role = 'wolf' then raise exception 'invalid target'; end if;
    elsif p_kind = 'guard' and mine.role = 'guard' then
      if p_target is null then raise exception 'invalid target'; end if;
      if p_target = mine.last_guarded then raise exception 'guard same target'; end if;
    elsif p_kind = 'see' and mine.role = 'seer' then
      if p_target is null or p_target = me then raise exception 'invalid target'; end if;
      if exists(select 1 from public.werewolf_actions a where a.game_id = p_game and a.round = game.round and a.actor_id = me and a.kind = 'see') then raise exception 'not your turn'; end if;
    elsif p_kind = 'heal' and mine.role = 'witch' then
      if potion then raise exception 'not your turn'; end if;
      if mine.heal_used then raise exception 'potion used'; end if;
      if not private.werewolf_wolves_done(p_game, game.round) then raise exception 'not your turn'; end if;
      if p_target is null or p_target is distinct from private.werewolf_victim(p_game, game.round) then raise exception 'invalid target'; end if;
      update public.werewolf_players p set heal_used = true where p.game_id = p_game and p.user_id = me;
    elsif p_kind = 'poison' and mine.role = 'witch' then
      if potion then raise exception 'not your turn'; end if;
      if mine.poison_used then raise exception 'potion used'; end if;
      if p_target is null or p_target = me then raise exception 'invalid target'; end if;
      update public.werewolf_players p set poison_used = true where p.game_id = p_game and p.user_id = me;
    elsif p_kind = 'skip_potion' and mine.role = 'witch' then
      if potion then raise exception 'not your turn'; end if;
      p_target := null;
    else
      raise exception 'not your turn';
    end if;
  else
    if p_kind <> 'vote' then raise exception 'not your turn'; end if;
    if p_target = me then raise exception 'invalid target'; end if;
  end if;

  insert into public.werewolf_actions(game_id, round, actor_id, kind, target_id) values (p_game, game.round, me, p_kind, p_target)
  on conflict (game_id, round, actor_id, kind) do update set target_id = excluded.target_id, created_at = clock_timestamp();

  if p_kind = 'see' then
    perform private.werewolf_event(p_game, 'seen', jsonb_build_object('user_id', p_target, 'wolf', target.role = 'wolf'), me);
  end if;
  perform private.werewolf_maybe_advance(p_game);
  perform private.werewolf_emit(p_game);
end $$;

-- Called by a player's app when the time shown is up; the host may also move on before (`p_force`).
create function public.werewolf_tick(p_game uuid, p_force boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); game public.werewolf_games%rowtype; status_before text; round_before integer;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into game from public.werewolf_games g where g.id = p_game for update;
  if game.id is null then raise exception 'game not found'; end if;
  if not exists(select 1 from public.werewolf_players p where p.game_id = p_game and p.user_id = me) then raise exception 'not in game'; end if;
  if coalesce(p_force, false) and game.host_id <> me then raise exception 'not the host'; end if;
  if game.status not in ('night', 'day') then return; end if;
  status_before := game.status; round_before := game.round;
  perform private.werewolf_maybe_advance(p_game, coalesce(p_force, false));
  select * into game from public.werewolf_games g where g.id = p_game;
  if game.status <> status_before or game.round <> round_before then perform private.werewolf_emit(p_game); end if;
end $$;

create function public.werewolf_say(p_id uuid, p_game uuid, p_channel text, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); game public.werewolf_games%rowtype; mine public.werewolf_players%rowtype; words text := trim(coalesce(p_body, ''));
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into game from public.werewolf_games g where g.id = p_game;
  if game.id is null then raise exception 'game not found'; end if;
  select * into mine from public.werewolf_players p where p.game_id = p_game and p.user_id = me;
  if mine.user_id is null then raise exception 'not in game'; end if;
  if exists(select 1 from public.werewolf_messages m where m.id = p_id) then return; end if;
  -- In brackets: PL/pgSQL would take the first THEN of the CASE for the end of the condition.
  if not (case p_channel
    when 'village' then game.status in ('lobby', 'ended') or (game.status = 'day' and mine.alive)
    when 'wolves' then mine.role = 'wolf' and mine.alive and game.status = 'night'
    when 'dead' then not mine.alive and game.status in ('night', 'day')
    else false end) then
    raise exception 'cannot speak now';
  end if;
  if length(words) not between 1 and 500 then raise exception 'invalid message'; end if;
  if (select count(*) from public.werewolf_messages m where m.game_id = p_game and m.sender_id = me and m.created_at > clock_timestamp() - interval '10 seconds') >= 5 then
    raise exception 'slow down';
  end if;
  insert into public.werewolf_messages(id, game_id, sender_id, channel, body) values (p_id, p_game, me, p_channel, words)
  on conflict (id) do nothing;
  perform private.werewolf_emit(p_game);
end $$;

-- 5. Reading ─────────────────────────────────────────────────────────────────────────────────────────
-- The game as the caller may know it. Anyone signed in may look at a game (as in a room, a spectator
-- learns what a villager learns); a role is in it only for its holder, for a wolf about the wolves, for
-- the dead, and for everyone at the end.
create function public.werewolf_state(p_game uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); game public.werewolf_games%rowtype; mine public.werewolf_players%rowtype;
  ended boolean; wolf boolean; dead boolean;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into game from public.werewolf_games g where g.id = p_game;
  if game.id is null then raise exception 'game not found'; end if;
  select * into mine from public.werewolf_players p where p.game_id = p_game and p.user_id = me;
  ended := game.status = 'ended';
  wolf := coalesce(mine.role = 'wolf', false);
  dead := coalesce(not mine.alive, false);

  return jsonb_build_object(
    'id', game.id, 'title', game.title, 'status', game.status, 'round', game.round, 'host_id', game.host_id, 'winner', game.winner,
    'phase_ends_at', game.phase_ends_at, 'night_seconds', game.night_seconds, 'day_seconds', game.day_seconds, 'server_now', clock_timestamp(),
    'me', case when mine.user_id is null then null else jsonb_build_object(
      'role', mine.role, 'alive', mine.alive, 'heal_used', mine.heal_used, 'poison_used', mine.poison_used, 'last_guarded', mine.last_guarded,
      'actions', coalesce((select jsonb_object_agg(a.kind, a.target_id) from public.werewolf_actions a
        where a.game_id = p_game and a.round = game.round and a.actor_id = me), '{}'::jsonb)) end,
    'players', coalesce((select jsonb_agg(jsonb_build_object(
        'user_id', p.user_id, 'name', private.display_name_of(p.user_id), 'avatar_url', pr.avatar_url, 'seat', p.seat, 'alive', p.alive,
        'died_round', p.died_round, 'left', p.died_how = 'left',
        'role', case when p.user_id = me or ended or not p.alive or (wolf and p.role = 'wolf') then p.role end
      ) order by p.seat) from public.werewolf_players p join public.profiles pr on pr.id = p.user_id where p.game_id = p_game), '[]'::jsonb),
    -- The wolves' choices of the night, for the wolves.
    'pack', case when wolf and game.status = 'night' then coalesce((select jsonb_agg(jsonb_build_object('user_id', a.actor_id, 'target_id', a.target_id))
        from public.werewolf_actions a join public.werewolf_players w on w.game_id = a.game_id and w.user_id = a.actor_id and w.role = 'wolf' and w.alive
        where a.game_id = p_game and a.round = game.round and a.kind = 'bite'), '[]'::jsonb) end,
    -- For the witch, once every wolf has chosen: who would die tonight.
    'wolves_done', case when mine.role = 'witch' and game.status = 'night' then private.werewolf_wolves_done(p_game, game.round) end,
    'victim', case when mine.role = 'witch' and mine.alive and game.status = 'night' and private.werewolf_wolves_done(p_game, game.round)
      then private.werewolf_victim(p_game, game.round) end,
    -- The day's votes are open, as when hands are raised.
    'votes', case when game.status = 'day' then coalesce((select jsonb_agg(jsonb_build_object('voter', a.actor_id, 'target_id', a.target_id))
        from public.werewolf_actions a join public.werewolf_players v on v.game_id = a.game_id and v.user_id = a.actor_id and v.alive
        where a.game_id = p_game and a.round = game.round and a.kind = 'vote'), '[]'::jsonb) end,
    'events', coalesce((select jsonb_agg(x.item order by x.id) from (
        select e.id, jsonb_build_object('id', e.id, 'round', e.round, 'phase', e.phase, 'kind', e.kind, 'payload', e.payload, 'at', e.created_at, 'private', e.audience is not null or e.wolves_only) as item
        from public.werewolf_events e
        where e.game_id = p_game and (ended or (e.audience is null and not e.wolves_only) or e.audience = me or (e.wolves_only and wolf))
        order by e.id desc limit 80) x), '[]'::jsonb),
    'messages', coalesce((select jsonb_agg(x.item order by x.created_at) from (
        select m.created_at, jsonb_build_object('id', m.id, 'sender_id', m.sender_id, 'sender_name', private.display_name_of(m.sender_id), 'channel', m.channel, 'body', m.body, 'at', m.created_at) as item
        from public.werewolf_messages m
        where m.game_id = p_game and (ended or m.channel = 'village' or (m.channel = 'wolves' and wolf) or (m.channel = 'dead' and dead))
        order by m.created_at desc limit 120) x), '[]'::jsonb)
  );
end $$;

-- Open games to join (from the last 12 hours), and the caller's own games (finished ones for 6 hours).
create function public.werewolf_list()
returns table(id uuid, title text, status text, round integer, host_id uuid, host_name text, players integer, joined boolean, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with me as (select (select auth.uid()) as uid)
  select g.id, g.title, g.status, g.round, g.host_id, private.display_name_of(g.host_id),
    (select count(*)::integer from public.werewolf_players p where p.game_id = g.id),
    exists(select 1 from public.werewolf_players p where p.game_id = g.id and p.user_id = me.uid), g.created_at
  from public.werewolf_games g, me
  where (g.status = 'lobby' and g.created_at > now() - interval '12 hours')
     or (exists(select 1 from public.werewolf_players p where p.game_id = g.id and p.user_id = me.uid)
         and (g.status <> 'ended' or g.ended_at > now() - interval '6 hours'))
  order by exists(select 1 from public.werewolf_players p where p.game_id = g.id and p.user_id = me.uid) desc, g.status = 'lobby' desc, g.created_at desc
  limit 40
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.werewolf_create(text, integer, integer)', 'public.werewolf_join(uuid)', 'public.werewolf_leave(uuid)', 'public.werewolf_kick(uuid, uuid)',
    'public.werewolf_start(uuid)', 'public.werewolf_act(uuid, text, uuid)', 'public.werewolf_tick(uuid, boolean)', 'public.werewolf_say(uuid, uuid, text, text)',
    'public.werewolf_state(uuid)', 'public.werewolf_list()'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- 6. Realtime: anyone signed in may listen to a game's topic. It carries no content, only "changed".
create function public.can_join_werewolf_topic(p_topic text) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null
    and p_topic ~ '^werewolf:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists(select 1 from public.werewolf_games g where g.id = substring(p_topic from 10)::uuid)
$$;
revoke execute on function public.can_join_werewolf_topic(text) from public, anon;
grant execute on function public.can_join_werewolf_topic(text) to authenticated;

do $$
begin
  if to_regclass('realtime.messages') is not null then
    drop policy if exists "players hear their werewolf game" on realtime.messages;
    create policy "players hear their werewolf game" on realtime.messages
      for select to authenticated using (public.can_join_werewolf_topic((select realtime.topic())));
  end if;
end $$;
