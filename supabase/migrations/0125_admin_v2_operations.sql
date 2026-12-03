-- Admin Console v2 operations (plan 2026-12-02):
--   1. Live runtime controls (`public.app_runtime_config`): global announcement banner, public channel mode
--      ('open' | 'username_only' | 'locked'), public channel slow-mode (0/10/30/60s), and newcomer welcome toggle.
--      Enforced directly in SQL (`private.write_message` & `private.welcome_new_member`) and audited in both
--      `private.admin_actions` and CryptoTrust's event chain.
--   2. Integrated Feedback Inbox (`admin_list_feedback`, `admin_mark_feedback`, `admin_reply_feedback`).
--   3. Groups & Global Pins management (`admin_list_groups`, `admin_archive_group`, `admin_list_pins`, `admin_unpin_content`).
--   4. Extended Member Filters (`no_username`, `no_push`, `no_friends`), Bulk Actions (`admin_bulk_action`),
--      and targeted Broadcast segments (`no_username`, `no_push`, `no_friends`).

-- 1. ─────────────────────────────────────────────────────────────────────────────────────────────────────
create table public.app_runtime_config (
  singleton boolean primary key default true check (singleton),
  banner_enabled boolean not null default false,
  banner_tone text not null default 'info' check (banner_tone in ('info', 'warn', 'promo')),
  banner_title text not null default '' check (char_length(banner_title) <= 120),
  banner_body text not null default '' check (char_length(banner_body) <= 280),
  banner_path text not null default '' check (banner_path = '' or (banner_path ~ '^/[A-Za-z0-9_/-]*$' and banner_path !~ '//' and char_length(banner_path) <= 160)),
  public_chat_mode text not null default 'open' check (public_chat_mode in ('open', 'username_only', 'locked')),
  public_chat_slow_seconds integer not null default 0 check (public_chat_slow_seconds in (0, 10, 30, 60)),
  public_welcome_enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
insert into public.app_runtime_config(singleton) values (true) on conflict do nothing;
alter table public.app_runtime_config enable row level security;
revoke all on public.app_runtime_config from public, anon, authenticated;

create function public.get_app_runtime_config() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'banner_enabled', c.banner_enabled,
    'banner_tone', c.banner_tone,
    'banner_title', c.banner_title,
    'banner_body', c.banner_body,
    'banner_path', c.banner_path,
    'public_chat_mode', c.public_chat_mode,
    'public_chat_slow_seconds', c.public_chat_slow_seconds,
    'public_welcome_enabled', c.public_welcome_enabled,
    'updated_at', c.updated_at,
    'updated_by_name', case when c.updated_by is not null then private.display_name_of(c.updated_by) end
  )
  from public.app_runtime_config c
  where c.singleton
$$;
revoke all on function public.get_app_runtime_config() from public, anon, authenticated;
grant execute on function public.get_app_runtime_config() to authenticated;

create function public.admin_update_runtime_config(p_patch jsonb, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_app_admin();
  v_reason text := trim(coalesce(p_reason, ''));
  v_patch jsonb := coalesce(p_patch, '{}'::jsonb);
  v_before jsonb;
  v_after jsonb;
  v_enabled boolean;
  v_tone text;
  v_title text;
  v_body text;
  v_path text;
  v_mode text;
  v_slow integer;
  v_welcome boolean;
  cur public.app_runtime_config%rowtype;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then
    raise exception 'a reason of 3 to 300 characters is required';
  end if;
  select * into cur from public.app_runtime_config c where c.singleton for update;
  v_before := jsonb_build_object(
    'banner_enabled', cur.banner_enabled,
    'banner_tone', cur.banner_tone,
    'banner_title', cur.banner_title,
    'banner_body', cur.banner_body,
    'banner_path', cur.banner_path,
    'public_chat_mode', cur.public_chat_mode,
    'public_chat_slow_seconds', cur.public_chat_slow_seconds,
    'public_welcome_enabled', cur.public_welcome_enabled
  );

  v_enabled := case when v_patch ? 'banner_enabled' then coalesce((v_patch->>'banner_enabled')::boolean, false) else cur.banner_enabled end;
  v_tone := case when v_patch ? 'banner_tone' then coalesce(nullif(trim(v_patch->>'banner_tone'), ''), 'info') else cur.banner_tone end;
  v_title := case when v_patch ? 'banner_title' then trim(coalesce(v_patch->>'banner_title', '')) else cur.banner_title end;
  v_body := case when v_patch ? 'banner_body' then trim(coalesce(v_patch->>'banner_body', '')) else cur.banner_body end;
  v_path := case when v_patch ? 'banner_path' then trim(coalesce(v_patch->>'banner_path', '')) else cur.banner_path end;
  v_mode := case when v_patch ? 'public_chat_mode' then coalesce(nullif(trim(v_patch->>'public_chat_mode'), ''), 'open') else cur.public_chat_mode end;
  v_slow := case when v_patch ? 'public_chat_slow_seconds' then coalesce((v_patch->>'public_chat_slow_seconds')::integer, 0) else cur.public_chat_slow_seconds end;
  v_welcome := case when v_patch ? 'public_welcome_enabled' then coalesce((v_patch->>'public_welcome_enabled')::boolean, true) else cur.public_welcome_enabled end;

  if v_tone not in ('info', 'warn', 'promo')
     or char_length(v_title) > 120 or char_length(v_body) > 280
     or (v_enabled and char_length(v_title) < 2)
     or (v_path <> '' and (v_path !~ '^/[A-Za-z0-9_/-]*$' or v_path like '%//%' or char_length(v_path) > 160))
     or v_mode not in ('open', 'username_only', 'locked')
     or v_slow not in (0, 10, 30, 60) then
    raise exception 'invalid runtime config';
  end if;

  update public.app_runtime_config
  set banner_enabled = v_enabled,
      banner_tone = v_tone,
      banner_title = v_title,
      banner_body = v_body,
      banner_path = v_path,
      public_chat_mode = v_mode,
      public_chat_slow_seconds = v_slow,
      public_welcome_enabled = v_welcome,
      updated_at = now(),
      updated_by = me
  where singleton;

  v_after := jsonb_build_object(
    'banner_enabled', v_enabled,
    'banner_tone', v_tone,
    'banner_title', v_title,
    'banner_body', v_body,
    'banner_path', v_path,
    'public_chat_mode', v_mode,
    'public_chat_slow_seconds', v_slow,
    'public_welcome_enabled', v_welcome
  );

  perform private.log_admin(me, 'config.update', 'config', 'runtime',
    jsonb_build_object('reason', v_reason, 'before', v_before, 'after', v_after));
  perform private.app_admin_account_event(me, me, 'config.update', v_reason,
    jsonb_build_object('before', v_before, 'after', v_after));
  return public.get_app_runtime_config();
end $$;
revoke all on function public.admin_update_runtime_config(jsonb, text) from public, anon, authenticated;
grant execute on function public.admin_update_runtime_config(jsonb, text) to authenticated;

-- Respect `public_welcome_enabled` in newcomer greeting trigger.
create or replace function private.welcome_new_member() returns trigger
language plpgsql security definer set search_path = '' as $$
declare hall uuid; message uuid := md5('welcome:' || new.id::text)::uuid; email text; enabled boolean;
begin
  select c.public_welcome_enabled into enabled from public.app_runtime_config c where c.singleton;
  if coalesce(enabled, true) = false then return null; end if;
  select u.email into email from auth.users u where u.id = new.id;
  if email is null or email ~* '\.(invalid|test|example|localhost)$' or not private.counted_user(new.id) then return null; end if;
  select c.id into hall from public.conversations c where c.kind = 'public';
  if hall is null then return null; end if;
  insert into public.messages(id, conversation_id, sender_id, body, kind, ref_path, ref_title)
  values (message, hall, new.id, 'Xin chào mọi người, mình vừa tham gia Gnouht Together 👋', 'card', '/chat/with/' || new.id::text, 'Nhắn lời chào')
  on conflict (id) do nothing;
  if not found then return null; end if;
  update public.conversations c set last_message_at = clock_timestamp() where c.id = hall;
  perform private.emit_conversation(hall);
  perform private.notify_public_channel(hall, new.id,
    coalesce(nullif(new.display_name, ''), 'Một người bạn') || ' vừa tham gia Gnouht Together', null);
  return null;
end $$;
revoke all on function private.welcome_new_member() from public, anon, authenticated;

-- Enforce `public_chat_mode` and `public_chat_slow_seconds` in `private.write_message` (admins bypass).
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
  cfg public.app_runtime_config%rowtype;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into conv from public.conversations c where c.id = p_conversation_id;
  if conv.id is null or not private.is_participant(p_conversation_id, me) then raise exception 'not a participant'; end if;
  if not private.conversation_is_open(p_conversation_id) then raise exception 'conversation closed'; end if;
  if conv.kind = 'public' and exists(select 1 from public.public_chat_mutes m where m.user_id = me and m.muted_until > now()) then
    raise exception 'public chat muted';
  end if;
  if conv.kind = 'public' and not private.is_app_admin(me) then
    select * into cfg from public.app_runtime_config c where c.singleton;
    if cfg.public_chat_mode = 'locked' then
      raise exception 'public chat locked';
    end if;
    if cfg.public_chat_mode = 'username_only'
       and not exists(select 1 from public.profiles p where p.id = me and coalesce(trim(p.username), '') <> '') then
      raise exception 'username required for public chat';
    end if;
    if coalesce(cfg.public_chat_slow_seconds, 0) > 0
       and not exists(select 1 from public.messages m where m.id = p_id)
       and exists(select 1 from public.messages m
         where m.conversation_id = p_conversation_id and m.sender_id = me
           and m.id <> md5('welcome:' || me::text)::uuid
           and m.created_at > clock_timestamp() - make_interval(secs => cfg.public_chat_slow_seconds)) then
      raise exception 'public chat slow mode';
    end if;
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
    select left(regexp_replace(private.message_preview(m), '\s+', ' ', 'g'), 160) into words from public.messages m where m.id = p_id;
    select p.avatar_thumb into sender_face from public.profiles p where p.id = me;
    perform private.notify_public_channel(p_conversation_id, me, private.name_here(p_conversation_id, me) || ': ' || words, sender_face);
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

-- 2. ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- Integrated Feedback Inbox in /admin
create function public.admin_list_feedback(p_state text default 'unread', p_limit integer default 60)
returns table(
  id uuid, sender_id uuid, sender_name text, sender_username text, sender_avatar text,
  message text, created_at timestamptz, read_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_app_admin();
  if coalesce(p_state, 'unread') not in ('unread', 'read', 'all') then raise exception 'invalid filter'; end if;
  return query
  select f.id, f.sender_id,
    coalesce(nullif(p.display_name, ''), p.username, 'Người dùng') as sender_name,
    p.username as sender_username,
    p.avatar_url as sender_avatar,
    f.message, f.created_at, f.read_at
  from public.admin_feedback f
  left join public.profiles p on p.id = f.sender_id
  where case coalesce(p_state, 'unread')
    when 'unread' then f.read_at is null
    when 'read' then f.read_at is not null
    else true end
  order by f.created_at desc
  limit least(greatest(coalesce(p_limit, 60), 1), 200);
end $$;
revoke all on function public.admin_list_feedback(text, integer) from public, anon, authenticated;
grant execute on function public.admin_list_feedback(text, integer) to authenticated;

create function public.admin_mark_feedback(p_ids uuid[], p_read boolean default true) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_app_admin();
  updated_count integer := 0;
begin
  if p_ids is null or cardinality(p_ids) = 0 then return 0; end if;
  update public.admin_feedback f
  set read_at = case when coalesce(p_read, true) then coalesce(f.read_at, now()) else null end
  where f.id = any(p_ids);
  get diagnostics updated_count = row_count;
  if updated_count > 0 then
    perform private.log_admin(me, case when coalesce(p_read, true) then 'feedback.read' else 'feedback.unread' end,
      'feedback', p_ids[1]::text, jsonb_build_object('count', updated_count));
  end if;
  return updated_count;
end $$;
revoke all on function public.admin_mark_feedback(uuid[], boolean) from public, anon, authenticated;
grant execute on function public.admin_mark_feedback(uuid[], boolean) to authenticated;

create function public.admin_reply_feedback(p_feedback_id uuid, p_reply text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_app_admin();
  v_reply text := trim(coalesce(p_reply, ''));
  item public.admin_feedback%rowtype;
begin
  if char_length(v_reply) < 2 or char_length(v_reply) > 300 then raise exception 'invalid reply'; end if;
  select * into item from public.admin_feedback f where f.id = p_feedback_id;
  if item.id is null then raise exception 'feedback not found'; end if;
  update public.admin_feedback f set read_at = coalesce(f.read_at, now()) where f.id = item.id;
  perform private.notify(item.sender_id, 'announcement', 'Phản hồi góp ý từ Gnouht Together', v_reply, '/feedback',
    'fbreply:' || item.id::text || ':' || extract(epoch from clock_timestamp())::bigint::text);
  perform private.log_admin(me, 'feedback.reply', 'user', item.sender_id::text,
    jsonb_build_object('feedback_id', item.id, 'reply', left(v_reply, 120)));
end $$;
revoke all on function public.admin_reply_feedback(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_reply_feedback(uuid, text) to authenticated;

-- 3. ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- Groups & Global Pins Management
create function public.admin_list_groups(p_query text default '', p_filter text default 'active', p_limit integer default 60)
returns table(
  id uuid, name text, description text, avatar_url text, owner_id uuid, owner_name text,
  member_count integer, message_count integer, moment_count integer, active_days integer,
  badge_tier text, archived_at timestamptz, created_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  q text := lower(trim(coalesce(p_query, '')));
  pattern text;
begin
  perform private.assert_app_admin();
  if coalesce(p_filter, 'active') not in ('active', 'empty', 'archived', 'all') then raise exception 'invalid filter'; end if;
  pattern := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
  select g.id, g.name, g.description, g.avatar_url, g.owner_id,
    private.display_name_of(g.owner_id) as owner_name,
    g.member_count,
    coalesce(ga.message_count, 0)::integer as message_count,
    coalesce(ga.moment_count, 0)::integer as moment_count,
    coalesce(ga.active_days, 0)::integer as active_days,
    coalesce(ga.badge_tier, 'none')::text as badge_tier,
    g.archived_at, g.created_at
  from public.groups g
  left join public.group_activity ga on ga.group_id = g.id
  where (q = '' or lower(g.name) like pattern or lower(coalesce(g.description, '')) like pattern)
    and case coalesce(p_filter, 'active')
      when 'active' then g.archived_at is null
      when 'empty' then g.archived_at is null and g.member_count <= 1 and coalesce(ga.message_count, 0) = 0
      when 'archived' then g.archived_at is not null
      else true end
  order by coalesce(ga.message_count, 0) desc, g.member_count desc, g.created_at desc
  limit least(greatest(coalesce(p_limit, 60), 1), 200);
end $$;
revoke all on function public.admin_list_groups(text, text, integer) from public, anon, authenticated;
grant execute on function public.admin_list_groups(text, text, integer) to authenticated;

create function public.admin_archive_group(p_group_id uuid, p_archive boolean, p_reason text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_app_admin();
  v_reason text := trim(coalesce(p_reason, ''));
  grp public.groups%rowtype;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then raise exception 'a reason of 3 to 300 characters is required'; end if;
  select * into grp from public.groups g where g.id = p_group_id;
  if grp.id is null then raise exception 'group not found'; end if;
  update public.groups set archived_at = case when coalesce(p_archive, true) then now() else null end where id = p_group_id;
  perform private.log_admin(me, case when coalesce(p_archive, true) then 'group.archive' else 'group.restore' end,
    'group', p_group_id::text, jsonb_build_object('name', grp.name, 'reason', v_reason));
end $$;
revoke all on function public.admin_archive_group(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.admin_archive_group(uuid, boolean, text) to authenticated;

create function public.admin_list_pins()
returns table(
  kind text, id uuid, conversation_id uuid, author_id uuid, author_name text,
  excerpt text, pinned_by_name text, pinned_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_app_admin();
  return query
  select 'feed_post'::text, fp.post_id, null::uuid, p.author_id, private.display_name_of(p.author_id),
    left(coalesce(nullif(trim(p.body), ''), case when p.photo_path is not null then '(ảnh)' else '(bài viết)' end), 180),
    case when fp.pinned_by is not null then private.display_name_of(fp.pinned_by) end,
    fp.pinned_at
  from public.feed_pins fp
  join public.feed_posts p on p.id = fp.post_id
  where fp.owner_id is null
  union all
  select 'channel_message'::text, mp.message_id, mp.conversation_id, m.sender_id, private.display_name_of(m.sender_id),
    left(coalesce(nullif(trim(m.body), ''), '(tin nhắn)'), 180),
    case when mp.pinned_by is not null then private.display_name_of(mp.pinned_by) end,
    mp.pinned_at
  from public.message_pins mp
  join public.conversations c on c.id = mp.conversation_id and c.kind = 'public'
  join public.messages m on m.id = mp.message_id and m.deleted_at is null
  order by pinned_at desc;
end $$;
revoke all on function public.admin_list_pins() from public, anon, authenticated;
grant execute on function public.admin_list_pins() to authenticated;

create function public.admin_unpin_content(p_kind text, p_id uuid, p_reason text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_app_admin();
  v_reason text := trim(coalesce(p_reason, ''));
  v_conv uuid;
begin
  if p_kind = 'feed_post' then
    delete from public.feed_pins fp where fp.post_id = p_id and fp.owner_id is null;
    if not found then raise exception 'content not found'; end if;
  elsif p_kind = 'channel_message' then
    select c.id into v_conv from public.conversations c where c.kind = 'public';
    delete from public.message_pins mp where mp.conversation_id = v_conv and mp.message_id = p_id;
    if not found then raise exception 'content not found'; end if;
    perform private.emit_conversation(v_conv);
  else
    raise exception 'invalid pin kind';
  end if;
  perform private.log_admin(me, 'pin.remove', p_kind, p_id::text, jsonb_build_object('reason', v_reason));
end $$;
revoke all on function public.admin_unpin_content(text, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_unpin_content(text, uuid, text) to authenticated;

-- 4. ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- Extended Member Filters (`no_username`, `no_push`, `no_friends`) + Bulk Actions + Targeted Broadcasts
create or replace function public.admin_list_members(
  p_query text default '', p_filter text default 'all', p_sort text default 'new', p_limit integer default 50, p_offset integer default 0
) returns table(
  user_id uuid, name text, username text, email text, avatar_url text, joined_at timestamptz, last_active date, friends integer,
  push_devices integer, reports integer, actions_30d integer, muted_until timestamptz, suspended_until timestamptz,
  admin boolean, bot boolean, test boolean, total bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare
  q text := lower(trim(regexp_replace(coalesce(p_query, ''), '^\s*@', '')));
  pattern text;
  today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
begin
  perform private.assert_app_admin();
  if p_filter not in ('all', 'new', 'active', 'inactive', 'reported', 'muted', 'suspended', 'bots', 'admins', 'no_username', 'no_push', 'no_friends')
     or p_sort not in ('new', 'active', 'name', 'activity', 'friends', 'reports') then
    raise exception 'invalid filter';
  end if;
  pattern := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
  with acts as (select a.user_id, count(*)::integer as n from private.admin_acts(now() - interval '30 days', true) a group by a.user_id),
  base as (
    select p.id, coalesce(nullif(p.display_name, ''), p.username, '') as shown, p.username as handle, u.email::text as mail, p.avatar_url as face,
      p.created_at as joined, (select max(d.day) from public.active_days d where d.user_id = p.id) as last_day, u.banned_until,
      private.is_any_admin(p.id) as is_admin,
      coalesce(p.username like 'crowd\_%', false) as is_bot,
      not private.counted_user(p.id) and not coalesce(p.username like 'crowd\_%', false) as is_test
    from public.profiles p
    left join auth.users u on u.id = p.id
    where q = '' or lower(coalesce(p.display_name, '')) like pattern or lower(coalesce(p.username, '')) like pattern
      or lower(coalesce(u.email, '')) like pattern or p.id::text = q
  ), counted as (
    select b.*,
      (select count(*)::integer from public.friendships f where f.status = 'accepted' and b.id in (f.requester_id, f.addressee_id)) as friend_count,
      (select count(*)::integer from public.push_subscriptions s where s.user_id = b.id) as devices,
      (select count(*)::integer from public.content_reports r where r.target_owner = b.id) as report_count,
      coalesce((select a.n from acts a where a.user_id = b.id), 0) as acted,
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
      when 'admins' then c.is_admin
      when 'no_username' then coalesce(trim(c.handle), '') = '' and not c.is_bot and not c.is_test
      when 'no_push' then c.devices = 0 and not c.is_bot and not c.is_test
      when 'no_friends' then c.friend_count = 0 and not c.is_bot and not c.is_test
      else true end
  )
  select k.id, k.shown, k.handle, k.mail, k.face, k.joined, k.last_day, k.friend_count, k.devices, k.report_count, k.acted, k.mute_end,
    case when k.banned_until > now() then k.banned_until end, k.is_admin, k.is_bot, k.is_test, count(*) over ()
  from kept k
  order by
    case when p_sort = 'active' then k.last_day end desc nulls last,
    case when p_sort = 'activity' then k.acted end desc,
    case when p_sort = 'friends' then k.friend_count end desc,
    case when p_sort = 'reports' then k.report_count end desc,
    case when p_sort = 'name' then lower(k.shown) end,
    k.joined desc
  limit least(greatest(coalesce(p_limit, 50), 1), 500) offset greatest(coalesce(p_offset, 0), 0);
end $$;
revoke all on function public.admin_list_members(text, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_list_members(text, text, text, integer, integer) to authenticated;

create function public.admin_bulk_action(p_users uuid[], p_action text, p_args jsonb default '{}', p_reason text default '')
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_app_admin();
  v_reason text := trim(coalesce(p_reason, ''));
  v_args jsonb := coalesce(p_args, '{}'::jsonb);
  uid uuid;
  affected integer := 0;
  v_title text;
  v_body text;
  v_minutes integer;
  stamp text := extract(epoch from clock_timestamp())::bigint::text;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then raise exception 'a reason of 3 to 300 characters is required'; end if;
  if p_users is null or cardinality(p_users) = 0 then raise exception 'no targets selected'; end if;
  if cardinality(p_users) > 100 then raise exception 'too many targets'; end if;
  if p_action not in ('notify.send', 'mute.set') then raise exception 'invalid bulk action'; end if;

  if p_action = 'notify.send' then
    v_title := trim(regexp_replace(coalesce(v_args->>'title', ''), '\s+', ' ', 'g'));
    v_body := trim(coalesce(v_args->>'body', ''));
    if char_length(v_title) not between 2 and 80 or char_length(v_body) > 300 then raise exception 'invalid notification'; end if;
    for uid in select distinct u from unnest(p_users) u join public.profiles p on p.id = u loop
      perform private.notify(uid, 'announcement', v_title, v_body, '/', 'bulk:' || stamp || ':' || uid::text);
      affected := affected + 1;
    end loop;
  elsif p_action = 'mute.set' then
    v_minutes := coalesce((v_args->>'minutes')::integer, 1440);
    if v_minutes not in (60, 1440, 10080, 43200) then raise exception 'invalid mute duration'; end if;
    for uid in select distinct u from unnest(p_users) u join public.profiles p on p.id = u where not private.is_any_admin(u) loop
      insert into public.public_chat_mutes(user_id, muted_until, reason, muted_by)
      values (uid, now() + make_interval(mins => v_minutes), v_reason, me)
      on conflict (user_id) do update set muted_until = excluded.muted_until, reason = excluded.reason, muted_by = excluded.muted_by, created_at = now();
      affected := affected + 1;
    end loop;
  end if;

  perform private.log_admin(me, 'bulk.' || p_action, 'users', affected::text,
    jsonb_build_object('count', affected, 'reason', v_reason, 'args', v_args));
  perform private.app_admin_account_event(me, me, 'bulk.' || p_action, v_reason,
    jsonb_build_object('count', affected));
  return jsonb_build_object('ok', true, 'affected', affected);
end $$;
revoke all on function public.admin_bulk_action(uuid[], text, jsonb, text) from public, anon, authenticated;
grant execute on function public.admin_bulk_action(uuid[], text, jsonb, text) to authenticated;

-- Extend admin_broadcasts audience options
alter table public.admin_broadcasts drop constraint if exists admin_broadcasts_audience_check;
alter table public.admin_broadcasts add constraint admin_broadcasts_audience_check
  check (audience in ('all', 'active14', 'active30', 'no_username', 'no_push', 'no_friends'));

create or replace function public.admin_broadcast(p_title text, p_body text default '', p_path text default '/', p_audience text default 'active30') returns integer
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_app_admin();
  v_title text := trim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g'));
  v_body text := trim(coalesce(p_body, ''));
  v_path text := coalesce(nullif(trim(p_path), ''), '/');
  today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  sent uuid; person uuid; told integer := 0;
begin
  if char_length(v_title) not between 2 and 80 or char_length(v_body) > 200 or v_path !~ '^/[A-Za-z0-9_/-]*$' or v_path like '%//%'
     or coalesce(p_audience, '') not in ('all', 'active14', 'active30', 'no_username', 'no_push', 'no_friends') then
    raise exception 'invalid broadcast';
  end if;
  if (select count(*) from public.admin_broadcasts b where b.created_at > now() - interval '1 day') >= 3 then
    raise exception 'broadcast limit reached';
  end if;
  insert into public.admin_broadcasts(title, body, path, audience, sent_by) values (v_title, v_body, v_path, p_audience, me) returning id into sent;
  for person in
    select p.id from public.profiles p
    where private.counted_user(p.id)
      and case p_audience
        when 'all' then true
        when 'active14' then exists(select 1 from public.active_days d where d.user_id = p.id and d.day >= today - 14)
        when 'active30' then exists(select 1 from public.active_days d where d.user_id = p.id and d.day >= today - 30)
        when 'no_username' then coalesce(trim(p.username), '') = ''
        when 'no_push' then not exists(select 1 from public.push_subscriptions s where s.user_id = p.id)
        when 'no_friends' then not exists(select 1 from public.friendships f where f.status = 'accepted' and p.id in (f.requester_id, f.addressee_id))
        else false end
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
