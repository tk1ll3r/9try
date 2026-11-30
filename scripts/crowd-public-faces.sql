-- General has no per-person read list, so the app cannot learn a sender's face from
-- list_conversation_reads. Return the small profile picture on each message. Applied with
-- `supabase db query`, not as a migration, so `db push` is not required.
begin;
drop function public.list_messages(uuid, timestamptz, integer);
create function public.list_messages(p_conversation_id uuid, p_before timestamptz default null, p_limit integer default 50)
returns table(
  id uuid, sender_id uuid, sender_name text, body text, created_at timestamptz,
  reply_to jsonb, reactions jsonb, my_reaction text, edited boolean, deleted boolean,
  kind text, attachments jsonb, ref_path text, ref_title text, has_text boolean, mentions jsonb,
  sender_avatar text)
language plpgsql stable security definer set search_path = '' as $$
declare everyone boolean;
begin
  if auth.uid() is null or not private.is_participant(p_conversation_id, auth.uid()) then raise exception 'not a participant'; end if;
  select c.kind = 'public' into everyone from public.conversations c where c.id = p_conversation_id;

  return query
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
    case when m.deleted_at is null then m.mentions end,
    p.avatar_thumb
  from public.messages m
  join public.profiles p on p.id = m.sender_id
  where m.conversation_id = p_conversation_id and (p_before is null or m.created_at < p_before)
    and (not everyone or m.sender_id = auth.uid() or not private.is_blocked_between(auth.uid(), m.sender_id))
  order by m.created_at desc
  limit least(greatest(p_limit, 1), 100);
end $$;
revoke execute on function public.list_messages(uuid, timestamptz, integer) from public, anon;
grant execute on function public.list_messages(uuid, timestamptz, integer) to authenticated;
commit;
