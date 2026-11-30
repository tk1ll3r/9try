-- The admin's console grows, and the week's card gets its photos (plan of 2026-12-01).
--   1. A log of what an admin does, and one check that the caller is an app admin.
--   2. Taking content down: one way for reports and for the lists. A message taken back in Kênh chung no longer
--      leaves its words in everyone's inbox line and waiting push (0120 put them there).
--   3. Members: a list to search and filter, and one person's numbers. Counts only, never what someone wrote.
--   4. The public spaces as they are written (Kênh chung, the wishing tree), and who is muted there.
--   5. Push: what was sent, failed or is late; and a notification to everyone ("announcement").
--   6. The system: pg_cron jobs, the largest tables, new files a day; device errors marked handled.
--   7. Challenge seasons: the list, and cancelling one that has not started. Its first notice says the day.
--   8. The overview's trends: new members, what was made each day, who came back.
--   9. "Tuần qua" lists the week's own photos, so one can go on the picture to share.
-- Feed posts, moments and private wishes are never listed here: they are for friends or for their writer. A post
-- reaches the admin only through a report, as before.

-- 1. ─────────────────────────────────────────────────────────────────────────────────────────────────────
create table private.admin_actions (
  id bigint generated always as identity primary key,
  admin_id uuid not null,
  action text not null check (char_length(action) between 2 and 60),
  target_kind text,
  target_id text,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index admin_actions_by_time on private.admin_actions(created_at desc);
revoke all on private.admin_actions from public, anon, authenticated;

-- The caller, when an app admin; otherwise 'not allowed'.
create function private.assert_app_admin() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null or not private.is_app_admin(me) then raise exception 'not allowed'; end if;
  return me;
end $$;
revoke all on function private.assert_app_admin() from public, anon, authenticated;

create function private.log_admin(p_admin uuid, p_action text, p_kind text, p_id text, p_detail jsonb default '{}') returns void
language sql security definer set search_path = '' as $$
  insert into private.admin_actions(admin_id, action, target_kind, target_id, detail)
  values (p_admin, p_action, p_kind, p_id, coalesce(p_detail, '{}'::jsonb))
$$;
revoke all on function private.log_admin(uuid, text, text, text, jsonb) from public, anon, authenticated;

create function public.admin_list_actions(p_limit integer default 100)
returns table(id bigint, admin_id uuid, admin_name text, action text, target_kind text, target_id text, target_name text, detail jsonb, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_app_admin();
  return query
  select a.id, a.admin_id, private.display_name_of(a.admin_id), a.action, a.target_kind, a.target_id,
    case when a.target_kind = 'user' then private.display_name_of(a.target_id::uuid) end, a.detail, a.created_at
  from private.admin_actions a
  order by a.created_at desc, a.id desc
  limit least(greatest(coalesce(p_limit, 100), 1), 300);
end $$;
revoke all on function public.admin_list_actions(integer) from public, anon, authenticated;
grant execute on function public.admin_list_actions(integer) to authenticated;

-- 2. ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- Takes one reported or listed thing down, as 0119 did for reports. Returns whoever wrote it.
create function private.admin_remove_target(p_kind text, p_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare owner uuid; reader uuid; path text;
begin
  if p_kind = 'message' then
    select m.sender_id into owner from public.messages m where m.id = p_id;
    if exists(select 1 from public.messages m where m.id = p_id and m.deleted_at is null) then perform public.delete_message(p_id); end if;
  elsif p_kind = 'wish' then
    select w.user_id into owner from public.bodhi_wishes w where w.id = p_id;
    update public.bodhi_wishes w set removed_at = now() where w.id = p_id and w.removed_at is null;
    perform private.emit_bodhi_tree();
  elsif p_kind = 'feed_post' then
    path := '/feed/' || p_id::text;
    select f.author_id into owner from public.feed_posts f where f.id = p_id;
    if owner is not null then
      delete from public.feed_posts f where f.id = p_id;
      update public.reminders r set status = 'canceled'
        where r.status = 'pending' and r.category like 'feed%' and r.payload->>'action_path' = path;
      for reader in
        with gone as (delete from public.notifications n where n.category like 'feed%' and n.action_path = path returning n.user_id)
        select distinct g.user_id from gone g
      loop
        perform private.emit(reader, 'notifications');
      end loop;
      for reader in select private.feed_authors(owner) loop perform private.emit(reader, 'feed'); end loop;
      perform private.notify(owner, 'feed_removed', 'Admin đã gỡ một bài viết của bạn', '', '/', 'feedremoved:' || p_id::text);
    end if;
  end if;
  return owner;
end $$;
revoke all on function private.admin_remove_target(text, uuid) from public, anon, authenticated;

-- Closes every open report of one thing, and the admins' notice of it.
create function private.settle_reports(p_kind text, p_id uuid, p_status text, p_admin uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare settled integer; reader uuid;
begin
  update public.content_reports r set status = p_status, resolved_at = now(), resolved_by = p_admin
  where r.target_kind = p_kind and r.target_id = p_id and r.status = 'open';
  get diagnostics settled = row_count;
  update public.reminders r set status = 'canceled'
    where r.idempotency_key = 'report:' || p_kind || ':' || p_id::text and r.status = 'pending';
  for reader in
    with seen as (update public.notifications n set read_at = now()
      where n.dedupe_key = 'report:' || p_kind || ':' || p_id::text and n.read_at is null returning n.user_id)
    select distinct s.user_id from seen s
  loop
    perform private.emit(reader, 'notifications');
  end loop;
  return settled;
end $$;
revoke all on function private.settle_reports(text, uuid, text, uuid) from public, anon, authenticated;

-- 0119's, now through the two above and written in the log.
create or replace function public.admin_resolve_report(p_kind text, p_id uuid, p_action text, p_mute_minutes integer default 0) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_app_admin(); owner uuid; settled integer;
begin
  if p_action not in ('remove', 'dismiss') or p_kind not in ('message', 'wish', 'feed_post') then raise exception 'invalid report'; end if;
  select r.target_owner into owner from public.content_reports r where r.target_kind = p_kind and r.target_id = p_id limit 1;
  if p_action = 'remove' then owner := coalesce(private.admin_remove_target(p_kind, p_id), owner); end if;
  if coalesce(p_mute_minutes, 0) > 0 and owner is not null then
    perform public.mute_public_chat_user(owner, p_mute_minutes, 'report');
  end if;
  settled := private.settle_reports(p_kind, p_id, case when p_action = 'remove' then 'removed' else 'dismissed' end, me);
  perform private.log_admin(me, 'report.' || p_action, p_kind, p_id::text,
    jsonb_build_object('owner', owner, 'reports', settled, 'mute_minutes', coalesce(p_mute_minutes, 0)));
end $$;

-- Taking something down from a list, without a report. Only what everyone can read: Kênh chung and the tree.
create function public.admin_remove_content(p_kind text, p_id uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_app_admin(); owner uuid; settled integer;
begin
  if p_kind = 'message' then
    if not exists(select 1 from public.messages m join public.conversations c on c.id = m.conversation_id
                  where m.id = p_id and c.kind = 'public') then raise exception 'content not found'; end if;
  elsif p_kind = 'wish' then
    if not exists(select 1 from public.bodhi_wishes w where w.id = p_id and w.visibility in ('public', 'anonymous')) then
      raise exception 'content not found';
    end if;
  else
    raise exception 'invalid content';
  end if;
  owner := private.admin_remove_target(p_kind, p_id);
  settled := private.settle_reports(p_kind, p_id, 'removed', me);
  perform private.log_admin(me, 'content.remove', p_kind, p_id::text,
    jsonb_build_object('owner', owner, 'reports', settled, 'reason', nullif(left(trim(coalesce(p_reason, '')), 200), '')));
end $$;
revoke all on function public.admin_remove_content(text, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_remove_content(text, uuid, text) to authenticated;

-- 3. ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- The push service of a device, as a key the app names in each language.
create function private.push_service(p_endpoint text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_endpoint like 'https://fcm.googleapis.com/%' then 'google'
    when p_endpoint like 'https://web.push.apple.com/%' then 'apple'
    when p_endpoint like '%mozilla.com/%' then 'mozilla'
    when p_endpoint like '%notify.windows.com/%' then 'microsoft'
    else 'other' end
$$;
revoke all on function private.push_service(text) from public, anon, authenticated;

create function public.admin_list_members(
  p_query text default '', p_filter text default 'all', p_sort text default 'new', p_limit integer default 50, p_offset integer default 0
) returns table(
  user_id uuid, name text, username text, avatar_url text, joined_at timestamptz, last_active date, friends integer,
  push_devices integer, reports integer, muted_until timestamptz, suspended_until timestamptz, bot boolean, test boolean, total bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare
  q text := lower(trim(regexp_replace(coalesce(p_query, ''), '^\s*@', '')));
  pattern text;
  today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
begin
  perform private.assert_app_admin();
  if p_filter not in ('all', 'new', 'active', 'inactive', 'reported', 'muted', 'suspended', 'bots') or p_sort not in ('new', 'active', 'name') then
    raise exception 'invalid filter';
  end if;
  pattern := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
  with base as (
    select p.id, coalesce(nullif(p.display_name, ''), p.username, '') as shown, p.username as handle, p.avatar_url as face, p.created_at as joined,
      (select max(d.day) from public.active_days d where d.user_id = p.id) as last_day,
      u.banned_until,
      coalesce(p.username like 'crowd\_%', false) as is_bot,
      not private.counted_user(p.id) and not coalesce(p.username like 'crowd\_%', false) as is_test
    from public.profiles p
    left join auth.users u on u.id = p.id
    where q = '' or lower(coalesce(p.display_name, '')) like pattern or lower(coalesce(p.username, '')) like pattern
  ), counted as (
    select b.*,
      (select count(*)::integer from public.friendships f where f.status = 'accepted' and b.id in (f.requester_id, f.addressee_id)) as friend_count,
      (select count(*)::integer from public.push_subscriptions s where s.user_id = b.id) as devices,
      (select count(*)::integer from public.content_reports r where r.target_owner = b.id) as report_count,
      (select m.muted_until from public.public_chat_mutes m where m.user_id = b.id and m.muted_until > now()) as mute_end
    from base b
  ), kept as (
    select c.* from counted c
    where case p_filter
      when 'new' then c.joined > now() - interval '7 days'
      when 'active' then c.last_day > today - 7
      when 'inactive' then c.last_day is null or c.last_day <= today - 30
      when 'reported' then c.report_count > 0
      when 'muted' then c.mute_end is not null
      when 'suspended' then coalesce(c.banned_until > now(), false)
      when 'bots' then c.is_bot or c.is_test
      else true end
  )
  select k.id, k.shown, k.handle, k.face, k.joined, k.last_day, k.friend_count, k.devices, k.report_count, k.mute_end,
    case when k.banned_until > now() then k.banned_until end, k.is_bot, k.is_test, count(*) over ()
  from kept k
  order by case when p_sort = 'active' then k.last_day end desc nulls last,
           case when p_sort = 'name' then lower(k.shown) end,
           k.joined desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0);
end $$;
revoke all on function public.admin_list_members(text, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_list_members(text, text, text, integer, integer) to authenticated;

-- One member: who they are and how much they did, in counts.
create function public.admin_member(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  since timestamptz := now() - interval '30 days';
  person public.profiles%rowtype;
  banned timestamptz;
begin
  perform private.assert_app_admin();
  select * into person from public.profiles p where p.id = p_user;
  if person.id is null then raise exception 'account not found'; end if;
  select u.banned_until into banned from auth.users u where u.id = p_user;
  return jsonb_build_object(
    'id', person.id,
    'name', coalesce(nullif(person.display_name, ''), person.username, ''),
    'username', person.username,
    'avatar_url', person.avatar_url,
    'joined_at', person.created_at,
    'time_zone', person.timezone,
    'bot', coalesce(person.username like 'crowd\_%', false),
    'test', not private.counted_user(person.id) and not coalesce(person.username like 'crowd\_%', false),
    'suspended_until', case when banned > now() then banned end,
    'muted_until', (select m.muted_until from public.public_chat_mutes m where m.user_id = p_user and m.muted_until > now()),
    'mute_reason', (select m.reason from public.public_chat_mutes m where m.user_id = p_user and m.muted_until > now()),
    'last_active', (select max(d.day) from public.active_days d where d.user_id = p_user),
    'active_days', (select coalesce(jsonb_agg(d.day order by d.day), '[]') from public.active_days d where d.user_id = p_user and d.day > today - 30),
    'friends', (select count(*) from public.friendships f where f.status = 'accepted' and p_user in (f.requester_id, f.addressee_id)),
    'groups', (select count(*) from public.group_memberships g where g.user_id = p_user),
    'last30', jsonb_build_object(
      'moments', (select count(*) from public.moments m where m.owner_id = p_user and m.created_at > since),
      'messages', (select count(*) from public.messages m where m.sender_id = p_user and m.created_at > since and m.deleted_at is null),
      'posts', (select count(*) from public.feed_posts f where f.author_id = p_user and f.created_at > since),
      'practice_minutes', (select coalesce(sum(d.seconds), 0) / 60 from public.meditation_days d where d.user_id = p_user and d.day > today - 30),
      'wishes', (select count(*) from public.bodhi_wishes w where w.user_id = p_user and w.created_at > since)),
    'devices', (select coalesce(jsonb_agg(jsonb_build_object('service', private.push_service(s.endpoint), 'since', s.created_at) order by s.created_at desc), '[]')
      from public.push_subscriptions s where s.user_id = p_user),
    'reports', (select coalesce(jsonb_agg(x order by x.created_at desc), '[]') from (
      select r.target_kind as kind, r.reason, r.status, r.created_at, r.excerpt
      from public.content_reports r where r.target_owner = p_user order by r.created_at desc limit 10) x),
    'features', (select coalesce(jsonb_agg(g.feature order by g.feature), '[]') from public.feature_grants g where g.user_id = p_user and g.revoked_at is null)
  );
end $$;
revoke all on function public.admin_member(uuid) from public, anon, authenticated;
grant execute on function public.admin_member(uuid) to authenticated;

-- 4. ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- What is written where everyone reads: Kênh chung's messages ('message') or the tree's wishes ('wish', never a private one).
create function public.admin_recent_public(p_kind text, p_before timestamptz default null, p_limit integer default 40)
returns table(id uuid, author_id uuid, author_name text, author_avatar text, body text, detail text, anonymous boolean, reports integer, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare lines integer := least(greatest(coalesce(p_limit, 40), 1), 100);
begin
  perform private.assert_app_admin();
  if p_kind = 'message' then
    return query
    select m.id, m.sender_id, private.display_name_of(m.sender_id), p.avatar_url,
      left(regexp_replace(private.message_preview(m), '\s+', ' ', 'g'), 300), m.kind, false,
      (select count(*)::integer from public.content_reports r where r.target_kind = 'message' and r.target_id = m.id and r.status = 'open'),
      m.created_at
    from public.messages m
    join public.conversations c on c.id = m.conversation_id and c.kind = 'public'
    left join public.profiles p on p.id = m.sender_id
    where m.deleted_at is null and (p_before is null or m.created_at < p_before)
    order by m.created_at desc
    limit lines;
  elsif p_kind = 'wish' then
    return query
    select w.id, w.user_id, private.display_name_of(w.user_id), p.avatar_url, w.body, w.ribbon, w.visibility = 'anonymous',
      (select count(*)::integer from public.content_reports r where r.target_kind = 'wish' and r.target_id = w.id and r.status = 'open'),
      w.created_at
    from public.bodhi_wishes w
    left join public.profiles p on p.id = w.user_id
    where w.removed_at is null and w.visibility in ('public', 'anonymous') and (p_before is null or w.created_at < p_before)
    order by w.created_at desc
    limit lines;
  else
    raise exception 'invalid content';
  end if;
end $$;
revoke all on function public.admin_recent_public(text, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.admin_recent_public(text, timestamptz, integer) to authenticated;

create function public.admin_list_mutes()
returns table(user_id uuid, name text, username text, avatar_url text, muted_until timestamptz, reason text, muted_by_name text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_app_admin();
  return query
  select m.user_id, private.display_name_of(m.user_id), p.username, p.avatar_url, m.muted_until, m.reason,
    case when m.muted_by is not null then private.display_name_of(m.muted_by) end, m.created_at
  from public.public_chat_mutes m
  left join public.profiles p on p.id = m.user_id
  where m.muted_until > now()
  order by m.muted_until desc;
end $$;
revoke all on function public.admin_list_mutes() from public, anon, authenticated;
grant execute on function public.admin_list_mutes() to authenticated;

-- 0119's, now written in the log.
create or replace function public.mute_public_chat_user(p_user_id uuid, p_minutes integer, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_app_admin(); v_reason text := nullif(left(trim(coalesce(p_reason, '')), 200), '');
begin
  if p_user_id is null or p_minutes is null or p_minutes < 0 or p_minutes > 43200 then raise exception 'invalid mute'; end if;
  if p_minutes = 0 then
    delete from public.public_chat_mutes m where m.user_id = p_user_id;
  else
    insert into public.public_chat_mutes(user_id, muted_until, reason, muted_by)
    values (p_user_id, now() + make_interval(mins => p_minutes), v_reason, me)
    on conflict (user_id) do update set muted_until = excluded.muted_until, reason = excluded.reason, muted_by = excluded.muted_by, created_at = now();
  end if;
  perform private.log_admin(me, case when p_minutes = 0 then 'mute.lift' else 'mute.set' end, 'user', p_user_id::text,
    jsonb_build_object('minutes', p_minutes, 'reason', v_reason));
end $$;

-- 5. ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function public.admin_push_stats() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_app_admin();
  return jsonb_build_object(
    'day', (select jsonb_build_object(
        'delivered', count(*) filter (where r.status = 'delivered'), 'failed', count(*) filter (where r.status = 'failed'),
        'canceled', count(*) filter (where r.status = 'canceled'), 'waiting', count(*) filter (where r.status in ('pending', 'processing')))
      from public.reminders r where r.due_at > now() - interval '1 day' and r.due_at <= now()),
    'week', (select jsonb_build_object(
        'delivered', count(*) filter (where r.status = 'delivered'), 'failed', count(*) filter (where r.status = 'failed'),
        'canceled', count(*) filter (where r.status = 'canceled'), 'waiting', count(*) filter (where r.status in ('pending', 'processing')))
      from public.reminders r where r.due_at > now() - interval '7 days' and r.due_at <= now()),
    'late', (select count(*) from public.reminders r where r.status = 'pending' and r.due_at < now() - interval '2 minutes'),
    'delay', (select jsonb_build_object(
        'p50', round((percentile_cont(.5) within group (order by extract(epoch from r.delivered_at - r.due_at)))::numeric, 1),
        'p90', round((percentile_cont(.9) within group (order by extract(epoch from r.delivered_at - r.due_at)))::numeric, 1))
      from public.reminders r where r.status = 'delivered' and r.attempts = 1 and r.delivered_at > now() - interval '1 day'),
    'errors', (select coalesce(jsonb_agg(jsonb_build_object('error', x.error, 'count', x.n) order by x.n desc), '[]') from (
        select left(r.last_error, 140) as error, count(*) as n from public.reminders r
        where r.last_error is not null and r.due_at > now() - interval '7 days' group by 1 order by 2 desc limit 5) x),
    'devices', (select count(*) from public.push_subscriptions),
    'people', (select count(distinct s.user_id) from public.push_subscriptions s),
    'members', (select count(*) from public.profiles p where private.counted_user(p.id)),
    'new_devices_7d', (select count(*) from public.push_subscriptions s where s.created_at > now() - interval '7 days'),
    'services', (select coalesce(jsonb_object_agg(x.service, x.n), '{}') from (
        select private.push_service(s.endpoint) as service, count(*) as n from public.push_subscriptions s group by 1) x)
  );
end $$;
revoke all on function public.admin_push_stats() from public, anon, authenticated;
grant execute on function public.admin_push_stats() to authenticated;

-- A notification from the app to everyone (or to whoever was around lately). Three a day at most.
create table public.admin_broadcasts (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 2 and 80),
  body text not null default '' check (char_length(body) <= 200),
  path text not null default '/' check (path ~ '^/' and path !~ '^//'),
  audience text not null check (audience in ('all', 'active14', 'active30')),
  recipients integer not null default 0,
  sent_by uuid,
  created_at timestamptz not null default now()
);
create index admin_broadcasts_by_time on public.admin_broadcasts(created_at desc);
alter table public.admin_broadcasts enable row level security;
revoke all on public.admin_broadcasts from anon, authenticated;

create function public.admin_broadcast(p_title text, p_body text default '', p_path text default '/', p_audience text default 'active30') returns integer
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_app_admin();
  v_title text := trim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g'));
  v_body text := trim(coalesce(p_body, ''));
  v_path text := coalesce(nullif(trim(p_path), ''), '/');
  today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  sent uuid; person uuid; told integer := 0;
begin
  -- A path inside the app, as the push's own rule takes it (safeUrl in notificationTexts.ts); anything else would open the inbox.
  if char_length(v_title) not between 2 and 80 or char_length(v_body) > 200 or v_path !~ '^/[A-Za-z0-9_/-]*$' or v_path like '%//%'
     or coalesce(p_audience, '') not in ('all', 'active14', 'active30') then
    raise exception 'invalid broadcast';
  end if;
  if (select count(*) from public.admin_broadcasts b where b.created_at > now() - interval '1 day') >= 3 then
    raise exception 'broadcast limit reached';
  end if;
  insert into public.admin_broadcasts(title, body, path, audience, sent_by) values (v_title, v_body, v_path, p_audience, me) returning id into sent;
  for person in
    select p.id from public.profiles p
    where private.counted_user(p.id)
      and (p_audience = 'all' or exists(select 1 from public.active_days d
        where d.user_id = p.id and d.day >= today - case when p_audience = 'active14' then 14 else 30 end))
  loop
    perform private.notify(person, 'announcement', v_title, v_body, v_path, 'announce:' || sent::text || ':' || person::text);
    told := told + 1;
  end loop;
  update public.admin_broadcasts b set recipients = told where b.id = sent;
  perform private.log_admin(me, 'broadcast.send', 'broadcast', sent::text,
    jsonb_build_object('title', v_title, 'audience', p_audience, 'recipients', told));
  return told;
end $$;
revoke all on function public.admin_broadcast(text, text, text, text) from public, anon, authenticated;
grant execute on function public.admin_broadcast(text, text, text, text) to authenticated;

create function public.admin_list_broadcasts()
returns table(id uuid, title text, body text, path text, audience text, recipients integer, opened integer, sent_by_name text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_app_admin();
  return query
  select b.id, b.title, b.body, b.path, b.audience, b.recipients,
    (select count(*)::integer from public.notifications n where n.dedupe_key like 'announce:' || b.id::text || ':%' and n.read_at is not null),
    case when b.sent_by is not null then private.display_name_of(b.sent_by) end, b.created_at
  from public.admin_broadcasts b
  order by b.created_at desc
  limit 50;
end $$;
revoke all on function public.admin_list_broadcasts() from public, anon, authenticated;
grant execute on function public.admin_list_broadcasts() to authenticated;

-- 6. ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- The jobs pg_cron runs, the largest tables, and new files a day. A database without pg_cron lists no jobs.
create function public.admin_system() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  jobs jsonb := '[]';
  runs jsonb := '{}';
  today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
begin
  perform private.assert_app_admin();
  begin
    execute $q$select coalesce(jsonb_agg(jsonb_build_object('name', j.jobname, 'schedule', j.schedule) order by j.jobname), '[]') from cron.job j$q$ into jobs;
  exception when others then jobs := '[]';
  end;
  begin
    execute $q$
      select coalesce(jsonb_object_agg(x.jobname, jsonb_build_object('runs', x.runs, 'failed', x.failed, 'last_run', x.last_run,
        'last_status', x.last_status, 'avg_ms', x.avg_ms, 'last_error', x.last_error)), '{}')
      from (
        select j.jobname, count(*) as runs, count(*) filter (where d.status <> 'succeeded') as failed, max(d.start_time) as last_run,
          (array_agg(d.status order by d.start_time desc))[1] as last_status,
          round(avg(extract(epoch from d.end_time - d.start_time)) * 1000) as avg_ms,
          (array_agg(left(d.return_message, 200) order by d.start_time desc) filter (where d.status <> 'succeeded'))[1] as last_error
        from cron.job j join cron.job_run_details d on d.jobid = j.jobid
        where d.start_time > now() - interval '1 day'
        group by j.jobname) x
    $q$ into runs;
  exception when others then runs := '{}';
  end;
  return jsonb_build_object(
    'jobs', (select coalesce(jsonb_agg(j.value || coalesce(runs -> (j.value ->> 'name'), '{}'::jsonb)), '[]') from jsonb_array_elements(jobs) j),
    'tables', (select coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'bytes', x.bytes, 'rows', x.rows) order by x.bytes desc), '[]') from (
        select n.nspname || '.' || c.relname as name, pg_total_relation_size(c.oid) as bytes, greatest(c.reltuples, 0)::bigint as rows
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r', 'p') and n.nspname in ('public', 'private')
        order by pg_total_relation_size(c.oid) desc limit 12) x),
    'database_bytes', pg_database_size(current_database()),
    'media_daily', (select coalesce(jsonb_agg(jsonb_build_object(
        'day', f.day, 'moments', f.moments, 'chat', f.chat, 'feed', f.feed, 'avatars', f.avatars) order by f.day), '[]')
      from (
        select g.day,
          count(m.bucket) filter (where m.bucket = 'moments') as moments,
          count(m.bucket) filter (where m.bucket = 'chat') as chat,
          count(m.bucket) filter (where m.bucket = 'feed') as feed,
          count(m.bucket) filter (where m.bucket = 'avatars') as avatars
        from (select x::date as day from generate_series(today - 13, today, interval '1 day') x) g
        left join public.media_objects m on m.created_at >= (g.day::timestamp at time zone 'Asia/Ho_Chi_Minh')
          and m.created_at < ((g.day + 1)::timestamp at time zone 'Asia/Ho_Chi_Minh')
        group by g.day) f)
  );
end $$;
revoke all on function public.admin_system() from public, anon, authenticated;
grant execute on function public.admin_system() to authenticated;

-- Device errors (0119) can be marked handled; one that comes back opens again.
alter table private.client_errors add column resolved_at timestamptz;

create or replace function public.report_client_error(
  p_kind text, p_message text, p_stack text default null, p_path text default null, p_release text default null, p_agent text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_kind text := case when p_kind in ('error', 'rejection', 'boundary', 'csp') then p_kind else 'error' end;
  v_message text := left(trim(regexp_replace(coalesce(p_message, ''), '\s+', ' ', 'g')), 300);
  v_stack text := nullif(left(coalesce(p_stack, ''), 2000), '');
  v_path text := nullif(left(split_part(split_part(coalesce(p_path, ''), '?', 1), '#', 1), 200), '');
  v_print text;
begin
  if v_message = '' then return; end if;
  v_print := encode(sha256(convert_to(v_kind || '|' || v_message || '|' || coalesce(left(v_stack, 300), ''), 'UTF8')), 'hex');
  update private.client_errors e
  set count = e.count + 1, last_seen = now(), path = coalesce(v_path, e.path), resolved_at = null,
      release = coalesce(nullif(left(p_release, 40), ''), e.release), agent = coalesce(nullif(left(p_agent, 60), ''), e.agent)
  where e.fingerprint = v_print;
  if found then return; end if;
  if (select count(*) from private.client_errors e where e.first_seen > now() - interval '1 day') >= 5000 then return; end if;
  insert into private.client_errors(fingerprint, kind, message, stack, path, release, agent)
  values (v_print, v_kind, v_message, v_stack, v_path, nullif(left(p_release, 40), ''), nullif(left(p_agent, 60), ''))
  on conflict (fingerprint) do update set count = private.client_errors.count + 1, last_seen = now(), resolved_at = null;
end $$;
revoke all on function public.report_client_error(text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.report_client_error(text, text, text, text, text, text) to anon, authenticated;

-- 0122's list, now with each error's fingerprint and whether it was handled: 'open', 'resolved' or 'all'.
drop function public.admin_list_client_errors();
create function public.admin_list_client_errors(p_state text default 'open')
returns table(fingerprint text, kind text, message text, stack text, path text, release text, agent text, count integer,
  first_seen timestamptz, last_seen timestamptz, resolved_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_app_admin();
  return query select e.fingerprint, e.kind, e.message, e.stack, e.path, e.release, e.agent, e.count, e.first_seen, e.last_seen, e.resolved_at
    from private.client_errors e
    where coalesce(p_state, 'open') = 'all' or (coalesce(p_state, 'open') = 'open') = (e.resolved_at is null)
    order by e.last_seen desc limit 100;
end $$;
revoke all on function public.admin_list_client_errors(text) from public, anon, authenticated;
grant execute on function public.admin_list_client_errors(text) to authenticated;

create function public.admin_resolve_error(p_fingerprint text, p_resolved boolean default true) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_app_admin(); what text;
begin
  update private.client_errors e set resolved_at = case when p_resolved then now() end
  where e.fingerprint = p_fingerprint returning e.message into what;
  if not found then raise exception 'content not found'; end if;
  perform private.log_admin(me, case when p_resolved then 'error.resolve' else 'error.reopen' end, 'error', p_fingerprint,
    jsonb_build_object('message', left(what, 120)));
end $$;
revoke all on function public.admin_resolve_error(text, boolean) from public, anon, authenticated;
grant execute on function public.admin_resolve_error(text, boolean) to authenticated;

-- 0122's health, with push services as keys and handled errors left out.
create or replace function public.admin_health() returns jsonb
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
    'push_services', (select coalesce(jsonb_object_agg(x.service, x.n), '{}') from (
      select private.push_service(s.endpoint) as service, count(*) as n from public.push_subscriptions s group by 1) x),
    'with_username', (select count(*) from public.profiles p where p.username is not null and private.counted_user(p.id)),
    'with_avatar', (select count(*) from public.profiles p where p.avatar_url is not null and private.counted_user(p.id)),
    'with_name', (select count(*) from public.profiles p where p.display_name <> '' and private.counted_user(p.id)),
    'open_reports', (select count(distinct (r.target_kind, r.target_id)) from public.content_reports r where r.status = 'open'),
    'unread_feedback', (select count(*) from public.admin_feedback f where f.read_at is null),
    'errors_24h', (select coalesce(sum(e.count), 0) from private.client_errors e where e.last_seen > now() - interval '1 day' and e.resolved_at is null),
    'error_kinds_24h', (select count(*) from private.client_errors e where e.last_seen > now() - interval '1 day' and e.resolved_at is null),
    'database_bytes', pg_database_size(current_database()),
    'media_files', (select count(*) from public.media_objects),
    'media_today', (select count(*) from public.media_objects m where m.created_at > now() - interval '1 day')
  );
end $$;

-- 7. ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- 0122's, written in the log. A season that starts on a later day says which day: its notice is in the inbox at once
-- and pushed at 08:00 that day, so "starts" alone read wrong in between.
create or replace function public.admin_start_challenge(p_starts_on date, p_title text default 'Thử thách 7 ngày') returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); season uuid; title text := trim(coalesce(p_title, '')); person uuid; notice text;
  starts_at timestamptz := (p_starts_on + time '08:00') at time zone 'Asia/Ho_Chi_Minh';
begin
  if me is null or not private.is_app_admin(me) then raise exception 'not allowed'; end if;
  if p_starts_on is null or p_starts_on < private.challenge_day(now()) or p_starts_on > private.challenge_day(now()) + 60 then raise exception 'invalid challenge'; end if;
  if char_length(title) < 2 then title := 'Thử thách 7 ngày'; end if;
  if exists(select 1 from public.challenge_seasons s where s.starts_on + s.days > p_starts_on and p_starts_on + 7 > s.starts_on) then
    raise exception 'challenge overlaps';
  end if;
  insert into public.challenge_seasons(title, starts_on, created_by) values (left(title, 80), p_starts_on, me) returning id into season;
  notice := case when p_starts_on > private.challenge_day(now())
    then 'Thử thách 7 ngày bắt đầu ngày ' || to_char(p_starts_on, 'FMDD/FMMM') else 'Thử thách 7 ngày bắt đầu' end;
  -- Everyone who was around lately is told at 08:00 on the first day.
  for person in select distinct d.user_id from public.active_days d where d.day >= (now() at time zone 'Asia/Ho_Chi_Minh')::date - 14 loop
    perform private.notify(person, 'challenge', notice, 'Mỗi ngày một khoảnh khắc và 10 phút thiền hay tập trung, cùng bạn bè.', '/',
      'challenge:' || season::text || ':' || person::text, greatest(interval '0', starts_at - now()));
  end loop;
  perform private.log_admin(me, 'challenge.start', 'season', season::text, jsonb_build_object('title', left(title, 80), 'starts_on', p_starts_on));
  return season;
end $$;

create function public.admin_list_challenges()
returns table(id uuid, title text, starts_on date, days smallint, state text, participants integer, finished integer, badges integer, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare today date := private.challenge_day(now());
begin
  perform private.assert_app_admin();
  return query
  select s.id, s.title, s.starts_on, s.days,
    case when s.starts_on > today then 'upcoming' when s.starts_on + s.days > today then 'on' else 'over' end,
    (select count(*)::integer from (select distinct d.user_id from public.active_days d
        where d.day between s.starts_on and s.starts_on + s.days - 1) a
      where s.starts_on <= today and private.challenge_done_days(a.user_id, s) >= 1),
    (select count(*)::integer from (select distinct d.user_id from public.active_days d
        where d.day between s.starts_on and s.starts_on + s.days - 1) a
      where s.starts_on <= today and private.challenge_done_days(a.user_id, s) >= s.days),
    (select count(*)::integer from public.challenge_badges b where b.season_id = s.id),
    s.created_at
  from public.challenge_seasons s
  order by s.starts_on desc
  limit 30;
end $$;
revoke all on function public.admin_list_challenges() from public, anon, authenticated;
grant execute on function public.admin_list_challenges() to authenticated;

-- A season that has not begun can be taken back, with the notice everyone already has of it.
create function public.admin_cancel_challenge(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_app_admin(); season public.challenge_seasons%rowtype; reader uuid;
begin
  select * into season from public.challenge_seasons c where c.id = p_id;
  if season.id is null then raise exception 'challenge not found'; end if;
  if season.starts_on <= private.challenge_day(now()) then raise exception 'challenge already started'; end if;
  update public.reminders r set status = 'canceled'
    where r.idempotency_key like 'challenge:' || season.id::text || ':%' and r.status = 'pending';
  for reader in
    with gone as (delete from public.notifications n where n.dedupe_key like 'challenge:' || season.id::text || ':%' returning n.user_id)
    select distinct g.user_id from gone g
  loop
    perform private.emit(reader, 'notifications');
  end loop;
  delete from public.challenge_seasons c where c.id = season.id;
  perform private.log_admin(me, 'challenge.cancel', 'season', season.id::text, jsonb_build_object('title', season.title, 'starts_on', season.starts_on));
end $$;
revoke all on function public.admin_cancel_challenge(uuid) from public, anon, authenticated;
grant execute on function public.admin_cancel_challenge(uuid) to authenticated;

-- 8. ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- The last fourteen days, Vietnam's days, real members only (no test or crowd account): who joined, what was made,
-- and of those who joined 8 to 30 days ago, how many came back the next day and within a week.
create function public.admin_trends() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  zone constant text := 'Asia/Ho_Chi_Minh';
  today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  since timestamptz := ((now() at time zone 'Asia/Ho_Chi_Minh')::date - 13)::timestamp at time zone 'Asia/Ho_Chi_Minh';
begin
  perform private.assert_app_admin();
  return jsonb_build_object(
    'daily', (
      with days as (select x::date as day from generate_series(today - 13, today, interval '1 day') x),
      others as (select p.id from public.profiles p where not private.counted_user(p.id)),
      joined as (select (p.created_at at time zone zone)::date as day, count(*) as n from public.profiles p
        where p.created_at >= since and private.counted_user(p.id) group by 1),
      photos as (select (m.created_at at time zone zone)::date as day, count(*) as n from public.moments m
        where m.created_at >= since and m.owner_id not in (select o.id from others o) group by 1),
      said as (select (m.created_at at time zone zone)::date as day, count(*) as n from public.messages m
        where m.created_at >= since and m.sender_id not in (select o.id from others o) group by 1),
      posted as (select (f.created_at at time zone zone)::date as day, count(*) as n from public.feed_posts f
        where f.created_at >= since and f.author_id not in (select o.id from others o) group by 1),
      sat as (select d.day, sum(d.seconds) / 60 as n from public.meditation_days d
        where d.day >= today - 13 and d.user_id not in (select o.id from others o) group by 1),
      wished as (select (w.created_at at time zone zone)::date as day, count(*) as n from public.bodhi_wishes w
        where w.created_at >= since and w.user_id not in (select o.id from others o) group by 1)
      select coalesce(jsonb_agg(jsonb_build_object(
        'day', d.day, 'signups', coalesce(j.n, 0), 'moments', coalesce(ph.n, 0), 'messages', coalesce(s.n, 0),
        'posts', coalesce(po.n, 0), 'practice_minutes', coalesce(sa.n, 0), 'wishes', coalesce(w.n, 0)) order by d.day), '[]')
      from days d
      left join joined j on j.day = d.day left join photos ph on ph.day = d.day left join said s on s.day = d.day
      left join posted po on po.day = d.day left join sat sa on sa.day = d.day left join wished w on w.day = d.day),
    'retention', (
      with cohort as (
        select p.id, (p.created_at at time zone zone)::date as joined from public.profiles p
        where p.created_at >= ((today - 30)::timestamp at time zone zone) and p.created_at < ((today - 7)::timestamp at time zone zone)
          and private.counted_user(p.id))
      select jsonb_build_object(
        'cohort', count(*),
        'd1', count(*) filter (where exists(select 1 from public.active_days d where d.user_id = c.id and d.day = c.joined + 1)),
        'd7', count(*) filter (where exists(select 1 from public.active_days d where d.user_id = c.id and d.day between c.joined + 1 and c.joined + 7)))
      from cohort c)
  );
end $$;
revoke all on function public.admin_trends() from public, anon, authenticated;
grant execute on function public.admin_trends() to authenticated;

-- 9. ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- 0121's week, with the week's own photos, newest first (24 at most), each with how many reactions it had.
create or replace function public.my_week_recap() returns jsonb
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
      + (select count(*) from public.feed_reactions r join public.feed_posts f on f.id = r.post_id where f.author_id = me and r.created_at >= since),
    'photos', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'path', x.path, 'width', x.width, 'height', x.height,
        'caption', x.caption, 'created_at', x.created_at, 'reactions', x.reactions) order by x.created_at desc), '[]')
      from (select m.id, m.path, m.width, m.height, m.caption, m.created_at,
              (select count(*) from public.moment_reactions r where r.moment_id = m.id) as reactions
            from public.moments m where m.owner_id = me and m.created_at >= since
            order by m.created_at desc limit 24) x)
  );
end $$;

-- 2b. ────────────────────────────────────────────────────────────────────────────────────────────────────
-- 0107's taking back of a message, and now in Kênh chung too: since 0120 its line in everyone's inbox carries
-- the words ("Bình: …"). A message taken back by its writer or by an admin leaves no words there.
create or replace function public.delete_message(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); msg public.messages%rowtype; conv public.conversations%rowtype;
  sender_name text; words text; recipient uuid; touched boolean;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into msg from public.messages m where m.id = p_id;
  if msg.id is null or not private.is_participant(msg.conversation_id, me) then raise exception 'message not found'; end if;
  select * into conv from public.conversations c where c.id = msg.conversation_id;
  if conv.kind = 'room' and not private.room_is_open(conv.id) then raise exception 'conversation closed'; end if;
  if msg.sender_id <> me
     and not (conv.kind = 'group' and exists(
       select 1 from public.group_memberships g where g.group_id = conv.group_id and g.user_id = me and g.role in ('owner', 'admin')))
     and not (conv.kind = 'room' and conv.owner_id = me)
     and not (conv.kind = 'public' and private.is_app_admin(me)) then
    raise exception 'message not found';
  end if;
  if msg.deleted_at is not null then return; end if;

  -- What the notifications show of it, as write_message made it (0107), before the words are gone.
  sender_name := private.name_here(msg.conversation_id, msg.sender_id);
  words := left(regexp_replace(private.message_preview(msg), '\s+', ' ', 'g'), 160);

  update public.messages set body = '', deleted_at = now(), edited_at = null, attachments = null, ref_path = null, ref_title = null where id = p_id;
  delete from public.message_reactions r where r.message_id = p_id;
  delete from public.message_pins p where p.message_id = p_id;

  if conv.kind = 'public' then
    -- Kênh chung tells everyone with the words (0120): take them out of every line that still shows them, and
    -- leave unsent every push of them still waiting.
    for recipient in
      with changed as (
        update public.notifications n set body = sender_name || ': Tin nhắn đã thu hồi'
        where n.dedupe_key like 'chat:' || msg.conversation_id::text || ':%' and n.body = sender_name || ': ' || words
        returning n.user_id)
      select distinct c.user_id from changed c
    loop
      update public.reminders r set status = 'canceled'
      where r.idempotency_key = 'chat:' || msg.conversation_id::text || ':' || recipient::text and r.status = 'pending';
      perform private.emit(recipient, 'notifications');
    end loop;
  else
    for recipient in select private.participants(msg.conversation_id) loop
      continue when recipient = msg.sender_id;
      touched := false;
      update public.notifications n
      set body = case when conv.kind = 'direct' then 'Tin nhắn đã thu hồi' else sender_name || ': Tin nhắn đã thu hồi' end
      -- Exactly as it was written there: the same words from someone else in the group are left alone.
      where n.dedupe_key = 'chat:' || msg.conversation_id::text || ':' || recipient::text
        and n.body = case when conv.kind = 'direct' then words else sender_name || ': ' || words end;
      if found then
        touched := true;
        update public.reminders r set status = 'canceled'
        where r.idempotency_key = 'chat:' || msg.conversation_id::text || ':' || recipient::text and r.status = 'pending';
      end if;
      update public.reminders r set status = 'canceled'
      where r.idempotency_key = 'mention:' || p_id::text || ':' || recipient::text and r.status = 'pending';
      delete from public.notifications n where n.dedupe_key = 'mention:' || p_id::text || ':' || recipient::text;
      if found then touched := true; end if;
      if touched then perform private.emit(recipient, 'notifications'); end if;
    end loop;
  end if;
  perform private.emit_chat(msg.conversation_id);
end $$;
