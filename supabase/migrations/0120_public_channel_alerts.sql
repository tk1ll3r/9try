-- The public channel greets newcomers and tells people when it is talking; the inbox is quieter (plan "Giai đoạn 2").
--   1. A Google account starts with its name (Google gives `full_name` and `name`, not `display_name`).
--   2. The days each person opens the app (touch_active_day), kept 400 days: who counts as "around" for the public
--      channel, and the admin's daily/weekly/monthly numbers (0122). Filled back from what people did in 30 days.
--   3. A newcomer's first line in the public channel says they joined, sent in their name, once.
--   4. A line in the public channel is one inbox line per person who was around in the last 14 days, brought up
--      to date by each new line, and pushed at most once every 15 minutes, or at once after it was read.
--   5. New posts of friends are one inbox line, pushed at most once an hour; looking at the feed reads it.

-- 1. ─────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles(id, display_name, timezone)
  values (new.id,
    left(coalesce(nullif(trim(new.raw_user_meta_data->>'display_name'), ''), nullif(trim(new.raw_user_meta_data->>'full_name'), ''),
      nullif(trim(new.raw_user_meta_data->>'name'), ''), ''), 80),
    coalesce(new.raw_user_meta_data->>'timezone', 'Asia/Ho_Chi_Minh'));
  return new;
end $$;

-- 2. ─────────────────────────────────────────────────────────────────────────────────────────────────────
create table public.active_days (
  user_id uuid not null references public.profiles(id) on delete cascade,
  day date not null,
  primary key (user_id, day)
);
create index active_days_by_day on public.active_days(day);
alter table public.active_days enable row level security;
revoke all on public.active_days from anon, authenticated;

-- Called by the app once a day on each device. The day is Vietnam's, as the admin reads it.
create function public.touch_active_day() returns void
language sql security definer set search_path = '' as $$
  insert into public.active_days(user_id, day)
  select (select auth.uid()), (now() at time zone 'Asia/Ho_Chi_Minh')::date
  where (select auth.uid()) is not null
  on conflict do nothing
$$;
revoke all on function public.touch_active_day() from public, anon, authenticated;
grant execute on function public.touch_active_day() to authenticated;

-- What people did in the last 30 days stands for the days they were around before this table.
insert into public.active_days(user_id, day)
select distinct a.who, (a.at at time zone 'Asia/Ho_Chi_Minh')::date
from (
  select m.sender_id as who, m.created_at as at from public.messages m where m.created_at > now() - interval '30 days'
  union all select o.owner_id, o.created_at from public.moments o where o.created_at > now() - interval '30 days'
  union all select f.author_id, f.created_at from public.feed_posts f where f.created_at > now() - interval '30 days'
  union all select c.author_id, c.created_at from public.feed_comments c where c.created_at > now() - interval '30 days'
  union all select r.user_id, r.created_at from public.moment_reactions r where r.created_at > now() - interval '30 days'
  union all select v.user_id, v.seen_at from public.moment_views v where v.seen_at > now() - interval '30 days'
  union all select s.user_id, s.started_at from public.meditation_sessions s where s.started_at > now() - interval '30 days'
) a
where exists(select 1 from public.profiles p where p.id = a.who)
on conflict do nothing;

-- 3, 4. ──────────────────────────────────────────────────────────────────────────────────────────────────
-- One inbox line per person for the public channel (the key of any conversation's line, so reading the channel
-- removes it as before). The push goes when the line was read or gone, or when the last push is 15 minutes old;
-- otherwise a push still waiting is brought up to date, and the line in the inbox always is.
create function private.notify_public_channel(p_conversation_id uuid, p_sender uuid, p_body text, p_icon text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_path text := '/chat/' || p_conversation_id::text; prefix text := 'chat:' || p_conversation_id::text || ':';
  push_to uuid[]; everyone uuid[];
begin
  with people as (
    select distinct d.user_id from public.active_days d
    where d.day >= (now() at time zone 'Asia/Ho_Chi_Minh')::date - 14 and d.user_id <> p_sender
  ), open_to as (
    select p.user_id from people p
    where not private.is_blocked_between(p_sender, p.user_id) and not private.is_muted(p_conversation_id, p.user_id)
  ), before as (
    select o.user_id,
      (n.id is null or n.read_at is not null
        or (r.status is distinct from 'pending' and coalesce(r.delivered_at, r.due_at, '-infinity') < now() - interval '15 minutes')) as push_now
    from open_to o
    left join public.notifications n on n.dedupe_key = prefix || o.user_id::text
    left join public.reminders r on r.idempotency_key = prefix || o.user_id::text
  )
  select coalesce(array_agg(b.user_id) filter (where b.push_now), '{}'), coalesce(array_agg(b.user_id), '{}') into push_to, everyone from before b;
  if cardinality(everyone) = 0 then return; end if;

  insert into public.notifications(user_id, category, title, body, action_path, dedupe_key, icon)
  select u, 'public_chat', 'Kênh chung', p_body, v_path, prefix || u::text, p_icon from unnest(everyone) u
  on conflict (dedupe_key) do update
    set category = excluded.category, title = excluded.title, body = excluded.body, icon = excluded.icon,
        action_path = excluded.action_path, read_at = null, created_at = now();

  insert into public.reminders(user_id, category, due_at, payload, idempotency_key)
  select u, 'public_chat', now(), jsonb_build_object('title', 'Kênh chung', 'body', p_body, 'action_path', v_path), prefix || u::text
  from unnest(push_to) u
  on conflict (idempotency_key) do update
    set category = excluded.category, status = 'pending', attempts = 0, due_at = now(), delivered_at = null, payload = excluded.payload, last_error = null;
  update public.reminders r set payload = jsonb_build_object('title', 'Kênh chung', 'body', p_body, 'action_path', v_path)
  where r.idempotency_key in (select prefix || u::text from unnest(everyone) u where not u = any(push_to)) and r.status = 'pending';

  -- Only those whose badge changes hear about it: the line was read or new.
  perform private.emit(u, 'notifications') from unnest(push_to) u;
  if cardinality(push_to) > 0 then perform private.kick_push_worker(); end if;
end $$;
revoke all on function private.notify_public_channel(uuid, uuid, text, text) from public, anon, authenticated;

-- A newcomer's first line: in their name, so it shows the name they choose later. Not for made-up addresses.
create function private.welcome_new_member() returns trigger
language plpgsql security definer set search_path = '' as $$
declare hall uuid; message uuid := md5('welcome:' || new.id::text)::uuid; email text;
begin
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
create trigger profiles_welcome after insert on public.profiles for each row execute function private.welcome_new_member();

-- The writer of a message, as in 0119, now telling the public channel's people.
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
    -- Everyone who uses the app is told, one line each, and pushed at most every 15 minutes (0120).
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

-- 5. ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- One line for one person, told again: pushed when the line was read or gone, or when the last push is older
-- than `p_cooldown`; otherwise only the line (and a push still waiting) says the newest.
create function private.notify_throttled(p_user_id uuid, p_category text, p_title text, p_body text, p_action_path text, p_key text, p_cooldown interval)
returns void
language plpgsql security definer set search_path = '' as $$
declare unread boolean; rem public.reminders%rowtype;
begin
  select n.read_at is null into unread from public.notifications n where n.dedupe_key = p_key;
  select * into rem from public.reminders r where r.idempotency_key = p_key;
  if unread is not true or rem.id is null
     or (rem.status <> 'pending' and coalesce(rem.delivered_at, rem.due_at) < now() - p_cooldown) then
    perform private.notify(p_user_id, p_category, p_title, p_body, p_action_path, p_key);
    return;
  end if;
  update public.notifications n set title = p_title, body = p_body, action_path = p_action_path, created_at = now() where n.dedupe_key = p_key;
  update public.reminders r set payload = jsonb_build_object('title', p_title, 'body', p_body, 'action_path', p_action_path)
  where r.idempotency_key = p_key and r.status = 'pending';
end $$;
revoke all on function private.notify_throttled(uuid, text, text, text, text, text, interval) from public, anon, authenticated;

create or replace function private.after_feed_post() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  words text := regexp_replace(trim(new.body), '\s+', ' ', 'g');
  excerpt text;
begin
  excerpt := case
    when words <> '' then left(words, 140) || case when length(words) > 140 then '…' else '' end
    when new.photo_path is not null then 'Đã đăng một tấm ảnh'
    when new.music is not null then '🎵 ' || coalesce(new.music->>'title', 'Một bài hát') || coalesce(' · ' || (new.music->>'artist'), '')
    else ''
  end;
  perform private.notify_throttled(f.friend_id, 'feed_post', private.display_name_of(new.author_id) || ' vừa đăng bài', excerpt,
    '/feed/' || new.id::text, 'feedpost:' || f.friend_id::text, interval '1 hour')
  from (
    select case when fr.requester_id = new.author_id then fr.addressee_id else fr.requester_id end as friend_id
    from public.friendships fr
    where fr.status = 'accepted' and new.author_id in (fr.requester_id, fr.addressee_id)
  ) f
  where not private.is_blocked_between(new.author_id, f.friend_id);
  return null;
end $$;

-- The feed has been on screen: what it told about new posts is read, and a push still waiting is not sent.
create function public.mark_feed_seen() returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  update public.reminders r set status = 'canceled'
  from public.notifications n
  where n.user_id = me and n.category = 'feed_post' and n.read_at is null
    and r.idempotency_key = n.dedupe_key and r.status = 'pending';
  update public.notifications n set read_at = now() where n.user_id = me and n.category = 'feed_post' and n.read_at is null;
  if found then perform private.emit(me, 'notifications'); end if;
end $$;
revoke all on function public.mark_feed_seen() from public, anon, authenticated;
grant execute on function public.mark_feed_seen() to authenticated;

do $$
begin
  perform cron.schedule('purge-active-days', '37 4 * * *', $q$delete from public.active_days where day < current_date - 400$q$);
exception when others then
  raise warning 'pg_cron is unavailable (%). Old active days then stay.', sqlerrm;
end $$;
