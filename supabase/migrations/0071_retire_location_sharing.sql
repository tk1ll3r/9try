-- The map is gone from the app (plan 3). Sharing stops now and cannot be started again, but the tables, the
-- preferences people chose and the functions that read stay, so the feature can come back with one grant.
--
-- An installed app that still runs an older build may call the old functions for a few days: starting a share
-- is refused, stopping and reading still work.

-- 1. Every share that is still running ends now, the way "Dừng" ends one: the session is stopped and its last
-- position is deleted. Sessions, recipients and nearby preferences stay.
with stopped as (
  update public.location_sessions set stopped_at = now()
  where stopped_at is null and expires_at > now()
  returning id
)
delete from public.location_positions p using stopped where p.session_id = stopped.id;

-- 2. No new share, request or nearby setting. Every overload is covered, whatever its arguments.
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('start_location_session', 'start_location_session_for', 'request_location', 'save_location_nearby_preference')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;

-- 3. The tables' own policies allow an owner to write (FOR ALL), so the table privileges are what refuses a
-- direct insert or update now. Deleting one's own rows stays possible.
revoke insert, update on public.location_sessions, public.location_recipients, public.location_positions from authenticated;
