-- The host of a card-game lobby can close the room. Seats, moves and the room code go with it.
-- A game that has already started stays; a guest still leaves through card_game_leave.

create function public.card_game_cancel(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  g public.card_games%rowtype;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into g from public.card_games where id = p_game for update;
  if g.id is null then return; end if;
  if g.host_id <> me then raise exception 'not host'; end if;
  if g.status <> 'lobby' then raise exception 'game already started'; end if;
  -- Tell anyone watching before the row disappears, so their screen refetches a missing room.
  perform private.emit_card_game(p_game);
  delete from public.card_games where id = p_game;
end $$;
revoke all on function public.card_game_cancel(uuid) from public, anon;
grant execute on function public.card_game_cancel(uuid) to authenticated;
