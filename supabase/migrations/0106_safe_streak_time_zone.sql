-- The moment streak badge reads its owner's time zone, and friends' screens ask for it. 0104 refuses an
-- unknown zone on new and changed rows only (NOT VALID), so a profile stored before it with a wrong name
-- would still break the badges, and with them the friends' Mode screen. As 0102 did for the new-friend
-- limit, the zone is read through private.safe_time_zone: anything Postgres does not know counts as UTC.
create or replace function private.moment_streak_days(p_owner_id uuid) returns integer
language sql stable security definer set search_path = '' as $$
  with recursive local_today as (
    select (now() at time zone private.safe_time_zone(coalesce(p.timezone, 'UTC')))::date as day
    from public.profiles p where p.id = p_owner_id
  ), latest as (
    select max(d.post_day) as day from public.moment_post_days d where d.owner_id = p_owner_id
  ), anchor as (
    select latest.day from latest, local_today where latest.day >= local_today.day - 1
  ), chain(day, streak_count) as (
    select anchor.day, 1 from anchor
    union all
    select d.post_day, chain.streak_count + 1
    from chain join public.moment_post_days d on d.owner_id = p_owner_id and d.post_day = chain.day - 1
  )
  select coalesce(max(chain.streak_count), 0)::integer from chain
$$;
