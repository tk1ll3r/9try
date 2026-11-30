-- Focus sessions in the hall, and "Tuần qua của bạn" (plan "Giai đoạn 3").
--   1. A third practice besides sitting and chanting: focus ('study', 25 or 50 minutes, phone down, the app in
--      front). Its minutes count like meditation (the owner's choice), and friends see "Học bài" as the mode.
--   2. The week of the person: photos, days with a photo, the streak, minutes of practice, messages, reactions
--      received; and on Sunday at 19:00 their own time, one line in the inbox to look at it.

-- 1. ─────────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.meditation_sessions drop constraint if exists meditation_sessions_kind_check;
alter table public.meditation_sessions add constraint meditation_sessions_kind_check check (kind in ('sit', 'chant', 'study'));

create or replace function public.meditation_start(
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
  if v_kind not in ('sit', 'chant', 'study') then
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
  values (me, case when v_kind = 'study' then 'studying' else 'meditating' end, now(), now() + make_interval(secs => p_planned_seconds + 300))
  on conflict (user_id) do update set mode = excluded.mode, updated_at = excluded.updated_at, expires_at = excluded.expires_at;

  insert into public.meditation_days(user_id, day, sessions) values (me, private.meditation_day(now()), 1)
  on conflict (user_id, day) do update set sessions = public.meditation_days.sessions + 1;

  perform private.emit_meditation(me, p_group_id);
  return jsonb_build_object('session_id', s.id, 'started_at', s.started_at, 'server_now', now());
end $$;

-- 2. ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function public.my_week_recap() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); zone text; today date; since timestamptz;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select private.safe_time_zone(coalesce(p.timezone, 'Asia/Ho_Chi_Minh')) into zone from public.profiles p where p.id = me;
  today := (now() at time zone zone)::date;
  since := (today - 6)::timestamp at time zone zone;
  return jsonb_build_object(
    'from', today - 6, 'to', today,
    'moments', (select count(*) from public.moments m where m.owner_id = me and m.created_at >= since),
    'moment_days', (select count(distinct (m.created_at at time zone zone)::date) from public.moments m where m.owner_id = me and m.created_at >= since),
    'streak', private.moment_streak_days(me),
    'practice_seconds', (select coalesce(sum(d.seconds), 0) from public.meditation_days d where d.user_id = me and d.day >= today - 6),
    'messages', (select count(*) from public.messages m where m.sender_id = me and m.created_at >= since and m.deleted_at is null),
    'posts', (select count(*) from public.feed_posts f where f.author_id = me and f.created_at >= since),
    'reactions', (select count(*) from public.moment_reactions r join public.moments m on m.id = r.moment_id where m.owner_id = me and r.created_at >= since)
      + (select count(*) from public.feed_reactions r join public.feed_posts f on f.id = r.post_id where f.author_id = me and r.created_at >= since)
  );
end $$;
revoke all on function public.my_week_recap() from public, anon, authenticated;
grant execute on function public.my_week_recap() to authenticated;

-- Every hour: whoever was around in the last 14 days and whose own clock says Sunday 19:00–19:59 is told once that week.
create function private.send_weekly_recaps() returns void
language plpgsql security definer set search_path = '' as $$
declare person record;
begin
  for person in
    select p.id, (now() at time zone private.safe_time_zone(coalesce(p.timezone, 'Asia/Ho_Chi_Minh'))) as local_now
    from public.profiles p
    where exists(select 1 from public.active_days d where d.user_id = p.id and d.day >= current_date - 14)
  loop
    continue when extract(isodow from person.local_now) <> 7 or extract(hour from person.local_now) <> 19;
    continue when exists(select 1 from public.notifications n
      where n.dedupe_key = 'recap:' || person.id::text || ':' || to_char(person.local_now, 'IYYY-IW'));
    perform private.notify(person.id, 'weekly_recap', 'Tuần qua của bạn', 'Xem lại tuần này và chia sẻ với bạn bè.', '/',
      'recap:' || person.id::text || ':' || to_char(person.local_now, 'IYYY-IW'));
  end loop;
end $$;
revoke all on function private.send_weekly_recaps() from public, anon, authenticated;

do $$
begin
  perform cron.schedule('weekly-recap', '2 * * * *', 'select private.send_weekly_recaps()');
exception when others then
  raise warning 'pg_cron is unavailable (%). The weekly recap then shows on Mode only.', sqlerrm;
end $$;
