-- What the Home feed still lacked after 0079–0083.
--
-- 1. A post's words can be corrected by its author; the post then says it was edited.
-- 2. A reader can see who reacted to a post, not only how many.
-- 3. The author is told when a friend shares their post again, as the owner of a photo already is (0085).
--    Taking the share off takes the note with it.
-- 4. A row that is someone's share also carries the time the post itself was written (`posted_at`);
--    `created_at` stays the time that sorts the row, which for a share is the time of the share.
-- 5. Removing a post or a comment leaves nothing in an inbox that leads to it. Until now a note about an
--    answer to a comment ('feedreply:<comment id>') stayed after the post was gone, and every note about a
--    removed comment stayed.
--
-- The build that is live reads the columns it knows by name, so the new columns do not disturb it.

alter table public.feed_posts add column edited_at timestamptz;

-- Takes notes out of the inboxes they are in, with the pushes that have not gone out yet.
create function private.drop_notifications(p_keys text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare reader uuid;
begin
  update public.reminders r set status = 'canceled' where r.status = 'pending' and r.idempotency_key = any(p_keys);
  for reader in
    with gone as (delete from public.notifications n where n.dedupe_key = any(p_keys) returning n.user_id)
    select distinct g.user_id from gone g
  loop
    perform private.emit(reader, 'notifications');
  end loop;
end $$;

-- 1. The author corrects the words. A post that has only words cannot be emptied.
create function public.edit_feed_post(p_id uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); words text := trim(coalesce(p_body, '')); post public.feed_posts%rowtype; reader uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into post from public.feed_posts p where p.id = p_id and p.author_id = me;
  if post.id is null then raise exception 'post not found'; end if;
  if length(words) > 1000 then raise exception 'post too long'; end if;
  if words = '' and post.photo_path is null and post.music is null then raise exception 'post is empty'; end if;
  if words = post.body then return; end if;
  update public.feed_posts p set body = words, edited_at = now() where p.id = p_id;
  for reader in select private.feed_authors(me) loop
    perform private.emit(reader, 'feed');
  end loop;
end $$;

-- 2. Who reacted, newest first. Whoever may read the post may read this, as with its comments.
create function public.list_feed_reactions(p_id uuid)
returns table(user_id uuid, name text, reaction text)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not private.can_see_feed_post(p_id, me) then raise exception 'post not found'; end if;
  return query
  select r.user_id, coalesce(nullif(a.display_name, ''), a.username, 'Người dùng'), r.reaction
  from public.feed_reactions r join public.profiles a on a.id = r.user_id
  where r.post_id = p_id
    -- Someone the reader blocked, or who blocked the reader, is not named here.
    and not private.is_blocked_between(r.user_id, me)
  order by r.created_at desc, r.user_id
  limit 200;
end $$;

-- 3. Sharing again tells the author once. The limit has its own word, so the app can say what it is about.
create or replace function public.repost_feed_post(p_id uuid, p_post_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); author uuid; reader uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_id is null or p_post_id is null then raise exception 'post not found'; end if;
  if exists(select 1 from public.feed_reposts r where r.id = p_id and r.user_id = me) then return; end if;
  if exists(select 1 from public.feed_reposts r where r.user_id = me and r.post_id = p_post_id) then return; end if;
  if exists(select 1 from public.feed_reposts r where r.id = p_id) then raise exception 'post not found'; end if;
  select p.author_id into author from public.feed_posts p where p.id = p_post_id;
  if author is null or not private.can_see_feed_post(p_post_id, me) then raise exception 'post not found'; end if;
  if author = me then raise exception 'cannot repost'; end if;
  if (select count(*) from public.feed_reposts r where r.user_id = me and r.created_at > now() - interval '24 hours') >= 30 then
    raise exception 'too many reposts';
  end if;
  insert into public.feed_reposts(id, user_id, post_id) values (p_id, me, p_post_id);
  perform private.notify(author, 'feed_repost', private.display_name_of(me) || ' đã đăng lại bài viết của bạn', '',
    '/feed/' || p_post_id::text, 'feedrepost:' || p_post_id::text || ':' || me::text);
  for reader in select private.feed_authors(me) loop
    perform private.emit(reader, 'feed');
  end loop;
end $$;

-- Taking the share off, or removing the post, takes the author's note with it.
create function private.drop_feed_repost_note() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.drop_notifications(array['feedrepost:' || old.post_id::text || ':' || old.user_id::text]);
  return null;
end $$;

create trigger feed_reposts_drop_note
after delete on public.feed_reposts
for each row execute function private.drop_feed_repost_note();

-- 4. The page, with the post's own time and whether it was edited. The return shape changes, so the old
-- function goes first.
drop function public.list_feed(timestamptz, uuid, integer);
create function public.list_feed(p_before_created_at timestamptz default null, p_before_id uuid default null, p_limit integer default 15)
returns table(
  id uuid, author_id uuid, author_name text, body text, photo_path text, photo_width integer, photo_height integer, music jsonb,
  created_at timestamptz, reactions jsonb, my_reaction text, comment_count integer,
  repost_id uuid, reposter_id uuid, reposter_name text, mine_repost boolean,
  posted_at timestamptz, edited_at timestamptz)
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
    cross join lateral (
      select branch.post_id, branch.repost_id, branch.sort_at, branch.sort_id, branch.user_id
      from (
        (
          select p.id as post_id, null::uuid as repost_id, p.created_at as sort_at, p.id as sort_id, null::uuid as user_id
          from public.feed_posts p
          where p.author_id = author.id
            and (p_before_created_at is null or (p.created_at, p.id) < (p_before_created_at, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
          order by p.created_at desc, p.id desc
          limit page
        )
        union all
        (
          select r.post_id, r.id, r.created_at, r.id, r.user_id
          from public.feed_reposts r
          where r.user_id = author.id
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

drop function public.get_feed_post(uuid);
create function public.get_feed_post(p_id uuid)
returns table(
  id uuid, author_id uuid, author_name text, body text, photo_path text, photo_width integer, photo_height integer, music jsonb,
  created_at timestamptz, reactions jsonb, my_reaction text, comment_count integer, mine_repost boolean,
  posted_at timestamptz, edited_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not private.can_see_feed_post(p_id, me) then raise exception 'post not found'; end if;
  return query
  select r.id, r.author_id, r.author_name, r.body, r.photo_path, r.photo_width, r.photo_height, r.music,
    r.created_at, r.reactions, r.my_reaction, r.comment_count,
    exists(select 1 from public.feed_reposts x where x.post_id = p_id and x.user_id = me),
    r.created_at,
    (select p.edited_at from public.feed_posts p where p.id = p_id)
  from private.feed_rows(me, array[p_id]) r;
end $$;

-- 5. Removing a post: everything an inbox holds that leads to it goes, whatever it was about.
create or replace function public.delete_feed_post(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); file text; found_post boolean; reader uuid; path text := '/feed/' || p_id::text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select true, p.photo_path into found_post, file from public.feed_posts p where p.id = p_id and p.author_id = me;
  if found_post is not true then raise exception 'post not found'; end if;
  delete from public.feed_posts p where p.id = p_id;
  update public.reminders r set status = 'canceled'
    where r.status = 'pending' and r.category like 'feed%' and r.payload->>'action_path' = path;
  for reader in
    with gone as (delete from public.notifications n where n.category like 'feed%' and n.action_path = path returning n.user_id)
    select distinct g.user_id from gone g
  loop
    perform private.emit(reader, 'notifications');
  end loop;
  for reader in select private.feed_authors(me) loop
    perform private.emit(reader, 'feed');
  end loop;
  return file;
end $$;

-- Removing a comment: the note about the answer it was goes, and the note "… bình luận bài viết của bạn"
-- goes when it was that person's last comment under the post.
create or replace function public.delete_feed_comment(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); writer uuid; author uuid; post uuid; keys text[];
begin
  if me is null then raise exception 'not authenticated'; end if;
  select c.author_id, p.author_id, c.post_id into writer, author, post
  from public.feed_comments c join public.feed_posts p on p.id = c.post_id where c.id = p_id;
  if writer is null or me not in (writer, author) then raise exception 'comment not found'; end if;
  delete from public.feed_comments c where c.id = p_id;
  keys := array['feedreply:' || p_id::text];
  if not exists(select 1 from public.feed_comments c where c.post_id = post and c.author_id = writer) then
    keys := keys || ('feedcomment:' || post::text || ':' || writer::text);
  end if;
  perform private.drop_notifications(keys);
  perform private.emit(writer, 'feed');
  if author <> writer then perform private.emit(author, 'feed'); end if;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.edit_feed_post(uuid, text)', 'public.list_feed_reactions(uuid)', 'public.repost_feed_post(uuid, uuid)',
    'public.list_feed(timestamptz, uuid, integer)', 'public.get_feed_post(uuid)', 'public.delete_feed_post(uuid)', 'public.delete_feed_comment(uuid)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
