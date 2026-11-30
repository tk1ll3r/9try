-- Pinned posts, the admin's hand on the feed, and pins in chat for everyone who takes part.
--
-- 1. A post can be pinned two ways. Anyone pins a post they can see for themselves: it stands at the
--    top of their own feed (up to 5). An app admin (feature 'app_admin') pins a post for everyone: it
--    stands at the top of every account's feed, also of people who are not the author's friends, who
--    may then read it, react and comment (up to 3). Neither tells anyone.
-- 2. An app admin takes down any post they can see, and any comment under it. The author is told that
--    a post was taken down (category 'feed_removed'), without its words.
-- 3. Chat pins (0096): every participant of a direct conversation, a group or a room pins now, not only
--    a group's owner and admins or a room's owner. The public channel stays with the app admins.

-- 1. ────────────────────────────────────────────────────────────────────────────────────────────────
create table public.feed_pins (
  post_id uuid not null references public.feed_posts(id) on delete cascade,
  -- Null: pinned for everyone by an app admin. Otherwise whose own pin this is.
  owner_id uuid references public.profiles(id) on delete cascade,
  pinned_by uuid references public.profiles(id) on delete set null,
  pinned_at timestamptz not null default now()
);
create unique index feed_pins_for_everyone on public.feed_pins(post_id) where owner_id is null;
create unique index feed_pins_for_one on public.feed_pins(owner_id, post_id) where owner_id is not null;
create index feed_pins_by_post on public.feed_pins(post_id);
create index feed_pins_by_pinner on public.feed_pins(pinned_by) where pinned_by is not null;
alter table public.feed_pins enable row level security;
revoke all on public.feed_pins from anon, authenticated;

-- A post pinned for everyone may be seen by every account that is not blocked by or blocking its author.
create or replace function private.can_see_feed_post(p_post_id uuid, p_user_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists(
    select 1 from public.feed_posts p
    where p.id = p_post_id and (
      p.author_id = p_user_id or private.can_contact(p.author_id, p_user_id)
      or (exists(select 1 from public.feed_pins pin where pin.post_id = p.id and pin.owner_id is null)
          and exists(select 1 from public.profiles me where me.id = p_user_id)
          and not private.is_blocked_between(p.author_id, p_user_id))))
$$;

create function public.pin_feed_post(p_id uuid, p_for_everyone boolean default false, p_pinned boolean default true) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); everyone boolean := coalesce(p_for_everyone, false);
begin
  if me is null then raise exception 'not authenticated'; end if;
  if everyone and not private.is_app_admin(me) then raise exception 'not allowed to pin'; end if;
  if not coalesce(p_pinned, true) then
    delete from public.feed_pins pin where pin.post_id = p_id and (case when everyone then pin.owner_id is null else pin.owner_id = me end);
  else
    if not private.can_see_feed_post(p_id, me) then raise exception 'post not found'; end if;
    if exists(select 1 from public.feed_pins pin where pin.post_id = p_id and (case when everyone then pin.owner_id is null else pin.owner_id = me end)) then return; end if;
    if (select count(*) from public.feed_pins pin where case when everyone then pin.owner_id is null else pin.owner_id = me end) >= (case when everyone then 3 else 5 end) then
      raise exception 'too many feed pins';
    end if;
    insert into public.feed_pins(post_id, owner_id, pinned_by) values (p_id, case when everyone then null else me end, me);
  end if;
  perform private.emit(me, 'feed');
end $$;
revoke execute on function public.pin_feed_post(uuid, boolean, boolean) from public, anon;
grant execute on function public.pin_feed_post(uuid, boolean, boolean) to authenticated;

-- The pinned posts at the top of the caller's feed: those for everyone first, then their own pins.
create function public.list_feed_pins()
returns table(
  id uuid, author_id uuid, author_name text, body text, photo_path text, photo_width integer, photo_height integer, music jsonb,
  created_at timestamptz, reactions jsonb, my_reaction text, comment_count integer, mine_repost boolean,
  edited_at timestamptz, for_everyone boolean, for_me boolean, pinned_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  return query
  with picked as (
    select pin.post_id, min(case when pin.owner_id is null then 0 else 1 end) as rank, bool_or(pin.owner_id is null) as everyone,
      bool_or(pin.owner_id = me) as mine, max(pin.pinned_at) as pinned_at
    from public.feed_pins pin
    where (pin.owner_id is null or pin.owner_id = me) and private.can_see_feed_post(pin.post_id, me)
    group by pin.post_id
  )
  select r.id, r.author_id, r.author_name, r.body, r.photo_path, r.photo_width, r.photo_height, r.music,
    r.created_at, r.reactions, r.my_reaction, r.comment_count,
    exists(select 1 from public.feed_reposts x where x.post_id = r.id and x.user_id = me),
    (select p.edited_at from public.feed_posts p where p.id = r.id),
    picked.everyone, coalesce(picked.mine, false), picked.pinned_at
  from picked join private.feed_rows(me, (select array_agg(post_id) from picked)) r on r.id = picked.post_id
  order by picked.rank, picked.pinned_at desc;
end $$;
revoke execute on function public.list_feed_pins() from public, anon;
grant execute on function public.list_feed_pins() to authenticated;

-- 2. ────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.delete_feed_post(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); file text; author uuid; reader uuid; path text := '/feed/' || p_id::text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select p.author_id, p.photo_path into author, file from public.feed_posts p where p.id = p_id;
  if author is null or not (author = me or (private.is_app_admin(me) and private.can_see_feed_post(p_id, me))) then raise exception 'post not found'; end if;
  delete from public.feed_posts p where p.id = p_id;
  update public.reminders r set status = 'canceled'
    where r.status = 'pending' and r.category like 'feed%' and r.payload->>'action_path' = path;
  for reader in
    with gone as (delete from public.notifications n where n.category like 'feed%' and n.action_path = path returning n.user_id)
    select distinct g.user_id from gone g
  loop
    perform private.emit(reader, 'notifications');
  end loop;
  for reader in select private.feed_authors(author) loop
    perform private.emit(reader, 'feed');
  end loop;
  if author <> me then
    perform private.notify(author, 'feed_removed', 'Admin đã gỡ một bài viết của bạn', '', '/', 'feedremoved:' || p_id::text);
    perform private.emit(me, 'feed');
  end if;
  -- The photo of someone else's post is not the admin's to remove from the bucket: the worker removes a file no post names.
  return case when author = me then file end;
end $$;

create or replace function public.delete_feed_comment(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); writer uuid; author uuid; post uuid; keys text[];
begin
  if me is null then raise exception 'not authenticated'; end if;
  select c.author_id, p.author_id, c.post_id into writer, author, post
  from public.feed_comments c join public.feed_posts p on p.id = c.post_id where c.id = p_id;
  if writer is null or not (me in (writer, author) or (private.is_app_admin(me) and private.can_see_feed_post(post, me))) then raise exception 'comment not found'; end if;
  delete from public.feed_comments c where c.id = p_id;
  keys := array['feedreply:' || p_id::text];
  if not exists(select 1 from public.feed_comments c where c.post_id = post and c.author_id = writer) then
    keys := keys || ('feedcomment:' || post::text || ':' || writer::text);
  end if;
  perform private.drop_notifications(keys);
  perform private.emit(writer, 'feed');
  if author <> writer then perform private.emit(author, 'feed'); end if;
  if me not in (writer, author) then perform private.emit(me, 'feed'); end if;
end $$;

-- 3. ────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function private.can_pin(p_conversation_id uuid, p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.conversations c where c.id = p_conversation_id and (
    (c.kind in ('direct', 'group', 'room') and private.is_participant(c.id, p_user_id))
    or (c.kind = 'public' and private.is_app_admin(p_user_id))))
$$;
