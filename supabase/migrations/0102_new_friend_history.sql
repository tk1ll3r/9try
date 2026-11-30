-- How far back a new friend sees one's posts and photos. Each person chooses, for every friend they make
-- from now on: everything ('all'), the 7 days before the friendship and after ('week', the default), or
-- only from the day they became friends ('none'). Friendships made before this migration keep seeing
-- everything, as they did. The choice is read when the friend looks, so changing it applies at once to
-- every friendship made since.
--
-- It covers the Home feed (posts, their comments, files and shares) and photos for friends (the 24-hour
-- story and the archive). A photo for a group follows the group, and a post an admin pins for everyone
-- stays readable by everyone.

alter table public.profiles add column new_friend_history text not null default 'week'
  check (new_friend_history in ('all', 'week', 'none'));
-- When the friendship began, for the friendships made from now on. Null: older, sees everything.
alter table public.friendships add column history_since timestamptz;

create function private.stamp_friendship_history() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'accepted' and (tg_op = 'INSERT' or old.status is distinct from 'accepted') then
    new.history_since := now();
  end if;
  return new;
end $$;
create trigger friendships_stamp_history before insert or update of status on public.friendships
  for each row execute function private.stamp_friendship_history();

-- A time zone that works: the profile's own is written by its owner and not checked, and a wrong name must
-- not break the feed of their friends. Anything Postgres does not know is UTC.
create function private.safe_time_zone(p_zone text) returns text
language plpgsql stable set search_path = '' as $$
begin
  perform now() at time zone p_zone;
  return p_zone;
exception when others then
  return 'UTC';
end $$;
revoke all on function private.safe_time_zone(text) from public, anon, authenticated;

-- The oldest moment of `p_owner`'s that `p_viewer` may see as a friend. -infinity: everything.
create function private.history_cutoff(p_owner uuid, p_viewer uuid) returns timestamptz
language sql stable set search_path = '' as $$
  select coalesce((
    select case p.new_friend_history
      when 'all' then '-infinity'::timestamptz
      -- The start of that day where the owner lives (their profile's time zone), not in UTC.
      when 'none' then date_trunc('day', f.history_since at time zone private.safe_time_zone(p.timezone)) at time zone private.safe_time_zone(p.timezone)
      else f.history_since - interval '7 days' end
    from public.friendships f
    join public.profiles p on p.id = p_owner
    where f.status = 'accepted' and f.history_since is not null and p_owner <> p_viewer
      and ((f.requester_id = p_owner and f.addressee_id = p_viewer) or (f.requester_id = p_viewer and f.addressee_id = p_owner))
  ), '-infinity'::timestamptz)
$$;
revoke all on function private.history_cutoff(uuid, uuid) from public, anon, authenticated;

-- 1. The feed: one post (comments, files, shares and the single-post page go through it) and the list.
create or replace function private.can_see_feed_post(p_post_id uuid, p_user_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists(
    select 1 from public.feed_posts p
    where p.id = p_post_id and (
      p.author_id = p_user_id
      or (private.can_contact(p.author_id, p_user_id) and p.created_at >= private.history_cutoff(p.author_id, p_user_id))
      or (exists(select 1 from public.feed_pins pin where pin.post_id = p.id and pin.owner_id is null)
          and exists(select 1 from public.profiles me where me.id = p_user_id)
          and not private.is_blocked_between(p.author_id, p_user_id))))
$$;

create or replace function public.list_feed(p_before_created_at timestamptz default null, p_before_id uuid default null, p_limit integer default 15)
returns table(id uuid, author_id uuid, author_name text, body text, photo_path text, photo_width integer, photo_height integer, music jsonb,
  created_at timestamptz, reactions jsonb, my_reaction text, comment_count integer, repost_id uuid, reposter_id uuid, reposter_name text,
  mine_repost boolean, posted_at timestamptz, edited_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); page integer := least(greatest(coalesce(p_limit, 15), 1), 50);
begin
  if me is null then raise exception 'not authenticated'; end if;
  return query
  select p.id, p.author_id, coalesce(nullif(a.display_name, ''), a.username, 'Người dùng'), p.body,
    p.photo_path, p.photo_width, p.photo_height, p.music, picked.sort_at,
    coalesce((select jsonb_object_agg(x.reaction, x.total)
      from (select r.reaction, count(*) as total from public.feed_reactions r where r.post_id = p.id group by r.reaction) x), '{}'::jsonb),
    (select r.reaction from public.feed_reactions r where r.post_id = p.id and r.user_id = me),
    (select count(*)::integer from public.feed_comments c where c.post_id = p.id),
    picked.repost_id,
    case when picked.repost_id is null then null else picked.user_id end,
    case when picked.repost_id is null then null else coalesce(nullif(w.display_name, ''), w.username, 'Người dùng') end,
    exists(select 1 from public.feed_reposts mine where mine.post_id = p.id and mine.user_id = me),
    p.created_at, p.edited_at
  from (
    select item.post_id, item.repost_id, item.sort_at, item.sort_id, item.user_id
    from private.feed_authors(me) author(id)
    cross join lateral (select private.history_cutoff(author.id, me) as since) cutoff
    cross join lateral (
      select branch.post_id, branch.repost_id, branch.sort_at, branch.sort_id, branch.user_id
      from (
        (
          select p.id as post_id, null::uuid as repost_id, p.created_at as sort_at, p.id as sort_id, null::uuid as user_id
          from public.feed_posts p
          where p.author_id = author.id and p.created_at >= cutoff.since
            and (p_before_created_at is null or (p.created_at, p.id) < (p_before_created_at, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
          order by p.created_at desc, p.id desc
          limit page
        )
        union all
        (
          select r.post_id, r.id, r.created_at, r.id, r.user_id
          from public.feed_reposts r
          where r.user_id = author.id and r.created_at >= cutoff.since
            and private.can_see_feed_post(r.post_id, me)
            and (p_before_created_at is null or (r.created_at, r.id) < (p_before_created_at, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
          order by r.created_at desc, r.id desc
          limit page
        )
      ) branch
    ) item
    order by item.sort_at desc, item.sort_id desc
    limit page
  ) picked
  join public.feed_posts p on p.id = picked.post_id
  join public.profiles a on a.id = p.author_id
  left join public.profiles w on w.id = picked.user_id
  order by picked.sort_at desc, picked.sort_id desc;
end $$;

-- 2. Photos for friends, as in 0100, with the same limit. A photo for a group is not about friendship.
create or replace function private.sees_moment(p_owner uuid, p_audience text, p_group uuid, p_moment uuid, p_user uuid) returns boolean
language sql stable set search_path = '' as $$
  select p_user is not null and (p_owner = p_user or (
    not private.is_blocked_between(p_owner, p_user) and case p_audience
      when 'friends' then private.are_friends(p_owner, p_user)
        and (select m.created_at from public.moments m where m.id = p_moment) >= private.history_cutoff(p_owner, p_user)
      when 'selected' then private.are_friends(p_owner, p_user)
        and exists(select 1 from public.moment_viewers v where v.moment_id = p_moment and v.user_id = p_user)
        and (select m.created_at from public.moments m where m.id = p_moment) >= private.history_cutoff(p_owner, p_user)
      when 'group' then exists(select 1 from public.groups g where g.id = p_group and g.archived_at is null)
        and exists(select 1 from public.group_memberships m where m.group_id = p_group and m.user_id = p_user)
        and exists(select 1 from public.group_memberships m where m.group_id = p_group and m.user_id = p_owner)
      else false end))
$$;

-- 3. The choice.
create function public.my_new_friend_history() returns text
language sql stable security definer set search_path = '' as $$
  select p.new_friend_history from public.profiles p where p.id = (select auth.uid())
$$;
revoke all on function public.my_new_friend_history() from public, anon;
grant execute on function public.my_new_friend_history() to authenticated;

create function public.set_new_friend_history(p_choice text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); friend uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_choice is null or p_choice not in ('all', 'week', 'none') then raise exception 'invalid choice'; end if;
  update public.profiles p set new_friend_history = p_choice where p.id = me;
  -- Friends' screens reload what they may see.
  for friend in select case when f.requester_id = me then f.addressee_id else f.requester_id end
    from public.friendships f where f.status = 'accepted' and me in (f.requester_id, f.addressee_id) and f.history_since is not null loop
    perform private.emit(friend, 'feed');
    perform private.emit(friend, 'moments');
  end loop;
end $$;
revoke all on function public.set_new_friend_history(text) from public, anon;
grant execute on function public.set_new_friend_history(text) to authenticated;
