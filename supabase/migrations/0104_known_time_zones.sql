-- A time zone is one Postgres knows. A profile's, an event's and a meetup's time zone are written by
-- people and were never checked, while functions that other people call read them (a friend's moment
-- streak badge, shared busy times, how far back a new friend sees): one wrong name broke those screens
-- for everyone who looks (found by the 2026-11-21 audit). NOT VALID: stored rows are not checked here
-- (the local stack had none wrong); new and changed rows are.
create function public.is_known_time_zone(p_zone text) returns boolean
language plpgsql immutable set search_path = '' as $$
begin
  if p_zone is null or length(p_zone) > 64 then return false; end if;
  perform now() at time zone p_zone;
  return true;
exception when others then
  return false;
end $$;
-- The checks run as whoever writes the row, so they may call it; it says nothing about anyone.
revoke all on function public.is_known_time_zone(text) from public, anon;
grant execute on function public.is_known_time_zone(text) to authenticated;

alter table public.profiles add constraint profiles_timezone_known check (public.is_known_time_zone(timezone)) not valid;
alter table public.calendar_events add constraint calendar_events_timezone_known check (public.is_known_time_zone(timezone)) not valid;
alter table public.meetups add constraint meetups_timezone_known check (public.is_known_time_zone(timezone)) not valid;
