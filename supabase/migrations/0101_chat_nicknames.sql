-- Nicknames in a conversation, as on Messenger: anyone in a conversation names anyone in it (themselves
-- too), and everyone in it sees that name instead of the account's own. A name is for that one
-- conversation only. The public channel has none: everybody is in it.
--
-- The people of a direct chat, a group or a room are listed for its options panel, with their group role
-- and the nickname, and who gave it.

create table public.conversation_nicknames (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  nickname text not null check (length(trim(nickname)) between 1 and 40),
  set_by uuid references public.profiles(id) on delete set null,
  set_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
alter table public.conversation_nicknames enable row level security;
revoke all on public.conversation_nicknames from anon, authenticated;

-- Gives, changes or (with an empty name) takes back a nickname. Everyone in the conversation sees it at once.
create function public.set_chat_nickname(p_conversation_id uuid, p_user_id uuid, p_nickname text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); kind text; name text := nullif(trim(coalesce(p_nickname, '')), '');
begin
  if me is null then raise exception 'not authenticated'; end if;
  select c.kind into kind from public.conversations c where c.id = p_conversation_id;
  if kind is null or kind = 'public' or not private.is_participant(p_conversation_id, me) then raise exception 'not a participant'; end if;
  if not private.conversation_is_open(p_conversation_id) then raise exception 'conversation closed'; end if;
  if p_user_id is null or not private.is_participant(p_conversation_id, p_user_id) then raise exception 'not a participant'; end if;
  if length(name) > 40 then raise exception 'invalid nickname'; end if;

  if name is null then
    delete from public.conversation_nicknames n where n.conversation_id = p_conversation_id and n.user_id = p_user_id;
  else
    insert into public.conversation_nicknames(conversation_id, user_id, nickname, set_by, set_at)
    values (p_conversation_id, p_user_id, name, me, now())
    on conflict (conversation_id, user_id) do update set nickname = excluded.nickname, set_by = excluded.set_by, set_at = excluded.set_at;
  end if;
  perform private.emit_chat(p_conversation_id);
end $$;
revoke all on function public.set_chat_nickname(uuid, uuid, text) from public, anon;
grant execute on function public.set_chat_nickname(uuid, uuid, text) to authenticated;

-- Every nickname in the conversations the caller is in, for the list of conversations and the threads.
create function public.list_chat_nicknames()
returns table(conversation_id uuid, user_id uuid, nickname text)
language sql stable security definer set search_path = '' as $$
  select n.conversation_id, n.user_id, n.nickname
  from public.conversation_nicknames n
  where (select auth.uid()) is not null and private.is_participant(n.conversation_id, (select auth.uid()))
$$;
revoke all on function public.list_chat_nicknames() from public, anon;
grant execute on function public.list_chat_nicknames() to authenticated;

-- The people of one conversation: owners, then admins, then the others by name.
create function public.list_conversation_people(p_conversation_id uuid)
returns table(user_id uuid, name text, username text, avatar_url text, role text, nickname text, nickname_set_by text)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); kind text; v_group uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select c.kind, c.group_id into kind, v_group from public.conversations c where c.id = p_conversation_id;
  if kind is null or kind = 'public' or not private.is_participant(p_conversation_id, me) then raise exception 'not a participant'; end if;
  return query
    select p.id, coalesce(nullif(p.display_name, ''), p.username, 'Người dùng'), p.username, p.avatar_url, m.role::text, n.nickname,
      coalesce(nullif(s.display_name, ''), s.username)
    from private.participants(p_conversation_id) person
    join public.profiles p on p.id = person
    left join public.group_memberships m on m.group_id = v_group and m.user_id = p.id
    left join public.conversation_nicknames n on n.conversation_id = p_conversation_id and n.user_id = p.id
    left join public.profiles s on s.id = n.set_by
    order by case m.role::text when 'owner' then 1 when 'admin' then 2 else 3 end, coalesce(n.nickname, p.display_name, p.username);
end $$;
revoke all on function public.list_conversation_people(uuid) from public, anon;
grant execute on function public.list_conversation_people(uuid) to authenticated;
