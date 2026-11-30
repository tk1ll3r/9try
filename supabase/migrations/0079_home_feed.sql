-- The Home feed ("Trang chủ"): a person posts words, a photo, a piece of music from Spotify, or any mix of
-- them, for their friends. Friends react with one of six signs and write comments under it.
--
-- Like the photos of the day (0040), the tables have no policies: every read and write goes through the
-- functions below, which ask on every call who may see what. A post is seen by its author and by the
-- author's accepted friends, while the two are friends and neither has blocked the other.
--
-- Music is a reference, never a file: the kind and the id of something on Spotify, with the title and the
-- cover address Spotify's public oEmbed answer gave the poster's device. The app builds the player's
-- address from the kind and the id alone, so a stored value can never point a reader anywhere else.

-- 1. The bucket for a post's photo: private, small JPEG or WebP files. A file's name is '<user id>/<post id>.jpg'.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('feed', 'feed', false, 524288, array['image/jpeg', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = 524288, allowed_mime_types = array['image/jpeg', 'image/webp'];

-- 2. What may be stored as music.
create function private.valid_feed_music(p jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select p is null or (
    jsonb_typeof(p) = 'object'
    and p->>'provider' = 'spotify'
    and p->>'kind' in ('track', 'album', 'playlist', 'episode', 'show', 'artist')
    and p->>'id' ~ '^[A-Za-z0-9]{22}$'
    and length(coalesce(p->>'title', '')) <= 200
    and (p->>'cover' is null or (length(p->>'cover') <= 300 and p->>'cover' ~ '^https://[a-z0-9-]+(\.[a-z0-9-]+)*\.(scdn\.co|spotifycdn\.com)/[A-Za-z0-9/_.-]+$')))
$$;

-- 3. The rows.
create table public.feed_posts (
  -- Made by the device, as a message's id is, so posting again after a lost answer posts nothing twice.
  id uuid primary key,
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null default '' check (length(body) <= 1000),
  photo_path text unique,
  photo_width integer check (photo_width between 1 and 4096),
  photo_height integer check (photo_height between 1 and 4096),
  music jsonb check (private.valid_feed_music(music)),
  created_at timestamptz not null default now(),
  constraint feed_post_says_something check (body <> '' or photo_path is not null or music is not null),
  constraint feed_post_photo_has_its_size check ((photo_path is null) = (photo_width is null) and (photo_path is null) = (photo_height is null))
);
-- One page of the feed reads each friend's newest posts through this, then keeps the newest of them all.
create index feed_posts_by_author on public.feed_posts(author_id, created_at desc, id desc);

create table public.feed_reactions (
  post_id uuid not null references public.feed_posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  reaction text not null check (reaction in ('heart', 'laugh', 'wow', 'sad', 'angry', 'like')),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index feed_reactions_by_user on public.feed_reactions(user_id);

create table public.feed_comments (
  id uuid primary key,
  post_id uuid not null references public.feed_posts(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index feed_comments_by_post on public.feed_comments(post_id, created_at, id);
create index feed_comments_by_author on public.feed_comments(author_id, created_at desc);

alter table public.feed_posts enable row level security;
alter table public.feed_reactions enable row level security;
alter table public.feed_comments enable row level security;
revoke all on public.feed_posts, public.feed_reactions, public.feed_comments from anon, authenticated;

-- 4. Who sees what.
create function private.can_see_feed_post(p_post_id uuid, p_user_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists(
    select 1 from public.feed_posts p
    where p.id = p_post_id and (p.author_id = p_user_id or private.can_contact(p.author_id, p_user_id)))
$$;

-- The people whose posts `p_user_id` sees: themselves and each friend, unless one blocked the other.
create function private.feed_authors(p_user_id uuid) returns setof uuid
language sql stable set search_path = '' as $$
  select p_user_id
  union all
  select case when f.requester_id = p_user_id then f.addressee_id else f.requester_id end
  from public.friendships f
  where f.status = 'accepted' and p_user_id in (f.requester_id, f.addressee_id)
    and not private.is_blocked_between(f.requester_id, f.addressee_id)
$$;

-- Whether the caller may read a file of the bucket. In `public` because a policy runs as the caller,
-- who has no access to the `private` schema; it answers about the caller only.
create function public.can_read_feed_file(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null and (
    split_part(p_name, '/', 1) = (select auth.uid())::text
    or exists(select 1 from public.feed_posts p where p.photo_path = p_name and private.can_see_feed_post(p.id, (select auth.uid()))))
$$;

create policy "feed: a person writes under their own id" on storage.objects for insert to authenticated
  with check (bucket_id = 'feed' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "feed: a person reads what they may see" on storage.objects for select to authenticated
  using (bucket_id = 'feed' and public.can_read_feed_file(name));
create policy "feed: a person removes their own files" on storage.objects for delete to authenticated
  using (bucket_id = 'feed' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- 5. Reading. The posts with these ids as `p_me` sees them: who wrote, how many reacted with what, the
-- reader's own reaction and how many comments. No picture of the author: the app already holds its
-- friends' pictures, and a picture repeated on every row would be most of the answer.
create function private.feed_rows(p_me uuid, p_ids uuid[])
returns table(
  id uuid, author_id uuid, author_name text, body text, photo_path text, photo_width integer, photo_height integer, music jsonb,
  created_at timestamptz, reactions jsonb, my_reaction text, comment_count integer)
language sql stable set search_path = '' as $$
  select p.id, p.author_id, coalesce(nullif(a.display_name, ''), a.username, 'Người dùng'), p.body, p.photo_path, p.photo_width, p.photo_height, p.music,
    p.created_at,
    coalesce((select jsonb_object_agg(x.reaction, x.total)
      from (select r.reaction, count(*) as total from public.feed_reactions r where r.post_id = p.id group by r.reaction) x), '{}'::jsonb),
    (select r.reaction from public.feed_reactions r where r.post_id = p.id and r.user_id = p_me),
    (select count(*)::integer from public.feed_comments c where c.post_id = p.id)
  from public.feed_posts p
  join public.profiles a on a.id = p.author_id
  where p.id = any(p_ids)
$$;

-- One page of the feed, newest first. `p_before_*` is the last post of the page before.
create function public.list_feed(p_before_created_at timestamptz default null, p_before_id uuid default null, p_limit integer default 15)
returns table(
  id uuid, author_id uuid, author_name text, body text, photo_path text, photo_width integer, photo_height integer, music jsonb,
  created_at timestamptz, reactions jsonb, my_reaction text, comment_count integer)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); page integer := least(greatest(coalesce(p_limit, 15), 1), 50); ids uuid[];
begin
  if me is null then raise exception 'not authenticated'; end if;
  -- Each author's newest posts come straight from the index; the page is the newest of those.
  select array_agg(x.id) into ids from (
    select newest.id
    from private.feed_authors(me) author(id)
    cross join lateral (
      select p.id, p.created_at from public.feed_posts p
      where p.author_id = author.id
        and (p_before_created_at is null or (p.created_at, p.id) < (p_before_created_at, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
      order by p.created_at desc, p.id desc
      limit page
    ) newest
    order by newest.created_at desc, newest.id desc
    limit page
  ) x;
  return query select * from private.feed_rows(me, coalesce(ids, '{}'::uuid[])) r order by r.created_at desc, r.id desc;
end $$;

-- One post, for the screen a notification opens.
create function public.get_feed_post(p_id uuid)
returns table(
  id uuid, author_id uuid, author_name text, body text, photo_path text, photo_width integer, photo_height integer, music jsonb,
  created_at timestamptz, reactions jsonb, my_reaction text, comment_count integer)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not private.can_see_feed_post(p_id, me) then raise exception 'post not found'; end if;
  return query select * from private.feed_rows(me, array[p_id]);
end $$;

-- 6. Posting. A photo's file is already in the bucket, under the caller's id and this id. At most 30 posts in 24 hours.
create function public.post_to_feed(p_id uuid, p_body text default '', p_photo_width integer default null, p_photo_height integer default null, p_music jsonb default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); words text := trim(coalesce(p_body, '')); file text; music jsonb; reader uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_id is null then raise exception 'post is empty'; end if;
  if exists(select 1 from public.feed_posts p where p.id = p_id) then return; end if;
  if length(words) > 1000 then raise exception 'post too long'; end if;
  if p_photo_width is not null or p_photo_height is not null then
    if p_photo_width is null or p_photo_height is null or p_photo_width not between 1 and 4096 or p_photo_height not between 1 and 4096 then raise exception 'photo not uploaded'; end if;
    file := me::text || '/' || p_id::text || '.jpg';
    if not exists(select 1 from storage.objects o where o.bucket_id = 'feed' and o.name = file) then raise exception 'photo not uploaded'; end if;
  end if;
  if p_music is not null then
    if not private.valid_feed_music(p_music) then raise exception 'invalid music'; end if;
    -- Only the parts the app reads are kept.
    music := jsonb_strip_nulls(jsonb_build_object('provider', 'spotify', 'kind', p_music->>'kind', 'id', p_music->>'id',
      'title', nullif(trim(coalesce(p_music->>'title', '')), ''), 'cover', p_music->>'cover'));
  end if;
  if words = '' and file is null and music is null then raise exception 'post is empty'; end if;
  if (select count(*) from public.feed_posts p where p.author_id = me and p.created_at > now() - interval '24 hours') >= 30 then
    raise exception 'too many posts';
  end if;

  insert into public.feed_posts(id, author_id, body, photo_path, photo_width, photo_height, music)
  values (p_id, me, words, file, case when file is not null then p_photo_width end, case when file is not null then p_photo_height end, music);
  for reader in select private.feed_authors(me) loop
    perform private.emit(reader, 'feed');
  end loop;
end $$;

-- Removes one's own post for everyone. Returns the name of its photo's file, if it had one, which the
-- caller then removes from the bucket; the worker removes it otherwise.
create function public.delete_feed_post(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); file text; found_post boolean; reader uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select true, p.photo_path into found_post, file from public.feed_posts p where p.id = p_id and p.author_id = me;
  if found_post is not true then raise exception 'post not found'; end if;
  delete from public.feed_posts p where p.id = p_id;
  -- What was told about it leaves the inbox with it.
  update public.reminders r set status = 'canceled'
    where r.status = 'pending' and (r.idempotency_key like 'feedreact:' || p_id::text || ':%' or r.idempotency_key like 'feedcomment:' || p_id::text || ':%');
  delete from public.notifications n
    where n.dedupe_key like 'feedreact:' || p_id::text || ':%' or n.dedupe_key like 'feedcomment:' || p_id::text || ':%';
  for reader in select private.feed_authors(me) loop
    perform private.emit(reader, 'feed');
  end loop;
  perform private.emit(me, 'notifications');
  return file;
end $$;

-- One reaction per person per post. Null takes it back. The author is told, quietly: in the inbox, and by a
-- push only when they ask for that kind.
create function public.react_to_feed_post(p_id uuid, p_reaction text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); author uuid; who text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select p.author_id into author from public.feed_posts p where p.id = p_id;
  if author is null or not private.can_see_feed_post(p_id, me) then raise exception 'post not found'; end if;
  if p_reaction is not null and p_reaction not in ('heart', 'laugh', 'wow', 'sad', 'angry', 'like') then raise exception 'invalid reaction'; end if;

  if p_reaction is null then
    delete from public.feed_reactions r where r.post_id = p_id and r.user_id = me;
  else
    insert into public.feed_reactions(post_id, user_id, reaction) values (p_id, me, p_reaction)
    on conflict (post_id, user_id) do update set reaction = excluded.reaction, created_at = now();
    if author <> me then
      select coalesce(nullif(p.display_name, ''), p.username, 'Một người bạn') into who from public.profiles p where p.id = me;
      perform private.notify(author, 'feed_reaction', who || ' thả cảm xúc vào bài viết của bạn', '', '/feed/' || p_id::text, 'feedreact:' || p_id::text || ':' || me::text);
    end if;
  end if;
  perform private.emit(author, 'feed');
  if author <> me then perform private.emit(me, 'feed'); end if;
end $$;

-- 7. Comments, oldest first. The newest 200 are kept in view.
create function public.list_feed_comments(p_post_id uuid)
returns table(id uuid, author_id uuid, author_name text, body text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not private.can_see_feed_post(p_post_id, me) then raise exception 'post not found'; end if;
  return query
  select x.id, x.author_id, x.author_name, x.body, x.created_at from (
    select c.id, c.author_id, coalesce(nullif(a.display_name, ''), a.username, 'Người dùng') as author_name, c.body, c.created_at
    from public.feed_comments c join public.profiles a on a.id = c.author_id
    where c.post_id = p_post_id
      -- Someone the reader blocked, or who blocked the reader, says nothing here.
      and not private.is_blocked_between(c.author_id, me)
    order by c.created_at desc, c.id desc
    limit 200
  ) x order by x.created_at, x.id;
end $$;

create function public.comment_on_feed_post(p_id uuid, p_post_id uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); author uuid; words text := trim(coalesce(p_body, '')); who text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_id is null or words = '' then raise exception 'comment is empty'; end if;
  if length(words) > 500 then raise exception 'comment too long'; end if;
  if exists(select 1 from public.feed_comments c where c.id = p_id) then return; end if;
  select p.author_id into author from public.feed_posts p where p.id = p_post_id;
  if author is null or not private.can_see_feed_post(p_post_id, me) then raise exception 'post not found'; end if;
  if (select count(*) from public.feed_comments c where c.author_id = me and c.created_at > now() - interval '24 hours') >= 300 then
    raise exception 'too many comments';
  end if;

  insert into public.feed_comments(id, post_id, author_id, body) values (p_id, p_post_id, me, words);
  if author <> me then
    select coalesce(nullif(p.display_name, ''), p.username, 'Một người bạn') into who from public.profiles p where p.id = me;
    perform private.notify(author, 'feed_comment', who || ' bình luận bài viết của bạn', left(words, 80), '/feed/' || p_post_id::text, 'feedcomment:' || p_post_id::text || ':' || me::text);
    perform private.emit(author, 'feed');
  end if;
  perform private.emit(me, 'feed');
end $$;

-- A comment is removed by the one who wrote it, or by the author of the post it stands under.
create function public.delete_feed_comment(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); writer uuid; author uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select c.author_id, p.author_id into writer, author
  from public.feed_comments c join public.feed_posts p on p.id = c.post_id where c.id = p_id;
  if writer is null or me not in (writer, author) then raise exception 'comment not found'; end if;
  delete from public.feed_comments c where c.id = p_id;
  perform private.emit(writer, 'feed');
  if author <> writer then perform private.emit(author, 'feed'); end if;
end $$;

-- 8. A reaction to a post is pushed only to people who ask for that kind, like a reaction to a photo.
create or replace function private.push_allowed(p_user_id uuid, p_category text) returns boolean
language plpgsql stable set search_path = '' as $$
declare pref public.notification_preferences%rowtype; zone text; local_now time;
begin
  select * into pref from public.notification_preferences where user_id = p_user_id;
  if pref.user_id is null or not pref.push_enabled then return false; end if;
  if not coalesce((pref.category_push->>p_category)::boolean, p_category not in ('friend_mode', 'moment_reaction', 'feed_reaction')) then return false; end if;
  if pref.quiet_start is null or pref.quiet_end is null or pref.quiet_start = pref.quiet_end then return true; end if;

  select timezone into zone from public.profiles where id = p_user_id;
  local_now := (now() at time zone coalesce(zone, 'UTC'))::time;
  if pref.quiet_start < pref.quiet_end then return not (local_now >= pref.quiet_start and local_now < pref.quiet_end); end if;
  return not (local_now >= pref.quiet_start or local_now < pref.quiet_end);
end $$;

-- 9. What the worker removes now also covers this bucket: a photo whose post is gone or was never posted.
create or replace function public.orphan_media_files(p_limit integer default 100) returns table(bucket text, name text)
language sql stable security definer set search_path = '' as $$
  select o.bucket_id::text, o.name::text from storage.objects o
  where o.created_at < now() - interval '1 hour' and (
    (o.bucket_id = 'moments' and not exists(select 1 from public.moments m where m.path = o.name))
    or (o.bucket_id = 'feed' and not exists(select 1 from public.feed_posts p where p.photo_path = o.name))
    or (o.bucket_id = 'chat' and not exists(
      select 1 from public.messages m
      where m.attachments is not null
        and m.id = case when split_part(o.name, '/', 2) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then split_part(o.name, '/', 2)::uuid end
        and m.attachments @> jsonb_build_array(jsonb_build_object('path', o.name)))))
  order by o.created_at
  limit least(greatest(coalesce(p_limit, 100), 1), 1000)
$$;
revoke execute on function public.orphan_media_files(integer) from public, anon, authenticated;
grant execute on function public.orphan_media_files(integer) to service_role;

do $$
declare f text;
begin
  foreach f in array array[
    'public.can_read_feed_file(text)', 'public.list_feed(timestamptz, uuid, integer)', 'public.get_feed_post(uuid)',
    'public.post_to_feed(uuid, text, integer, integer, jsonb)', 'public.delete_feed_post(uuid)', 'public.react_to_feed_post(uuid, text)',
    'public.list_feed_comments(uuid)', 'public.comment_on_feed_post(uuid, uuid, text)', 'public.delete_feed_comment(uuid)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- 10. "Tải dữ liệu của bạn" also gives a person what they posted, wrote and reacted with on the feed.
create function public.export_my_feed() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'posts', coalesce((select jsonb_agg(to_jsonb(p)) from public.feed_posts p where p.author_id = (select auth.uid())), '[]'::jsonb),
    'comments', coalesce((select jsonb_agg(to_jsonb(c)) from public.feed_comments c where c.author_id = (select auth.uid())), '[]'::jsonb),
    'reactions', coalesce((select jsonb_agg(to_jsonb(r)) from public.feed_reactions r where r.user_id = (select auth.uid())), '[]'::jsonb))
$$;
revoke execute on function public.export_my_feed() from public, anon;
grant execute on function public.export_my_feed() to authenticated;
