-- The path of practice, longer and with closer steps (owner, 2026-11-19): a Dharma name at 2 hours instead
-- of 10, more milestones near the start, and more of the path (Quy y Tam bảo, Ngũ giới, Tỳ kheo, Thượng tọa,
-- Hòa thượng). The same steps are in src/modules/meditation/domain/Meditation.ts (`levels`).
--
--   level  from      title         rite
--   1      15 min    Sơ tâm        Phát tâm
--   2      1 h       Thiện tín     Tìm về Tam bảo
--   3      2 h       Phật tử       Quy y Tam bảo — and a Dharma name "Thích …"
--   4      5 h       Cư sĩ         Thọ Ngũ giới
--   5      10 h      Sa di         Xuất gia
--   6      20 h      Tỳ kheo       Thọ Cụ túc giới
--   7      50 h      Đại đức       Lên Đại đức
--   8      100 h     Thượng tọa    Tấn phong Thượng tọa
--   9      200 h     Hòa thượng    Tấn phong Hòa thượng
--
-- Levels are computed from the total time, so everyone moves to the new ladder at once. Sa di stays at 10 h;
-- Phật tử moves from 1 h to 2 h (it now comes with the name), Đại đức from 100 h to 50 h. A name already taken
-- stays. The 10 h and 100 h badges stay as they were.

-- Where each level starts, in seconds; index 1 is level 0.
create function private.meditation_steps() returns integer[]
language sql immutable set search_path = '' as $$
  select array[0, 900, 3600, 7200, 18000, 36000, 72000, 180000, 360000, 720000]
$$;

-- The level from which a person chooses a Dharma name.
create function private.dharma_name_level() returns smallint
language sql immutable set search_path = '' as $$ select 3::smallint $$;

create or replace function private.meditation_level(p_seconds integer) returns smallint
language sql immutable set search_path = '' as $$
  select (greatest((select count(*) from unnest(private.meditation_steps()) x where x <= coalesce(p_seconds, 0)), 1) - 1)::smallint
$$;

create or replace function public.suggest_dharma_names() returns text[]
language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  if exists (select 1 from public.meditation_dharma_names n where n.user_id = me) then raise exception 'already named'; end if;
  if private.meditation_level(private.meditation_total(me)) < private.dharma_name_level() then raise exception 'not eligible'; end if;
  return array(
    select 'Thích ' || head.syllable || ' ' || tail.syllable
    from unnest(private.dharma_firsts()) as head(syllable) cross join unnest(private.dharma_seconds()) as tail(syllable)
    where head.syllable <> tail.syllable
      and not (head.syllable || ' ' || tail.syllable) = any(private.dharma_blocked())
      and not exists (select 1 from public.meditation_dharma_names n where n.name = 'Thích ' || head.syllable || ' ' || tail.syllable)
    order by random() limit 3);
end $$;

create or replace function public.take_dharma_name(p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); cleaned text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'); parts text[];
begin
  if me is null then raise exception 'not authenticated'; end if;
  if exists (select 1 from public.meditation_dharma_names n where n.user_id = me) then raise exception 'already named'; end if;
  if private.meditation_level(private.meditation_total(me)) < private.dharma_name_level() then raise exception 'not eligible'; end if;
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
    'next_level_seconds', (select min(x) from unnest(private.meditation_steps()) x where x > me.total) - me.total)
  from (select (select auth.uid()) as id, private.meditation_total((select auth.uid())) as total) me where me.id is not null
$$;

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
    'needs_name', level_after >= private.dharma_name_level() and not exists (select 1 from public.meditation_dharma_names n where n.user_id = me)
  );
end $$;

revoke all on function private.meditation_steps(), private.dharma_name_level() from public, anon, authenticated;
