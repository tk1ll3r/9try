-- A message's notification says who wrote what, with their face; people in a group or a room can be
-- named with "@" and are told even where they turned the conversation's notifications off.
--
-- 1. A small copy of each profile picture (`profiles.avatar_thumb`, made by the app when the picture is
--    chosen, at most 3000 characters). A push can carry it: a push is at most 4 KB, a picture up to 60 KB.
-- 2. A notification keeps the face of who it is about (`notifications.icon`), for the inbox and the push.
-- 3. A message's notification: the sender's name as the title (the group's or the room's name, with the
--    sender's name before the words, for a group or a room), the words of the message, the sender's face.
--    Until it is read it is brought up to date by each new message, and pushed again: before, it said
--    "Tin nhắn mới · <name>" with nothing under it, and a second message was not pushed at all.
-- 4. Mentions (`messages.mentions`): [{"id": <a participant>, "name": <as written after "@">}], or
--    {"id": null, "name": "mọi người"} for everyone. Only in a group or a room. Someone named is told on
--    their own ("An nhắc đến bạn trong Lớp KTPM"), muted or not; they are not told twice about it.
--    "@mọi người" does not reach someone who muted the conversation: one member cannot ring everyone's
--    phone through their mute (as in Slack); only their own name does.

-- 1. The small picture follows the picture: changed or removed without a new small one, it is dropped.
alter table public.profiles add column avatar_thumb text
  check (avatar_thumb is null or (avatar_thumb ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$' and length(avatar_thumb) <= 3000));

create function private.profile_thumb_follows() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.avatar_url is null then
    new.avatar_thumb := null;
  elsif new.avatar_url is distinct from old.avatar_url and new.avatar_thumb is not distinct from old.avatar_thumb then
    new.avatar_thumb := null;
  end if;
  return new;
end $$;
create trigger profiles_thumb_follows before update of avatar_url, avatar_thumb on public.profiles
  for each row execute function private.profile_thumb_follows();

-- 2. The face on a notification.
alter table public.notifications add column icon text
  check (icon is null or (icon ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$' and length(icon) <= 3000));

-- 4. Who a message names.
alter table public.messages add column mentions jsonb
  check (mentions is null or (jsonb_typeof(mentions) = 'array' and jsonb_array_length(mentions) between 1 and 50));

-- Who wrote, as the conversation calls them: the nickname given there (0101), as on Messenger, or their own name.
create function private.name_here(p_conversation_id uuid, p_user_id uuid) returns text
language sql stable set search_path = '' as $$
  -- Otherwise the name every other place gives (0034), with the same word for someone who has none.
  select coalesce(
    (select k.nickname from public.conversation_nicknames k where k.conversation_id = p_conversation_id and k.user_id = p_user_id),
    private.display_name_of(p_user_id))
$$;
revoke all on function private.name_here(uuid, uuid) from public, anon, authenticated;

-- 3 and 4. Writing a message (0096), with the mentions and the new notifications. The old function is dropped
-- first: one with a new last argument beside it would make every call with seven arguments ambiguous.
drop function public.post_message(uuid, uuid, text, uuid, jsonb, text, text);
drop function private.write_message(uuid, uuid, text, uuid, jsonb, text, text);

create function private.write_message(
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
            or not exists(select 1 from storage.objects o where o.bucket_id = 'chat' and o.name = x->>'path' and o.owner_id = me::text))
       or (select count(*) <> count(distinct x->>'path') from jsonb_array_elements(p_attachments) x) then
      raise exception 'invalid attachment';
    end if;
    select jsonb_agg(jsonb_build_object('path', x->>'path', 'width', (x->>'width')::integer, 'height', (x->>'height')::integer)) into files
    from jsonb_array_elements(p_attachments) x;
  end if;
  if card is not null and (card !~ '^/[A-Za-z0-9_/-]*$' or card ~ '//' or length(card) > 200) then raise exception 'invalid card'; end if;
  if text_body = '' and files is null and card is null then raise exception 'invalid message'; end if;
  if length(text_body) > 4000 then raise exception 'invalid message'; end if;

  -- Mentions: kept when they name someone in this group or room (not the sender) as the words write them.
  -- A name that no longer fits (someone left meanwhile) is dropped; the message itself still goes.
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
  -- The words as one line, cut at 160 characters; a photo or a card says what it is.
  select left(regexp_replace(private.message_preview(m), '\s+', ' ', 'g'), 160) into words from public.messages m where m.id = p_id;

  for recipient in select private.participants(p_conversation_id) loop
    perform private.emit(recipient, 'chat');
    continue when recipient = me;
    if recipient = any(named) or (everyone and not private.is_muted(p_conversation_id, recipient)) then
      -- Named: told on its own (by name even when muted), and not also by the conversation's notification.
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
    -- Whether it had been read: only then does the bell's count change (a new one tells by its own trigger, 0035).
    select n.read_at is not null into was_read from public.notifications n where n.dedupe_key = v_key;
    -- One notification per conversation, brought up to date by each message until it is read.
    insert into public.notifications(user_id, category, title, body, action_path, dedupe_key, icon)
    values (recipient, 'chat_message', v_title, v_body, v_path, v_key, sender_face)
    on conflict (dedupe_key) do update
      set title = excluded.title, body = excluded.body, icon = excluded.icon, action_path = excluded.action_path, read_at = null, created_at = now();
    -- An update does not pass the trigger that queues the push (0035), so the push is queued here; on an
    -- insert the trigger has just done the same, and this only brings that entry up to date.
    insert into public.reminders(user_id, category, due_at, payload, idempotency_key)
    values (recipient, 'chat_message', now(), jsonb_build_object('title', v_title, 'body', v_body, 'action_path', v_path), v_key)
    on conflict (idempotency_key) do update
      set status = 'pending', attempts = 0, due_at = now(), delivered_at = null, payload = excluded.payload, last_error = null;
    -- Not on every message: every member's app would read its inbox again each time someone writes.
    if was_read then perform private.emit(recipient, 'notifications'); end if;
    pushed := true;
  end loop;
  if pushed then perform private.kick_push_worker(); end if;
end $$;

create function public.post_message(
  p_id uuid, p_conversation_id uuid, p_body text default '', p_reply_to_id uuid default null,
  p_attachments jsonb default null, p_ref_path text default null, p_ref_title text default null, p_mentions jsonb default null
) returns void
language sql security definer set search_path = '' as $$
  select private.write_message(p_id, p_conversation_id, p_body, p_reply_to_id, p_attachments, p_ref_path, p_ref_title, p_mentions)
$$;
revoke all on function private.write_message(uuid, uuid, text, uuid, jsonb, text, text, jsonb) from public, anon, authenticated;
-- A function made anew can be called by everyone until told otherwise; these two are for people signed in, as before.
revoke execute on function public.post_message(uuid, uuid, text, uuid, jsonb, text, text, jsonb) from public, anon;
grant execute on function public.post_message(uuid, uuid, text, uuid, jsonb, text, text, jsonb) to authenticated;

-- Reading (0096), with who each message names.
drop function public.list_messages(uuid, timestamptz, integer);
create function public.list_messages(p_conversation_id uuid, p_before timestamptz default null, p_limit integer default 50)
returns table(
  id uuid, sender_id uuid, sender_name text, body text, created_at timestamptz,
  reply_to jsonb, reactions jsonb, my_reaction text, edited boolean, deleted boolean,
  kind text, attachments jsonb, ref_path text, ref_title text, has_text boolean, mentions jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare everyone boolean;
begin
  if auth.uid() is null or not private.is_participant(p_conversation_id, auth.uid()) then raise exception 'not a participant'; end if;
  select c.kind = 'public' into everyone from public.conversations c where c.id = p_conversation_id;

  return query
  -- Who wrote, and who wrote a quoted message, as the conversation calls them (its nicknames, 0101): the app could
  -- rename a quote only when the quoted message was among the ones on screen.
  select m.id, m.sender_id, private.name_here(p_conversation_id, m.sender_id),
    private.message_preview(m), m.created_at,
    (select jsonb_build_object('id', q.id, 'sender_name', private.name_here(p_conversation_id, q.sender_id),
        'body', left(private.message_preview(q), 140), 'deleted', q.deleted_at is not null)
      from public.messages q where q.id = m.reply_to_id),
    coalesce((select jsonb_object_agg(x.reaction, x.total)
      from (select r.reaction, count(*) as total from public.message_reactions r where r.message_id = m.id group by r.reaction) x), '{}'::jsonb),
    (select r.reaction from public.message_reactions r where r.message_id = m.id and r.user_id = auth.uid()),
    m.edited_at is not null and m.deleted_at is null,
    m.deleted_at is not null,
    m.kind, m.attachments, m.ref_path, m.ref_title, m.deleted_at is null and m.body <> '',
    case when m.deleted_at is null then m.mentions end
  from public.messages m
  join public.profiles p on p.id = m.sender_id
  where m.conversation_id = p_conversation_id and (p_before is null or m.created_at < p_before)
    and (not everyone or m.sender_id = auth.uid() or not private.is_blocked_between(auth.uid(), m.sender_id))
  order by m.created_at desc
  limit least(greatest(p_limit, 1), 100);
end $$;
revoke execute on function public.list_messages(uuid, timestamptz, integer) from public, anon;
grant execute on function public.list_messages(uuid, timestamptz, integer) to authenticated;

-- The push worker's batch (0035), with the face. A private preview shows neither name nor face.
create or replace function public.claim_push_batch(p_limit integer default 50) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare batch jsonb;
begin
  -- A worker that died mid-way left rows behind.
  update public.reminders set status = case when attempts >= 5 then 'failed' else 'pending' end, processing_started_at = null
  where status = 'processing' and processing_started_at < now() - interval '10 minutes';
  perform private.deliver_due_reminders();

  with due as (
    select r.id from public.reminders r
    where r.status = 'pending' and r.due_at <= now() and r.attempts < 5
    order by r.due_at
    limit least(greatest(coalesce(p_limit, 50), 1), 200)
    for update skip locked
  ), claimed as (
    update public.reminders r set status = 'processing', processing_started_at = now(), attempts = r.attempts + 1
    from due where r.id = due.id
    returning r.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'category', c.category,
    'title', coalesce(n.title, nullif(c.payload->>'title', ''), 'Gnouht Together'),
    'body', coalesce(n.body, c.payload->>'body', ''),
    'url', coalesce(n.action_path, c.payload->>'action_path', '/notifications'),
    'tag', c.idempotency_key,
    'private', coalesce(pref.private_previews, false),
    'icon', case when coalesce(pref.private_previews, false) then null else n.icon end,
    'devices', case when n.read_at is null and private.push_allowed(c.user_id, c.category) then coalesce((
        select jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth, 'language', s.language))
        from public.push_subscriptions s where s.user_id = c.user_id), '[]'::jsonb)
      else '[]'::jsonb end
  ) order by c.due_at), '[]'::jsonb) into batch
  from claimed c
  left join public.notifications n on n.dedupe_key = c.idempotency_key
  left join public.notification_preferences pref on pref.user_id = c.user_id;
  return batch;
end $$;

-- The unread mentions of a person in a conversation, found at once: reading a conversation looks for them every time.
create index notifications_unread_mentions on public.notifications(user_id, action_path)
  where category = 'chat_mention' and read_at is null;

-- Reading a conversation (0020) also settles the mentions in it: their notifications are marked read (they stay in the
-- inbox as a trace of who named you) and a push of theirs still waiting is not sent. Before, the bell kept counting a
-- mention already read in the chat.
create or replace function public.mark_conversation_read(p_conversation_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); v_path text := '/chat/' || p_conversation_id::text;
begin
  if me is null or not private.is_participant(p_conversation_id, me) then raise exception 'not a participant'; end if;

  insert into public.conversation_reads(conversation_id, user_id) values (p_conversation_id, me)
  on conflict (conversation_id, user_id) do update set last_read_at = clock_timestamp();

  -- The notification is gone once the conversation is read, and so is its pending push.
  delete from public.notifications n
  where n.dedupe_key = 'chat:' || p_conversation_id::text || ':' || me::text;
  update public.reminders r set status = 'canceled'
  where r.idempotency_key = 'chat:' || p_conversation_id::text || ':' || me::text and r.status = 'pending';

  update public.reminders r set status = 'canceled'
  from public.notifications n
  where n.user_id = me and n.category = 'chat_mention' and n.action_path = v_path and n.read_at is null
    and r.idempotency_key = n.dedupe_key and r.status = 'pending';
  update public.notifications n set read_at = now()
  where n.user_id = me and n.category = 'chat_mention' and n.action_path = v_path and n.read_at is null;

  perform private.emit(me, 'chat');
  perform private.emit(me, 'notifications');
end $$;

-- Taking a message back (0096) takes its words out of the notifications too: they carry the words now. The
-- conversation's notification that still shows them says it was taken back instead, a mention of it goes, and a
-- push of either still waiting is not sent with the words.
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

  if conv.kind <> 'public' then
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

-- Changing a message's words (0042) changes them in its notifications too: the conversation's notification that still
-- shows the old words, and a mention of it. Someone who corrects what they wrote does not leave it on others' phones.
create or replace function public.edit_message(p_id uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); msg public.messages%rowtype; conv public.conversations%rowtype;
  sender_name text; old_words text; new_words text; recipient uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into msg from public.messages m where m.id = p_id and m.sender_id = me;
  if msg.id is null or msg.deleted_at is not null or msg.kind <> 'text' or not private.is_participant(msg.conversation_id, me) then raise exception 'message not found'; end if;
  if not private.conversation_is_open(msg.conversation_id) then raise exception 'conversation closed'; end if;
  if msg.created_at < now() - interval '15 minutes' then raise exception 'too late to edit'; end if;
  if length(trim(coalesce(p_body, ''))) not between 1 and 4000 then raise exception 'invalid message'; end if;
  if trim(p_body) = msg.body then return; end if;
  update public.messages set body = trim(p_body), edited_at = now() where id = p_id;

  select * into conv from public.conversations c where c.id = msg.conversation_id;
  if conv.kind <> 'public' then
    sender_name := private.name_here(msg.conversation_id, me);
    old_words := left(regexp_replace(msg.body, '\s+', ' ', 'g'), 160);
    new_words := left(regexp_replace(trim(p_body), '\s+', ' ', 'g'), 160);
    for recipient in select private.participants(msg.conversation_id) loop
      continue when recipient = me;
      update public.notifications n
      set body = case when conv.kind = 'direct' then new_words else sender_name || ': ' || new_words end
      where n.dedupe_key = 'chat:' || msg.conversation_id::text || ':' || recipient::text
        and n.body = case when conv.kind = 'direct' then old_words else sender_name || ': ' || old_words end;
      update public.notifications n set body = new_words
      where n.dedupe_key = 'mention:' || p_id::text || ':' || recipient::text;
    end loop;
  end if;
  perform private.emit_chat(msg.conversation_id);
end $$;

-- The search of old messages (0041) calls people as the conversation does: by its nickname, like the thread.
create or replace function public.search_messages(p_conversation_id uuid, p_query text, p_limit integer default 30)
returns table(id uuid, sender_name text, body text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare wanted text := private.unmarked(trim(coalesce(p_query, '')));
begin
  if auth.uid() is null or not private.is_participant(p_conversation_id, auth.uid()) then raise exception 'not a participant'; end if;
  if length(wanted) < 2 then return; end if;
  return query
  select m.id, private.name_here(p_conversation_id, m.sender_id), m.body, m.created_at
  from public.messages m
  where m.conversation_id = p_conversation_id and m.deleted_at is null
    and private.unmarked(m.body) like '%' || replace(replace(replace(wanted, '\', '\\'), '%', '\%'), '_', '\_') || '%'
  order by m.created_at desc
  limit least(greatest(coalesce(p_limit, 30), 1), 50);
end $$;

-- The pinned messages (0096) name who wrote and who pinned as the conversation does, also for a pin whose message is
-- not among the ones on screen (the app could rename only those).
create or replace function public.list_pinned_messages(p_conversation_id uuid)
returns table(id uuid, sender_id uuid, sender_name text, body text, kind text, created_at timestamptz, pinned_at timestamptz, pinned_by_name text, can_pin boolean)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); allowed boolean;
begin
  if me is null or not private.is_participant(p_conversation_id, me) then raise exception 'not a participant'; end if;
  allowed := private.can_pin(p_conversation_id, me);
  return query
  select m.id, m.sender_id, private.name_here(p_conversation_id, m.sender_id), private.message_preview(m), m.kind, m.created_at, p.pinned_at,
    case when p.pinned_by is null then null else private.name_here(p_conversation_id, p.pinned_by) end, allowed
  from public.message_pins p join public.messages m on m.id = p.message_id
  where p.conversation_id = p_conversation_id and m.deleted_at is null
  order by p.pinned_at desc;
end $$;
