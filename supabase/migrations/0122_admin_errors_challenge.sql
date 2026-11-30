-- Watching over the app, and its launch (plan "Giai đoạn 4").
--   1. The admin's health page: people and how many come back, push, profiles, reports, feedback, errors, size.
--   2. The 7-day challenge: a season the admin opens; each day of it counts when the person posted a photo and
--      practised 10 minutes (sitting, chanting or focus). A day runs from 04:00 to 04:00 in Vietnam, as
--      meditation days do, so the night owls' midnight counts for the day before. Seven days give a badge.
--   3. At most 30 new photos a day for one person (moments, chat, feed).

-- 1. ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function public.admin_health() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
begin
  if me is null or not private.is_app_admin(me) then raise exception 'not allowed'; end if;
  return jsonb_build_object(
    'users', (select count(*) from public.profiles p where private.counted_user(p.id)),
    'new_7d', (select count(*) from public.profiles p where p.created_at > now() - interval '7 days' and private.counted_user(p.id)),
    'dau', (select count(distinct d.user_id) from public.active_days d where d.day = today),
    'wau', (select count(distinct d.user_id) from public.active_days d where d.day > today - 7),
    'mau', (select count(distinct d.user_id) from public.active_days d where d.day > today - 30),
    'daily', (select coalesce(jsonb_agg(jsonb_build_object('day', g.day, 'active', (select count(*) from public.active_days d where d.day = g.day)) order by g.day), '[]')
      from (select x::date as day from generate_series(today - 13, today, interval '1 day') x) as g),
    'push_users', (select count(distinct s.user_id) from public.push_subscriptions s),
    'push_services', (select coalesce(jsonb_object_agg(x.host, x.n), '{}') from (
      select case
        when s.endpoint like 'https://fcm.googleapis.com/%' then 'Google (Chrome, Android)'
        when s.endpoint like 'https://web.push.apple.com/%' then 'Apple (iPhone, Mac)'
        when s.endpoint like '%mozilla.com/%' then 'Mozilla (Firefox)'
        when s.endpoint like '%notify.windows.com/%' then 'Microsoft (Edge)'
        else 'Khác' end as host, count(*) as n
      from public.push_subscriptions s group by 1) x),
    'with_username', (select count(*) from public.profiles p where p.username is not null and private.counted_user(p.id)),
    'with_avatar', (select count(*) from public.profiles p where p.avatar_url is not null and private.counted_user(p.id)),
    'with_name', (select count(*) from public.profiles p where p.display_name <> '' and private.counted_user(p.id)),
    'open_reports', (select count(distinct (r.target_kind, r.target_id)) from public.content_reports r where r.status = 'open'),
    'unread_feedback', (select count(*) from public.admin_feedback f where f.read_at is null),
    'errors_24h', (select coalesce(sum(e.count), 0) from private.client_errors e where e.last_seen > now() - interval '1 day'),
    'error_kinds_24h', (select count(*) from private.client_errors e where e.last_seen > now() - interval '1 day'),
    'database_bytes', pg_database_size(current_database()),
    'media_files', (select count(*) from public.media_objects),
    'media_today', (select count(*) from public.media_objects m where m.created_at > now() - interval '1 day')
  );
end $$;
revoke all on function public.admin_health() from public, anon, authenticated;
grant execute on function public.admin_health() to authenticated;

create function public.admin_list_client_errors()
returns table(kind text, message text, stack text, path text, release text, agent text, count integer, first_seen timestamptz, last_seen timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_app_admin((select auth.uid())) then raise exception 'not allowed'; end if;
  return query select e.kind, e.message, e.stack, e.path, e.release, e.agent, e.count, e.first_seen, e.last_seen
    from private.client_errors e order by e.last_seen desc limit 100;
end $$;
revoke all on function public.admin_list_client_errors() from public, anon, authenticated;
grant execute on function public.admin_list_client_errors() to authenticated;

-- 2. ─────────────────────────────────────────────────────────────────────────────────────────────────────
create table public.challenge_seasons (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 2 and 80),
  starts_on date not null,
  days smallint not null default 7 check (days between 3 and 30),
  created_by uuid,
  created_at timestamptz not null default now()
);
create index challenge_seasons_by_start on public.challenge_seasons(starts_on desc);
create table public.challenge_badges (
  user_id uuid not null references public.profiles(id) on delete cascade,
  season_id uuid not null references public.challenge_seasons(id) on delete cascade,
  earned_at timestamptz not null default now(),
  primary key (user_id, season_id)
);
create index challenge_badges_by_season on public.challenge_badges(season_id);
alter table public.challenge_seasons enable row level security;
alter table public.challenge_badges enable row level security;
revoke all on public.challenge_seasons, public.challenge_badges from anon, authenticated;

-- The day of a challenge, as the day of a sit: 04:00 to 04:00 in Vietnam.
create function private.challenge_day(p_at timestamptz) returns date
language sql immutable set search_path = '' as $$ select private.meditation_day(p_at) $$;
revoke all on function private.challenge_day(timestamptz) from public, anon, authenticated;

-- How many days of the season the person did both: a photo, and ten minutes of practice.
create function private.challenge_done_days(p_user uuid, p_season public.challenge_seasons) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer from (select x::date as day from generate_series(p_season.starts_on, p_season.starts_on + p_season.days - 1, interval '1 day') x) as g
  where exists(select 1 from public.moments m where m.owner_id = p_user
      and m.created_at >= (g.day + time '04:00') at time zone 'Asia/Ho_Chi_Minh' and m.created_at < (g.day + 1 + time '04:00') at time zone 'Asia/Ho_Chi_Minh')
    and exists(select 1 from public.meditation_days d where d.user_id = p_user and d.day = g.day and d.seconds >= 600)
$$;
revoke all on function private.challenge_done_days(uuid, public.challenge_seasons) from public, anon, authenticated;

create function public.admin_start_challenge(p_starts_on date, p_title text default 'Thử thách 7 ngày') returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); season uuid; title text := trim(coalesce(p_title, '')); person uuid;
  starts_at timestamptz := (p_starts_on + time '08:00') at time zone 'Asia/Ho_Chi_Minh';
begin
  if me is null or not private.is_app_admin(me) then raise exception 'not allowed'; end if;
  if p_starts_on is null or p_starts_on < private.challenge_day(now()) or p_starts_on > private.challenge_day(now()) + 60 then raise exception 'invalid challenge'; end if;
  if char_length(title) < 2 then title := 'Thử thách 7 ngày'; end if;
  if exists(select 1 from public.challenge_seasons s where s.starts_on + s.days > p_starts_on and p_starts_on + 7 > s.starts_on) then
    raise exception 'challenge overlaps';
  end if;
  insert into public.challenge_seasons(title, starts_on, created_by) values (left(title, 80), p_starts_on, me) returning id into season;
  -- Everyone who was around lately is told at 08:00 on the first day.
  for person in select distinct d.user_id from public.active_days d where d.day >= (now() at time zone 'Asia/Ho_Chi_Minh')::date - 14 loop
    perform private.notify(person, 'challenge', 'Thử thách 7 ngày bắt đầu', 'Mỗi ngày một khoảnh khắc và 10 phút thiền hay tập trung, cùng bạn bè.', '/',
      'challenge:' || season::text || ':' || person::text, greatest(interval '0', starts_at - now()));
  end loop;
  return season;
end $$;
revoke all on function public.admin_start_challenge(date, text) from public, anon, authenticated;
grant execute on function public.admin_start_challenge(date, text) to authenticated;

-- The season on now (or ended in the last two days): my days, my friends' progress, my badge.
create function public.challenge_status() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); s public.challenge_seasons%rowtype; today date := private.challenge_day(now()); done integer;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into s from public.challenge_seasons c
  where c.starts_on <= today and c.starts_on + c.days + 2 > today
  order by c.starts_on desc limit 1;
  if s.id is null then
    select * into s from public.challenge_seasons c where c.starts_on > today order by c.starts_on limit 1;
    if s.id is null then return null; end if;
    return jsonb_build_object('id', s.id, 'title', s.title, 'starts_on', s.starts_on, 'days', s.days, 'today', today, 'upcoming', true);
  end if;
  done := private.challenge_done_days(me, s);
  if done >= s.days then
    insert into public.challenge_badges(user_id, season_id) values (me, s.id) on conflict do nothing;
  end if;
  return jsonb_build_object(
    'id', s.id, 'title', s.title, 'starts_on', s.starts_on, 'days', s.days, 'today', today, 'upcoming', false,
    'mine', (select jsonb_agg(jsonb_build_object(
        'day', g.day,
        'moment', exists(select 1 from public.moments m where m.owner_id = me
          and m.created_at >= (g.day + time '04:00') at time zone 'Asia/Ho_Chi_Minh' and m.created_at < (g.day + 1 + time '04:00') at time zone 'Asia/Ho_Chi_Minh'),
        'practice', exists(select 1 from public.meditation_days d where d.user_id = me and d.day = g.day and d.seconds >= 600)
      ) order by g.day) from (select x::date as day from generate_series(s.starts_on, s.starts_on + s.days - 1, interval '1 day') x) as g),
    'done', done,
    'badge', exists(select 1 from public.challenge_badges b where b.user_id = me and b.season_id = s.id),
    'friends', (select coalesce(jsonb_agg(x order by x.done desc, x.name), '[]') from (
      select f.friend_id as user_id, private.display_name_of(f.friend_id) as name, p.avatar_url as avatar, private.challenge_done_days(f.friend_id, s) as done
      from (select case when fr.requester_id = me then fr.addressee_id else fr.requester_id end as friend_id
            from public.friendships fr where fr.status = 'accepted' and me in (fr.requester_id, fr.addressee_id)) f
      join public.profiles p on p.id = f.friend_id
      where not private.is_blocked_between(me, f.friend_id)
      limit 50) x where x.done > 0)
  );
end $$;
revoke all on function public.challenge_status() from public, anon, authenticated;
grant execute on function public.challenge_status() to authenticated;

-- Every night: badges for whoever finished, whether or not they opened the app since.
create function private.award_challenge_badges() returns void
language sql security definer set search_path = '' as $$
  insert into public.challenge_badges(user_id, season_id)
  select d.user_id, s.id
  from public.challenge_seasons s
  join (select distinct a.user_id from public.active_days a) d on true
  where s.starts_on + s.days <= private.challenge_day(now()) and s.starts_on + s.days + 3 > private.challenge_day(now())
    and private.challenge_done_days(d.user_id, s) >= s.days
  on conflict do nothing
$$;
revoke all on function private.award_challenge_badges() from public, anon, authenticated;

do $$
begin
  perform cron.schedule('challenge-badges', '15 4 * * *', 'select private.award_challenge_badges()');
exception when others then
  raise warning 'pg_cron is unavailable (%). Badges then come when people open the challenge.', sqlerrm;
end $$;

-- 3. ─────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.register_media_object(p_bucket text, p_path text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  existing_owner uuid;
  v_group_id uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_bucket is null or p_path is null or length(p_path) not between 3 and 300 or p_path ~ '(^/|/$|\.\.|//)' then
    raise exception 'invalid media path';
  end if;

  if p_bucket in ('moments', 'feed') then
    if p_path !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|webp)$'
       or split_part(p_path, '/', 1) <> me::text then
      raise exception 'not allowed';
    end if;
  elsif p_bucket = 'chat' then
    if p_path !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9]{1,2}\.(jpg|jpeg|webp)$'
       or not public.can_use_chat_file(p_path) then
      raise exception 'not allowed';
    end if;
  elsif p_bucket = 'avatars' then
    if p_path ~ '^users/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|jpeg|png)$' then
      if split_part(p_path, '/', 2) <> me::text then raise exception 'not allowed'; end if;
    elsif p_path ~ '^groups/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|jpeg|png)$' then
      v_group_id := split_part(p_path, '/', 2)::uuid;
      if not exists(select 1 from public.groups g where g.id = v_group_id and g.archived_at is null)
         or not public.is_group_member(v_group_id, me) then
        raise exception 'not allowed';
      end if;
    else
      raise exception 'invalid media path';
    end if;
  else
    raise exception 'invalid media bucket';
  end if;

  select mo.owner_id into existing_owner from public.media_objects mo where mo.bucket = p_bucket and mo.path = p_path;
  if existing_owner is not null and existing_owner <> me then
    raise exception 'not allowed';
  end if;

  -- At most 30 new photos a day across moments, chat and the feed (0122); a file sent again does not count twice.
  if existing_owner is null and p_bucket in ('moments', 'chat', 'feed') and (
    select count(*) from public.media_objects mo
    where mo.owner_id = me and mo.bucket in ('moments', 'chat', 'feed') and mo.created_at > now() - interval '1 day') >= 30 then
    raise exception 'daily upload limit';
  end if;

  insert into public.media_objects(bucket, path, owner_id)
  values (p_bucket, p_path, me)
  on conflict (bucket, path) do nothing;
  return true;
end $$;