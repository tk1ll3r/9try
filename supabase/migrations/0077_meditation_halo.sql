-- 0077: the room's halo and the path of practice. From the total time counted: Phật tử (quy y) at 1 hour,
-- Sa di at 10 hours with a Dharma name "Thích …" chosen once from the app's suggestions, Đại đức at 100 hours.
-- Rooms, the board and the hall carry each person's level and name; the end of a sit says when a level is reached.

-- 1. A Dharma name, chosen once, unique in the app.
create table public.meditation_dharma_names (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  name text not null unique check (char_length(name) between 8 and 40),
  taken_at timestamptz not null default now()
);
alter table public.meditation_dharma_names enable row level security;
revoke all on public.meditation_dharma_names from anon, authenticated;

-- 2. Levels from the total counted time.
create function private.meditation_total(p_user uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(d.seconds), 0)::integer from public.meditation_days d where d.user_id = p_user
$$;

create function private.meditation_level(p_seconds integer) returns smallint
language sql immutable set search_path = '' as $$
  select (case when p_seconds >= 360000 then 3 when p_seconds >= 36000 then 2 when p_seconds >= 3600 then 1 else 0 end)::smallint
$$;

-- 3. The syllables a name is made of, and the names of well-known monks that the app never gives.
create function private.dharma_firsts() returns text[]
language sql immutable set search_path = '' as $$
  select array['Tâm', 'Minh', 'Thiện', 'Tuệ', 'Pháp', 'Hạnh', 'Đức', 'Trí', 'Từ', 'Chân', 'Nhật', 'Thanh', 'Huệ', 'Giác', 'Diệu',
    'Tịnh', 'Viên', 'Bảo', 'Phước', 'Quảng', 'Nguyên', 'Đạo', 'Hải', 'Như']
$$;

create function private.dharma_seconds() returns text[]
language sql immutable set search_path = '' as $$
  select array['An', 'Hòa', 'Nghiêm', 'Quang', 'Liên', 'Định', 'Thông', 'Hải', 'Không', 'Đạo', 'Nhẫn', 'Hiền', 'Lạc', 'Chiếu',
    'Như', 'Duyên', 'Huy', 'Tâm', 'Tịnh', 'Minh', 'Thiện', 'Trí', 'Hạnh', 'Phúc']
$$;

create function private.dharma_blocked() returns text[]
language sql immutable set search_path = '' as $$
  select array['Nhất Hạnh', 'Quảng Đức', 'Thanh Từ', 'Minh Tuệ', 'Trí Quang', 'Huyền Quang', 'Trí Tịnh', 'Thiện Hoa', 'Chân Quang',
    'Pháp Hòa', 'Nhật Từ', 'Minh Châu', 'Thiện Siêu', 'Tịnh Khiết', 'Đôn Hậu', 'Giác Nhiên', 'Trí Thủ', 'Minh Tâm', 'Thiện Tâm',
    'Bảo Nghiêm', 'Thông Lạc', 'Thiện Nhơn', 'Huệ Đăng', 'Giác Toàn', 'Tuệ Sỹ', 'Thiện Thuận', 'Trí Siêu', 'Tâm Châu', 'Thanh Quyết',
    'Minh Thông', 'Phước Tiến', 'Thiện Duyên', 'Nhật Quang', 'Tâm Hòa']
$$;

-- 4. Three free names for a person who reached Sa di and has none yet; asking again gives three others.
create function public.suggest_dharma_names() returns text[]
language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  if exists (select 1 from public.meditation_dharma_names n where n.user_id = me) then raise exception 'already named'; end if;
  if private.meditation_level(private.meditation_total(me)) < 2 then raise exception 'not eligible'; end if;
  return array(
    select 'Thích ' || head.syllable || ' ' || tail.syllable
    from unnest(private.dharma_firsts()) as head(syllable) cross join unnest(private.dharma_seconds()) as tail(syllable)
    where head.syllable <> tail.syllable
      and not (head.syllable || ' ' || tail.syllable) = any(private.dharma_blocked())
      and not exists (select 1 from public.meditation_dharma_names n where n.name = 'Thích ' || head.syllable || ' ' || tail.syllable)
    order by random() limit 3);
end $$;

-- 5. The chosen name, once and for good. It must be made of the app's syllables, so nothing else can be typed in.
create function public.take_dharma_name(p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); cleaned text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'); parts text[];
begin
  if me is null then raise exception 'not authenticated'; end if;
  if exists (select 1 from public.meditation_dharma_names n where n.user_id = me) then raise exception 'already named'; end if;
  if private.meditation_level(private.meditation_total(me)) < 2 then raise exception 'not eligible'; end if;
  parts := regexp_match(cleaned, '^Thích (\S+) (\S+)$');
  if parts is null or not parts[1] = any(private.dharma_firsts()) or not parts[2] = any(private.dharma_seconds())
    or parts[1] = parts[2] or (parts[1] || ' ' || parts[2]) = any(private.dharma_blocked()) then
    raise exception 'invalid dharma name';
  end if;
  begin
    insert into public.meditation_dharma_names(user_id, name) values (me, cleaned);
  exception when unique_violation then
    if exists (select 1 from public.meditation_dharma_names n where n.user_id = me) then raise exception 'already named'; end if;
    raise exception 'name taken';
  end;
  perform private.emit_meditation(me, null);
  return cleaned;
end $$;

-- 6. Rooms and the board carry the level and the name. The columns change, so the functions are made again.
drop function public.list_meditation_room(uuid);
create function public.list_meditation_room(p_group_id uuid default null)
returns table(user_id uuid, display_name text, avatar_url text, state text, started_at timestamptz, live_since timestamptz,
  credited_seconds integer, planned_seconds integer, is_me boolean, server_now timestamptz, level smallint, dharma_name text)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_group_id is not null and not exists (select 1 from public.group_memberships m where m.group_id = p_group_id and m.user_id = me) then
    raise exception 'group not found';
  end if;
  return query
  select s.user_id, coalesce(nullif(p.display_name, ''), p.username, ''), p.avatar_url, s.state, s.started_at, s.last_beat_at,
    s.credited_seconds, s.planned_seconds, s.user_id = me, now(), private.meditation_level(private.meditation_total(s.user_id)), n.name
  from public.meditation_sessions s join public.profiles p on p.id = s.user_id
  left join public.meditation_dharma_names n on n.user_id = s.user_id
  where s.ended_at is null and s.group_id is not distinct from p_group_id
    and (s.user_id = me or (not private.is_blocked_between(s.user_id, me)
      and (p_group_id is not null or private.meditation_on_board(s.user_id) or private.are_friends(me, s.user_id))))
  order by s.started_at;
end $$;

drop function public.list_meditation_board(text, text, uuid);
create function public.list_meditation_board(p_period text default 'day', p_scope text default 'all', p_group_id uuid default null)
returns table(rank integer, user_id uuid, display_name text, username text, avatar_url text, seconds integer, streak integer,
  live_state text, live_since timestamptz, live_left integer, is_me boolean, server_now timestamptz, level smallint, dharma_name text)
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
    r.open_state, r.open_since, r.open_left, r.id = me, now(),
    private.meditation_level(private.meditation_total(r.id)), (select n.name from public.meditation_dharma_names n where n.user_id = r.id)
  from ranked r where r.position <= 100 or r.id = me
  order by r.position;
end $$;

-- 7. My level, my name, and how far the next level is.
create or replace function public.get_meditation_profile() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'today_seconds', coalesce((select d.seconds from public.meditation_days d where d.user_id = me.id and d.day = private.meditation_day(now())), 0),
    'week_seconds', coalesce((select sum(d.seconds) from public.meditation_days d where d.user_id = me.id and d.day >= date_trunc('week', private.meditation_day(now()))::date), 0),
    'total_seconds', me.total,
    'sessions', coalesce((select sum(d.sessions) from public.meditation_days d where d.user_id = me.id), 0),
    'streak', private.meditation_streak(me.id),
    'rank_today', private.meditation_rank_today(me.id),
    'badges', to_jsonb(private.meditation_badges(me.id)),
    'on_board', private.meditation_on_board(me.id),
    'level', private.meditation_level(me.total),
    'dharma_name', (select n.name from public.meditation_dharma_names n where n.user_id = me.id),
    'next_level_seconds', case when me.total >= 360000 then null when me.total >= 36000 then 360000 - me.total
      when me.total >= 3600 then 36000 - me.total else 3600 - me.total end)
  from (select (select auth.uid()) as id, private.meditation_total((select auth.uid())) as total) me where me.id is not null
$$;

-- 8. The hall adds the sangha: everyone who took a Dharma name, highest level first.
create or replace function public.get_meditation_hall() returns jsonb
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
    'sangha', coalesce((select jsonb_agg(jsonb_build_object('user_id', v.id, 'name', v.name, 'avatar_url', v.avatar_url, 'dharma_name', s.name,
        'level', s.level, 'seconds', s.total) order by s.level desc, s.total desc, s.taken_at)
      from (select n.user_id, n.name, n.taken_at, private.meditation_total(n.user_id) as total,
          private.meditation_level(private.meditation_total(n.user_id)) as level from public.meditation_dharma_names n) s
      join visible v on v.id = s.user_id), '[]'::jsonb),
    'server_now', now())
$$;

-- 9. The end of a sit also says whether it reached a level, and whether a name is waiting to be chosen.
create or replace function public.meditation_end(p_session_id uuid, p_reason text default 'stopped')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); s public.meditation_sessions%rowtype; gap numeric; credit integer := 0;
  badges_before text[]; rank_before integer; level_before smallint; level_after smallint;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_reason is null or p_reason not in ('stopped', 'completed') then raise exception 'invalid meditation state'; end if;
  select * into s from public.meditation_sessions where id = p_session_id and user_id = me for update;
  if not found then raise exception 'session not found'; end if;
  badges_before := private.meditation_badges(me);
  rank_before := private.meditation_rank_today(me);
  level_before := private.meditation_level(private.meditation_total(me));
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
  level_after := private.meditation_level(private.meditation_total(me));
  return jsonb_build_object(
    'credited_seconds', s.credited_seconds,
    'planned_seconds', s.planned_seconds,
    'completed', s.end_reason = 'completed',
    'today_seconds', coalesce((select d.seconds from public.meditation_days d where d.user_id = me and d.day = private.meditation_day(now())), 0),
    'streak', private.meditation_streak(me),
    'rank_before', rank_before,
    'rank_after', private.meditation_rank_today(me),
    'new_badges', coalesce((select array_agg(b) from unnest(private.meditation_badges(me)) b where not b = any(badges_before)), '{}'::text[]),
    'level_before', level_before,
    'level_after', level_after,
    'needs_name', level_after >= 2 and not exists (select 1 from public.meditation_dharma_names n where n.user_id = me)
  );
end $$;

revoke all on function private.meditation_total(uuid), private.meditation_level(integer), private.dharma_firsts(), private.dharma_seconds(),
  private.dharma_blocked() from public, anon, authenticated;
revoke all on function public.suggest_dharma_names(), public.take_dharma_name(text), public.list_meditation_room(uuid),
  public.list_meditation_board(text, text, uuid) from public, anon;
grant execute on function public.suggest_dharma_names(), public.take_dharma_name(text), public.list_meditation_room(uuid),
  public.list_meditation_board(text, text, uuid) to authenticated;
