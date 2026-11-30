-- A post can also carry a song from the public chart: a Deezer id, a title, and a cover on Deezer's
-- own image host. The preview is asked for when someone presses play, so a stored post never holds
-- an expiring preview address, and never a file.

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
      or (
        p->>'provider' = 'deezer'
        and p->>'kind' = 'track'
        and p->>'id' ~ '^[0-9]{1,12}$'
        and length(trim(coalesce(p->>'title', ''))) between 1 and 200
        and length(coalesce(p->>'artist', '')) <= 200
        and (p->>'cover' is null or p->>'cover' ~ '^https://cdn-images\.dzcdn\.net/images/cover/[0-9a-f]{32}/250x250-000000-80-0-0\.jpg$')
      )
    )
  )
$$;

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
    if p_music->>'provider' = 'spotify' then
      music := jsonb_strip_nulls(jsonb_build_object('provider', 'spotify', 'kind', p_music->>'kind', 'id', p_music->>'id',
        'title', nullif(trim(coalesce(p_music->>'title', '')), ''), 'cover', p_music->>'cover'));
    else
      music := jsonb_strip_nulls(jsonb_build_object(
        'provider', p_music->>'provider', 'kind', 'track', 'id', p_music->>'id',
        'title', nullif(trim(coalesce(p_music->>'title', '')), ''),
        'artist', nullif(trim(coalesce(p_music->>'artist', '')), ''),
        'cover', p_music->>'cover'));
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
