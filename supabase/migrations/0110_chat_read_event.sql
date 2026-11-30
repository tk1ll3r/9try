-- Reading a conversation tells the reader's other screens with an event of its own, "chat-read", which only reloads the
-- list of conversations (its unread counts) there. It said "chat" before, which made each screen of the reader read the
-- open thread, who read what, the pins and the nicknames again after every message it read: a second round of requests
-- for each message that came in. A screen of a build before this one ignores "chat-read": its unread count catches up
-- with the next message or within 15 minutes. The rest of the function is 0107's.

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

  perform private.emit(me, 'chat-read');
  perform private.emit(me, 'notifications');
end $$;

revoke all on function public.mark_conversation_read(uuid) from public, anon;
grant execute on function public.mark_conversation_read(uuid) to authenticated;
