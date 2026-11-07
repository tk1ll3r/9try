-- Faster reads (plan 3). Nothing here changes what anyone may see or do.
--
-- 1. Policies ask for the signed-in user once per query instead of once per row: auth.uid() becomes
--    (select auth.uid()), which Postgres evaluates once. The expressions are otherwise the ones in force.
alter policy "availability_owner_manage" on public.availability_shares using ((owner_id = ( SELECT auth.uid() AS uid))) with check ((owner_id = ( SELECT auth.uid() AS uid)));
alter policy "blocks_self" on public.blocks using ((blocker_id = ( SELECT auth.uid() AS uid))) with check ((blocker_id = ( SELECT auth.uid() AS uid)));
alter policy "calendar_event_exceptions_owner_read" on public.calendar_event_exceptions using ((EXISTS ( SELECT 1
   FROM calendar_events e
  WHERE ((e.id = calendar_event_exceptions.event_id) AND (e.owner_id = ( SELECT auth.uid() AS uid))))));
alter policy "events_owner" on public.calendar_events using ((owner_id = ( SELECT auth.uid() AS uid))) with check ((owner_id = ( SELECT auth.uid() AS uid)));
alter policy "event_shares_owner_read" on public.event_shares using ((EXISTS ( SELECT 1
   FROM calendar_events e
  WHERE ((e.id = event_shares.event_id) AND (e.owner_id = ( SELECT auth.uid() AS uid))))));
alter policy "friendships_participants" on public.friendships using (((( SELECT auth.uid() AS uid) = requester_id) OR (( SELECT auth.uid() AS uid) = addressee_id)));
alter policy "invites_admin" on public.group_invites using (is_group_admin(group_id, ( SELECT auth.uid() AS uid))) with check (is_group_admin(group_id, ( SELECT auth.uid() AS uid)));
alter policy "memberships_member_read" on public.group_memberships using (is_group_member(group_id, ( SELECT auth.uid() AS uid)));
alter policy "groups_admin_update" on public.groups using (is_group_admin(id, ( SELECT auth.uid() AS uid)));
alter policy "groups_member_read" on public.groups using (is_group_member(id, ( SELECT auth.uid() AS uid)));
alter policy "location_positions_owner_write" on public.location_positions using ((EXISTS ( SELECT 1
   FROM location_sessions s
  WHERE ((s.id = location_positions.session_id) AND (s.owner_id = ( SELECT auth.uid() AS uid)) AND (s.stopped_at IS NULL) AND (s.expires_at > now()))))) with check ((EXISTS ( SELECT 1
   FROM location_sessions s
  WHERE ((s.id = location_positions.session_id) AND (s.owner_id = ( SELECT auth.uid() AS uid)) AND (s.stopped_at IS NULL) AND (s.expires_at > now())))));
alter policy "location_positions_recipient_read" on public.location_positions using ((EXISTS ( SELECT 1
   FROM (location_sessions s
     JOIN location_recipients r ON ((r.session_id = s.id)))
  WHERE ((s.id = r.session_id) AND (r.user_id = ( SELECT auth.uid() AS uid)) AND (s.stopped_at IS NULL) AND (s.expires_at > now())))));
alter policy "location_recipients_owner" on public.location_recipients using ((EXISTS ( SELECT 1
   FROM location_sessions s
  WHERE ((s.id = location_recipients.session_id) AND (s.owner_id = ( SELECT auth.uid() AS uid)))))) with check ((EXISTS ( SELECT 1
   FROM location_sessions s
  WHERE ((s.id = location_recipients.session_id) AND (s.owner_id = ( SELECT auth.uid() AS uid))))));
alter policy "location_sessions_owner" on public.location_sessions using ((owner_id = ( SELECT auth.uid() AS uid))) with check ((owner_id = ( SELECT auth.uid() AS uid)));
alter policy "comments_read" on public.meetup_comments using ((EXISTS ( SELECT 1
   FROM meetups m
  WHERE ((m.id = meetup_comments.meetup_id) AND ((m.organizer_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
           FROM meetup_invitees i
          WHERE ((i.meetup_id = m.id) AND (i.user_id = ( SELECT auth.uid() AS uid))))))))));
alter policy "comments_write" on public.meetup_comments with check (((author_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM meetups m
  WHERE ((m.id = meetup_comments.meetup_id) AND ((m.organizer_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
           FROM meetup_invitees i
          WHERE ((i.meetup_id = m.id) AND (i.user_id = ( SELECT auth.uid() AS uid)))))))))));
alter policy "time_options_invited" on public.meetup_time_options using ((EXISTS ( SELECT 1
   FROM meetups m
  WHERE ((m.id = meetup_time_options.meetup_id) AND ((m.organizer_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
           FROM meetup_invitees i
          WHERE ((i.meetup_id = m.id) AND (i.user_id = ( SELECT auth.uid() AS uid))))))))));
alter policy "meetup_votes_read" on public.meetup_votes using ((EXISTS ( SELECT 1
   FROM (meetup_time_options o
     JOIN meetups m ON ((m.id = o.meetup_id)))
  WHERE ((o.id = meetup_votes.option_id) AND ((m.organizer_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
           FROM meetup_invitees i
          WHERE ((i.meetup_id = m.id) AND (i.user_id = ( SELECT auth.uid() AS uid))))))))));
alter policy "meetup_organizer_delete" on public.meetups using ((organizer_id = ( SELECT auth.uid() AS uid)));
alter policy "meetup_organizer_update" on public.meetups using ((organizer_id = ( SELECT auth.uid() AS uid))) with check ((organizer_id = ( SELECT auth.uid() AS uid)));
alter policy "notification_preferences_owner" on public.notification_preferences using ((user_id = ( SELECT auth.uid() AS uid))) with check ((user_id = ( SELECT auth.uid() AS uid)));
alter policy "notifications_owner" on public.notifications using ((user_id = ( SELECT auth.uid() AS uid)));
alter policy "notifications_owner_update" on public.notifications using ((user_id = ( SELECT auth.uid() AS uid))) with check ((user_id = ( SELECT auth.uid() AS uid)));
alter policy "notes_owner" on public.personal_notes using ((owner_id = ( SELECT auth.uid() AS uid))) with check ((owner_id = ( SELECT auth.uid() AS uid)));
alter policy "tasks_owner" on public.personal_tasks using ((owner_id = ( SELECT auth.uid() AS uid))) with check ((owner_id = ( SELECT auth.uid() AS uid)));
alter policy "profiles_self_read" on public.profiles using ((id = ( SELECT auth.uid() AS uid)));
alter policy "profiles_update_self" on public.profiles using ((id = ( SELECT auth.uid() AS uid))) with check ((id = ( SELECT auth.uid() AS uid)));
alter policy "push_owner" on public.push_subscriptions using ((user_id = ( SELECT auth.uid() AS uid))) with check ((user_id = ( SELECT auth.uid() AS uid)));
alter policy "routine_completion_owner" on public.routine_completions using ((EXISTS ( SELECT 1
   FROM personal_tasks t
  WHERE ((t.id = routine_completions.task_id) AND (t.owner_id = ( SELECT auth.uid() AS uid))))));

-- 2. Foreign keys that hot screens and policies filter by.
create index if not exists friendships_by_addressee on public.friendships(addressee_id);
create index if not exists conversations_by_user_b on public.conversations(user_b) where kind = 'direct';
create index if not exists conversations_by_group on public.conversations(group_id) where kind = 'group';
create index if not exists room_members_by_user on public.room_members(user_id) where left_at is null and removed_at is null;
create index if not exists conversation_reads_by_user on public.conversation_reads(user_id);
create index if not exists messages_by_sender on public.messages(sender_id);
create index if not exists message_reactions_by_user on public.message_reactions(user_id);
create index if not exists event_shares_by_user on public.event_shares(user_id);
create index if not exists moment_views_by_user on public.moment_views(user_id);
create index if not exists moment_viewers_by_user on public.moment_viewers(user_id);
create index if not exists moment_reactions_by_user on public.moment_reactions(user_id);
create index if not exists friend_pins_by_friend on public.friend_pins(friend_id);
create index if not exists presence_viewers_by_viewer on public.presence_viewers(viewer_id);
create index if not exists blocks_by_blocked on public.blocks(blocked_id);
create index if not exists push_subscriptions_by_user on public.push_subscriptions(user_id);
create index if not exists reminders_by_user on public.reminders(user_id);
create index if not exists personal_notes_by_owner on public.personal_notes(owner_id);
create index if not exists friend_relationships_by_user_b on public.friend_relationships(user_b_id);
create index if not exists meetups_by_organizer on public.meetups(organizer_id);
create index if not exists groups_by_owner on public.groups(owner_id);

-- 3. The chat list starts from the caller's own conversations.
create or replace function public.list_conversations()
returns table(
  id uuid, kind text, title text, other_user_id uuid, group_id uuid,
  last_message_at timestamptz, last_message_body text, unread_count integer, recent_messages integer,
  closes_at timestamptz, closed boolean, source_kind text, source_id uuid, owner_id uuid, muted boolean, muted_until timestamptz
)
language sql stable security definer set search_path = '' as $$
  with me as (select (select auth.uid()) as uid),
  -- The caller's own conversations first, each kind through its own index, instead of asking about every
  -- conversation in the database.
  mine as (
    select c.id from public.conversations c, me where c.kind = 'direct' and c.user_a = me.uid
    union
    select c.id from public.conversations c, me where c.kind = 'direct' and c.user_b = me.uid
    union
    select c.id from public.conversations c join public.group_memberships m on m.group_id = c.group_id, me where c.kind = 'group' and m.user_id = me.uid
    union
    select m.conversation_id from public.room_members m, me where m.user_id = me.uid and m.left_at is null and m.removed_at is null
  )
  select
    c.id,
    c.kind,
    case when c.kind = 'group' then g.name when c.kind = 'room' then c.title else coalesce(nullif(p.display_name, ''), p.username, 'Người dùng') end,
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
          and m.created_at > coalesce(r.last_read_at, '-infinity'::timestamptz)
      )::integer as unread_count,
      count(*) filter (where m.created_at > now() - interval '14 days')::integer as recent_messages
    from public.messages m
    where m.conversation_id = c.id
      and m.created_at > least(
        coalesce(r.last_read_at, '-infinity'::timestamptz),
        now() - interval '14 days'
      )
  ) stats on true
  where private.is_participant(c.id, me.uid)
    and (c.kind <> 'direct' or not private.is_blocked_between(c.user_a, c.user_b))
    and (c.kind <> 'group' or g.archived_at is null)
  order by c.last_message_at desc nulls last, c.created_at desc
$$;

-- 4. A beat of a tab that is already known writes one row.
create or replace function public.presence_heartbeat(p_session_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); chosen public.presence_settings%rowtype; was_active boolean;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_session_id is null then raise exception 'invalid session'; end if;
  select * into chosen from public.presence_settings where user_id = me;
  if chosen.user_id is null or chosen.audience = 'nobody' then return false; end if;

  -- The usual beat: this tab was seen a moment ago. One write, and "last active" at most once a minute; the
  -- cleanup, the tab count and the "appeared" event are only needed when the person comes back.
  update public.presence_sessions set seen_at = now(), ended = false
  where user_id = me and session_id = p_session_id and seen_at > now() - interval '90 seconds' and not ended;
  if found then
    if chosen.show_last_active and (chosen.last_active_at is null or chosen.last_active_at < now() - interval '1 minute') then
      update public.presence_settings set last_active_at = now() where user_id = me;
    end if;
    return true;
  end if;

  delete from public.presence_sessions where user_id = me and seen_at < now() - interval '15 minutes';
  was_active := private.is_active_now(me);
  -- A device has a handful of tabs. More rows than that is someone filling the table.
  if not exists(select 1 from public.presence_sessions where user_id = me and session_id = p_session_id)
     and (select count(*) from public.presence_sessions where user_id = me) >= 10 then
    raise exception 'too many sessions';
  end if;

  insert into public.presence_sessions(user_id, session_id) values (me, p_session_id)
  on conflict (user_id, session_id) do update set seen_at = now(), ended = false;
  if chosen.show_last_active then
    update public.presence_settings set last_active_at = now() where user_id = me;
  end if;

  -- Friends are told when the person appears, not on every beat.
  if not was_active then perform private.emit_presence(me); end if;
  return true;
end $$;
