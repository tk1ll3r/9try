-- Ma sói as friends play it with cards: the host chooses the roles and how many of each (which is how
-- many people play), and may choose a game master (quản trò) who runs the game.
--
-- Two ways to play:
--   'auto'       the server is the game master, as in 0097 (roles it can run: wolf, seer, guard, witch, villager).
--   'moderated'  a person is the game master. The app deals the cards and each player sees their own on their
--                phone, at one table or online. The game master is not dealt a card: they see every role and
--                what the players choose in the app, move from night to day and back, take a player out or
--                bring one back, say something to everyone, and declare who won. Nothing moves by itself.
--                Every role of the catalogue can be dealt; the game master applies the ones the app does not.
--
-- The catalogue: wolf, alpha_wolf (both on the wolves' side), seer, guard, witch, hunter, cupid, elder, idiot,
-- villager. `roles` holds the chosen counts, e.g. {"wolf": 2, "seer": 1, "villager": 3}; the game takes as
-- many players as the counts add up to. Without counts the game deals as in 0097 (up to 16 players).
-- When a game ends, the host (or the game master) can start the next one with the same people and cards.

-- 1. ────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.werewolf_games
  add column mode text not null default 'auto' check (mode in ('auto', 'moderated')),
  add column moderator_id uuid references public.profiles(id) on delete set null,
  add column roles jsonb,
  add column next_game_id uuid references public.werewolf_games(id) on delete set null;
alter table public.werewolf_games drop constraint werewolf_games_winner_check;
alter table public.werewolf_games add constraint werewolf_games_winner_check check (winner in ('village', 'wolves', 'lovers', 'none'));
create index werewolf_games_by_moderator on public.werewolf_games(moderator_id) where moderator_id is not null;
create index werewolf_games_next on public.werewolf_games(next_game_id) where next_game_id is not null;

alter table public.werewolf_players drop constraint werewolf_players_role_check;
alter table public.werewolf_players add constraint werewolf_players_role_check
  check (role in ('wolf', 'alpha_wolf', 'seer', 'guard', 'witch', 'hunter', 'cupid', 'elder', 'idiot', 'villager'));
alter table public.werewolf_players drop constraint werewolf_players_died_how_check;
alter table public.werewolf_players add constraint werewolf_players_died_how_check check (died_how in ('wolves', 'witch', 'vote', 'left', 'moderator'));
alter table public.werewolf_players drop constraint werewolf_players_seat_check;
alter table public.werewolf_players add constraint werewolf_players_seat_check check (seat between 1 and 24);

-- 2. Helpers ─────────────────────────────────────────────────────────────────────────────────────────
create function private.werewolf_wolfish(p_role text) returns boolean
language sql immutable set search_path = '' as $$ select p_role in ('wolf', 'alpha_wolf') $$;

-- How many may sit at the table: the chosen counts, or 16.
create function private.werewolf_capacity(p_roles jsonb) returns integer
language sql immutable set search_path = '' as $$
  select coalesce((select sum(value::integer)::integer from jsonb_each_text(p_roles)), 16)
$$;

-- The cards of a game of `p_count` players: the chosen counts, or 0097's dealing.
create function private.werewolf_deck(p_roles jsonb, p_count integer) returns text[]
language plpgsql immutable set search_path = '' as $$
declare deck text[] := '{}'; item record;
begin
  if p_roles is not null then
    for item in select key, value::integer as n from jsonb_each_text(p_roles) where value::integer > 0 order by key loop
      deck := deck || array_fill(item.key, array[item.n]);
    end loop;
    return deck;
  end if;
  deck := array_fill('wolf'::text, array[case when p_count <= 5 then 1 when p_count <= 8 then 2 when p_count <= 11 then 3 else 4 end]) || array['seer'];
  if p_count >= 5 then deck := deck || array['guard']; end if;
  if p_count >= 6 then deck := deck || array['witch']; end if;
  if p_count > array_length(deck, 1) then deck := deck || array_fill('villager'::text, array[p_count - array_length(deck, 1)]); end if;
  return deck;
end $$;

create or replace function private.werewolf_victim(p_game uuid, p_round integer) returns uuid
language sql stable security definer set search_path = '' as $$
  select a.target_id from public.werewolf_actions a
  join public.werewolf_players w on w.game_id = a.game_id and w.user_id = a.actor_id and private.werewolf_wolfish(w.role) and w.alive
  where a.game_id = p_game and a.round = p_round and a.kind = 'bite' and a.target_id is not null
  group by a.target_id order by count(*) desc, min(a.created_at), a.target_id limit 1
$$;

create or replace function private.werewolf_wolves_done(p_game uuid, p_round integer) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists(
    select 1 from public.werewolf_players w
    where w.game_id = p_game and private.werewolf_wolfish(w.role) and w.alive
      and not exists(select 1 from public.werewolf_actions a where a.game_id = p_game and a.round = p_round and a.actor_id = w.user_id and a.kind = 'bite'))
$$;

create or replace function private.werewolf_finish_if_won(p_game uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare wolves integer; others integer; side text;
begin
  -- With a game master, only they say who won.
  if (select g.mode from public.werewolf_games g where g.id = p_game) = 'moderated' then return false; end if;
  select count(*) filter (where private.werewolf_wolfish(p.role)), count(*) filter (where not private.werewolf_wolfish(p.role)) into wolves, others
  from public.werewolf_players p where p.game_id = p_game and p.alive;
  side := case when wolves = 0 then 'village' when wolves >= others then 'wolves' end;
  if side is null then return false; end if;
  update public.werewolf_games g set status = 'ended', winner = side, ended_at = now(), phase_ends_at = null where g.id = p_game;
  perform private.werewolf_event(p_game, 'ended', jsonb_build_object('winner', side));
  return true;
end $$;

-- In a game with a game master nothing moves by itself.
create or replace function private.werewolf_maybe_advance(p_game uuid, p_force boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare game public.werewolf_games%rowtype;
begin
  select * into game from public.werewolf_games g where g.id = p_game;
  if game.mode = 'moderated' then return; end if;
  if game.status = 'night' and (p_force or now() >= game.phase_ends_at or private.werewolf_night_done(p_game, game.round)) then
    perform private.werewolf_resolve_night(p_game);
  elsif game.status = 'day' and (p_force or now() >= game.phase_ends_at or private.werewolf_day_done(p_game, game.round)) then
    perform private.werewolf_resolve_day(p_game);
  end if;
end $$;

revoke all on function private.werewolf_wolfish(text), private.werewolf_capacity(jsonb), private.werewolf_deck(jsonb, integer) from public, anon, authenticated;

-- 3. The lobby ──────────────────────────────────────────────────────────────────────────────────────
-- The host sets how the game is played. `p_roles` null deals as 0097; otherwise each count is 0–20, the
-- total 4–24, with at least one wolf and one other card. The server as game master runs only its five roles.
create function public.werewolf_configure(p_game uuid, p_mode text, p_roles jsonb default null, p_night_seconds integer default null, p_day_seconds integer default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); game public.werewolf_games%rowtype; total integer; seated integer;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into game from public.werewolf_games g where g.id = p_game for update;
  if game.id is null then raise exception 'game not found'; end if;
  if game.host_id <> me then raise exception 'not the host'; end if;
  if game.status <> 'lobby' then raise exception 'game already started'; end if;
  if p_mode not in ('auto', 'moderated') then raise exception 'invalid roles'; end if;
  if p_roles is not null then
    if jsonb_typeof(p_roles) <> 'object'
       or exists(select 1 from jsonb_each(p_roles) x where x.key not in ('wolf', 'alpha_wolf', 'seer', 'guard', 'witch', 'hunter', 'cupid', 'elder', 'idiot', 'villager')
         or jsonb_typeof(x.value) <> 'number' or (x.value)::text !~ '^[0-9]{1,2}$' or (x.value)::text::integer > 20)
       or (p_mode = 'auto' and exists(select 1 from jsonb_each_text(p_roles) x where x.key not in ('wolf', 'seer', 'guard', 'witch', 'villager') and x.value::integer > 0)) then
      raise exception 'invalid roles';
    end if;
    total := private.werewolf_capacity(p_roles);
    if total not between 4 and 24
       or (select coalesce(sum(x.value::integer), 0) from jsonb_each_text(p_roles) x where private.werewolf_wolfish(x.key)) < 1
       or (select coalesce(sum(x.value::integer), 0) from jsonb_each_text(p_roles) x where not private.werewolf_wolfish(x.key)) < 1 then
      raise exception 'invalid roles';
    end if;
    select count(*) into seated from public.werewolf_players p where p.game_id = p_game;
    if seated > total then raise exception 'too many players'; end if;
  end if;
  -- With the server as game master nobody may see every card: a game master takes a seat again, when there is one.
  if p_mode = 'auto' and game.moderator_id is not null then
    insert into public.werewolf_players(game_id, user_id, seat)
    select p_game, game.moderator_id, min(s) from generate_series(1, 24) s
    where not exists(select 1 from public.werewolf_players p where p.game_id = p_game and p.seat = s)
      and (select count(*) from public.werewolf_players p where p.game_id = p_game) < private.werewolf_capacity(p_roles)
    having min(s) is not null
    on conflict do nothing;
    perform private.werewolf_event(p_game, 'moderator', jsonb_build_object('user_id', null));
  end if;
  update public.werewolf_games g set mode = p_mode, roles = p_roles,
    moderator_id = case when p_mode = 'auto' then null else g.moderator_id end,
    night_seconds = coalesce(p_night_seconds, g.night_seconds), day_seconds = coalesce(p_day_seconds, g.day_seconds)
  where g.id = p_game;
  perform private.werewolf_emit(p_game);
end $$;

-- The host names the game master: someone in the room (who then gives up their seat), themselves, or
-- nobody (null). A game master who is replaced takes a seat again when there is one.
create function public.werewolf_set_moderator(p_game uuid, p_user_id uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); game public.werewolf_games%rowtype;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into game from public.werewolf_games g where g.id = p_game for update;
  if game.id is null then raise exception 'game not found'; end if;
  if game.host_id <> me then raise exception 'not the host'; end if;
  if game.status <> 'lobby' then raise exception 'game already started'; end if;
  if p_user_id is not distinct from game.moderator_id then return; end if;
  if p_user_id is not null and not exists(select 1 from public.werewolf_players p where p.game_id = p_game and p.user_id = p_user_id) then
    raise exception 'invalid target';
  end if;
  if p_user_id is not null then delete from public.werewolf_players p where p.game_id = p_game and p.user_id = p_user_id; end if;
  if game.moderator_id is not null
     and (select count(*) from public.werewolf_players p where p.game_id = p_game) < private.werewolf_capacity(game.roles) then
    insert into public.werewolf_players(game_id, user_id, seat)
    select p_game, game.moderator_id, min(s) from generate_series(1, 24) s
    where not exists(select 1 from public.werewolf_players p where p.game_id = p_game and p.seat = s)
    having min(s) is not null
    on conflict do nothing;
  end if;
  update public.werewolf_games g set moderator_id = p_user_id, mode = case when p_user_id is null then g.mode else 'moderated' end where g.id = p_game;
  perform private.werewolf_event(p_game, 'moderator', jsonb_build_object('user_id', p_user_id));
  perform private.werewolf_emit(p_game);
end $$;

create or replace function public.werewolf_join(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); game public.werewolf_games%rowtype;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into game from public.werewolf_games g where g.id = p_game for update;
  if game.id is null then raise exception 'game not found'; end if;
  if game.moderator_id = me or exists(select 1 from public.werewolf_players p where p.game_id = p_game and p.user_id = me) then return; end if;
  if game.status <> 'lobby' then raise exception 'game already started'; end if;
  if (select count(*) from public.werewolf_players p where p.game_id = p_game) >= private.werewolf_capacity(game.roles) then raise exception 'game full'; end if;
  insert into public.werewolf_players(game_id, user_id, seat)
  select p_game, me, min(s) from generate_series(1, 24) s
  where not exists(select 1 from public.werewolf_players p where p.game_id = p_game and p.seat = s);
  perform private.werewolf_event(p_game, 'joined', jsonb_build_object('user_id', me));
  perform private.werewolf_emit(p_game);
end $$;

-- Leaving, as in 0097. A game master who leaves the lobby is no longer one; one who leaves a game ends it.
create or replace function public.werewolf_leave(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); game public.werewolf_games%rowtype; mine public.werewolf_players%rowtype; heir uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into game from public.werewolf_games g where g.id = p_game for update;
  if game.id is null then raise exception 'game not found'; end if;
  if game.status = 'ended' then return; end if;
  if game.moderator_id = me then
    if game.status = 'lobby' then
      update public.werewolf_games g set moderator_id = null where g.id = p_game;
      perform private.werewolf_event(p_game, 'left', jsonb_build_object('user_id', me));
    else
      update public.werewolf_games g set status = 'ended', winner = 'none', ended_at = now(), phase_ends_at = null where g.id = p_game;
      perform private.werewolf_event(p_game, 'abandoned', jsonb_build_object('user_id', me));
    end if;
  else
    select * into mine from public.werewolf_players p where p.game_id = p_game and p.user_id = me;
    if mine.user_id is null then return; end if;
    if game.status = 'lobby' then
      delete from public.werewolf_players p where p.game_id = p_game and p.user_id = me;
      perform private.werewolf_event(p_game, 'left', jsonb_build_object('user_id', me));
    elsif mine.alive then
      perform private.werewolf_kill(p_game, me, 'left', 'left');
    end if;
  end if;

  if game.host_id = me then
    select x.user_id into heir from (
      select p.user_id, 0 as rank, p.seat from public.werewolf_players p where p.game_id = p_game and p.user_id <> me and p.alive
      union all select g.moderator_id, -1, 0 from public.werewolf_games g where g.id = p_game and g.moderator_id is not null and g.moderator_id <> me
      union all select p.user_id, 1, p.seat from public.werewolf_players p where p.game_id = p_game and p.user_id <> me and not p.alive
    ) x order by x.rank, x.seat limit 1;
    if heir is null then
      delete from public.werewolf_games g where g.id = p_game;
      return;
    end if;
    update public.werewolf_games g set host_id = heir where g.id = p_game;
  end if;
  if game.status in ('night', 'day') and game.moderator_id is distinct from me and not private.werewolf_finish_if_won(p_game) then perform private.werewolf_maybe_advance(p_game); end if;
  perform private.werewolf_emit(p_game);
end $$;

create or replace function public.werewolf_start(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); game public.werewolf_games%rowtype; n integer; deck text[]; person record; i integer := 0;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into game from public.werewolf_games g where g.id = p_game for update;
  if game.id is null then raise exception 'game not found'; end if;
  if game.host_id <> me then raise exception 'not the host'; end if;
  if game.status <> 'lobby' then raise exception 'game already started'; end if;
  if game.mode = 'moderated' and game.moderator_id is null then raise exception 'needs a moderator'; end if;
  select count(*) into n from public.werewolf_players p where p.game_id = p_game;
  if n < 4 then raise exception 'not enough players'; end if;
  if game.roles is not null and n <> private.werewolf_capacity(game.roles) then raise exception 'players do not match roles'; end if;

  deck := private.werewolf_deck(game.roles, n);
  for person in select p.user_id from public.werewolf_players p where p.game_id = p_game order by random() loop
    i := i + 1;
    update public.werewolf_players p set role = deck[i], alive = true where p.game_id = p_game and p.user_id = person.user_id;
  end loop;

  update public.werewolf_games g set status = 'night', round = 1, started_at = now(),
    phase_ends_at = case when g.mode = 'auto' then now() + make_interval(secs => g.night_seconds) end
  where g.id = p_game;
  perform private.werewolf_event(p_game, 'phase', jsonb_build_object('players', n));
  perform private.notify(x.user_id, 'werewolf', 'Ván Ma sói đã bắt đầu', game.title, '/games/werewolf/' || p_game::text, 'werewolf:' || p_game::text || ':' || x.user_id::text)
  from (select p.user_id from public.werewolf_players p where p.game_id = p_game union select game.moderator_id where game.moderator_id is not null) x
  where x.user_id <> me;
  perform private.werewolf_emit(p_game);
end $$;

-- The next game with the same people, cards and game master. The old game points to it, so every
-- app there offers to follow.
create function public.werewolf_rematch(p_game uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); game public.werewolf_games%rowtype; fresh uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into game from public.werewolf_games g where g.id = p_game for update;
  if game.id is null then raise exception 'game not found'; end if;
  if me not in (game.host_id, coalesce(game.moderator_id, game.host_id)) then raise exception 'not the host'; end if;
  if game.status <> 'ended' then raise exception 'not your turn'; end if;
  if game.next_game_id is not null then return game.next_game_id; end if;
  insert into public.werewolf_games(host_id, title, night_seconds, day_seconds, mode, moderator_id, roles)
  values (me, game.title, game.night_seconds, game.day_seconds, game.mode, game.moderator_id, game.roles)
  returning id into fresh;
  insert into public.werewolf_players(game_id, user_id, seat)
  select fresh, p.user_id, row_number() over (order by p.seat)
  from public.werewolf_players p where p.game_id = p_game and p.user_id is distinct from game.moderator_id and not (p.died_how is not distinct from 'left')
  union all
  -- The host comes along as a player unless they run the game.
  select fresh, me, 24 where me is distinct from game.moderator_id and not exists(select 1 from public.werewolf_players p where p.game_id = p_game and p.user_id = me and p.died_how is distinct from 'left')
  on conflict do nothing;
  update public.werewolf_games g set next_game_id = fresh where g.id = p_game;
  perform private.werewolf_event(fresh, 'phase');
  perform private.werewolf_emit(p_game);
  return fresh;
end $$;

-- 4. Playing ─────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.werewolf_act(p_game uuid, p_kind text, p_target uuid default null) returns void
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
    if p_kind = 'bite' and private.werewolf_wolfish(mine.role) then
      if p_target is null or private.werewolf_wolfish(target.role) then raise exception 'invalid target'; end if;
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
    perform private.werewolf_event(p_game, 'seen', jsonb_build_object('user_id', p_target, 'wolf', private.werewolf_wolfish(target.role)), me);
  end if;
  perform private.werewolf_maybe_advance(p_game);
  perform private.werewolf_emit(p_game);
end $$;

-- What the game master does. `p_action`: 'next' (night → day → next night), 'kill' and 'revive' (a player),
-- 'announce' (`p_text` to everyone), 'end' (`p_text`: village, wolves, lovers or none).
create function public.werewolf_moderate(p_game uuid, p_action text, p_target uuid default null, p_text text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); game public.werewolf_games%rowtype; words text := trim(coalesce(p_text, ''));
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into game from public.werewolf_games g where g.id = p_game for update;
  if game.id is null then raise exception 'game not found'; end if;
  if game.moderator_id is distinct from me then raise exception 'not the moderator'; end if;
  if game.status not in ('night', 'day') then raise exception 'not your turn'; end if;
  if p_action = 'next' then
    if game.status = 'night' then
      update public.werewolf_players p set last_guarded = (
        select a.target_id from public.werewolf_actions a where a.game_id = p_game and a.round = game.round and a.kind = 'guard' and a.actor_id = p.user_id)
      where p.game_id = p_game and p.role = 'guard';
      update public.werewolf_games g set status = 'day' where g.id = p_game;
    else
      update public.werewolf_games g set status = 'night', round = g.round + 1 where g.id = p_game;
    end if;
    perform private.werewolf_event(p_game, 'phase');
  elsif p_action = 'kill' then
    if not exists(select 1 from public.werewolf_players p where p.game_id = p_game and p.user_id = p_target and p.alive) then raise exception 'invalid target'; end if;
    perform private.werewolf_kill(p_game, p_target, 'moderator', 'eliminated');
  elsif p_action = 'revive' then
    update public.werewolf_players p set alive = true, died_round = null, died_how = null
    where p.game_id = p_game and p.user_id = p_target and not p.alive and p.died_how is distinct from 'left';
    if not found then raise exception 'invalid target'; end if;
    perform private.werewolf_event(p_game, 'revived', jsonb_build_object('user_id', p_target));
  elsif p_action = 'announce' then
    if length(words) not between 1 and 300 then raise exception 'invalid message'; end if;
    perform private.werewolf_event(p_game, 'announce', jsonb_build_object('text', words));
  elsif p_action = 'end' then
    if words not in ('village', 'wolves', 'lovers', 'none') then raise exception 'invalid target'; end if;
    update public.werewolf_games g set status = 'ended', winner = words, ended_at = now(), phase_ends_at = null where g.id = p_game;
    perform private.werewolf_event(p_game, 'ended', jsonb_build_object('winner', words));
  else
    raise exception 'not your turn';
  end if;
  perform private.werewolf_emit(p_game);
end $$;

create or replace function public.werewolf_tick(p_game uuid, p_force boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); game public.werewolf_games%rowtype; status_before text; round_before integer;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into game from public.werewolf_games g where g.id = p_game for update;
  if game.id is null then raise exception 'game not found'; end if;
  if not exists(select 1 from public.werewolf_players p where p.game_id = p_game and p.user_id = me) and game.moderator_id is distinct from me then raise exception 'not in game'; end if;
  if coalesce(p_force, false) and game.host_id <> me then raise exception 'not the host'; end if;
  if game.status not in ('night', 'day') or game.mode = 'moderated' then return; end if;
  status_before := game.status; round_before := game.round;
  perform private.werewolf_maybe_advance(p_game, coalesce(p_force, false));
  select * into game from public.werewolf_games g where g.id = p_game;
  if game.status <> status_before or game.round <> round_before then perform private.werewolf_emit(p_game); end if;
end $$;

-- The game master speaks to the village at any time; the rest as in 0097.
create or replace function public.werewolf_say(p_id uuid, p_game uuid, p_channel text, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); game public.werewolf_games%rowtype; mine public.werewolf_players%rowtype; words text := trim(coalesce(p_body, '')); master boolean;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into game from public.werewolf_games g where g.id = p_game;
  if game.id is null then raise exception 'game not found'; end if;
  master := game.moderator_id = me;
  select * into mine from public.werewolf_players p where p.game_id = p_game and p.user_id = me;
  if mine.user_id is null and not master then raise exception 'not in game'; end if;
  if exists(select 1 from public.werewolf_messages m where m.id = p_id) then return; end if;
  if not (case
    when master then p_channel = 'village'
    when p_channel = 'village' then game.status in ('lobby', 'ended') or (game.status = 'day' and mine.alive)
    when p_channel = 'wolves' then private.werewolf_wolfish(mine.role) and mine.alive and game.status = 'night'
    when p_channel = 'dead' then not mine.alive and game.status in ('night', 'day')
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
-- As 0097, plus the way of play, the cards, the game master and, for the game master, everything.
create or replace function public.werewolf_state(p_game uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); game public.werewolf_games%rowtype; mine public.werewolf_players%rowtype;
  ended boolean; wolf boolean; dead boolean; master boolean; sees_all boolean;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into game from public.werewolf_games g where g.id = p_game;
  if game.id is null then raise exception 'game not found'; end if;
  select * into mine from public.werewolf_players p where p.game_id = p_game and p.user_id = me;
  ended := game.status = 'ended';
  master := game.moderator_id is not null and game.moderator_id = me;
  sees_all := ended or master;
  wolf := coalesce(private.werewolf_wolfish(mine.role), false);
  dead := coalesce(not mine.alive, false);

  return jsonb_build_object(
    'id', game.id, 'title', game.title, 'status', game.status, 'round', game.round, 'host_id', game.host_id, 'winner', game.winner,
    'mode', game.mode, 'roles', game.roles, 'capacity', private.werewolf_capacity(game.roles), 'next_game_id', game.next_game_id,
    'moderator_id', game.moderator_id, 'moderator_name', case when game.moderator_id is null then null else private.display_name_of(game.moderator_id) end,
    'is_moderator', master,
    'phase_ends_at', game.phase_ends_at, 'night_seconds', game.night_seconds, 'day_seconds', game.day_seconds, 'server_now', clock_timestamp(),
    'me', case when mine.user_id is null then null else jsonb_build_object(
      'role', mine.role, 'alive', mine.alive, 'heal_used', mine.heal_used, 'poison_used', mine.poison_used, 'last_guarded', mine.last_guarded,
      'actions', coalesce((select jsonb_object_agg(a.kind, a.target_id) from public.werewolf_actions a
        where a.game_id = p_game and a.round = game.round and a.actor_id = me), '{}'::jsonb)) end,
    'players', coalesce((select jsonb_agg(jsonb_build_object(
        'user_id', p.user_id, 'name', private.display_name_of(p.user_id), 'avatar_url', pr.avatar_url, 'seat', p.seat, 'alive', p.alive,
        'died_round', p.died_round, 'left', p.died_how = 'left',
        'role', case when p.user_id = me or sees_all or not p.alive or (wolf and private.werewolf_wolfish(p.role)) then p.role end,
        'heal_used', case when master then p.heal_used end, 'poison_used', case when master then p.poison_used end,
        'last_guarded', case when master then p.last_guarded end
      ) order by p.seat) from public.werewolf_players p join public.profiles pr on pr.id = p.user_id where p.game_id = p_game), '[]'::jsonb),
    'pack', case when (wolf or master) and game.status = 'night' then coalesce((select jsonb_agg(jsonb_build_object('user_id', a.actor_id, 'target_id', a.target_id))
        from public.werewolf_actions a join public.werewolf_players w on w.game_id = a.game_id and w.user_id = a.actor_id and private.werewolf_wolfish(w.role) and w.alive
        where a.game_id = p_game and a.round = game.round and a.kind = 'bite'), '[]'::jsonb) end,
    'wolves_done', case when (mine.role = 'witch' or master) and game.status = 'night' then private.werewolf_wolves_done(p_game, game.round) end,
    'victim', case when ((mine.role = 'witch' and mine.alive) or master) and game.status = 'night' and private.werewolf_wolves_done(p_game, game.round)
      then private.werewolf_victim(p_game, game.round) end,
    -- For the game master: every choice made in the app this night or day.
    'choices', case when master then coalesce((select jsonb_agg(jsonb_build_object('actor', a.actor_id, 'kind', a.kind, 'target_id', a.target_id) order by a.created_at)
        from public.werewolf_actions a where a.game_id = p_game and a.round = game.round
          and (game.status = 'day') = (a.kind = 'vote')), '[]'::jsonb) end,
    'votes', case when game.status = 'day' then coalesce((select jsonb_agg(jsonb_build_object('voter', a.actor_id, 'target_id', a.target_id))
        from public.werewolf_actions a join public.werewolf_players v on v.game_id = a.game_id and v.user_id = a.actor_id and v.alive
        where a.game_id = p_game and a.round = game.round and a.kind = 'vote'), '[]'::jsonb) end,
    'events', coalesce((select jsonb_agg(x.item order by x.id) from (
        select e.id, jsonb_build_object('id', e.id, 'round', e.round, 'phase', e.phase, 'kind', e.kind, 'payload', e.payload, 'at', e.created_at, 'private', e.audience is not null or e.wolves_only) as item
        from public.werewolf_events e
        where e.game_id = p_game and (sees_all or (e.audience is null and not e.wolves_only) or e.audience = me or (e.wolves_only and wolf))
        order by e.id desc limit 80) x), '[]'::jsonb),
    'messages', coalesce((select jsonb_agg(x.item order by x.created_at) from (
        select m.created_at, jsonb_build_object('id', m.id, 'sender_id', m.sender_id, 'sender_name', private.display_name_of(m.sender_id), 'channel', m.channel, 'body', m.body, 'at', m.created_at) as item
        from public.werewolf_messages m
        where m.game_id = p_game and (sees_all or m.channel = 'village' or (m.channel = 'wolves' and wolf) or (m.channel = 'dead' and dead))
        order by m.created_at desc limit 120) x), '[]'::jsonb)
  );
end $$;

drop function public.werewolf_list();
create function public.werewolf_list()
returns table(id uuid, title text, status text, round integer, host_id uuid, host_name text, players integer, joined boolean, created_at timestamptz,
  mode text, capacity integer, moderator_name text)
language sql stable security definer set search_path = '' as $$
  with me as (select (select auth.uid()) as uid)
  select g.id, g.title, g.status, g.round, g.host_id, private.display_name_of(g.host_id),
    (select count(*)::integer from public.werewolf_players p where p.game_id = g.id),
    g.moderator_id is not distinct from me.uid or exists(select 1 from public.werewolf_players p where p.game_id = g.id and p.user_id = me.uid), g.created_at,
    g.mode, private.werewolf_capacity(g.roles), case when g.moderator_id is null then null else private.display_name_of(g.moderator_id) end
  from public.werewolf_games g, me
  where (g.status = 'lobby' and g.created_at > now() - interval '12 hours')
     or ((g.moderator_id is not distinct from me.uid or exists(select 1 from public.werewolf_players p where p.game_id = g.id and p.user_id = me.uid))
         and (g.status <> 'ended' or g.ended_at > now() - interval '6 hours'))
  order by (g.moderator_id is not distinct from me.uid or exists(select 1 from public.werewolf_players p where p.game_id = g.id and p.user_id = me.uid)) desc,
    g.status = 'lobby' desc, g.created_at desc
  limit 40
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.werewolf_configure(uuid, text, jsonb, integer, integer)', 'public.werewolf_set_moderator(uuid, uuid)', 'public.werewolf_rematch(uuid)',
    'public.werewolf_moderate(uuid, text, uuid, text)', 'public.werewolf_list()'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
