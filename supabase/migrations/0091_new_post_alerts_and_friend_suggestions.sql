-- Friends hear of a new post, and a person is offered three people to befriend.
--
-- 1. A new post tells each friend of its author (in the inbox, and as a push unless they turned
--    "feed_post" off): "<name> vừa đăng bài", with the start of the words, or what the post carries.
--    Removing the post already removes these (0086 clears every "feed%" notification that leads to it).
-- 2. suggest_friends: a few people at random the person is not connected with yet. Some accounts are
--    never offered to anyone (private.never_suggested).

-- 1. ────────────────────────────────────────────────────────────────────────────────────────────────
create function private.after_feed_post() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  words text := regexp_replace(trim(new.body), '\s+', ' ', 'g');
  excerpt text;
begin
  excerpt := case
    when words <> '' then left(words, 140) || case when length(words) > 140 then '…' else '' end
    when new.photo_path is not null then 'Đã đăng một tấm ảnh'
    when new.music is not null then '🎵 ' || coalesce(new.music->>'title', 'Một bài hát') || coalesce(' · ' || (new.music->>'artist'), '')
    else ''
  end;
  perform private.notify(f.friend_id, 'feed_post', private.display_name_of(new.author_id) || ' vừa đăng bài', excerpt,
    '/feed/' || new.id::text, 'feedpost:' || new.id::text || ':' || f.friend_id::text)
  from (
    select case when fr.requester_id = new.author_id then fr.addressee_id else fr.requester_id end as friend_id
    from public.friendships fr
    where fr.status = 'accepted' and new.author_id in (fr.requester_id, fr.addressee_id)
  ) f
  where not private.is_blocked_between(new.author_id, f.friend_id);
  return null;
end $$;

revoke all on function private.after_feed_post() from public, anon, authenticated;

create trigger feed_posts_tell_friends after insert on public.feed_posts
for each row execute function private.after_feed_post();

-- 2. ────────────────────────────────────────────────────────────────────────────────────────────────
-- Accounts that are never offered as a friend, by username. The owner asked (2026-11-19) for @kvie.
create function private.never_suggested(p_username text) returns boolean
language sql immutable set search_path = '' as $$
  select lower(coalesce(p_username, '')) = any(array['kvie'])
$$;

revoke all on function private.never_suggested(text) from public, anon, authenticated;

-- Up to `p_count` (1–10, three by default) people at random: someone with a username the person has no
-- friendship, request or block with, who is not suspended and not kept out of suggestions. `mutual` is
-- how many friends the two share.
create function public.suggest_friends(p_count integer default 3)
returns table(user_id uuid, display_name text, username text, avatar_url text, mutual integer)
language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  return query
  with mine as (
    select case when f.requester_id = me then f.addressee_id else f.requester_id end as friend_id
    from public.friendships f
    where f.status = 'accepted' and me in (f.requester_id, f.addressee_id)
  )
  select p.id, p.display_name, p.username, p.avatar_url,
    (select count(*)::integer from public.friendships f join mine m
       on m.friend_id = case when f.requester_id = p.id then f.addressee_id else f.requester_id end
     where f.status = 'accepted' and p.id in (f.requester_id, f.addressee_id))
  from public.profiles p
  where p.id <> me
    and p.username is not null
    and not private.never_suggested(p.username)
    and not exists(select 1 from public.friendships f
                   where (f.requester_id = me and f.addressee_id = p.id) or (f.requester_id = p.id and f.addressee_id = me))
    and not private.is_blocked_between(me, p.id)
    and not exists(select 1 from auth.users u where u.id = p.id and u.banned_until is not null and u.banned_until > now())
  order by random()
  limit least(greatest(coalesce(p_count, 3), 1), 10);
end $$;

revoke execute on function public.suggest_friends(integer) from public, anon;
grant execute on function public.suggest_friends(integer) to authenticated;
