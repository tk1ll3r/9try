-- Group profile editing by any member (name & avatar) and Group Activity Badges.
--
-- 1. Any active member of a non-archived group may rename the group or update/clear its avatar
--    (Messenger-style), posting a short notice card into the group's chat and emitting realtime
--    updates on both `groups` and `chat`.
-- 2. `public.group_activity` tracks each group's real messages, group moments, and distinct active
--    calendar days (UTC+7 / Asia/Ho_Chi_Minh by default for fair local-day counting), awarding
--    5 progressive badge tiers:
--      - spark  (>= 10 messages or >= 3 moments) AND >= 2 active days
--      - active >= 50 messages AND >= 5 active days
--      - close  (>= 200 messages or >= 15 moments) AND >= 14 active days
--      - bonded >= 500 messages AND >= 30 active days
--      - legend >= 1500 messages AND >= 60 active days
-- 3. `public.list_my_groups()` and `public.list_conversations()` expose `avatar_url` and badge info.

-- 1. Avatar shape guard on public.groups (matches user profile avatar_url rules: inline data URL <= 60 KB).
alter table public.groups drop constraint if exists groups_avatar_url_shape;
alter table public.groups add constraint groups_avatar_url_shape
  check (avatar_url is null or (avatar_url ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$' and length(avatar_url) <= 60000));

-- 2. Group activity table and tier rules.
create table public.group_activity (
  group_id uuid primary key references public.groups(id) on delete cascade,
  message_count integer not null default 0 check (message_count >= 0),
  moment_count integer not null default 0 check (moment_count >= 0),
  active_days integer not null default 0 check (active_days >= 0),
  last_active_day date,
  badge_tier text not null default 'none' check (badge_tier in ('none', 'spark', 'active', 'close', 'bonded', 'legend')),
  badge_unlocked_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.group_activity enable row level security;
revoke all on public.group_activity from anon, authenticated;

create function private.group_badge_rank(p_tier text) returns integer
language sql immutable set search_path = '' as $$
  select case p_tier
    when 'legend' then 5
    when 'bonded' then 4
    when 'close' then 3
    when 'active' then 2
    when 'spark' then 1
    else 0
  end
$$;
revoke all on function private.group_badge_rank(text) from public, anon, authenticated;

create function private.group_badge_tier(p_messages integer, p_moments integer, p_active_days integer) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_messages >= 1500 and p_active_days >= 60 then 'legend'
    when p_messages >= 500 and p_active_days >= 30 then 'bonded'
    when (p_messages >= 200 or p_moments >= 15) and p_active_days >= 14 then 'close'
    when p_messages >= 50 and p_active_days >= 5 then 'active'
    when (p_messages >= 10 or p_moments >= 3) and p_active_days >= 2 then 'spark'
    else 'none'
  end
$$;
revoke all on function private.group_badge_tier(integer, integer, integer) from public, anon, authenticated;

-- Record one group message or group moment and promote the group's badge when a milestone is reached.
create function private.record_group_activity(
  p_group_id uuid,
  p_msg_delta integer,
  p_moment_delta integer,
  p_at timestamptz default now()
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_day date := (coalesce(p_at, now()) at time zone 'Asia/Ho_Chi_Minh')::date;
  v_row public.group_activity%rowtype;
  v_next_msgs integer;
  v_next_moments integer;
  v_next_days integer;
  v_next_tier text;
  v_promoted boolean := false;
  v_member uuid;
begin
  if p_group_id is null then return; end if;

  insert into public.group_activity(group_id, message_count, moment_count, active_days, last_active_day, badge_tier, updated_at)
  values (p_group_id, 0, 0, 0, null, 'none', now())
  on conflict (group_id) do nothing;

  select * into v_row from public.group_activity where group_id = p_group_id for update;
  v_next_msgs := v_row.message_count + greatest(coalesce(p_msg_delta, 0), 0);
  v_next_moments := v_row.moment_count + greatest(coalesce(p_moment_delta, 0), 0);
  v_next_days := v_row.active_days + case when v_row.last_active_day is null or v_day > v_row.last_active_day then 1 else 0 end;
  v_next_tier := private.group_badge_tier(v_next_msgs, v_next_moments, v_next_days);

  -- Badges never downgrade once unlocked.
  if private.group_badge_rank(v_next_tier) < private.group_badge_rank(v_row.badge_tier) then
    v_next_tier := v_row.badge_tier;
  elsif private.group_badge_rank(v_next_tier) > private.group_badge_rank(v_row.badge_tier) then
    v_promoted := true;
  end if;

  update public.group_activity
  set message_count = v_next_msgs,
      moment_count = v_next_moments,
      active_days = v_next_days,
      last_active_day = case when v_row.last_active_day is null or v_day > v_row.last_active_day then v_day else v_row.last_active_day end,
      badge_tier = v_next_tier,
      badge_unlocked_at = case when v_promoted then now() else v_row.badge_unlocked_at end,
      updated_at = now()
  where group_id = p_group_id;

  if v_promoted then
    for v_member in select m.user_id from public.group_memberships m where m.group_id = p_group_id loop
      perform private.emit(v_member, 'groups');
    end loop;
  end if;
end $$;
revoke all on function private.record_group_activity(uuid, integer, integer, timestamptz) from public, anon, authenticated;

-- Triggers on group messages (excluding system cards like member-added/rename notices) and group moments.
create function private.on_group_message_activity() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_group uuid;
begin
  if new.deleted_at is not null then return new; end if;
  if new.kind = 'card' and coalesce(new.ref_path, '') like '/groups/%' then return new; end if;
  select c.group_id into v_group from public.conversations c where c.id = new.conversation_id and c.kind = 'group';
  if v_group is not null then
    perform private.record_group_activity(v_group, 1, 0, new.created_at);
  end if;
  return new;
end $$;
create trigger messages_group_activity after insert on public.messages
  for each row execute function private.on_group_message_activity();

create function private.on_group_moment_activity() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.group_id is not null and new.audience = 'group' then
    perform private.record_group_activity(new.group_id, 0, 1, new.created_at);
  end if;
  return new;
end $$;
create trigger moments_group_activity after insert on public.moments
  for each row execute function private.on_group_moment_activity();

-- Backfill existing group history so active groups receive their badges immediately.
with msg_stats as (
  select c.group_id,
    count(*)::integer as message_count,
    array_agg(distinct (m.created_at at time zone 'Asia/Ho_Chi_Minh')::date) as days
  from public.messages m
  join public.conversations c on c.id = m.conversation_id and c.kind = 'group' and c.group_id is not null
  where m.deleted_at is null
    and not (m.kind = 'card' and coalesce(m.ref_path, '') like '/groups/%')
  group by c.group_id
),
moment_stats as (
  select mo.group_id,
    count(*)::integer as moment_count,
    array_agg(distinct (mo.created_at at time zone 'Asia/Ho_Chi_Minh')::date) as days
  from public.moments mo
  where mo.group_id is not null and mo.audience = 'group'
  group by mo.group_id
),
combined as (
  select g.id as group_id,
    coalesce(ms.message_count, 0) as message_count,
    coalesce(mo.moment_count, 0) as moment_count,
    coalesce((select count(distinct d)::integer from unnest(coalesce(ms.days, '{}'::date[]) || coalesce(mo.days, '{}'::date[])) d), 0) as active_days,
    (select max(d) from unnest(coalesce(ms.days, '{}'::date[]) || coalesce(mo.days, '{}'::date[])) d) as last_active_day
  from public.groups g
  left join msg_stats ms on ms.group_id = g.id
  left join moment_stats mo on mo.group_id = g.id
)
insert into public.group_activity(group_id, message_count, moment_count, active_days, last_active_day, badge_tier, badge_unlocked_at, updated_at)
select c.group_id, c.message_count, c.moment_count, c.active_days, c.last_active_day,
  private.group_badge_tier(c.message_count, c.moment_count, c.active_days),
  case when private.group_badge_tier(c.message_count, c.moment_count, c.active_days) <> 'none' then now() else null end,
  now()
from combined c
on conflict (group_id) do nothing;

-- 3. Any active group member can change the group's name and/or avatar directly from chat or group page.
create function public.update_group_profile(
  p_group_id uuid,
  p_name text default null,
  p_avatar_url text default null,
  p_avatar_changed boolean default false
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  v_group public.groups%rowtype;
  v_name text;
  v_avatar text;
  v_name_changed boolean := false;
  v_pic_changed boolean := false;
  v_conversation uuid;
  v_member uuid;
  v_notice text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into v_group from public.groups g where g.id = p_group_id and g.archived_at is null;
  if v_group.id is null or not public.is_group_member(p_group_id, me) then
    raise exception 'not allowed';
  end if;

  if p_name is not null then
    v_name := trim(p_name);
    if length(v_name) not between 1 and 120 then raise exception 'invalid group'; end if;
    v_name_changed := v_name is distinct from v_group.name;
  else
    v_name := v_group.name;
  end if;

  if p_avatar_changed then
    v_avatar := nullif(trim(coalesce(p_avatar_url, '')), '');
    if v_avatar is not null and (v_avatar !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$' or length(v_avatar) > 60000) then
      raise exception 'invalid avatar';
    end if;
    v_pic_changed := v_avatar is distinct from v_group.avatar_url;
  else
    v_avatar := v_group.avatar_url;
  end if;

  if not v_name_changed and not v_pic_changed then return; end if;

  update public.groups g
  set name = v_name, avatar_url = v_avatar
  where g.id = p_group_id;

  insert into public.conversations(kind, group_id) values ('group', p_group_id) on conflict (group_id) do nothing;
  select c.id into v_conversation from public.conversations c where c.group_id = p_group_id;

  if v_name_changed and v_pic_changed then
    v_notice := left('Đã đổi tên nhóm thành “' || v_name || '” và cập nhật ảnh nhóm', 120);
  elsif v_name_changed then
    v_notice := left('Đã đổi tên nhóm thành “' || v_name || '”', 120);
  elsif v_avatar is not null then
    v_notice := 'Đã cập nhật ảnh nhóm';
  else
    v_notice := 'Đã gỡ ảnh nhóm';
  end if;

  perform private.write_message(gen_random_uuid(), v_conversation, '', null, null, '/groups/' || p_group_id::text, v_notice, null);

  for v_member in select m.user_id from public.group_memberships m where m.group_id = p_group_id loop
    perform private.emit(v_member, 'groups');
    perform private.emit(v_member, 'chat');
  end loop;
end $$;
revoke all on function public.update_group_profile(uuid, text, text, boolean) from public, anon;
grant execute on function public.update_group_profile(uuid, text, text, boolean) to authenticated;

-- 4. List the signed-in user's groups with avatar and live activity badge metrics.
create function public.list_my_groups()
returns table(
  id uuid, name text, description text, avatar_url text, role public.group_role, member_count integer,
  badge_tier text, message_count integer, moment_count integer, active_days integer, badge_unlocked_at timestamptz
)
language sql stable security definer set search_path = '' as $$
  select
    g.id, g.name, g.description, g.avatar_url, m.role, g.member_count,
    coalesce(a.badge_tier, 'none'),
    coalesce(a.message_count, 0),
    coalesce(a.moment_count, 0),
    coalesce(a.active_days, 0),
    a.badge_unlocked_at
  from public.group_memberships m
  join public.groups g on g.id = m.group_id
  left join public.group_activity a on a.group_id = g.id
  where m.user_id = (select auth.uid())
    and g.archived_at is null
  order by m.joined_at desc
$$;
revoke all on function public.list_my_groups() from public, anon;
grant execute on function public.list_my_groups() to authenticated;

-- 5. Expose group avatar_url and group_badge in list_conversations() so group chat list & header show them at once.
drop function public.list_conversations();
create function public.list_conversations()
returns table(
  id uuid, kind text, title text, other_user_id uuid, group_id uuid,
  last_message_at timestamptz, last_message_body text, unread_count integer, recent_messages integer,
  closes_at timestamptz, closed boolean, source_kind text, source_id uuid, owner_id uuid, muted boolean, muted_until timestamptz,
  avatar_url text, group_badge text
)
language sql stable security definer set search_path = '' as $$
  with me as (select (select auth.uid()) as uid),
  mine as (
    select c.id from public.conversations c, me where c.kind = 'direct' and c.user_a = me.uid
    union
    select c.id from public.conversations c, me where c.kind = 'direct' and c.user_b = me.uid
    union
    select c.id from public.conversations c join public.group_memberships m on m.group_id = c.group_id, me where c.kind = 'group' and m.user_id = me.uid
    union
    select m.conversation_id from public.room_members m, me where m.user_id = me.uid and m.left_at is null and m.removed_at is null
    union
    select c.id from public.conversations c where c.kind = 'public'
  )
  select
    c.id,
    c.kind,
    case when c.kind = 'group' then g.name when c.kind in ('room', 'public') then c.title else coalesce(nullif(p.display_name, ''), p.username, 'Người dùng') end,
    p.id,
    c.group_id,
    c.last_message_at,
    last_msg.preview,
    coalesce(stats.unread_count, 0),
    coalesce(stats.recent_messages, 0),
    c.closes_at,
    c.kind = 'room' and (c.closed_at is not null or c.closes_at <= now()),
    c.source_kind,
    c.source_id,
    c.owner_id,
    private.is_muted(c.id, me.uid),
    (select s.muted_until from public.conversation_settings s where s.conversation_id = c.id and s.user_id = me.uid and s.muted_until > now()),
    case when c.kind = 'group' then g.avatar_url else null end,
    case when c.kind = 'group' then coalesce(ga.badge_tier, 'none') else null end
  from public.conversations c
  join mine on mine.id = c.id
  cross join me
  left join public.groups g on g.id = c.group_id
  left join public.group_activity ga on ga.group_id = c.group_id
  left join public.profiles p on c.kind = 'direct' and p.id = case when c.user_a = me.uid then c.user_b else c.user_a end
  left join public.conversation_reads r on r.conversation_id = c.id and r.user_id = me.uid
  cross join lateral (
    select coalesce(r.last_read_at, case when c.kind = 'public' then now() - interval '3 days' else '-infinity'::timestamptz end) as read_until
  ) seen
  left join lateral (
    select private.message_preview(m) as preview
    from public.messages m
    where m.conversation_id = c.id
    order by m.created_at desc
    limit 1
  ) last_msg on true
  left join lateral (
    select
      count(*) filter (
        where m.sender_id <> me.uid
          and m.deleted_at is null
          and m.created_at > seen.read_until
      )::integer as unread_count,
      count(*) filter (where m.created_at > now() - interval '14 days')::integer as recent_messages
    from public.messages m
    where m.conversation_id = c.id
      and m.created_at > least(seen.read_until, now() - interval '14 days')
  ) stats on true
  where private.is_participant(c.id, me.uid)
    and (c.kind <> 'direct' or not private.is_blocked_between(c.user_a, c.user_b))
    and (c.kind <> 'group' or g.archived_at is null)
  order by c.last_message_at desc nulls last, c.created_at desc
$$;
revoke all on function public.list_conversations() from public, anon;
grant execute on function public.list_conversations() to authenticated;
