-- After a match the host can close the room, and anyone seated can leave.
-- A match still being played cannot be cancelled or left.

create or replace function public.card_game_cancel(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  g public.card_games%rowtype;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into g from public.card_games where id = p_game for update;
  if g.id is null then return; end if;
  if g.host_id <> me then raise exception 'not host'; end if;
  if g.status not in ('lobby', 'ended') then raise exception 'game already started'; end if;
  perform private.emit_card_game(p_game);
  delete from public.card_games where id = p_game;
end $$;
revoke all on function public.card_game_cancel(uuid) from public, anon;
grant execute on function public.card_game_cancel(uuid) to authenticated;

create or replace function public.card_game_leave(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  g public.card_games%rowtype;
  next_host uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into g from public.card_games where id = p_game for update;
  if g.id is null then return; end if;
  if g.status not in ('lobby', 'ended') then raise exception 'game already started'; end if;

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
