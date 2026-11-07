-- Relationships 2.0: a relationship is a kind (a key, not a translated word), it can be changed when the other
-- person agrees, either person can end it, and both can read its history. Unfriending or blocking ends it.
--
-- The old `relationship` text stays filled with the Vietnamese name of the kind, for builds that still read it
-- and for the label a story tag keeps (0062). A build that still sends a word gets it mapped to a kind.

alter table public.friend_relationships
  add column kind text not null default 'custom' check (kind in ('friend', 'close_friend', 'love', 'babe', 'family', 'work', 'custom')),
  add column custom_label text check (custom_label is null or length(trim(custom_label)) between 1 and 40),
  add column kind_since timestamptz not null default now();
alter table public.friend_relationship_invites
  add column kind text check (kind in ('friend', 'close_friend', 'love', 'babe', 'family', 'work', 'custom')),
  add column custom_label text check (custom_label is null or length(trim(custom_label)) between 1 and 40),
  add column purpose text not null default 'create' check (purpose in ('create', 'change'));

-- The kind a word means, in Vietnamese or English. Anything else is a kind of its own.
create function private.relationship_kind_of(p_text text) returns text
language sql immutable set search_path = '' as $$
  select case lower(trim(coalesce(p_text, '')))
    when 'tình bạn' then 'friend' when 'friendship' then 'friend' when 'friends' then 'friend' when 'bạn bè' then 'friend'
    when 'bạn thân' then 'close_friend' when 'close friends' then 'close_friend' when 'close friend' then 'close_friend' when 'best friend' then 'close_friend'
    when 'tình yêu' then 'love' when 'love' then 'love' when 'người yêu' then 'love'
    when 'mập' then 'babe' when 'babe' then 'babe'
    when 'gia đình' then 'family' when 'family' then 'family'
    when 'đồng nghiệp' then 'work' when 'colleagues' then 'work' when 'colleague' then 'work' when 'work' then 'work'
    else 'custom' end
$$;

-- The Vietnamese name of a kind, which the inbox and older builds show.
create function private.relationship_label(p_kind text, p_custom text) returns text
language sql immutable set search_path = '' as $$
  select case p_kind when 'friend' then 'Tình bạn' when 'close_friend' then 'Bạn thân' when 'love' then 'Tình yêu' when 'babe' then 'Mập'
    when 'family' then 'Gia đình' when 'work' then 'Đồng nghiệp' else coalesce(nullif(trim(p_custom), ''), 'Khác') end
$$;

-- Keeps kind, custom label and the old text in step, whichever a build wrote.
create function private.relationship_kind_fill() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.kind is null or (tg_op = 'INSERT' and new.kind = 'custom' and new.custom_label is null and private.relationship_kind_of(new.relationship) <> 'custom') then
    new.kind := private.relationship_kind_of(new.relationship);
    if new.kind = 'custom' and lower(trim(coalesce(new.relationship, ''))) not in ('khác', 'other', '') then new.custom_label := left(trim(new.relationship), 40); end if;
  end if;
  if new.kind <> 'custom' then new.custom_label := null; end if;
  new.relationship := private.relationship_label(new.kind, new.custom_label);
  return new;
end $$;
create trigger friend_relationships_kind before insert or update on public.friend_relationships for each row execute function private.relationship_kind_fill();
create trigger friend_relationship_invites_kind before insert or update on public.friend_relationship_invites for each row execute function private.relationship_kind_fill();

update public.friend_relationships set kind = private.relationship_kind_of(relationship),
  custom_label = case when private.relationship_kind_of(relationship) = 'custom' and lower(trim(relationship)) not in ('khác', 'other') then left(trim(relationship), 40) end,
  kind_since = created_at;
update public.friend_relationship_invites set kind = private.relationship_kind_of(relationship),
  custom_label = case when private.relationship_kind_of(relationship) = 'custom' and lower(trim(relationship)) not in ('khác', 'other') then left(trim(relationship), 40) end;

-- What happened between two people, oldest first: started, changed, ended.
create table public.friend_relationship_events (
  id bigserial primary key,
  user_a_id uuid not null references public.profiles(id) on delete cascade,
  user_b_id uuid not null references public.profiles(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  event text not null check (event in ('started', 'changed', 'ended')),
  kind text,
  custom_label text,
  reason text check (reason in ('ended', 'unfriended', 'cleanup')),
  created_at timestamptz not null default now(),
  check (user_a_id < user_b_id)
);
create index friend_relationship_events_pair on public.friend_relationship_events(user_a_id, user_b_id, created_at);
alter table public.friend_relationship_events enable row level security;
revoke all on public.friend_relationship_events from public, anon, authenticated;
insert into public.friend_relationship_events(user_a_id, user_b_id, actor_id, event, kind, custom_label, created_at)
select r.user_a_id, r.user_b_id, r.created_by, 'started', r.kind, r.custom_label, r.created_at from public.friend_relationships r;

-- 1. Propose a relationship, or a change to the one there is. The other person accepts or declines.
create function public.propose_relationship(p_friend_id uuid, p_kind text, p_custom_label text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); invite_id uuid; existing public.friend_relationships%rowtype; label text := nullif(trim(coalesce(p_custom_label, '')), '');
  purpose text; name text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_friend_id is null or p_friend_id = me then raise exception 'choose a different friend'; end if;
  if p_kind is null or p_kind not in ('friend', 'close_friend', 'love', 'babe', 'family', 'work', 'custom') then raise exception 'invalid relationship'; end if;
  if p_kind = 'custom' and (label is null or length(label) > 40) then raise exception 'relationship label must be 1 to 40 characters'; end if;
  if not private.can_contact(me, p_friend_id) then raise exception 'both people must be your friends'; end if;
  if exists (select 1 from public.friend_relationship_invites i where i.status = 'pending'
      and least(i.requester_id, i.recipient_id) = least(me, p_friend_id) and greatest(i.requester_id, i.recipient_id) = greatest(me, p_friend_id)) then
    raise exception 'relationship invite already pending';
  end if;
  select * into existing from public.friend_relationships r where r.user_a_id = least(me, p_friend_id) and r.user_b_id = greatest(me, p_friend_id);
  purpose := case when found then 'change' else 'create' end;
  if purpose = 'change' and existing.kind = p_kind and existing.custom_label is not distinct from (case when p_kind = 'custom' then label end) then
    raise exception 'relationship unchanged';
  end if;

  insert into public.friend_relationship_invites(requester_id, recipient_id, relationship, kind, custom_label, purpose)
  values (me, p_friend_id, private.relationship_label(p_kind, label), p_kind, case when p_kind = 'custom' then label end, purpose)
  returning id into invite_id;
  select private.display_name_of(me) into name;
  perform private.notify(p_friend_id, 'friend_request',
    coalesce(name, 'Một người bạn') || case when purpose = 'change' then ' muốn đổi quan hệ' else ' đề nghị quan hệ' end,
    private.relationship_label(p_kind, label), '/me/relationships?invite=' || invite_id::text, 'relationship-invite:' || invite_id::text);
  perform private.emit(p_friend_id, 'friends');
  perform private.emit(me, 'friends');
  return invite_id;
end $$;

create or replace function public.respond_friend_relationship_invite(p_invite_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); proposal public.friend_relationship_invites%rowtype; a uuid; b uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into proposal from public.friend_relationship_invites invite
  where invite.id = p_invite_id and invite.recipient_id = me and invite.status = 'pending' for update;
  if proposal.id is null then raise exception 'relationship invitation not found'; end if;
  if not private.can_contact(me, proposal.requester_id) then raise exception 'both people must be your friends'; end if;
  a := least(me, proposal.requester_id); b := greatest(me, proposal.requester_id);

  if p_accept then
    insert into public.friend_relationships(user_a_id, user_b_id, relationship, kind, custom_label, created_by)
    values (a, b, proposal.relationship, proposal.kind, proposal.custom_label, proposal.requester_id)
    on conflict (user_a_id, user_b_id) do update set kind = excluded.kind, custom_label = excluded.custom_label, kind_since = now();
    insert into public.friend_relationship_events(user_a_id, user_b_id, actor_id, event, kind, custom_label)
    values (a, b, me, case when proposal.purpose = 'change' then 'changed' else 'started' end, proposal.kind, proposal.custom_label);
  end if;
  update public.friend_relationship_invites set status = case when p_accept then 'accepted' else 'declined' end, responded_at = now() where id = proposal.id;
  if p_accept then
    perform private.notify(proposal.requester_id, 'friend_request',
      case when proposal.purpose = 'change' then 'Đã đồng ý đổi quan hệ' else 'Đã đồng ý lời mời quan hệ' end, proposal.relationship,
      '/me/relationships', 'relationship-accepted:' || proposal.id::text);
  else
    perform private.notify(proposal.requester_id, 'friend_request', 'Lời mời quan hệ bị từ chối', '',
      '/me/relationships', 'relationship-declined:' || proposal.id::text);
  end if;
  perform private.emit(proposal.requester_id, 'friends');
  perform private.emit(me, 'friends');
end $$;

-- Either person can end a relationship; it needs nobody's consent. The other person sees it in the history.
create function public.end_relationship(p_friend_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); ended public.friend_relationships%rowtype;
begin
  if me is null then raise exception 'not authenticated'; end if;
  delete from public.friend_relationships r where r.user_a_id = least(me, p_friend_id) and r.user_b_id = greatest(me, p_friend_id)
  returning * into ended;
  if not found then raise exception 'relationship not found'; end if;
  insert into public.friend_relationship_events(user_a_id, user_b_id, actor_id, event, kind, custom_label, reason)
  values (ended.user_a_id, ended.user_b_id, me, 'ended', ended.kind, ended.custom_label, 'ended');
  update public.friend_relationship_invites set status = 'canceled', responded_at = now()
  where status = 'pending' and least(requester_id, recipient_id) = ended.user_a_id and greatest(requester_id, recipient_id) = ended.user_b_id;
  perform private.emit(p_friend_id, 'friends');
  perform private.emit(me, 'friends');
end $$;

create function public.list_relationship_history(p_friend_id uuid)
returns table(event text, kind text, custom_label text, label text, by_me boolean, reason text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  if private.is_blocked_between(me, p_friend_id) then raise exception 'relationship not found'; end if;
  return query
    select e.event, e.kind, e.custom_label, private.relationship_label(e.kind, e.custom_label), e.actor_id = me, e.reason, e.created_at
    from public.friend_relationship_events e
    where e.user_a_id = least(me, p_friend_id) and e.user_b_id = greatest(me, p_friend_id)
    order by e.created_at, e.id;
end $$;

-- 2. The lists, with the kind.
drop function public.list_friend_relationship_invites();
create function public.list_friend_relationship_invites()
returns table(id uuid, other_user_id uuid, other_name text, other_avatar_url text, direction text, relationship text, created_at timestamptz,
  kind text, custom_label text, purpose text)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  return query
    select invite.id,
      case when invite.recipient_id = me then invite.requester_id else invite.recipient_id end,
      coalesce(nullif(profile.display_name, ''), profile.username, 'Người dùng'), profile.avatar_url,
      case when invite.recipient_id = me then 'incoming' else 'outgoing' end,
      invite.relationship, invite.created_at, invite.kind, invite.custom_label, invite.purpose
    from public.friend_relationship_invites invite
    join public.profiles profile on profile.id = case when invite.recipient_id = me then invite.requester_id else invite.recipient_id end
    where me in (invite.requester_id, invite.recipient_id)
      and invite.status = 'pending'
      and private.can_contact(me, case when invite.recipient_id = me then invite.requester_id else invite.recipient_id end)
    order by invite.created_at desc;
end $$;

drop function public.list_my_friend_relationships();
create function public.list_my_friend_relationships()
returns table(
  friend_id uuid, friend_name text, friend_avatar_url text, relationship text, created_at timestamptz,
  current_streak integer, last_message_at timestamptz, kind text, custom_label text, kind_since timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  return query
    with my_relationships as (
      select
        case when relationship.user_a_id = me then relationship.user_b_id else relationship.user_a_id end as friend_id,
        coalesce(nullif(profile.display_name, ''), profile.username, 'Người dùng') as friend_name,
        profile.avatar_url as friend_avatar_url,
        relationship.relationship, relationship.created_at, relationship.kind, relationship.custom_label, relationship.kind_since
      from public.friend_relationships relationship
      join public.profiles profile
        on profile.id = case when relationship.user_a_id = me then relationship.user_b_id else relationship.user_a_id end
      where me in (relationship.user_a_id, relationship.user_b_id)
        and private.can_contact(me, case when relationship.user_a_id = me then relationship.user_b_id else relationship.user_a_id end)
    ),
    daily_messages as (
      select relationship.friend_id, pg_catalog.timezone('Asia/Ho_Chi_Minh', message.created_at)::date as message_day, max(message.created_at) as last_message_at
      from my_relationships relationship
      join public.conversations conversation
        on conversation.kind = 'direct' and conversation.user_a = least(me, relationship.friend_id) and conversation.user_b = greatest(me, relationship.friend_id)
      join public.messages message
        on message.conversation_id = conversation.id and message.sender_id in (me, relationship.friend_id)
        and message.deleted_at is null and message.created_at >= relationship.created_at
      group by relationship.friend_id, pg_catalog.timezone('Asia/Ho_Chi_Minh', message.created_at)::date
    ),
    ranked_days as (
      select daily.friend_id, daily.message_day,
        first_value(daily.message_day) over (partition by daily.friend_id order by daily.message_day desc) as latest_day,
        row_number() over (partition by daily.friend_id order by daily.message_day desc) as day_rank,
        max(daily.last_message_at) over (partition by daily.friend_id) as last_message_at
      from daily_messages daily
    ),
    streaks as (
      select ranked.friend_id,
        case when max(ranked.latest_day) >= pg_catalog.timezone('Asia/Ho_Chi_Minh', now())::date - 1
          then count(*) filter (where ranked.message_day = ranked.latest_day - (ranked.day_rank - 1)::integer) else 0 end::integer as current_streak,
        max(ranked.last_message_at) as last_message_at
      from ranked_days ranked group by ranked.friend_id
    )
    select relationship.friend_id, relationship.friend_name, relationship.friend_avatar_url, relationship.relationship, relationship.created_at,
      coalesce(streak.current_streak, 0), streak.last_message_at, relationship.kind, relationship.custom_label, relationship.kind_since
    from my_relationships relationship
    left join streaks streak on streak.friend_id = relationship.friend_id
    order by relationship.created_at desc;
end $$;

-- 3. Unfriending or blocking ends the relationship and its pending proposals, with a line in the history.
create function private.end_relationship_between(a uuid, b uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare ended public.friend_relationships%rowtype;
begin
  delete from public.friend_relationships r where r.user_a_id = least(a, b) and r.user_b_id = greatest(a, b) returning * into ended;
  if found then
    insert into public.friend_relationship_events(user_a_id, user_b_id, actor_id, event, kind, custom_label, reason)
    values (ended.user_a_id, ended.user_b_id, null, 'ended', ended.kind, ended.custom_label, p_reason);
  end if;
  update public.friend_relationship_invites set status = 'canceled', responded_at = now()
  where status = 'pending' and least(requester_id, recipient_id) = least(a, b) and greatest(requester_id, recipient_id) = greatest(a, b);
  perform private.emit(a, 'friends');
  perform private.emit(b, 'friends');
end $$;

create or replace function private.revoke_relationship_grants(a uuid, b uuid) returns void
language sql set search_path = '' as $$
  delete from public.availability_shares s
  where (s.owner_id = a and s.user_id = b) or (s.owner_id = b and s.user_id = a);

  delete from public.location_recipients r
  using public.location_sessions s
  where r.session_id = s.id
    and ((s.owner_id = a and r.user_id = b) or (s.owner_id = b and r.user_id = a));

  delete from public.event_shares e
  using public.calendar_events c
  where e.event_id = c.id
    and ((c.owner_id = a and e.user_id = b) or (c.owner_id = b and e.user_id = a));

  delete from public.friend_pins p
  where (p.user_id = a and p.friend_id = b) or (p.user_id = b and p.friend_id = a);

  delete from public.presence_viewers v
  where (v.user_id = a and v.viewer_id = b) or (v.user_id = b and v.viewer_id = a);

  delete from public.schedule_grants g
  where (g.owner_id = a and g.viewer_id = b) or (g.owner_id = b and g.viewer_id = a);

  update public.schedule_requests r set status = 'cancelled', responded_at = now()
  where r.status = 'pending' and ((r.owner_id = a and r.requester_id = b) or (r.owner_id = b and r.requester_id = a));

  delete from public.expense_book_members m
  using public.expense_books k
  where k.id = m.book_id and k.group_id is null and m.role <> 'owner'
    and ((k.owner_id = a and m.user_id = b) or (k.owner_id = b and m.user_id = a));

  delete from public.note_shares s
  using public.personal_notes n
  where s.note_id = n.id and s.recipient_user_id is not null
    and ((n.owner_id = a and s.recipient_user_id = b) or (n.owner_id = b and s.recipient_user_id = a));

  select private.end_relationship_between(a, b, 'unfriended');

  select private.emit(a, 'presence');
  select private.emit(b, 'presence');
  select private.emit(a, 'calendar');
  select private.emit(b, 'calendar');
  select private.emit(a, 'expenses');
  select private.emit(b, 'expenses');
  select private.emit(a, 'features');
  select private.emit(b, 'features');
  select private.emit(a, 'notes');
  select private.emit(b, 'notes');
$$;

-- Relationships kept between people who are no longer friends would come back on a new friendship. They end now.
insert into public.friend_relationship_events(user_a_id, user_b_id, actor_id, event, kind, custom_label, reason)
select r.user_a_id, r.user_b_id, null, 'ended', r.kind, r.custom_label, 'cleanup'
from public.friend_relationships r where not private.are_friends(r.user_a_id, r.user_b_id);
delete from public.friend_relationships r where not private.are_friends(r.user_a_id, r.user_b_id);

-- 4. The first relationship map (0060), never called by a released build, goes.
drop function if exists public.list_friend_relationships();
drop function if exists public.set_friend_relationship(uuid, uuid, text);
drop function if exists public.remove_friend_relationship(uuid, uuid);
drop table if exists public.friend_relationship_edges;

revoke all on function private.relationship_kind_of(text), private.relationship_label(text, text), private.relationship_kind_fill(),
  private.end_relationship_between(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.propose_relationship(uuid, text, text), public.end_relationship(uuid), public.list_relationship_history(uuid),
  public.list_friend_relationship_invites(), public.list_my_friend_relationships() from public, anon;
grant execute on function public.propose_relationship(uuid, text, text), public.end_relationship(uuid), public.list_relationship_history(uuid),
  public.list_friend_relationship_invites(), public.list_my_friend_relationships() to authenticated;
