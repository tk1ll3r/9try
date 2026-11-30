-- Before opening to the public (plan "Giai đoạn 1"): what the landing page shows, what the app learns about its own
-- errors, how people report what should not be there and how the admin acts on it, and some cleanup.
--   1. Landing page: actions per hour of the day (Vietnam time) over the last 50 days, kept in the one metrics row
--      and refreshed every half hour, so a visitor's page reads it in one lookup. A page view counts once per
--      visitor per 30 minutes.
--   2. Errors the app meets on people's devices, and what the Content-Security-Policy blocks: grouped by kind,
--      kept 30 days, read by the admin (0122).
--   3. Reports of a message in the public channel, a wish on the Bodhi tree, or a post; the admin removes it,
--      dismisses the report, and can keep the writer out of the public channel for a while.
--   4. Permissive policies of old tables merged into one per command; the positions of a shared location were
--      readable by the recipient of any other session (an unqualified `session_id`); foreign keys of social
--      tables get the index their cascades need.

-- 1. ─────────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.public_site_metrics
  add column hourly_activity integer[] not null default array_fill(0, array[24]),
  add column hourly_updated_at timestamptz;

-- Test and crowd accounts are not people; their actions are not counted.
create function private.counted_user(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists(select 1 from auth.users u where u.id = p_user_id and u.email like '%@test.invalid')
     and not exists(select 1 from public.profiles p where p.id = p_user_id and p.username like 'crowd\_%')
$$;
revoke all on function private.counted_user(uuid) from public, anon, authenticated;

-- What a visitor counted for when they opened the landing page: a hash of their address with a secret salt, never the address.
create table private.landing_view_marks (
  mark text primary key,
  seen_at timestamptz not null default now()
);
create table private.landing_salt (singleton boolean primary key default true check (singleton), salt text not null);
insert into private.landing_salt(salt) values (replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));

create function private.refresh_public_hourly_activity() returns void
language plpgsql security definer set search_path = '' as $$
declare since timestamptz := now() - interval '50 days'; hours integer[];
begin
  with acts as (
    select m.sender_id as who, m.created_at as at from public.messages m where m.created_at > since
    union all select o.owner_id, o.created_at from public.moments o where o.created_at > since
    union all select f.author_id, f.created_at from public.feed_posts f where f.created_at > since
    union all select c.author_id, c.created_at from public.feed_comments c where c.created_at > since
    union all select r.user_id, r.created_at from public.moment_reactions r where r.created_at > since
    union all select r.user_id, r.created_at from public.feed_reactions r where r.created_at > since
    union all select s.user_id, s.started_at from public.meditation_sessions s where s.started_at > since
    union all select w.user_id, w.created_at from public.bodhi_wishes w where w.created_at > since
  ), people as (
    select distinct a.who from acts a
  ), counted as (
    select p.who from people p where private.counted_user(p.who)
  ), per_hour as (
    select extract(hour from a.at at time zone 'Asia/Ho_Chi_Minh')::integer as hour, count(*)::integer as n
    from acts a join counted c on c.who = a.who group by 1
  )
  select array_agg(coalesce(p.n, 0) order by h.hour) into hours
  from generate_series(0, 23) as h(hour) left join per_hour p on p.hour = h.hour;

  update public.public_site_metrics m set hourly_activity = hours, hourly_updated_at = now() where m.singleton;
  delete from private.landing_view_marks v where v.seen_at < now() - interval '1 day';
end $$;
revoke all on function private.refresh_public_hourly_activity() from public, anon, authenticated;

drop function public.get_public_site_metrics();
create function public.get_public_site_metrics()
returns table(total_users bigint, total_visits bigint, hourly_activity integer[])
language sql stable security definer set search_path = '' as $$
  select metrics.total_users, metrics.landing_page_views, metrics.hourly_activity
  from public.public_site_metrics as metrics
  where metrics.singleton
$$;
revoke all on function public.get_public_site_metrics() from public, anon, authenticated;
grant execute on function public.get_public_site_metrics() to anon;

drop function public.record_public_landing_view();
create function public.record_public_landing_view()
returns table(total_users bigint, total_visits bigint, hourly_activity integer[])
language plpgsql volatile security definer set search_path = '' as $$
declare headers jsonb; address text; counts boolean := true;
begin
  begin
    headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then headers := null;
  end;
  address := nullif(trim(split_part(coalesce(headers->>'cf-connecting-ip', headers->>'x-forwarded-for', headers->>'x-real-ip', ''), ',', 1)), '');
  if address is not null then
    insert into private.landing_view_marks(mark, seen_at)
    values (encode(sha256(convert_to((select s.salt from private.landing_salt s) || ':' || address, 'UTF8')), 'hex'), now())
    on conflict (mark) do update set seen_at = excluded.seen_at
      where private.landing_view_marks.seen_at < now() - interval '30 minutes';
    counts := found;
  end if;

  if counts then
    update public.public_site_metrics as metrics
    set landing_page_views = metrics.landing_page_views + 1
    where metrics.singleton
    returning metrics.total_users, metrics.landing_page_views, metrics.hourly_activity into total_users, total_visits, hourly_activity;
  else
    select metrics.total_users, metrics.landing_page_views, metrics.hourly_activity into total_users, total_visits, hourly_activity
    from public.public_site_metrics as metrics where metrics.singleton;
  end if;
  if total_users is null then raise exception 'public site metrics are not initialized'; end if;
  return next;
end $$;
revoke all on function public.record_public_landing_view() from public, anon, authenticated;
grant execute on function public.record_public_landing_view() to anon;

select private.refresh_public_hourly_activity();

-- 2. ─────────────────────────────────────────────────────────────────────────────────────────────────────
create table private.client_errors (
  fingerprint text primary key,
  kind text not null check (kind in ('error', 'rejection', 'boundary', 'csp')),
  message text not null,
  stack text,
  path text,
  release text,
  agent text,
  count integer not null default 1,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create index client_errors_recent on private.client_errors(last_seen desc);

-- Anyone may report, signed in or not (the landing page breaks too): it is a count per kind of error, with
-- room for at most 5,000 new kinds a day, so a flood of made-up errors cannot fill the database.
create function public.report_client_error(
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
  set count = e.count + 1, last_seen = now(), path = coalesce(v_path, e.path),
      release = coalesce(nullif(left(p_release, 40), ''), e.release), agent = coalesce(nullif(left(p_agent, 60), ''), e.agent)
  where e.fingerprint = v_print;
  if found then return; end if;
  if (select count(*) from private.client_errors e where e.first_seen > now() - interval '1 day') >= 5000 then return; end if;
  insert into private.client_errors(fingerprint, kind, message, stack, path, release, agent)
  values (v_print, v_kind, v_message, v_stack, v_path, nullif(left(p_release, 40), ''), nullif(left(p_agent, 60), ''))
  on conflict (fingerprint) do update set count = private.client_errors.count + 1, last_seen = now();
end $$;
revoke all on function public.report_client_error(text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.report_client_error(text, text, text, text, text, text) to anon, authenticated;

-- 3. ─────────────────────────────────────────────────────────────────────────────────────────────────────
create table public.content_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  target_kind text not null check (target_kind in ('message', 'wish', 'feed_post')),
  target_id uuid not null,
  target_owner uuid references public.profiles(id) on delete set null,
  reason text not null check (reason in ('spam', 'harassment', 'inappropriate', 'other')),
  note text check (char_length(note) <= 300),
  -- What it said when it was reported, so the admin can judge it after it is gone.
  excerpt text,
  status text not null default 'open' check (status in ('open', 'removed', 'dismissed')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid,
  unique (reporter_id, target_kind, target_id)
);
create index content_reports_open on public.content_reports(target_kind, target_id) where status = 'open';
create index content_reports_by_owner on public.content_reports(target_owner);
create index content_reports_by_reporter on public.content_reports(reporter_id, created_at desc);
alter table public.content_reports enable row level security;
revoke all on public.content_reports from anon, authenticated;

create table public.public_chat_mutes (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  muted_until timestamptz not null,
  reason text check (char_length(reason) <= 200),
  muted_by uuid,
  created_at timestamptz not null default now()
);
alter table public.public_chat_mutes enable row level security;
revoke all on public.public_chat_mutes from anon, authenticated;

create function public.report_content(p_kind text, p_id uuid, p_reason text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); owner uuid; words text; admin uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_reason is null or p_reason not in ('spam', 'harassment', 'inappropriate', 'other') then raise exception 'invalid report'; end if;
  if p_kind = 'message' then
    select m.sender_id, m.body into owner, words from public.messages m join public.conversations c on c.id = m.conversation_id
    where m.id = p_id and c.kind = 'public' and m.deleted_at is null;
  elsif p_kind = 'wish' then
    select w.user_id, w.body into owner, words from public.bodhi_wishes w
    where w.id = p_id and w.removed_at is null and w.visibility in ('public', 'anonymous');
  elsif p_kind = 'feed_post' then
    select f.author_id, f.body into owner, words from public.feed_posts f where f.id = p_id and private.can_see_feed_post(p_id, me);
  else
    raise exception 'invalid report';
  end if;
  if owner is null then raise exception 'report target not found'; end if;
  if owner = me then raise exception 'invalid report'; end if;
  if (select count(*) from public.content_reports r where r.reporter_id = me and r.created_at > now() - interval '1 day') >= 10 then
    raise exception 'report limit reached';
  end if;

  insert into public.content_reports(reporter_id, target_kind, target_id, target_owner, reason, note, excerpt)
  values (me, p_kind, p_id, owner, p_reason, nullif(left(trim(coalesce(p_note, '')), 300), ''), left(coalesce(words, ''), 300))
  on conflict (reporter_id, target_kind, target_id) do nothing;
  if not found then return; end if;

  -- One line per reported thing in each admin's inbox, brought up again by each new report.
  for admin in select g.user_id from public.feature_grants g where g.feature = 'app_admin' and g.revoked_at is null loop
    perform private.notify(admin, 'admin_report', 'Báo cáo nội dung mới',
      case p_kind when 'message' then 'Một tin nhắn ở Kênh chung bị báo cáo.' when 'wish' then 'Một điều ước bị báo cáo.' else 'Một bài viết bị báo cáo.' end,
      '/admin', 'report:' || p_kind || ':' || p_id::text);
  end loop;
end $$;
revoke all on function public.report_content(text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.report_content(text, uuid, text, text) to authenticated;

create function public.mute_public_chat_user(p_user_id uuid, p_minutes integer, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null or not private.is_app_admin(me) then raise exception 'not allowed'; end if;
  if p_user_id is null or p_minutes is null or p_minutes < 0 or p_minutes > 43200 then raise exception 'invalid mute'; end if;
  if p_minutes = 0 then
    delete from public.public_chat_mutes m where m.user_id = p_user_id;
  else
    insert into public.public_chat_mutes(user_id, muted_until, reason, muted_by)
    values (p_user_id, now() + make_interval(mins => p_minutes), nullif(left(trim(coalesce(p_reason, '')), 200), ''), me)
    on conflict (user_id) do update set muted_until = excluded.muted_until, reason = excluded.reason, muted_by = excluded.muted_by, created_at = now();
  end if;
end $$;
revoke all on function public.mute_public_chat_user(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.mute_public_chat_user(uuid, integer, text) to authenticated;

-- What is reported and still waiting, one line per reported thing, for the admin.
create function public.admin_list_reports(p_status text default 'open')
returns table(
  target_kind text, target_id uuid, reports integer, reasons text[], note text, excerpt text, first_at timestamptz, last_at timestamptz,
  owner_id uuid, owner_name text, muted_until timestamptz, status text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_app_admin((select auth.uid())) then raise exception 'not allowed'; end if;
  return query
  select r.target_kind, r.target_id, count(*)::integer, array_agg(distinct r.reason order by r.reason),
    (array_agg(r.note order by r.created_at desc) filter (where r.note is not null))[1], max(r.excerpt),
    min(r.created_at), max(r.created_at), r.target_owner, private.display_name_of(r.target_owner),
    (select m.muted_until from public.public_chat_mutes m where m.user_id = r.target_owner and m.muted_until > now()),
    min(r.status)
  from public.content_reports r
  where r.status = coalesce(nullif(p_status, ''), 'open')
  group by r.target_kind, r.target_id, r.target_owner
  order by max(r.created_at) desc
  limit 100;
end $$;
revoke all on function public.admin_list_reports(text) from public, anon, authenticated;
grant execute on function public.admin_list_reports(text) to authenticated;

-- The admin's answer to a reported thing: remove it, or leave it; either way the writer may be kept out of the
-- public channel for a while. Every report of that thing is closed, and its line leaves the admins' inboxes.
create function public.admin_resolve_report(p_kind text, p_id uuid, p_action text, p_mute_minutes integer default 0) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); owner uuid; reader uuid; path text;
begin
  if me is null or not private.is_app_admin(me) then raise exception 'not allowed'; end if;
  if p_action not in ('remove', 'dismiss') or p_kind not in ('message', 'wish', 'feed_post') then raise exception 'invalid report'; end if;
  select r.target_owner into owner from public.content_reports r where r.target_kind = p_kind and r.target_id = p_id limit 1;

  if p_action = 'remove' then
    if p_kind = 'message' then
      if exists(select 1 from public.messages m where m.id = p_id and m.deleted_at is null) then perform public.delete_message(p_id); end if;
    elsif p_kind = 'wish' then
      update public.bodhi_wishes w set removed_at = now() where w.id = p_id and w.removed_at is null;
      perform private.emit_bodhi_tree();
    else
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
  end if;

  if coalesce(p_mute_minutes, 0) > 0 and owner is not null then
    perform public.mute_public_chat_user(owner, p_mute_minutes, 'report');
  end if;

  update public.content_reports r set status = case when p_action = 'remove' then 'removed' else 'dismissed' end,
    resolved_at = now(), resolved_by = me
  where r.target_kind = p_kind and r.target_id = p_id and r.status = 'open';
  update public.reminders r set status = 'canceled'
    where r.idempotency_key = 'report:' || p_kind || ':' || p_id::text and r.status = 'pending';
  for reader in
    with seen as (update public.notifications n set read_at = now()
      where n.dedupe_key = 'report:' || p_kind || ':' || p_id::text and n.read_at is null returning n.user_id)
    select distinct s.user_id from seen s
  loop
    perform private.emit(reader, 'notifications');
  end loop;
end $$;
revoke all on function public.admin_resolve_report(text, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.admin_resolve_report(text, uuid, text, integer) to authenticated;

-- The writer of a public-channel message, the same as 0117, and kept out while muted.
create or replace function private.write_message(
  p_id uuid, p_conversation_id uuid, p_body text, p_reply_to_id uuid, p_attachments jsonb, p_ref_path text, p_ref_title text,
  p_mentions jsonb default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); conv public.conversations%rowtype; heading text; recipient uuid;
  text_body text := trim(coalesce(p_body, '')); files jsonb; card text := nullif(trim(coalesce(p_ref_path, '')), '');
  item jsonb; tag_name text; target uuid; tags jsonb := '[]'::jsonb; named uuid[] := '{}'; everyone boolean := false;
  sender_name text; sender_face text; words text; v_title text; v_body text; v_path text := '/chat/' || p_conversation_id::text; v_key text; pushed boolean := false;
  was_read boolean;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into conv from public.conversations c where c.id = p_conversation_id;
  if conv.id is null or not private.is_participant(p_conversation_id, me) then raise exception 'not a participant'; end if;
  if not private.conversation_is_open(p_conversation_id) then raise exception 'conversation closed'; end if;
  -- An admin can keep someone out of the public channel for a while (mute_public_chat_user).
  if conv.kind = 'public' and exists(select 1 from public.public_chat_mutes m where m.user_id = me and m.muted_until > now()) then
    raise exception 'public chat muted';
  end if;
  if p_reply_to_id is not null and not exists(select 1 from public.messages m where m.id = p_reply_to_id and m.conversation_id = p_conversation_id) then
    raise exception 'message not found';
  end if;
  if conv.kind = 'public' and not exists(select 1 from public.messages m where m.id = p_id) and (
    select count(*) from public.messages m
    where m.conversation_id = p_conversation_id and m.sender_id = me and m.created_at > clock_timestamp() - interval '10 seconds') >= 5 then
    raise exception 'slow down';
  end if;

  if p_attachments is not null and jsonb_typeof(p_attachments) = 'array' and jsonb_array_length(p_attachments) > 0 then
    if jsonb_array_length(p_attachments) > 6
       or exists(
         select 1 from jsonb_array_elements(p_attachments) x
         where coalesce(x->>'path', '') not like p_conversation_id::text || '/' || p_id::text || '/%'
            or coalesce(x->>'width', '') !~ '^[1-9][0-9]{0,3}$' or coalesce(x->>'height', '') !~ '^[1-9][0-9]{0,3}$'
            or (
              not exists(select 1 from storage.objects o where o.bucket_id = 'chat' and o.name = x->>'path' and o.owner_id = me::text)
              and not exists(select 1 from public.media_objects mo where mo.bucket = 'chat' and mo.path = x->>'path' and mo.owner_id = me)
            ))
       or (select count(*) <> count(distinct x->>'path') from jsonb_array_elements(p_attachments) x) then
      raise exception 'invalid attachment';
    end if;
    select jsonb_agg(jsonb_build_object('path', x->>'path', 'width', (x->>'width')::integer, 'height', (x->>'height')::integer)) into files
    from jsonb_array_elements(p_attachments) x;
  end if;
  if card is not null and (card !~ '^/[A-Za-z0-9_/-]*$' or card ~ '//' or length(card) > 200) then raise exception 'invalid card'; end if;
  if text_body = '' and files is null and card is null then raise exception 'invalid message'; end if;
  if length(text_body) > 4000 then raise exception 'invalid message'; end if;

  if conv.kind in ('group', 'room') and p_mentions is not null and jsonb_typeof(p_mentions) = 'array' then
    for item in select x from jsonb_array_elements(p_mentions) x limit 50 loop
      continue when jsonb_typeof(item) <> 'object';
      tag_name := trim(coalesce(item->>'name', ''));
      continue when tag_name = '' or length(tag_name) > 80 or position('@' || tag_name in text_body) = 0;
      if item->'id' is null or jsonb_typeof(item->'id') = 'null' then
        continue when everyone;
        everyone := true;
        tags := tags || jsonb_build_array(jsonb_build_object('id', null, 'name', tag_name));
      else
        target := null;
        begin target := (item->>'id')::uuid; exception when others then target := null; end;
        continue when target is null or target = me or target = any(named) or not private.is_participant(p_conversation_id, target);
        named := named || target;
        tags := tags || jsonb_build_array(jsonb_build_object('id', target, 'name', tag_name));
      end if;
    end loop;
  end if;

  insert into public.messages(id, conversation_id, sender_id, body, reply_to_id, kind, attachments, ref_path, ref_title, mentions)
  values (p_id, p_conversation_id, me, text_body, p_reply_to_id,
    case when files is not null then 'photo' when card is not null then 'card' else 'text' end,
    files, card, case when card is not null then nullif(left(trim(coalesce(p_ref_title, '')), 120), '') end,
    nullif(tags, '[]'::jsonb))
  on conflict (id) do nothing;
  if not found then return; end if;

  update public.conversations c set last_message_at = clock_timestamp() where c.id = p_conversation_id;
  insert into public.conversation_reads(conversation_id, user_id) values (p_conversation_id, me)
  on conflict (conversation_id, user_id) do update set last_read_at = clock_timestamp();

  if conv.kind = 'public' then
    perform private.emit_conversation(p_conversation_id);
    return;
  end if;

  sender_name := private.name_here(p_conversation_id, me);
  select p.avatar_thumb into sender_face from public.profiles p where p.id = me;
  if conv.kind = 'group' then
    select g.name into heading from public.groups g where g.id = conv.group_id;
  elsif conv.kind = 'room' then
    heading := conv.title;
  end if;
  select left(regexp_replace(private.message_preview(m), '\s+', ' ', 'g'), 160) into words from public.messages m where m.id = p_id;

  for recipient in select private.participants(p_conversation_id) loop
    perform private.emit(recipient, 'chat');
    continue when recipient = me;
    if recipient = any(named) or (everyone and not private.is_muted(p_conversation_id, recipient)) then
      insert into public.notifications(user_id, category, title, body, action_path, dedupe_key, icon)
      values (recipient, 'chat_mention', sender_name || ' nhắc đến bạn trong ' || coalesce(heading, 'nhóm'), words, v_path,
        'mention:' || p_id::text || ':' || recipient::text, sender_face)
      on conflict (dedupe_key) do nothing;
      continue;
    end if;
    continue when private.is_muted(p_conversation_id, recipient);
    v_title := case when conv.kind = 'direct' then sender_name else coalesce(heading, sender_name) end;
    v_body := case when conv.kind = 'direct' then words else sender_name || ': ' || words end;
    v_key := 'chat:' || p_conversation_id::text || ':' || recipient::text;
    select n.read_at is not null into was_read from public.notifications n where n.dedupe_key = v_key;
    insert into public.notifications(user_id, category, title, body, action_path, dedupe_key, icon)
    values (recipient, 'chat_message', v_title, v_body, v_path, v_key, sender_face)
    on conflict (dedupe_key) do update
      set title = excluded.title, body = excluded.body, icon = excluded.icon, action_path = excluded.action_path, read_at = null, created_at = now();
    insert into public.reminders(user_id, category, due_at, payload, idempotency_key)
    values (recipient, 'chat_message', now(), jsonb_build_object('title', v_title, 'body', v_body, 'action_path', v_path), v_key)
    on conflict (idempotency_key) do update
      set status = 'pending', attempts = 0, due_at = now(), delivered_at = null, payload = excluded.payload, last_error = null;
    if was_read then perform private.emit(recipient, 'notifications'); end if;
    pushed := true;
  end loop;
  if pushed then perform private.kick_push_worker(); end if;
end $$;
revoke all on function private.write_message(uuid, uuid, text, uuid, jsonb, text, text, jsonb) from public, anon, authenticated;

-- 4. ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- Shared locations (the map is out of the app; its data stays). One policy per command.
drop policy if exists location_sessions_owner on public.location_sessions;
drop policy if exists location_sessions_recipient_read on public.location_sessions;
create policy location_sessions_read on public.location_sessions for select to authenticated using (
  owner_id = (select auth.uid())
  or (stopped_at is null and expires_at > now() and public.is_location_recipient(id)));
create policy location_sessions_insert on public.location_sessions for insert to authenticated with check (owner_id = (select auth.uid()));
create policy location_sessions_update on public.location_sessions for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy location_sessions_delete on public.location_sessions for delete to authenticated using (owner_id = (select auth.uid()));

drop policy if exists location_positions_owner_write on public.location_positions;
drop policy if exists location_positions_recipient_read on public.location_positions;
-- Before: the recipient check compared the session with the recipient row's own session, not this position's,
-- so the recipient of any live session could read the positions of every live session.
create policy location_positions_read on public.location_positions for select to authenticated using (
  exists(select 1 from public.location_sessions s
    where s.id = location_positions.session_id and s.stopped_at is null and s.expires_at > now()
      and (s.owner_id = (select auth.uid())
        or exists(select 1 from public.location_recipients r where r.session_id = s.id and r.user_id = (select auth.uid())))));
create policy location_positions_write on public.location_positions for insert to authenticated with check (
  exists(select 1 from public.location_sessions s
    where s.id = location_positions.session_id and s.owner_id = (select auth.uid()) and s.stopped_at is null and s.expires_at > now()));
create policy location_positions_update on public.location_positions for update to authenticated
  using (exists(select 1 from public.location_sessions s
    where s.id = location_positions.session_id and s.owner_id = (select auth.uid()) and s.stopped_at is null and s.expires_at > now()))
  with check (exists(select 1 from public.location_sessions s
    where s.id = location_positions.session_id and s.owner_id = (select auth.uid()) and s.stopped_at is null and s.expires_at > now()));
create policy location_positions_delete on public.location_positions for delete to authenticated using (
  exists(select 1 from public.location_sessions s where s.id = location_positions.session_id and s.owner_id = (select auth.uid())));

-- Notes (out of the app since 0081; their rows stay).
drop policy if exists notes_owner on public.personal_notes;
drop policy if exists notes_shared_read on public.personal_notes;
drop policy if exists notes_shared_edit on public.personal_notes;
create policy notes_read on public.personal_notes for select to authenticated
  using (owner_id = (select auth.uid()) or public.can_read_shared_note(id));
create policy notes_insert on public.personal_notes for insert to authenticated with check (owner_id = (select auth.uid()));
create policy notes_update on public.personal_notes for update to authenticated
  using (owner_id = (select auth.uid()) or public.can_edit_shared_note(id))
  with check (owner_id = (select auth.uid()) or public.can_edit_shared_note(id));
create policy notes_delete on public.personal_notes for delete to authenticated using (owner_id = (select auth.uid()));

-- Foreign keys of social tables that a deleted account or post cascades through.
create index if not exists bodhi_wish_blessings_by_user on public.bodhi_wish_blessings(user_id);
create index if not exists conversation_nicknames_by_user on public.conversation_nicknames(user_id);
create index if not exists conversation_nicknames_by_setter on public.conversation_nicknames(set_by);
create index if not exists feed_comment_hearts_by_user on public.feed_comment_hearts(user_id);
create index if not exists feed_comments_by_reply on public.feed_comments(reply_to) where reply_to is not null;
create index if not exists feed_reposts_by_post on public.feed_reposts(post_id);
create index if not exists moments_by_relationship_user on public.moments(relationship_user_id) where relationship_user_id is not null;
create index if not exists group_invites_by_creator on public.group_invites(created_by);
create index if not exists friend_relationship_events_by_actor on public.friend_relationship_events(actor_id);
create index if not exists friend_relationship_events_by_user_b on public.friend_relationship_events(user_b_id);
create index if not exists friend_relationships_by_creator on public.friend_relationships(created_by);
create index if not exists schedule_grants_by_request on public.schedule_grants(request_id);
create index if not exists location_sessions_by_owner on public.location_sessions(owner_id);

do $$
begin
  perform cron.schedule('public-hourly-activity', '17,47 * * * *', 'select private.refresh_public_hourly_activity()');
  perform cron.schedule('purge-client-errors', '23 4 * * *', $q$delete from private.client_errors where last_seen < now() - interval '30 days'$q$);
exception when others then
  raise warning 'pg_cron is unavailable (%). The landing page then shows the hours as of this migration.', sqlerrm;
end $$;
