-- A room code for every board game, so friends at the same table type a short code instead of passing a
-- link: "MS-K7Q2PX" — the game ("MS" for Ma sói) and the room. The board game screen reads the code, knows
-- the game from it and opens that room. Codes use letters and digits that cannot be mistaken for one
-- another (no I, L, O, 0, 1). They are not secrets: open rooms are listed for everyone anyway.

alter table public.werewolf_games add column code text;

create function private.new_room_code() returns text
language plpgsql volatile set search_path = '' as $$
declare alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; made text;
begin
  loop
    made := '';
    for i in 1..6 loop
      made := made || substr(alphabet, 1 + floor(random() * length(alphabet))::integer, 1);
    end loop;
    exit when not exists(select 1 from public.werewolf_games g where g.code = made);
  end loop;
  return made;
end $$;
revoke all on function private.new_room_code() from public, anon, authenticated;

update public.werewolf_games set code = private.new_room_code() where code is null;
alter table public.werewolf_games alter column code set not null;
alter table public.werewolf_games add constraint werewolf_games_code_shape check (code ~ '^[A-HJKMNP-Z2-9]{6}$');
create unique index werewolf_games_by_code on public.werewolf_games(code);

-- Every new game gets one, the next game of a table too.
create function private.stamp_room_code() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.code is null then new.code := private.new_room_code(); end if;
  return new;
end $$;
create trigger werewolf_games_room_code before insert on public.werewolf_games
  for each row execute function private.stamp_room_code();

-- The state of a game, as in 0099, with its code. The function of 0099 moves to private, unchanged, and
-- this one adds one field, so nothing else of the game is written twice.
alter function public.werewolf_state(uuid) rename to werewolf_state_core;
alter function public.werewolf_state_core(uuid) set schema private;
revoke all on function private.werewolf_state_core(uuid) from public, anon, authenticated;
create function public.werewolf_state(p_game uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.werewolf_state_core(p_game)
    || jsonb_build_object('code', (select 'MS-' || g.code from public.werewolf_games g where g.id = p_game))
$$;
revoke all on function public.werewolf_state(uuid) from public, anon;
grant execute on function public.werewolf_state(uuid) to authenticated;

-- A code typed on the board game screen: spaces, dashes and lower case are fine, with or without "MS".
-- Answers which game it is and which room, or "room not found".
create function public.find_board_game(p_code text)
returns table(game text, id uuid, status text, title text)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); raw text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  if me is null then raise exception 'not authenticated'; end if;
  if length(raw) = 8 and left(raw, 2) = 'MS' then raw := substr(raw, 3); end if;
  if length(raw) <> 6 then raise exception 'room not found'; end if;
  return query
    select 'werewolf'::text, g.id, g.status::text, g.title from public.werewolf_games g where g.code = raw;
  if not found then raise exception 'room not found'; end if;
end $$;
revoke all on function public.find_board_game(text) from public, anon;
grant execute on function public.find_board_game(text) to authenticated;

-- The list of games, as in 0099, with who won (for the history screen) and the room code. The function of
-- 0099 moves to private, unchanged; its order is kept.
alter function public.werewolf_list() rename to werewolf_list_core;
alter function public.werewolf_list_core() set schema private;
revoke all on function private.werewolf_list_core() from public, anon, authenticated;
create function public.werewolf_list()
returns table(id uuid, title text, status text, round integer, host_id uuid, host_name text, players integer, joined boolean,
  created_at timestamptz, mode text, capacity integer, moderator_name text, winner text, code text)
language sql stable security definer set search_path = '' as $$
  select l.id, l.title, l.status, l.round, l.host_id, l.host_name, l.players, l.joined, l.created_at, l.mode, l.capacity, l.moderator_name,
    g.winner::text, 'MS-' || g.code
  from private.werewolf_list_core() with ordinality as l(id, title, status, round, host_id, host_name, players, joined, created_at, mode, capacity, moderator_name, n)
  join public.werewolf_games g on g.id = l.id
  order by l.n
$$;
revoke all on function public.werewolf_list() from public, anon;
grant execute on function public.werewolf_list() to authenticated;
