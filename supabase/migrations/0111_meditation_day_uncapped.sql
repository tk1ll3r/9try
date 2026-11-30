-- A counted day used to stop at 4 hours. It now keeps every second a sit earns.
-- One sit still stops at its planned length (1 minute to 2 hours), and a quiet phone still earns nothing.

alter table public.meditation_days drop constraint meditation_days_seconds_check;
alter table public.meditation_days add constraint meditation_days_seconds_check check (seconds >= 0);

create or replace function private.meditation_credit(p_user uuid, p_gap numeric, p_room_left integer) returns integer
language sql stable security definer set search_path = '' as $$
  select greatest(0, least(floor(p_gap)::integer, p_room_left))
$$;
