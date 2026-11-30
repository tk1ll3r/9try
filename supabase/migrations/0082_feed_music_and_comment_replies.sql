-- A post can carry a free track from Audius as well as a Spotify reference, and a comment can be
-- hearted and can answer another comment under the same post.
--
-- A free track is still a reference, never a file: the id Audius gave it. The player address is built
-- from that id alone. A cover is kept only when it is on Audius's own content node.

create or replace function private.valid_feed_music(p jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select p is null or (
    jsonb_typeof(p) = 'object'
    and (
      (
        p->>'provider' = 'spotify'
        and p->>'kind' in ('track', 'album', 'playlist', 'episode', 'show', 'artist')
        and p->>'id' ~ '^[A-Za-z0-9]{22}$'
        and length(coalesce(p->>'title', '')) <= 200
        and (p->>'cover' is null or (length(p->>'cover') <= 300 and p->>'cover' ~ '^https://[a-z0-9-]+(\.[a-z0-9-]+)*\.(scdn\.co|spotifycdn\.com)/[A-Za-z0-9/_.-]+$'))
      )
      or (
        p->>'provider' = 'audius'
        and p->>'kind' = 'track'
        and p->>'id' ~ '^[A-Za-z0-9]{4,16}$'
        and length(trim(coalesce(p->>'title', ''))) between 1 and 200
        and length(coalesce(p->>'artist', '')) <= 200
        and (p->>'cover' is null or p->>'cover' ~ '^https://creatornode\.audius\.co/content/Qm[1-9A-HJ-NP-Za-km-z]{44}/480x480\.jpg$')
      )
    )
  )
$$;

-- What may be stored is the same check the column already uses, so the column does not change.
create or replace function public.post_to_feed(p_id uuid, p_body text default '', p_photo_width integer default null, p_photo_height integer default null, p_music jsonb default null)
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
    if p_music->>'provider' = 'audius' then
      music := jsonb_strip_nulls(jsonb_build_object(
        'provider', 'audius', 'kind', 'track', 'id', p_music->>'id',
        'title', nullif(trim(coalesce(p_music->>'title', '')), ''),
        'artist', nullif(trim(coalesce(p_music->>'artist', '')), ''),
        'cover', p_music->>'cover'));
    else
      music := jsonb_strip_nulls(jsonb_build_object('provider', 'spotify', 'kind', p_music->>'kind', 'id', p_music->>'id',
        'title', nullif(trim(coalesce(p_music->>'title', '')), ''), 'cover', p_music->>'cover'));
    end if;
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

alter table public.feed_comments
  add column reply_to uuid references public.feed_comments(id) on delete set null;

create table public.feed_comment_hearts (
  comment_id uuid not null references public.feed_comments(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id)
);
alter table public.feed_comment_hearts enable row level security;
revoke all on public.feed_comment_hearts from anon, authenticated;

-- The list gains who a comment answers and how it was hearted. The return shape changes, so the old
-- function has to go before the new one.
drop function public.list_feed_comments(uuid);
create function public.list_feed_comments(p_post_id uuid)
returns table(
  id uuid, author_id uuid, author_name text, body text, created_at timestamptz,
  reply_to uuid, reply_author text, hearts integer, mine_heart boolean)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not private.can_see_feed_post(p_post_id, me) then raise exception 'post not found'; end if;
  return query
  select x.id, x.author_id, x.author_name, x.body, x.created_at, x.reply_to, x.reply_author, x.hearts, x.mine_heart from (
    select c.id, c.author_id,
      coalesce(nullif(a.display_name, ''), a.username, 'Người dùng') as author_name,
      c.body, c.created_at, c.reply_to,
      coalesce(nullif(pa.display_name, ''), pa.username) as reply_author,
      (select count(*)::integer from public.feed_comment_hearts h where h.comment_id = c.id) as hearts,
      exists(select 1 from public.feed_comment_hearts h where h.comment_id = c.id and h.user_id = me) as mine_heart
    from public.feed_comments c
    join public.profiles a on a.id = c.author_id
    left join public.feed_comments parent on parent.id = c.reply_to
    left join public.profiles pa on pa.id = parent.author_id
    where c.post_id = p_post_id
      and not private.is_blocked_between(c.author_id, me)
    order by c.created_at desc, c.id desc
    limit 200
  ) x order by x.created_at, x.id;
end $$;

drop function public.comment_on_feed_post(uuid, uuid, text);
create function public.comment_on_feed_post(p_id uuid, p_post_id uuid, p_body text, p_reply_to uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); author uuid; parent uuid; words text := trim(coalesce(p_body, '')); who text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_id is null or words = '' then raise exception 'comment is empty'; end if;
  if length(words) > 500 then raise exception 'comment too long'; end if;
  if exists(select 1 from public.feed_comments c where c.id = p_id) then return; end if;
  select p.author_id into author from public.feed_posts p where p.id = p_post_id;
  if author is null or not private.can_see_feed_post(p_post_id, me) then raise exception 'post not found'; end if;
  if p_reply_to is not null then
    select c.author_id into parent from public.feed_comments c where c.id = p_reply_to and c.post_id = p_post_id;
    if parent is null then raise exception 'comment not found'; end if;
  end if;
  if (select count(*) from public.feed_comments c where c.author_id = me and c.created_at > now() - interval '24 hours') >= 300 then
    raise exception 'too many comments';
  end if;

  insert into public.feed_comments(id, post_id, author_id, body, reply_to) values (p_id, p_post_id, me, words, p_reply_to);
  select coalesce(nullif(p.display_name, ''), p.username, 'Một người bạn') into who from public.profiles p where p.id = me;
  if parent is not null and parent <> me then
    perform private.notify(parent, 'feed_comment', who || ' trả lời bình luận của bạn', left(words, 80), '/feed/' || p_post_id::text, 'feedreply:' || p_id::text);
    perform private.emit(parent, 'feed');
  end if;
  if author <> me and author is distinct from parent then
    perform private.notify(author, 'feed_comment', who || ' bình luận bài viết của bạn', left(words, 80), '/feed/' || p_post_id::text, 'feedcomment:' || p_post_id::text || ':' || me::text);
    perform private.emit(author, 'feed');
  end if;
  perform private.emit(me, 'feed');
end $$;

-- One heart per person per comment. False takes it back. No inbox line: the heart is on the comment itself.
create function public.react_to_feed_comment(p_id uuid, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); post uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select c.post_id into post from public.feed_comments c where c.id = p_id;
  if post is null or not private.can_see_feed_post(post, me) then raise exception 'comment not found'; end if;
  if coalesce(p_on, false) then
    insert into public.feed_comment_hearts(comment_id, user_id) values (p_id, me) on conflict do nothing;
  else
    delete from public.feed_comment_hearts h where h.comment_id = p_id and h.user_id = me;
  end if;
  perform private.emit(me, 'feed');
end $$;

revoke execute on function public.list_feed_comments(uuid) from public, anon;
grant execute on function public.list_feed_comments(uuid) to authenticated;
revoke execute on function public.comment_on_feed_post(uuid, uuid, text, uuid) from public, anon;
grant execute on function public.comment_on_feed_post(uuid, uuid, text, uuid) to authenticated;
revoke execute on function public.react_to_feed_comment(uuid, boolean) from public, anon;
grant execute on function public.react_to_feed_comment(uuid, boolean) to authenticated;
