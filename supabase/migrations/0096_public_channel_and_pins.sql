-- A chat for everyone, and pinned messages.
--
-- 1. A fourth kind of conversation, 'public': every signed-in account reads it and writes in it. There
--    is no list of members: an account takes part because it exists. A new line is not pushed and not
--    put in anyone's inbox (that would be everyone, for every line). The chat list shows the channel's
--    unread count, and the people who have the chat screen open hear new lines on the channel's own
--    realtime topic (public-chat:<id>). The app admins (feature 'app_admin') look after it: they pin, and
--    take back anyone's message. Someone who writes more than 5 lines in 10 seconds waits a moment. A
--    person does not see the lines of someone they blocked or who blocked them.
-- 2. Pinned messages, in every kind of conversation (the rules of the public channel, an address in a
--    group). Who may pin: both people of a direct conversation, a group's owner and admins, a room's
--    owner, the app admins in the public channel. Up to 10 per conversation. A message taken back is no
--    longer pinned.

-- 1. ────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.conversations drop constraint conversations_kind_check;
alter table public.conversations add constraint conversations_kind_check check (kind in ('direct', 'group', 'room', 'public'));
alter table public.conversations drop constraint conversations_shape_check;
alter table public.conversations add constraint conversations_shape_check check (
  (kind = 'direct' and user_a < user_b and group_id is null and source_kind is null)
  or (kind = 'group' and group_id is not null and user_a is null and user_b is null and source_kind is null)
  or (kind = 'room' and group_id is null and user_a is null and user_b is null
      and source_kind in ('event', 'meetup', 'mode') and source_id is not null and owner_id is not null
      and closes_at is not null and length(trim(title)) between 1 and 240)
  or (kind = 'public' and group_id is null and user_a is null and user_b is null and source_kind is null
      and closes_at is null and length(trim(title)) between 1 and 240)
);
-- One public channel.
create unique index conversations_one_public on public.conversations(kind) where kind = 'public';

insert into public.conversations(kind, title, owner_id)
values ('public', 'Kênh chung', (select private.app_admin_ids() limit 1))
on conflict do nothing;

create function private.is_app_admin(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.feature_grants g where g.user_id = p_user_id and g.feature = 'app_admin' and g.revoked_at is null)
$$;
revoke all on function private.is_app_admin(uuid) from public, anon, authenticated;

-- Taking part: as before, and every account in the public channel.
create or replace function private.is_participant(p_conversation_id uuid, p_user_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists(
    select 1 from public.conversations c
    where c.id = p_conversation_id
      and (
        (c.kind = 'direct' and p_user_id in (c.user_a, c.user_b))
        or (c.kind = 'group' and exists(
          select 1 from public.group_memberships m where m.group_id = c.group_id and m.user_id = p_user_id))
        or (c.kind = 'room' and private.in_room_audience(c.id, p_user_id) and exists(
          select 1 from public.room_members m
          where m.conversation_id = c.id and m.user_id = p_user_id and m.left_at is null and m.removed_at is null))
        or (c.kind = 'public' and exists(select 1 from public.profiles p where p.id = p_user_id))
      )
  )
$$;
-- private.participants stays as it is: it names nobody for the public channel, so nothing that tells
-- every participant (realtime per person, notifications, the "seen by" list) runs for it.

-- The channel's own topic: whoever has the chat open there hears that something changed.
create function private.emit_conversation(p_conversation_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send('{}'::jsonb, 'changed', 'public-chat:' || p_conversation_id::text, true);
exception when others then
  raise warning 'realtime event for % was not sent: %', p_conversation_id, sqlerrm;
end $$;
revoke all on function private.emit_conversation(uuid) from public, anon, authenticated;

create or replace function private.emit_chat(p_conversation_id uuid) returns void
language plpgsql set search_path = '' as $$
begin
  if exists(select 1 from public.conversations c where c.id = p_conversation_id and c.kind = 'public') then
    perform private.emit_conversation(p_conversation_id);
  else
    perform private.emit(person, 'chat') from private.participants(p_conversation_id) person;
  end if;
end $$;

create function public.can_join_public_chat_topic(p_topic text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when p_topic ~ '^public-chat:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then exists(select 1 from public.conversations c where c.id = substring(p_topic from 13)::uuid and c.kind = 'public')
      and exists(select 1 from public.profiles p where p.id = (select auth.uid()))
    else false end
$$;
revoke execute on function public.can_join_public_chat_topic(text) from public, anon;
grant execute on function public.can_join_public_chat_topic(text) to authenticated;

do $$
begin
  if to_regclass('realtime.messages') is not null then
    drop policy if exists "everyone hears the public channel" on realtime.messages;
    create policy "everyone hears the public channel" on realtime.messages
      for select to authenticated using (public.can_join_public_chat_topic((select realtime.topic())));
  end if;
end $$;

-- Writing: as in 0042, with the public channel's pace and no per-person telling.
create or replace function private.write_message(
  p_id uuid, p_conversation_id uuid, p_body text, p_reply_to_id uuid, p_attachments jsonb, p_ref_path text, p_ref_title text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); conv public.conversations%rowtype; heading text; recipient uuid;
  text_body text := trim(coalesce(p_body, '')); files jsonb; card text := nullif(trim(coalesce(p_ref_path, '')), '');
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

  insert into public.messages(id, conversation_id, sender_id, body, reply_to_id, kind, attachments, ref_path, ref_title)
  values (p_id, p_conversation_id, me, text_body, p_reply_to_id,
    case when files is not null then 'photo' when card is not null then 'card' else 'text' end,
    files, card, case when card is not null then nullif(left(trim(coalesce(p_ref_title, '')), 120), '') end)
  on conflict (id) do nothing;
  if not found then return; end if;

  update public.conversations c set last_message_at = clock_timestamp() where c.id = p_conversation_id;
  insert into public.conversation_reads(conversation_id, user_id) values (p_conversation_id, me)
  on conflict (conversation_id, user_id) do update set last_read_at = clock_timestamp();

  if conv.kind = 'public' then
    perform private.emit_conversation(p_conversation_id);
    return;
  end if;

  if conv.kind = 'group' then
    select g.name into heading from public.groups g where g.id = conv.group_id;
  elsif conv.kind = 'room' then
    heading := conv.title;
  else
    select coalesce(nullif(p.display_name, ''), p.username, 'Một người bạn') into heading from public.profiles p where p.id = me;
  end if;

  for recipient in select private.participants(p_conversation_id) loop
    perform private.emit(recipient, 'chat');
    if recipient <> me and not private.is_muted(p_conversation_id, recipient) then
      delete from public.notifications n
      where n.dedupe_key = 'chat:' || p_conversation_id::text || ':' || recipient::text and n.read_at is not null;
      insert into public.notifications(user_id, category, title, body, action_path, dedupe_key)
      values (recipient, 'chat_message', 'Tin nhắn mới · ' || heading, '', '/chat/' || p_conversation_id::text,
        'chat:' || p_conversation_id::text || ':' || recipient::text)
      on conflict (dedupe_key) do nothing;
    end if;
  end loop;
end $$;

-- Taking back: also the app admins in the public channel. A message taken back is no longer pinned.
create or replace function public.delete_message(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); msg public.messages%rowtype; conv public.conversations%rowtype;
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
  update public.messages set body = '', deleted_at = now(), edited_at = null, attachments = null, ref_path = null, ref_title = null where id = p_id;
  delete from public.message_reactions r where r.message_id = p_id;
  delete from public.message_pins p where p.message_id = p_id;
  perform private.emit_chat(msg.conversation_id);
end $$;

-- Reading: the public channel leaves out the lines of people blocked either way.
create or replace function public.list_messages(p_conversation_id uuid, p_before timestamptz default null, p_limit integer default 50)
returns table(
  id uuid, sender_id uuid, sender_name text, body text, created_at timestamptz,
  reply_to jsonb, reactions jsonb, my_reaction text, edited boolean, deleted boolean,
  kind text, attachments jsonb, ref_path text, ref_title text, has_text boolean)
language plpgsql stable security definer set search_path = '' as $$
declare everyone boolean;
begin
  if auth.uid() is null or not private.is_participant(p_conversation_id, auth.uid()) then raise exception 'not a participant'; end if;
  select c.kind = 'public' into everyone from public.conversations c where c.id = p_conversation_id;

  return query
  select m.id, m.sender_id, coalesce(nullif(p.display_name, ''), p.username, 'Người dùng'),
    private.message_preview(m), m.created_at,
    (select jsonb_build_object('id', q.id, 'sender_name', coalesce(nullif(qp.display_name, ''), qp.username, 'Người dùng'),
        'body', left(private.message_preview(q), 140), 'deleted', q.deleted_at is not null)
      from public.messages q join public.profiles qp on qp.id = q.sender_id where q.id = m.reply_to_id),
    coalesce((select jsonb_object_agg(x.reaction, x.total)
      from (select r.reaction, count(*) as total from public.message_reactions r where r.message_id = m.id group by r.reaction) x), '{}'::jsonb),
    (select r.reaction from public.message_reactions r where r.message_id = m.id and r.user_id = auth.uid()),
    m.edited_at is not null and m.deleted_at is null,
    m.deleted_at is not null,
    m.kind, m.attachments, m.ref_path, m.ref_title, m.deleted_at is null and m.body <> ''
  from public.messages m
  join public.profiles p on p.id = m.sender_id
  where m.conversation_id = p_conversation_id and (p_before is null or m.created_at < p_before)
    and (not everyone or m.sender_id = auth.uid() or not private.is_blocked_between(auth.uid(), m.sender_id))
  order by m.created_at desc
  limit least(greatest(p_limit, 1), 100);
end $$;

-- The chat list: the public channel is in everyone's list. Never opened, it counts the last three days
-- as unread, not everything ever written there.
create or replace function public.list_conversations()
returns table(
  id uuid, kind text, title text, other_user_id uuid, group_id uuid,
  last_message_at timestamptz, last_message_body text, unread_count integer, recent_messages integer,
  closes_at timestamptz, closed boolean, source_kind text, source_id uuid, owner_id uuid, muted boolean, muted_until timestamptz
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
    (select s.muted_until from public.conversation_settings s where s.conversation_id = c.id and s.user_id = me.uid and s.muted_until > now())
  from public.conversations c
  join mine on mine.id = c.id
  cross join me
  left join public.groups g on g.id = c.group_id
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

-- 2. ────────────────────────────────────────────────────────────────────────────────────────────────
create table public.message_pins (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  message_id uuid not null references public.messages(id) on delete cascade,
  pinned_by uuid references public.profiles(id) on delete set null,
  pinned_at timestamptz not null default now(),
  primary key (conversation_id, message_id)
);
create index message_pins_by_message on public.message_pins(message_id);
create index message_pins_by_pinner on public.message_pins(pinned_by) where pinned_by is not null;
alter table public.message_pins enable row level security;
revoke all on public.message_pins from anon, authenticated;

create function private.can_pin(p_conversation_id uuid, p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.conversations c where c.id = p_conversation_id and (
    (c.kind = 'direct' and p_user_id in (c.user_a, c.user_b))
    or (c.kind = 'group' and exists(
      select 1 from public.group_memberships g where g.group_id = c.group_id and g.user_id = p_user_id and g.role in ('owner', 'admin')))
    or (c.kind = 'room' and c.owner_id = p_user_id)
    or (c.kind = 'public' and private.is_app_admin(p_user_id))))
$$;
revoke all on function private.can_pin(uuid, uuid) from public, anon, authenticated;

create function public.pin_message(p_id uuid, p_pinned boolean default true) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); msg public.messages%rowtype;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into msg from public.messages m where m.id = p_id;
  if msg.id is null or not private.is_participant(msg.conversation_id, me) then raise exception 'message not found'; end if;
  if not private.can_pin(msg.conversation_id, me) then raise exception 'not allowed to pin'; end if;
  if coalesce(p_pinned, true) then
    if msg.deleted_at is not null then raise exception 'message not found'; end if;
    if not private.conversation_is_open(msg.conversation_id) then raise exception 'conversation closed'; end if;
    if exists(select 1 from public.message_pins p where p.message_id = p_id) then return; end if;
    if (select count(*) from public.message_pins p where p.conversation_id = msg.conversation_id) >= 10 then raise exception 'too many pins'; end if;
    insert into public.message_pins(conversation_id, message_id, pinned_by) values (msg.conversation_id, p_id, me)
    on conflict (conversation_id, message_id) do nothing;
  else
    delete from public.message_pins p where p.conversation_id = msg.conversation_id and p.message_id = p_id;
  end if;
  perform private.emit_chat(msg.conversation_id);
end $$;
revoke execute on function public.pin_message(uuid, boolean) from public, anon;
grant execute on function public.pin_message(uuid, boolean) to authenticated;

-- The pinned messages of a conversation, newest pin first, with whether the caller may pin there.
create function public.list_pinned_messages(p_conversation_id uuid)
returns table(id uuid, sender_id uuid, sender_name text, body text, kind text, created_at timestamptz, pinned_at timestamptz, pinned_by_name text, can_pin boolean)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); allowed boolean;
begin
  if me is null or not private.is_participant(p_conversation_id, me) then raise exception 'not a participant'; end if;
  allowed := private.can_pin(p_conversation_id, me);
  return query
  select m.id, m.sender_id, private.display_name_of(m.sender_id), private.message_preview(m), m.kind, m.created_at, p.pinned_at,
    case when p.pinned_by is null then null else private.display_name_of(p.pinned_by) end, allowed
  from public.message_pins p join public.messages m on m.id = p.message_id
  where p.conversation_id = p_conversation_id and m.deleted_at is null
  order by p.pinned_at desc;
end $$;
revoke execute on function public.list_pinned_messages(uuid) from public, anon;
grant execute on function public.list_pinned_messages(uuid) to authenticated;

-- Whether the caller may pin and look after messages here, for a conversation without pins yet.
create function public.chat_permissions(p_conversation_id uuid)
returns table(can_pin boolean, can_moderate boolean)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); conv public.conversations%rowtype;
begin
  if me is null or not private.is_participant(p_conversation_id, me) then raise exception 'not a participant'; end if;
  select * into conv from public.conversations c where c.id = p_conversation_id;
  return query select private.can_pin(p_conversation_id, me),
    (conv.kind = 'group' and exists(select 1 from public.group_memberships g where g.group_id = conv.group_id and g.user_id = me and g.role in ('owner', 'admin')))
    or (conv.kind = 'room' and conv.owner_id = me)
    or (conv.kind = 'public' and private.is_app_admin(me));
end $$;
revoke execute on function public.chat_permissions(uuid) from public, anon;
grant execute on function public.chat_permissions(uuid) to authenticated;
