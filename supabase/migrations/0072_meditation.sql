-- Thiền: sitting time counted by the server, a live board for the whole app, and a hall of fame.
--
-- The phone only says what state it is in ("focus" while the meditation screen is in front and untouched,
-- "paused" when the person leaves it) about every 30 seconds. The database's clock decides how much counts:
--   * focus -> focus counts the gap only when it is at most 45 s (a phone that went quiet earns nothing);
--   * a pause is never counted, except a return within 12 s of leaving (10 s grace plus the network);
--   * a beat in the same state within 5 s of the last one changes nothing;
--   * a sit never counts more than its planned length, and a day never more than 4 hours.
-- A modified app can still claim to be sitting; the caps are what bound that.
--
-- A day runs from 04:00 to 04:00 in Vietnam for everyone, so one board and one hall of fame fit the whole app.
-- A room is the shared "Phòng chung" (group_id null) or one of the person's groups.

create table public.meditation_sessions (
  id uuid primary key, -- chosen by the phone: a start that is sent twice is one session
  user_id uuid not null references public.profiles(id) on delete cascade,
  group_id uuid references public.groups(id) on delete set null,
  planned_seconds integer not null check (planned_seconds between 60 and 7200),
  state text not null default 'focus' check (state in ('focus', 'paused', 'ended')),
  started_at timestamptz not null default now(),
  last_beat_at timestamptz not null default now(),
  paused_at timestamptz,
  credited_seconds integer not null default 0 check (credited_seconds >= 0),
  interruptions integer not null default 0 check (interruptions >= 0),
  ended_at timestamptz,
  end_reason text check (end_reason in ('completed', 'stopped', 'abandoned', 'replaced', 'voided')),
  prev_mode text,
  prev_mode_expires_at timestamptz,
  last_emit_at timestamptz,
  check (credited_seconds <= planned_seconds),
  check ((ended_at is null) = (state <> 'ended'))
);
create unique index meditation_one_open_session on public.meditation_sessions(user_id) where ended_at is null;
create index meditation_open_by_group on public.meditation_sessions(group_id) where ended_at is null;
create index meditation_sessions_by_user on public.meditation_sessions(user_id, started_at desc);

create table public.meditation_days (
  user_id uuid not null references public.profiles(id) on delete cascade,
  day date not null,
  seconds integer not null default 0 check (seconds between 0 and 14400),
  sessions integer not null default 0 check (sessions >= 0),
  longest_seconds integer not null default 0 check (longest_seconds >= 0),
  primary key (user_id, day)
);
create index meditation_days_by_day on public.meditation_days(day, seconds desc);

-- Being on the board is the default; anyone can hide (they still see themselves).
create table public.meditation_settings (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  on_board boolean not null default true
);

create table public.meditation_honors (
  period text not null check (period in ('week', 'month')),
  period_start date not null,
  rank smallint not null check (rank between 1 and 3),
  user_id uuid not null references public.profiles(id) on delete cascade,
  seconds integer not null check (seconds > 0),
  primary key (period, period_start, rank)
);
create index meditation_honors_by_user on public.meditation_honors(user_id);

alter table public.meditation_sessions enable row level security;
alter table public.meditation_days enable row level security;
alter table public.meditation_settings enable row level security;
alter table public.meditation_honors enable row level security;
revoke all on public.meditation_sessions, public.meditation_days, public.meditation_settings, public.meditation_honors from anon, authenticated;

-- 1. Small rules.
create function private.meditation_day(p_at timestamptz) returns date
language sql immutable set search_path = '' as $$
  select ((p_at at time zone 'Asia/Ho_Chi_Minh') - interval '4 hours')::date
$$;

create function private.meditation_on_board(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.on_board from public.meditation_settings s where s.user_id = p_user), true)
$$;

-- Consecutive days with at least five minutes, ending today or yesterday.
create function private.meditation_streak(p_user uuid) returns integer
language sql stable security definer set search_path = '' as $$
  with days as (
    select d.day from public.meditation_days d
    where d.user_id = p_user and d.seconds >= 300 and d.day <= private.meditation_day(now())
  ), runs as (
    select day, day - (row_number() over (order by day))::integer as run from days
  ), last as (select max(day) as day from days)
  select case when last.day is null or last.day < private.meditation_day(now()) - 1 then 0
    else (select count(*)::integer from runs where run = (select run from runs where runs.day = last.day)) end
  from last
$$;

-- Who hears that someone started, paused or ended a sit: the person, everyone who may see them on the
-- board (when they are on it), and the people of their room's group. At about 45 accounts a message per
-- person is cheap; past a few hundred this becomes one shared topic.
create function private.emit_meditation(p_user uuid, p_group uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  for target in
    select p_user
    union
    select p.id from public.profiles p
    where private.meditation_on_board(p_user) and p.id <> p_user and not private.is_blocked_between(p.id, p_user)
    union
    select m.user_id from public.group_memberships m where p_group is not null and m.group_id = p_group
  loop
    perform private.emit(target, 'meditation', jsonb_build_object('user', p_user));
  end loop;
end $$;

-- Adds counted seconds to the day they were counted on.
create function private.meditation_add(p_user uuid, p_seconds integer, p_session_total integer) returns void
language sql security definer set search_path = '' as $$
  insert into public.meditation_days(user_id, day, seconds, sessions, longest_seconds)
  values (p_user, private.meditation_day(now()), p_seconds, 0, p_session_total)
  on conflict (user_id, day) do update
    set seconds = public.meditation_days.seconds + excluded.seconds,
        longest_seconds = greatest(public.meditation_days.longest_seconds, excluded.longest_seconds)
$$;

-- What a gap since the last beat may add, after every cap. 0 when nothing counts.
create function private.meditation_credit(p_user uuid, p_gap numeric, p_room_left integer) returns integer
language sql stable security definer set search_path = '' as $$
  select greatest(0, least(
    floor(p_gap)::integer,
    p_room_left,
    14400 - coalesce((select d.seconds from public.meditation_days d where d.user_id = p_user and d.day = private.meditation_day(now())), 0)
  ))
$$;

-- Ends a sit: counts nothing more, gives the person back the mode they had before if it is still "meditating".
create function private.meditation_finish(p_session uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.meditation_sessions%rowtype;
begin
  select * into s from public.meditation_sessions where id = p_session and ended_at is null for update;
  if not found then return; end if;
  update public.meditation_sessions
    set state = 'ended', ended_at = now(),
        -- "Completed" is the server's word: a sit that counted its planned length, less one beat.
        end_reason = case when p_reason in ('replaced', 'voided') then p_reason
          when s.credited_seconds >= s.planned_seconds - 45 then 'completed'
          when p_reason = 'completed' then 'stopped' else p_reason end
    where id = p_session;
  if exists (select 1 from public.activity_modes a where a.user_id = s.user_id and a.mode = 'meditating') then
    if s.prev_mode is not null and s.prev_mode_expires_at > now() + interval '1 minute' then
      update public.activity_modes set mode = s.prev_mode, updated_at = now(), expires_at = least(s.prev_mode_expires_at, now() + interval '24 hours')
        where user_id = s.user_id;
    else
      delete from public.activity_modes where user_id = s.user_id;
    end if;
  end if;
  perform private.emit_meditation(s.user_id, s.group_id);
end $$;

-- 2. What the phone calls.
create function public.meditation_start(p_id uuid, p_planned_seconds integer, p_group_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); s public.meditation_sessions%rowtype; previous record;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_id is null or p_planned_seconds is null or p_planned_seconds not between 60 and 7200 then raise exception 'invalid meditation length'; end if;
  if p_group_id is not null and not exists (
    select 1 from public.group_memberships m join public.groups g on g.id = m.group_id
    where m.group_id = p_group_id and m.user_id = me and g.archived_at is null
  ) then raise exception 'group not found'; end if;
  perform pg_advisory_xact_lock(hashtext('meditation:' || me::text));

  select * into s from public.meditation_sessions where id = p_id;
  if found then
    if s.user_id <> me then raise exception 'session not found'; end if;
    return jsonb_build_object('session_id', s.id, 'started_at', s.started_at, 'server_now', now());
  end if;
  if (select count(*) from public.meditation_sessions x where x.user_id = me and x.started_at > now() - interval '1 hour') >= 12 then
    raise exception 'too many meditation sessions';
  end if;

  for previous in select x.id from public.meditation_sessions x where x.user_id = me and x.ended_at is null loop
    perform private.meditation_finish(previous.id, 'replaced');
  end loop;

  insert into public.meditation_sessions(id, user_id, group_id, planned_seconds, prev_mode, prev_mode_expires_at, last_emit_at)
  select p_id, me, p_group_id, p_planned_seconds, a.mode, a.expires_at, now()
  from (select 1) one left join public.activity_modes a on a.user_id = me and a.mode <> 'meditating' and a.expires_at > now()
  returning * into s;

  insert into public.activity_modes(user_id, mode, updated_at, expires_at)
  values (me, 'meditating', now(), now() + make_interval(secs => p_planned_seconds + 300))
  on conflict (user_id) do update set mode = excluded.mode, updated_at = excluded.updated_at, expires_at = excluded.expires_at;

  insert into public.meditation_days(user_id, day, sessions) values (me, private.meditation_day(now()), 1)
  on conflict (user_id, day) do update set sessions = public.meditation_days.sessions + 1;

  perform private.emit_meditation(me, p_group_id);
  return jsonb_build_object('session_id', s.id, 'started_at', s.started_at, 'server_now', now());
end $$;

create function public.meditation_beat(p_session_id uuid, p_state text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); s public.meditation_sessions%rowtype;
  gap numeric; credit integer := 0; next_beat timestamptz := now(); missed integer := 0; changed boolean;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_state is null or p_state not in ('focus', 'paused') then raise exception 'invalid meditation state'; end if;
  select * into s from public.meditation_sessions where id = p_session_id and user_id = me and ended_at is null for update;
  if not found then raise exception 'session not found'; end if;
  gap := extract(epoch from now() - s.last_beat_at);
  changed := s.state <> p_state;

  if not changed and gap < 5 then
    return jsonb_build_object('state', s.state, 'credited_seconds', s.credited_seconds, 'planned_seconds', s.planned_seconds, 'done', false, 'server_now', now());
  end if;

  if s.state = 'focus' then
    if gap <= 45 then
      credit := private.meditation_credit(me, gap, s.planned_seconds - s.credited_seconds);
      -- The fraction of a second that was not counted stays for the next beat.
      next_beat := s.last_beat_at + make_interval(secs => credit);
      if p_state = 'paused' or credit < floor(gap) then next_beat := now(); end if;
    else
      missed := 1;
    end if;
  elsif p_state = 'focus' then
    if extract(epoch from now() - s.paused_at) <= 12 then
      credit := private.meditation_credit(me, extract(epoch from now() - s.paused_at), s.planned_seconds - s.credited_seconds);
    else
      missed := 1;
    end if;
  end if;

  update public.meditation_sessions
    set credited_seconds = credited_seconds + credit,
        interruptions = interruptions + missed,
        last_beat_at = next_beat,
        state = p_state,
        paused_at = case when p_state = 'paused' then coalesce(case when s.state = 'paused' then s.paused_at end, now()) end
    where id = s.id returning * into s;
  if credit > 0 then perform private.meditation_add(me, credit, s.credited_seconds); end if;

  if s.credited_seconds >= s.planned_seconds then
    perform private.meditation_finish(s.id, 'completed');
    return jsonb_build_object('state', 'ended', 'credited_seconds', s.credited_seconds, 'planned_seconds', s.planned_seconds, 'done', true, 'server_now', now());
  end if;
  if changed and (s.last_emit_at is null or s.last_emit_at < now() - interval '15 seconds') then
    update public.meditation_sessions set last_emit_at = now() where id = s.id;
    perform private.emit_meditation(me, s.group_id);
  end if;
  return jsonb_build_object('state', s.state, 'credited_seconds', s.credited_seconds, 'planned_seconds', s.planned_seconds, 'done', false, 'server_now', now());
end $$;

-- Where the person stands today among everyone they may see on the board.
create function private.meditation_rank_today(p_user uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select case when mine.seconds is null then null else 1 + (
    select count(*)::integer from public.meditation_days d
    where d.day = private.meditation_day(now()) and d.seconds > mine.seconds and d.user_id <> p_user
      and private.meditation_on_board(d.user_id) and not private.is_blocked_between(d.user_id, p_user)) end
  from (select d.seconds from public.meditation_days d where d.user_id = p_user and d.day = private.meditation_day(now()) and d.seconds > 0) mine
  right join (select 1) one on true
$$;

create function private.meditation_badges(p_user uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  with totals as (
    select coalesce(sum(d.seconds), 0) as seconds from public.meditation_days d where d.user_id = p_user
  ), streak as (select private.meditation_streak(p_user) as days)
  select array_remove(array[
    case when exists (select 1 from public.meditation_sessions s where s.user_id = p_user and s.end_reason = 'completed') then 'first_sit' end,
    case when streak.days >= 3 then 'streak_3' end,
    case when streak.days >= 7 then 'streak_7' end,
    case when streak.days >= 30 then 'streak_30' end,
    case when totals.seconds >= 36000 then 'hours_10' end,
    case when totals.seconds >= 360000 then 'hours_100' end,
    case when exists (select 1 from public.meditation_honors h where h.user_id = p_user and h.period = 'week' and h.rank = 1) then 'week_champion' end,
    case when exists (select 1 from public.meditation_honors h where h.user_id = p_user and h.period = 'month' and h.rank = 1) then 'month_champion' end
  ], null)
  from totals, streak
$$;

create function public.meditation_end(p_session_id uuid, p_reason text default 'stopped')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); s public.meditation_sessions%rowtype; gap numeric; credit integer := 0;
  badges_before text[]; rank_before integer;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_reason is null or p_reason not in ('stopped', 'completed') then raise exception 'invalid meditation state'; end if;
  select * into s from public.meditation_sessions where id = p_session_id and user_id = me for update;
  if not found then raise exception 'session not found'; end if;
  badges_before := private.meditation_badges(me);
  rank_before := private.meditation_rank_today(me);
  if s.ended_at is null then
    gap := extract(epoch from now() - s.last_beat_at);
    if s.state = 'focus' and gap <= 45 then
      credit := private.meditation_credit(me, gap, s.planned_seconds - s.credited_seconds);
      update public.meditation_sessions set credited_seconds = credited_seconds + credit, last_beat_at = now() where id = s.id;
      if credit > 0 then perform private.meditation_add(me, credit, s.credited_seconds + credit); end if;
    end if;
    perform private.meditation_finish(s.id, p_reason);
    select * into s from public.meditation_sessions where id = p_session_id;
  end if;
  return jsonb_build_object(
    'credited_seconds', s.credited_seconds,
    'planned_seconds', s.planned_seconds,
    'completed', s.end_reason = 'completed',
    'today_seconds', coalesce((select d.seconds from public.meditation_days d where d.user_id = me and d.day = private.meditation_day(now())), 0),
    'streak', private.meditation_streak(me),
    'rank_before', rank_before,
    'rank_after', private.meditation_rank_today(me),
    'new_badges', coalesce((select array_agg(b) from unnest(private.meditation_badges(me)) b where not b = any(badges_before)), '{}'::text[])
  );
end $$;

-- The sit this account has open, to pick it up again after a reload.
create function public.meditation_current() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('session_id', s.id, 'group_id', s.group_id, 'state', s.state, 'planned_seconds', s.planned_seconds,
    'credited_seconds', s.credited_seconds, 'started_at', s.started_at, 'server_now', now())
  from public.meditation_sessions s where s.user_id = (select auth.uid()) and s.ended_at is null
$$;

-- 3. The board: the whole app, friends, or one of my groups; today, this week, this month or all time.
create function public.list_meditation_board(p_period text default 'day', p_scope text default 'all', p_group_id uuid default null)
returns table(rank integer, user_id uuid, display_name text, username text, avatar_url text, seconds integer, streak integer,
  live_state text, live_since timestamptz, live_left integer, is_me boolean, server_now timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); today date := private.meditation_day(now()); since date;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_period not in ('day', 'week', 'month', 'all') or p_scope not in ('all', 'friends', 'group') then raise exception 'invalid board'; end if;
  if p_scope = 'group' and not exists (select 1 from public.group_memberships m where m.group_id = p_group_id and m.user_id = me) then
    raise exception 'group not found';
  end if;
  since := case p_period when 'day' then today when 'week' then date_trunc('week', today)::date
    when 'month' then date_trunc('month', today)::date else date '2000-01-01' end;
  return query
  with people as (
    select p.id, p.display_name, p.username, p.avatar_url from public.profiles p
    where (p.id = me or (private.meditation_on_board(p.id) and not private.is_blocked_between(p.id, me)))
      and (p_scope = 'all' or p.id = me
        or (p_scope = 'friends' and private.are_friends(me, p.id))
        or (p_scope = 'group' and exists (select 1 from public.group_memberships m where m.group_id = p_group_id and m.user_id = p.id)))
  ), totals as (
    select people.*, coalesce((select sum(d.seconds) from public.meditation_days d where d.user_id = people.id and d.day between since and today), 0)::integer as total,
      live.state as open_state, live.last_beat_at as open_since, (live.planned_seconds - live.credited_seconds) as open_left
    from people
    left join public.meditation_sessions live on live.user_id = people.id and live.ended_at is null
  ), ranked as (
    select totals.*, (row_number() over (order by totals.total desc, totals.open_since desc nulls last, totals.id))::integer as position
    from totals where totals.total > 0 or totals.open_state is not null or totals.id = me
  )
  select r.position, r.id, coalesce(nullif(r.display_name, ''), r.username, ''), r.username, r.avatar_url, r.total,
    case when r.total > 0 or r.open_state is not null then private.meditation_streak(r.id) else 0 end,
    r.open_state, r.open_since, r.open_left, r.id = me, now()
  from ranked r where r.position <= 100 or r.id = me
  order by r.position;
end $$;

-- Who sits in a room now: the shared room (people I may see on the board) or one of my groups.
create function public.list_meditation_room(p_group_id uuid default null)
returns table(user_id uuid, display_name text, avatar_url text, state text, started_at timestamptz, live_since timestamptz,
  credited_seconds integer, planned_seconds integer, is_me boolean, server_now timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_group_id is not null and not exists (select 1 from public.group_memberships m where m.group_id = p_group_id and m.user_id = me) then
    raise exception 'group not found';
  end if;
  return query
  select s.user_id, coalesce(nullif(p.display_name, ''), p.username, ''), p.avatar_url, s.state, s.started_at, s.last_beat_at,
    s.credited_seconds, s.planned_seconds, s.user_id = me, now()
  from public.meditation_sessions s join public.profiles p on p.id = s.user_id
  where s.ended_at is null and s.group_id is not distinct from p_group_id
    and (s.user_id = me or (not private.is_blocked_between(s.user_id, me)
      and (p_group_id is not null or private.meditation_on_board(s.user_id) or private.are_friends(me, s.user_id))))
  order by s.started_at;
end $$;

-- The hall of fame: weekly and monthly champions, and the records of everyone on the board.
create function public.get_meditation_hall() returns jsonb
language sql stable security definer set search_path = '' as $$
  with visible as (
    select p.id, coalesce(nullif(p.display_name, ''), p.username, '') as name, p.avatar_url from public.profiles p
    where p.id = (select auth.uid()) or (private.meditation_on_board(p.id) and not private.is_blocked_between(p.id, (select auth.uid())))
  )
  select jsonb_build_object(
    'honors', coalesce((select jsonb_agg(jsonb_build_object('period', h.period, 'period_start', h.period_start, 'rank', h.rank,
        'user_id', h.user_id, 'name', v.name, 'avatar_url', v.avatar_url, 'seconds', h.seconds) order by h.period_start desc, h.period, h.rank)
      from public.meditation_honors h join visible v on v.id = h.user_id where h.period_start > current_date - 400), '[]'::jsonb),
    'records', jsonb_build_object(
      'total', (select jsonb_build_object('user_id', v.id, 'name', v.name, 'avatar_url', v.avatar_url, 'seconds', t.seconds)
        from (select d.user_id, sum(d.seconds)::integer as seconds from public.meditation_days d group by d.user_id) t
        join visible v on v.id = t.user_id where t.seconds > 0 order by t.seconds desc limit 1),
      'day', (select jsonb_build_object('user_id', v.id, 'name', v.name, 'avatar_url', v.avatar_url, 'seconds', d.seconds, 'day', d.day)
        from public.meditation_days d join visible v on v.id = d.user_id where d.seconds > 0 order by d.seconds desc, d.day limit 1),
      'sit', (select jsonb_build_object('user_id', v.id, 'name', v.name, 'avatar_url', v.avatar_url, 'seconds', d.longest_seconds, 'day', d.day)
        from public.meditation_days d join visible v on v.id = d.user_id where d.longest_seconds > 0 order by d.longest_seconds desc, d.day limit 1)
    ),
    'server_now', now())
$$;

create function public.get_meditation_profile() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'today_seconds', coalesce((select d.seconds from public.meditation_days d where d.user_id = me.id and d.day = private.meditation_day(now())), 0),
    'week_seconds', coalesce((select sum(d.seconds) from public.meditation_days d where d.user_id = me.id and d.day >= date_trunc('week', private.meditation_day(now()))::date), 0),
    'total_seconds', coalesce((select sum(d.seconds) from public.meditation_days d where d.user_id = me.id), 0),
    'sessions', coalesce((select sum(d.sessions) from public.meditation_days d where d.user_id = me.id), 0),
    'streak', private.meditation_streak(me.id),
    'rank_today', private.meditation_rank_today(me.id),
    'badges', to_jsonb(private.meditation_badges(me.id)),
    'on_board', private.meditation_on_board(me.id))
  from (select (select auth.uid()) as id) me where me.id is not null
$$;

create function public.set_meditation_on_board(p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  insert into public.meditation_settings(user_id, on_board) values (me, coalesce(p_on, true))
  on conflict (user_id) do update set on_board = excluded.on_board;
  perform private.emit_meditation(me, null);
end $$;

-- The app admin can take back a sit that was clearly not one (the board shows it to everyone).
create function public.void_meditation_session(p_session_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.meditation_sessions%rowtype;
begin
  if not public.is_feedback_recipient() then raise exception 'admin required'; end if;
  select * into s from public.meditation_sessions where id = p_session_id for update;
  if not found then raise exception 'session not found'; end if;
  perform private.meditation_finish(s.id, 'voided');
  update public.meditation_sessions set end_reason = 'voided' where id = s.id;
  update public.meditation_days set seconds = greatest(0, seconds - s.credited_seconds)
    where user_id = s.user_id and day = private.meditation_day(coalesce(s.last_beat_at, s.started_at));
  perform private.emit_meditation(s.user_id, s.group_id);
end $$;

-- 4. Housekeeping: a phone that went quiet, and the crowns at the end of a week or a month.
create function private.meditation_reap() returns void
language plpgsql security definer set search_path = '' as $$
declare s record;
begin
  for s in select x.id from public.meditation_sessions x where x.ended_at is null
    and ((x.state = 'focus' and x.last_beat_at < now() - interval '2 minutes') or (x.state = 'paused' and x.paused_at < now() - interval '15 minutes'))
  loop
    perform private.meditation_finish(s.id, 'abandoned');
  end loop;
end $$;

create function private.meditation_crown() returns void
language plpgsql security definer set search_path = '' as $$
declare today date := private.meditation_day(now()); slot record; winner record;
begin
  for slot in
    select 'week'::text as kind, (date_trunc('week', today) - interval '7 days')::date as first, (date_trunc('week', today) - interval '1 day')::date as last
    union all
    select 'month', (date_trunc('month', today) - interval '1 month')::date, (date_trunc('month', today) - interval '1 day')::date
  loop
    continue when exists (select 1 from public.meditation_honors h where h.period = slot.kind and h.period_start = slot.first);
    for winner in
      select d.user_id, sum(d.seconds)::integer as seconds, (row_number() over (order by sum(d.seconds) desc, d.user_id))::smallint as place
      from public.meditation_days d where d.day between slot.first and slot.last and private.meditation_on_board(d.user_id)
      group by d.user_id having sum(d.seconds) >= 600 order by seconds desc, d.user_id limit 3
    loop
      insert into public.meditation_honors(period, period_start, rank, user_id, seconds) values (slot.kind, slot.first, winner.place, winner.user_id, winner.seconds);
      perform private.notify(winner.user_id, 'meditation', 'Bảng vinh danh thiền',
        case when slot.kind = 'week' then 'Hạng ' || winner.place || ' tuần qua với ' || (winner.seconds / 60) || ' phút thiền'
          else 'Hạng ' || winner.place || ' tháng qua với ' || (winner.seconds / 60) || ' phút thiền' end,
        '/meditate/hall', 'meditation-honor:' || slot.kind || ':' || slot.first::text || ':' || winner.user_id::text);
    end loop;
  end loop;
end $$;

do $$
begin
  perform cron.schedule('meditation-reap', '*/2 * * * *', 'select private.meditation_reap()');
  perform cron.schedule('meditation-crown', '7 * * * *', 'select private.meditation_crown()');
exception when others then
  raise warning 'pg_cron is unavailable; schedule private.meditation_reap() and private.meditation_crown() by hand: %', sqlerrm;
end $$;

revoke all on function private.meditation_day(timestamptz), private.meditation_on_board(uuid), private.meditation_streak(uuid),
  private.emit_meditation(uuid, uuid), private.meditation_add(uuid, integer, integer), private.meditation_credit(uuid, numeric, integer),
  private.meditation_finish(uuid, text), private.meditation_rank_today(uuid), private.meditation_badges(uuid),
  private.meditation_reap(), private.meditation_crown() from public, anon, authenticated;
revoke all on function public.meditation_start(uuid, integer, uuid), public.meditation_beat(uuid, text), public.meditation_end(uuid, text),
  public.meditation_current(), public.list_meditation_board(text, text, uuid), public.list_meditation_room(uuid),
  public.get_meditation_hall(), public.get_meditation_profile(), public.set_meditation_on_board(boolean),
  public.void_meditation_session(uuid) from public, anon;
grant execute on function public.meditation_start(uuid, integer, uuid), public.meditation_beat(uuid, text), public.meditation_end(uuid, text),
  public.meditation_current(), public.list_meditation_board(text, text, uuid), public.list_meditation_room(uuid),
  public.get_meditation_hall(), public.get_meditation_profile(), public.set_meditation_on_board(boolean),
  public.void_meditation_session(uuid) to authenticated;
