-- Chánh điện Tụng kinh, Sơ đồ chỗ ngồi theo chức vụ & Cây Cổ Thụ Điều Ước toàn server.
--
-- 1. Extends meditation_sessions with practice kind ('sit' | 'chant'), sutra, and bead counter (0..10800),
--    keeping full backward compatibility with existing callers and 0113's hung-sit credit rules.
-- 2. Adds list_sanctuary_seats(group_id) combining active practitioners (chanting, sitting, paused) and
--    online users (strictly respecting presence_settings / private.may_see_presence and blocks), tagged
--    with each person's real meditation level and Dharma name.
-- 3. Adds meditation_ring_bell(group_id) for Elders (level >= 7) in an active focus session, with a 20 s
--    per-room cooldown and realtime broadcast ('meditation-bell').
-- 4. Adds the server-wide Ancient Bodhi Wishing Tree (bodhi_wishes + bodhi_wish_blessings): every active
--    wish (including private ones) contributes to the shared tree's growth. Wish tickets are computed on
--    the server from daily rank privileges (1/day from level 3 Phật tử, 2/day from level 7 Đại đức),
--    meditation level milestones (levels 1..9), posting streak milestones (moment_post_days 3/7/14/30/60/100),
--    and meditation streak milestones (3/7/30 days).

-- ── 1. Chanting support on meditation_sessions ──────────────────────────────────────────────────────────────

alter table public.meditation_sessions
  add column kind text not null default 'sit' check (kind in ('sit', 'chant')),
  add column sutra text check (sutra is null or sutra in ('bat_nha', 'niem_phat', 'tu_bi', 'hoi_huong')),
  add column beads integer not null default 0 check (beads between 0 and 10800);

drop function public.meditation_start(uuid, integer, uuid);
create function public.meditation_start(
  p_id uuid,
  p_planned_seconds integer,
  p_group_id uuid default null,
  p_kind text default 'sit',
  p_sutra text default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  s public.meditation_sessions%rowtype;
  previous record;
  v_kind text := coalesce(nullif(p_kind, ''), 'sit');
  v_sutra text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_id is null or p_planned_seconds is null or p_planned_seconds not between 60 and 7200 then
    raise exception 'invalid meditation length';
  end if;
  if v_kind not in ('sit', 'chant') then
    raise exception 'invalid meditation kind';
  end if;
  if v_kind = 'chant' then
    v_sutra := coalesce(nullif(p_sutra, ''), 'bat_nha');
    if v_sutra not in ('bat_nha', 'niem_phat', 'tu_bi', 'hoi_huong') then
      raise exception 'invalid sutra';
    end if;
  else
    v_sutra := null;
  end if;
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

  insert into public.meditation_sessions(id, user_id, group_id, planned_seconds, kind, sutra, prev_mode, prev_mode_expires_at, last_emit_at)
  select p_id, me, p_group_id, p_planned_seconds, v_kind, v_sutra, a.mode, a.expires_at, now()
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

-- Preserves 0113's hung-sit time-keeping while optionally syncing the chanting bead counter.
drop function public.meditation_beat(uuid, text);
create function public.meditation_beat(p_session_id uuid, p_state text, p_beads integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); s public.meditation_sessions%rowtype;
  gap numeric; span numeric; credit integer := 0; next_beat timestamptz := now(); missed integer := 0; changed boolean;
  next_beads integer;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_state is null or p_state not in ('focus', 'paused') then raise exception 'invalid meditation state'; end if;
  select * into s from public.meditation_sessions where id = p_session_id and user_id = me and ended_at is null for update;
  if not found then raise exception 'session not found'; end if;

  next_beads := case when p_beads is null then s.beads else greatest(s.beads, least(10800, greatest(0, p_beads))) end;
  gap := extract(epoch from now() - s.last_beat_at);
  changed := s.state <> p_state;

  if not changed and gap < 5 then
    if next_beads <> s.beads then
      update public.meditation_sessions set beads = next_beads where id = s.id;
    end if;
    return jsonb_build_object('state', s.state, 'credited_seconds', s.credited_seconds, 'planned_seconds', s.planned_seconds, 'done', false, 'server_now', now());
  end if;

  if s.state = 'focus' then
    -- The machine may have slept. The gap still counts, and the plan is the cap.
    span := least(greatest(gap, 0), s.planned_seconds);
    credit := private.meditation_credit(me, span, s.planned_seconds - s.credited_seconds);
    next_beat := s.last_beat_at + make_interval(secs => credit);
    if p_state = 'paused' or credit < floor(gap) then next_beat := now(); end if;
  elsif p_state = 'focus' and s.paused_at is not null then
    -- Continue after a hang: the time the sit was left open counts, up to the plan.
    span := least(greatest(extract(epoch from now() - s.paused_at), 0), s.planned_seconds);
    credit := private.meditation_credit(me, span, s.planned_seconds - s.credited_seconds);
  elsif p_state = 'focus' then
    missed := 1;
  end if;

  update public.meditation_sessions
    set credited_seconds = credited_seconds + credit,
        interruptions = interruptions + missed,
        last_beat_at = next_beat,
        state = p_state,
        beads = next_beads,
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

create or replace function public.meditation_current() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'session_id', s.id,
    'group_id', s.group_id,
    'state', s.state,
    'planned_seconds', s.planned_seconds,
    'credited_seconds', s.credited_seconds,
    'started_at', s.started_at,
    'server_now', now(),
    'kind', s.kind,
    'sutra', s.sutra,
    'beads', s.beads
  )
  from public.meditation_sessions s where s.user_id = (select auth.uid()) and s.ended_at is null
$$;

drop function public.list_meditation_room(uuid);
create function public.list_meditation_room(p_group_id uuid default null)
returns table(
  user_id uuid, display_name text, avatar_url text, state text, started_at timestamptz, live_since timestamptz,
  credited_seconds integer, planned_seconds integer, is_me boolean, server_now timestamptz,
  level smallint, dharma_name text, kind text, sutra text, beads integer
)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_group_id is not null and not exists (select 1 from public.group_memberships m where m.group_id = p_group_id and m.user_id = me) then
    raise exception 'group not found';
  end if;
  return query
  select s.user_id, coalesce(nullif(p.display_name, ''), p.username, ''), p.avatar_url, s.state, s.started_at, s.last_beat_at,
    s.credited_seconds, s.planned_seconds, s.user_id = me, now(),
    private.meditation_level(private.meditation_total(s.user_id)), n.name, s.kind, s.sutra, s.beads
  from public.meditation_sessions s join public.profiles p on p.id = s.user_id
  left join public.meditation_dharma_names n on n.user_id = s.user_id
  where s.ended_at is null and s.group_id is not distinct from p_group_id
    and (s.user_id = me or (not private.is_blocked_between(s.user_id, me)
      and (p_group_id is not null or private.meditation_on_board(s.user_id) or private.are_friends(me, s.user_id))))
  order by s.started_at;
end $$;

-- ── 2. Sanctuary Seating (3-tier temple seating by rank: active practitioners + online users) ───────────────

create function public.list_sanctuary_seats(p_group_id uuid default null)
returns table(
  user_id uuid, display_name text, avatar_url text, level smallint, dharma_name text,
  activity text, sutra text, beads integer, started_at timestamptz, live_since timestamptz,
  credited_seconds integer, planned_seconds integer, is_me boolean, server_now timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_group_id is not null and not exists (select 1 from public.group_memberships m where m.group_id = p_group_id and m.user_id = me) then
    raise exception 'group not found';
  end if;
  return query
  with active_sessions as (
    select
      s.user_id,
      case when s.state = 'paused' then 'paused' when s.kind = 'chant' then 'chant' else 'sit' end as activity,
      s.sutra,
      s.beads,
      s.started_at,
      s.last_beat_at as live_since,
      s.credited_seconds,
      s.planned_seconds
    from public.meditation_sessions s
    where s.ended_at is null and s.group_id is not distinct from p_group_id
      and (s.user_id = me or (not private.is_blocked_between(s.user_id, me)
        and (p_group_id is not null or private.meditation_on_board(s.user_id) or private.are_friends(me, s.user_id))))
  ),
  online_only as (
    select
      x.user_id,
      'online'::text as activity,
      null::text as sutra,
      0::integer as beads,
      null::timestamptz as started_at,
      null::timestamptz as live_since,
      0::integer as credited_seconds,
      0::integer as planned_seconds
    from (
      select distinct ps.user_id
      from public.presence_sessions ps
      where not ps.ended and ps.seen_at > now() - interval '90 seconds'
    ) x
    where not exists (select 1 from active_sessions a where a.user_id = x.user_id)
      and (x.user_id = me or (not private.is_blocked_between(x.user_id, me) and private.may_see_presence(x.user_id, me)))
      and (p_group_id is null or exists (select 1 from public.group_memberships m where m.group_id = p_group_id and m.user_id = x.user_id))
  ),
  combined as (
    select * from active_sessions
    union all
    select * from online_only
  )
  select
    c.user_id,
    coalesce(nullif(p.display_name, ''), p.username, ''),
    p.avatar_url,
    private.meditation_level(private.meditation_total(c.user_id)) as lvl,
    n.name,
    c.activity,
    c.sutra,
    c.beads,
    c.started_at,
    c.live_since,
    c.credited_seconds,
    c.planned_seconds,
    c.user_id = me,
    now()
  from combined c
  join public.profiles p on p.id = c.user_id
  left join public.meditation_dharma_names n on n.user_id = c.user_id
  order by
    lvl desc,
    case c.activity when 'chant' then 0 when 'sit' then 1 when 'paused' then 2 else 3 end,
    c.started_at asc nulls last,
    c.user_id asc;
end $$;

-- ── 3. Elder Sanctuary Bell (Level 7+ Đại đức and above) ────────────────────────────────────────────────────

create table public.meditation_bell_cooldowns (
  room_key text primary key,
  last_rung_at timestamptz not null default now(),
  rung_by uuid not null references public.profiles(id) on delete cascade
);
alter table public.meditation_bell_cooldowns enable row level security;
revoke all on public.meditation_bell_cooldowns from public, anon, authenticated;

create function public.meditation_ring_bell(p_group_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  my_level smallint;
  v_room_key text := coalesce(p_group_id::text, 'shared');
  last_at timestamptz;
  caller_name text;
  target uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_group_id is not null and not exists (select 1 from public.group_memberships m where m.group_id = p_group_id and m.user_id = me) then
    raise exception 'group not found';
  end if;
  my_level := private.meditation_level(private.meditation_total(me));
  if my_level < 7 then raise exception 'elder rank required'; end if;

  if not exists (
    select 1 from public.meditation_sessions s
    where s.user_id = me and s.ended_at is null and s.state = 'focus' and s.group_id is not distinct from p_group_id
  ) then
    raise exception 'active session required';
  end if;

  perform pg_advisory_xact_lock(hashtext('meditation_bell:' || v_room_key));
  select c.last_rung_at into last_at from public.meditation_bell_cooldowns c where c.room_key = v_room_key;
  if last_at is not null and last_at > now() - interval '20 seconds' then
    raise exception 'bell cooldown';
  end if;

  insert into public.meditation_bell_cooldowns(room_key, last_rung_at, rung_by)
  values (v_room_key, now(), me)
  on conflict (room_key) do update set last_rung_at = now(), rung_by = me;

  select coalesce(n.name, nullif(p.display_name, ''), p.username, '') into caller_name
  from public.profiles p left join public.meditation_dharma_names n on n.user_id = p.id
  where p.id = me;

  for target in
    select distinct s.user_id
    from public.meditation_sessions s
    where s.ended_at is null and s.group_id is not distinct from p_group_id
      and (s.user_id = me or not private.is_blocked_between(s.user_id, me))
  loop
    perform private.emit(target, 'meditation-bell', jsonb_build_object(
      'by_user', me,
      'by_name', caller_name,
      'by_level', my_level,
      'group_id', p_group_id
    ));
  end loop;

  return jsonb_build_object('rung_at', now(), 'by_name', caller_name, 'by_level', my_level);
end $$;

-- ── 4. Server-Wide Ancient Bodhi Wishing Tree ───────────────────────────────────────────────────────────────

create table public.bodhi_wishes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(trim(body)) between 2 and 160),
  visibility text not null default 'public' check (visibility in ('public', 'anonymous', 'private')),
  ribbon text not null default 'red' check (ribbon in ('red', 'jade', 'rose', 'saffron', 'gold')),
  author_level smallint not null check (author_level between 0 and 9),
  author_dharma_name text,
  grant_source text not null check (grant_source in ('daily_monk', 'level_up', 'moment_streak', 'meditation_streak')),
  grant_key text not null,
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  unique (user_id, grant_source, grant_key)
);
create index bodhi_wishes_active_idx on public.bodhi_wishes (created_at desc) where removed_at is null;
create index bodhi_wishes_user_idx on public.bodhi_wishes (user_id, created_at desc);

create table public.bodhi_wish_blessings (
  wish_id uuid not null references public.bodhi_wishes(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (wish_id, user_id)
);
create index bodhi_wish_blessings_wish_idx on public.bodhi_wish_blessings (wish_id);

alter table public.bodhi_wishes enable row level security;
alter table public.bodhi_wish_blessings enable row level security;
revoke all on public.bodhi_wishes, public.bodhi_wish_blessings from public, anon, authenticated;

-- Longest historical consecutive posting streak (from moment_post_days), so milestone tickets stay earned.
create function private.moment_longest_streak(p_owner_id uuid) returns integer
language sql stable security definer set search_path = '' as $$
  with days as (
    select d.post_day as day,
      d.post_day - (row_number() over (order by d.post_day))::integer as grp
    from public.moment_post_days d
    where d.owner_id = p_owner_id
  ),
  runs as (
    select count(*)::integer as len from days group by grp
  )
  select coalesce(max(len), 0)::integer from runs
$$;

-- Longest historical consecutive meditation streak (>= 5 minutes per day).
create function private.meditation_longest_streak(p_user uuid) returns integer
language sql stable security definer set search_path = '' as $$
  with days as (
    select d.day,
      d.day - (row_number() over (order by d.day))::integer as grp
    from public.meditation_days d
    where d.user_id = p_user and d.seconds >= 300
  ),
  runs as (
    select count(*)::integer as len from days group by grp
  )
  select coalesce(max(len), 0)::integer from runs
$$;

-- All unused wish tickets for a user, ordered by spend priority (daily privilege first, then milestones).
create function private.bodhi_available_tickets(p_user uuid)
returns table(grant_source text, grant_key text, priority integer)
language sql stable security definer set search_path = '' as $$
  with stats as (
    select
      private.meditation_day(now()) as today,
      private.meditation_level(private.meditation_total(p_user)) as lvl,
      private.moment_longest_streak(p_user) as m_streak,
      private.meditation_longest_streak(p_user) as s_streak
  ),
  candidates as (
    -- Daily rank privilege: 1/day from Phật tử (level 3+), 2/day from Đại đức (level 7+).
    select 'daily_monk'::text as grant_source, 'day:' || stats.today::text || ':1' as grant_key, 1 as priority
    from stats where stats.lvl >= 3
    union all
    select 'daily_monk'::text, 'day:' || stats.today::text || ':2', 1
    from stats where stats.lvl >= 7
    union all
    -- Meditation level-up milestones (levels 1..current level).
    select 'level_up'::text, 'level:' || g::text, 2
    from stats, generate_series(1, stats.lvl) g where stats.lvl >= 1
    union all
    -- Posting streak milestones (moment_post_days).
    select 'moment_streak'::text, 'mstreak:' || m::text, 3
    from stats, unnest(array[3, 7, 14, 30, 60, 100]) m where stats.m_streak >= m
    union all
    -- Meditation streak milestones.
    select 'meditation_streak'::text, 'sstreak:' || s::text, 4
    from stats, unnest(array[3, 7, 30]) s where stats.s_streak >= s
  )
  select c.grant_source, c.grant_key, c.priority
  from candidates c
  where not exists (
    select 1 from public.bodhi_wishes w
    where w.user_id = p_user and w.grant_source = c.grant_source and w.grant_key = c.grant_key
  )
  order by c.priority asc, c.grant_key asc
$$;

-- Broadcasts an anonymous tree update so connected clients refresh the shared tree without leaking author identity.
create function private.emit_bodhi_tree() returns void
language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  for target in select p.id from public.profiles p loop
    perform private.emit(target, 'meditation', '{}'::jsonb);
  end loop;
end $$;

create function public.get_bodhi_tree(p_limit integer default 60) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  lim integer := least(greatest(coalesce(p_limit, 60), 1), 200);
  my_level smallint;
  today date := private.meditation_day(now());
begin
  if me is null then raise exception 'not authenticated'; end if;
  my_level := private.meditation_level(private.meditation_total(me));

  return jsonb_build_object(
    'total_wishes', (select count(*)::integer from public.bodhi_wishes w where w.removed_at is null),
    'total_blessings', (
      select count(*)::integer
      from public.bodhi_wish_blessings b
      join public.bodhi_wishes w on w.id = b.wish_id
      where w.removed_at is null
    ),
    'contributors', (select count(distinct w.user_id)::integer from public.bodhi_wishes w where w.removed_at is null),
    'my_quota', jsonb_build_object(
      'level', my_level,
      'daily_limit', case when my_level >= 7 then 2 when my_level >= 3 then 1 else 0 end,
      'daily_used', (
        select count(*)::integer from public.bodhi_wishes w
        where w.user_id = me and w.grant_source = 'daily_monk' and w.grant_key like ('day:' || today::text || ':%')
      ),
      'moment_longest_streak', private.moment_longest_streak(me),
      'meditation_longest_streak', private.meditation_longest_streak(me),
      'available_count', (select count(*)::integer from private.bodhi_available_tickets(me)),
      'tickets', coalesce((
        select jsonb_agg(jsonb_build_object('source', t.grant_source, 'key', t.grant_key) order by t.priority asc, t.grant_key asc)
        from private.bodhi_available_tickets(me) t
      ), '[]'::jsonb),
      'allowed_ribbons', case
        when my_level >= 7 then to_jsonb(array['red', 'jade', 'rose', 'saffron', 'gold'])
        when my_level >= 5 then to_jsonb(array['red', 'jade', 'rose', 'saffron'])
        else to_jsonb(array['red', 'jade', 'rose'])
      end
    ),
    'wishes', coalesce((
      select jsonb_agg(item order by item->>'created_at' desc)
      from (
        select jsonb_build_object(
          'id', w.id,
          'user_id', case when w.visibility = 'anonymous' and w.user_id <> me then null else w.user_id end,
          'display_name', case when w.visibility = 'anonymous' and w.user_id <> me then null else coalesce(nullif(p.display_name, ''), p.username, '') end,
          'avatar_url', case when w.visibility = 'anonymous' and w.user_id <> me then null else p.avatar_url end,
          'author_dharma_name', case when w.visibility = 'anonymous' and w.user_id <> me then null else w.author_dharma_name end,
          'author_level', w.author_level,
          'body', w.body,
          'visibility', w.visibility,
          'ribbon', w.ribbon,
          'grant_source', w.grant_source,
          'grant_key', w.grant_key,
          'created_at', w.created_at,
          'is_me', w.user_id = me,
          'blessings', (select count(*)::integer from public.bodhi_wish_blessings b where b.wish_id = w.id),
          'blessed_by_me', exists(select 1 from public.bodhi_wish_blessings b where b.wish_id = w.id and b.user_id = me)
        ) as item
        from public.bodhi_wishes w
        join public.profiles p on p.id = w.user_id
        where w.removed_at is null
          and (w.visibility in ('public', 'anonymous') or w.user_id = me)
          and (w.user_id = me or not private.is_blocked_between(w.user_id, me))
        order by w.created_at desc
        limit lim
      ) recent
    ), '[]'::jsonb),
    'server_now', now()
  );
end $$;

create function public.hang_bodhi_wish(
  p_body text,
  p_visibility text default 'public',
  p_ribbon text default 'red'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  clean_body text := trim(regexp_replace(coalesce(p_body, ''), '\s+', ' ', 'g'));
  v_vis text := coalesce(nullif(p_visibility, ''), 'public');
  v_ribbon text := coalesce(nullif(p_ribbon, ''), 'red');
  my_level smallint;
  my_dharma text;
  ticket record;
  inserted public.bodhi_wishes%rowtype;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if char_length(clean_body) < 2 or char_length(clean_body) > 160 then
    raise exception 'invalid wish length';
  end if;
  if v_vis not in ('public', 'anonymous', 'private') then
    raise exception 'invalid wish visibility';
  end if;
  if v_ribbon not in ('red', 'jade', 'rose', 'saffron', 'gold') then
    raise exception 'invalid wish ribbon';
  end if;

  perform pg_advisory_xact_lock(hashtext('bodhi_wish:' || me::text));
  my_level := private.meditation_level(private.meditation_total(me));

  if v_ribbon = 'saffron' and my_level < 5 then
    raise exception 'ribbon rank required';
  end if;
  if v_ribbon = 'gold' and my_level < 7 then
    raise exception 'ribbon rank required';
  end if;

  select t.grant_source, t.grant_key into ticket from private.bodhi_available_tickets(me) t limit 1;
  if not found then
    raise exception 'no wish tickets';
  end if;

  select n.name into my_dharma from public.meditation_dharma_names n where n.user_id = me;

  insert into public.bodhi_wishes(user_id, body, visibility, ribbon, author_level, author_dharma_name, grant_source, grant_key)
  values (me, clean_body, v_vis, v_ribbon, my_level, my_dharma, ticket.grant_source, ticket.grant_key)
  returning * into inserted;

  perform private.emit_bodhi_tree();

  return jsonb_build_object(
    'id', inserted.id,
    'grant_source', inserted.grant_source,
    'grant_key', inserted.grant_key,
    'ribbon', inserted.ribbon,
    'visibility', inserted.visibility,
    'created_at', inserted.created_at
  );
end $$;

create function public.toggle_bodhi_blessing(p_wish_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  w public.bodhi_wishes%rowtype;
  blessed boolean;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into w from public.bodhi_wishes where id = p_wish_id and removed_at is null;
  if not found then raise exception 'wish not found'; end if;
  if w.user_id <> me and (w.visibility = 'private' or private.is_blocked_between(w.user_id, me)) then
    raise exception 'wish not found';
  end if;

  if exists (select 1 from public.bodhi_wish_blessings b where b.wish_id = p_wish_id and b.user_id = me) then
    delete from public.bodhi_wish_blessings where wish_id = p_wish_id and user_id = me;
    blessed := false;
  else
    insert into public.bodhi_wish_blessings(wish_id, user_id) values (p_wish_id, me) on conflict do nothing;
    blessed := true;
  end if;

  return jsonb_build_object(
    'wish_id', p_wish_id,
    'blessed', blessed,
    'blessings', (select count(*)::integer from public.bodhi_wish_blessings b where b.wish_id = p_wish_id)
  );
end $$;

create function public.remove_bodhi_wish(p_wish_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  update public.bodhi_wishes set removed_at = now()
  where id = p_wish_id and user_id = me and removed_at is null;
  if not found then raise exception 'wish not found'; end if;
  perform private.emit_bodhi_tree();
end $$;

-- ── 5. Strict privilege grants (security_hardening invariant) ───────────────────────────────────────────────

revoke all on function
  private.moment_longest_streak(uuid),
  private.meditation_longest_streak(uuid),
  private.bodhi_available_tickets(uuid),
  private.emit_bodhi_tree()
from public, anon, authenticated;

revoke all on function
  public.meditation_start(uuid, integer, uuid, text, text),
  public.meditation_beat(uuid, text, integer),
  public.meditation_current(),
  public.list_meditation_room(uuid),
  public.list_sanctuary_seats(uuid),
  public.meditation_ring_bell(uuid),
  public.get_bodhi_tree(integer),
  public.hang_bodhi_wish(text, text, text),
  public.toggle_bodhi_blessing(uuid),
  public.remove_bodhi_wish(uuid)
from public, anon;

grant execute on function
  public.meditation_start(uuid, integer, uuid, text, text),
  public.meditation_beat(uuid, text, integer),
  public.meditation_current(),
  public.list_meditation_room(uuid),
  public.list_sanctuary_seats(uuid),
  public.meditation_ring_bell(uuid),
  public.get_bodhi_tree(integer),
  public.hang_bodhi_wish(text, text, text),
  public.toggle_bodhi_blessing(uuid),
  public.remove_bodhi_wish(uuid)
to authenticated;
