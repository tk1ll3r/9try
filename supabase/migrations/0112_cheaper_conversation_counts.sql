-- The list of conversations counted, for each conversation, every message of the last fortnight (and every unread
-- one) on each call, and it is called again after every message of every conversation the person is in: an active
-- group made it slower and slower (measured on 95,000 messages: 39 ms against 10 ms for 3,000). Each conversation now
-- counts its newest thousand messages at most. Unread messages are the newest, so the unread count is exact up to a
-- thousand (the app shows "99+"); the fortnight's count (the friend signals stop growing at 60) stops at a thousand.
-- The rest is 0108's.

create or replace function public.list_conversations()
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
    -- The newest thousand at most, read straight off messages_by_conversation: unread messages are the newest, so the
    -- count is exact up to a thousand (the app shows "99+"), and the fortnight's count stops there.
    from (
      select m.sender_id, m.deleted_at, m.created_at
      from public.messages m
      where m.conversation_id = c.id
        and m.created_at > least(seen.read_until, now() - interval '14 days')
      order by m.created_at desc
      limit 1000
    ) m
  ) stats on true
  where private.is_participant(c.id, me.uid)
    and (c.kind <> 'direct' or not private.is_blocked_between(c.user_a, c.user_b))
    and (c.kind <> 'group' or g.archived_at is null)
  order by c.last_message_at desc nulls last, c.created_at desc
$$;
revoke all on function public.list_conversations() from public, anon;
grant execute on function public.list_conversations() to authenticated;
