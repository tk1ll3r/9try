-- A sit left open on a sleeping or hung machine used to earn nothing for any quiet stretch over 45 s,
-- and the reaper closed a paused sit after 15 minutes. Waking up and pressing continue then failed
-- ("session not found") and the hours on the timer were gone. An open sit now counts up to the length
-- the person chose, including while the page is hidden or the machine is asleep. Stopping still ends it.

create or replace function public.meditation_beat(p_session_id uuid, p_state text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); s public.meditation_sessions%rowtype;
  gap numeric; span numeric; credit integer := 0; next_beat timestamptz := now(); missed integer := 0; changed boolean;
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

create or replace function public.meditation_end(p_session_id uuid, p_reason text default 'stopped')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); s public.meditation_sessions%rowtype; gap numeric := 0; credit integer := 0;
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
    if s.state = 'focus' then gap := extract(epoch from now() - s.last_beat_at);
    elsif s.paused_at is not null then gap := extract(epoch from now() - s.paused_at); end if;
    credit := private.meditation_credit(me, least(greatest(gap, 0), s.planned_seconds), s.planned_seconds - s.credited_seconds);
    if credit > 0 then
      update public.meditation_sessions set credited_seconds = credited_seconds + credit, last_beat_at = now() where id = s.id;
      perform private.meditation_add(me, credit, s.credited_seconds + credit);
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

-- Closes a sit only once the time the person chose has run out, and writes that time first.
create or replace function private.meditation_reap() returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.meditation_sessions%rowtype;
  gap numeric; credit integer;
begin
  for s in
    select x.* from public.meditation_sessions x
    where x.ended_at is null
      and (
        (x.state = 'focus' and x.last_beat_at + make_interval(secs => greatest(x.planned_seconds - x.credited_seconds, 0)) <= now())
        or (x.state = 'paused' and coalesce(x.paused_at, x.last_beat_at) + make_interval(secs => greatest(x.planned_seconds - x.credited_seconds, 0)) <= now())
      )
    for update
  loop
    if s.state = 'focus' then gap := extract(epoch from now() - s.last_beat_at);
    else gap := extract(epoch from now() - coalesce(s.paused_at, s.last_beat_at)); end if;
    credit := private.meditation_credit(s.user_id, least(greatest(gap, 0), s.planned_seconds), s.planned_seconds - s.credited_seconds);
    if credit > 0 then
      update public.meditation_sessions set credited_seconds = credited_seconds + credit, last_beat_at = now() where id = s.id;
      perform private.meditation_add(s.user_id, credit, s.credited_seconds + credit);
    end if;
    perform private.meditation_finish(s.id, 'completed');
  end loop;
end $$;
