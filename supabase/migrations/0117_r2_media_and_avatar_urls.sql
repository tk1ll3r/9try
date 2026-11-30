-- Move media storage (moments, chat, feed, and avatars) to direct Cloudflare R2 delivery while
-- keeping full backward compatibility with existing Supabase Storage rows, inline base64 avatars,
-- and every database security test.
--
-- 1. `public.media_objects` records R2 uploads (~100 B/row in Postgres, 0 bytes in Supabase Storage)
--    so `post_moment`, `post_to_feed`, `write_message`, and orphan cleanup work identically for R2.
-- 2. `public.register_media_object`, `public.authorize_media_reads`, and `public.delete_media_objects`
--    let the Cloudflare Worker enforce Postgres RLS/friendship/group rules with a single tiny RPC
--    on upload/sign/delete, while actual image bytes travel straight from Cloudflare Edge/R2.
-- 3. `profiles.avatar_url` and `groups.avatar_url` now accept immutable same-origin `/media/avatars/...`
--    URLs (~75 bytes instead of up to 60 KB inline base64 per row), slashing PostgREST Database Egress.

-- 1. Lightweight metadata index of objects stored in Cloudflare R2.
create table if not exists public.media_objects (
  bucket text not null check (bucket in ('moments', 'chat', 'feed', 'avatars')),
  path text not null check (length(path) between 3 and 300 and path !~ '(^/|/$|\.\.|//)'),
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (bucket, path)
);
create index if not exists media_objects_by_created on public.media_objects(created_at);
create index if not exists media_objects_by_owner on public.media_objects(owner_id, bucket);

alter table public.media_objects enable row level security;
revoke all on public.media_objects from public, anon, authenticated;

-- 2. Accept both legacy inline base64 avatars and immutable same-origin R2 avatar URLs.
-- External URLs and scriptable formats (SVG) remain strictly forbidden.
alter table public.profiles drop constraint if exists profiles_avatar_is_a_small_inline_picture;
alter table public.profiles add constraint profiles_avatar_is_a_small_inline_picture
  check (
    avatar_url is null
    or (avatar_url ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$' and length(avatar_url) <= 60000)
    or avatar_url ~ '^/media/avatars/users/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|jpeg|png)$'
  );

alter table public.groups drop constraint if exists groups_avatar_url_shape;
alter table public.groups add constraint groups_avatar_url_shape
  check (
    avatar_url is null
    or (avatar_url ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$' and length(avatar_url) <= 60000)
    or avatar_url ~ '^/media/avatars/groups/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|jpeg|png)$'
  );

-- Update group profile RPC so it accepts same-origin R2 group avatar URLs as well.
create or replace function public.update_group_profile(
  p_group_id uuid,
  p_name text default null,
  p_avatar_url text default null,
  p_avatar_changed boolean default false
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  v_group public.groups%rowtype;
  v_name text;
  v_avatar text;
  v_name_changed boolean := false;
  v_pic_changed boolean := false;
  v_conversation uuid;
  v_member uuid;
  v_notice text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into v_group from public.groups g where g.id = p_group_id and g.archived_at is null;
  if v_group.id is null or not public.is_group_member(p_group_id, me) then
    raise exception 'not allowed';
  end if;

  if p_name is not null then
    v_name := trim(p_name);
    if length(v_name) not between 1 and 120 then raise exception 'invalid group'; end if;
    v_name_changed := v_name is distinct from v_group.name;
  else
    v_name := v_group.name;
  end if;

  if p_avatar_changed then
    v_avatar := nullif(trim(coalesce(p_avatar_url, '')), '');
    if v_avatar is not null and not (
      (v_avatar ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$' and length(v_avatar) <= 60000)
      or v_avatar ~ ('^/media/avatars/groups/' || p_group_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|jpeg|png)$')
    ) then
      raise exception 'invalid avatar';
    end if;
    v_pic_changed := v_avatar is distinct from v_group.avatar_url;
  else
    v_avatar := v_group.avatar_url;
  end if;

  if not v_name_changed and not v_pic_changed then return; end if;

  update public.groups g
  set name = v_name, avatar_url = v_avatar
  where g.id = p_group_id;

  insert into public.conversations(kind, group_id) values ('group', p_group_id) on conflict (group_id) do nothing;
  select c.id into v_conversation from public.conversations c where c.group_id = p_group_id;

  if v_name_changed and v_pic_changed then
    v_notice := left('Đã đổi tên nhóm thành “' || v_name || '” và cập nhật ảnh nhóm', 120);
  elsif v_name_changed then
    v_notice := left('Đã đổi tên nhóm thành “' || v_name || '”', 120);
  elsif v_avatar is not null then
    v_notice := 'Đã cập nhật ảnh nhóm';
  else
    v_notice := 'Đã gỡ ảnh nhóm';
  end if;

  perform private.write_message(gen_random_uuid(), v_conversation, '', null, null, '/groups/' || p_group_id::text, v_notice, null);

  for v_member in select m.user_id from public.group_memberships m where m.group_id = p_group_id loop
    perform private.emit(v_member, 'groups');
    perform private.emit(v_member, 'chat');
  end loop;
end $$;
revoke all on function public.update_group_profile(uuid, text, text, boolean) from public, anon;
grant execute on function public.update_group_profile(uuid, text, text, boolean) to authenticated;

-- 3. R2 upload authorization + registration, read authorization, and delete authorization.
create or replace function public.register_media_object(p_bucket text, p_path text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  existing_owner uuid;
  v_group_id uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_bucket is null or p_path is null or length(p_path) not between 3 and 300 or p_path ~ '(^/|/$|\.\.|//)' then
    raise exception 'invalid media path';
  end if;

  if p_bucket in ('moments', 'feed') then
    if p_path !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|webp)$'
       or split_part(p_path, '/', 1) <> me::text then
      raise exception 'not allowed';
    end if;
  elsif p_bucket = 'chat' then
    if p_path !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9]{1,2}\.(jpg|jpeg|webp)$'
       or not public.can_use_chat_file(p_path) then
      raise exception 'not allowed';
    end if;
  elsif p_bucket = 'avatars' then
    if p_path ~ '^users/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|jpeg|png)$' then
      if split_part(p_path, '/', 2) <> me::text then raise exception 'not allowed'; end if;
    elsif p_path ~ '^groups/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|jpeg|png)$' then
      v_group_id := split_part(p_path, '/', 2)::uuid;
      if not exists(select 1 from public.groups g where g.id = v_group_id and g.archived_at is null)
         or not public.is_group_member(v_group_id, me) then
        raise exception 'not allowed';
      end if;
    else
      raise exception 'invalid media path';
    end if;
  else
    raise exception 'invalid media bucket';
  end if;

  select mo.owner_id into existing_owner from public.media_objects mo where mo.bucket = p_bucket and mo.path = p_path;
  if existing_owner is not null and existing_owner <> me then
    raise exception 'not allowed';
  end if;

  insert into public.media_objects(bucket, path, owner_id)
  values (p_bucket, p_path, me)
  on conflict (bucket, path) do nothing;
  return true;
end $$;
revoke all on function public.register_media_object(text, text) from public, anon;
grant execute on function public.register_media_object(text, text) to authenticated;

create or replace function public.authorize_media_reads(p_bucket text, p_paths text[]) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  allowed text[];
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_bucket not in ('moments', 'chat', 'feed') then raise exception 'invalid media bucket'; end if;
  if p_paths is null or coalesce(array_length(p_paths, 1), 0) = 0 then return '{}'::text[]; end if;

  with wanted as (
    select distinct p
    from unnest(p_paths[1:200]) as t(p)
    where p is not null and length(p) between 3 and 300 and p !~ '(^/|/$|\.\.|//)'
  )
  select coalesce(array_agg(w.p), '{}'::text[]) into allowed
  from wanted w
  where case
    when p_bucket = 'moments' then public.can_read_moment_file(w.p)
    when p_bucket = 'feed' then public.can_read_feed_file(w.p)
    when p_bucket = 'chat' then (
      public.can_read_chat_file(w.p)
      or exists(select 1 from public.media_objects mo where mo.bucket = 'chat' and mo.path = w.p and mo.owner_id = me)
      or exists(select 1 from storage.objects o where o.bucket_id = 'chat' and o.name = w.p and o.owner_id = me::text)
    )
    else false
  end;

  return coalesce(allowed, '{}'::text[]);
end $$;
revoke all on function public.authorize_media_reads(text, text[]) from public, anon;
grant execute on function public.authorize_media_reads(text, text[]) to authenticated;

create or replace function public.delete_media_objects(p_bucket text, p_paths text[]) returns text[]
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  authorized text[];
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_bucket not in ('moments', 'chat', 'feed', 'avatars') then raise exception 'invalid media bucket'; end if;
  if p_paths is null or coalesce(array_length(p_paths, 1), 0) = 0 then return '{}'::text[]; end if;

  with wanted as (
    select distinct p
    from unnest(p_paths[1:100]) as t(p)
    where p is not null and length(p) between 3 and 300 and p !~ '(^/|/$|\.\.|//)'
  ),
  permitted as (
    select w.p
    from wanted w
    left join public.media_objects mo on mo.bucket = p_bucket and mo.path = w.p
    where
      mo.owner_id = me
      or (mo.path is null and p_bucket in ('moments', 'feed') and split_part(w.p, '/', 1) = me::text)
      or (mo.path is null and p_bucket = 'avatars' and split_part(w.p, '/', 1) = 'users' and split_part(w.p, '/', 2) = me::text)
      or (
        p_bucket = 'avatars'
        and w.p ~ '^groups/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/'
        and public.is_group_member(split_part(w.p, '/', 2)::uuid, me)
      )
  ),
  removed as (
    delete from public.media_objects mo
    where mo.bucket = p_bucket and mo.path in (select p from permitted)
    returning mo.path
  )
  select coalesce(array_agg(p), '{}'::text[]) into authorized from permitted;

  return coalesce(authorized, '{}'::text[]);
end $$;
revoke all on function public.delete_media_objects(text, text[]) from public, anon;
grant execute on function public.delete_media_objects(text, text[]) to authenticated;

-- 4. Accept either legacy `storage.objects` or R2 `public.media_objects` when publishing photos.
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
    if not exists(select 1 from storage.objects o where o.bucket_id = 'feed' and o.name = file)
       and not exists(select 1 from public.media_objects m where m.bucket = 'feed' and m.path = file and m.owner_id = me) then
      raise exception 'photo not uploaded';
    end if;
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
revoke all on function public.post_to_feed(uuid, text, integer, integer, jsonb) from public, anon;
grant execute on function public.post_to_feed(uuid, text, integer, integer, jsonb) to authenticated;

create or replace function public.post_moment(
  p_id uuid,
  p_width integer,
  p_height integer,
  p_mode text default null,
  p_caption text default '',
  p_viewer_ids uuid[] default null,
  p_activate_mode boolean default false,
  p_mode_minutes integer default 120,
  p_relationship_user_id uuid default null,
  p_group_id uuid default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); file text; chosen uuid[]; recipient uuid; poster text;
  mode_label text; mode_icon text; mode_color text; relationship_label text; conversation uuid;
  words text := left(trim(coalesce(p_caption, '')), 80);
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_id is null then raise exception 'photo not uploaded'; end if;
  perform pg_advisory_xact_lock(hashtextextended(me::text, 0));
  if exists(select 1 from public.moments m where m.id = p_id) then return; end if;
  file := me::text || '/' || p_id::text || '.jpg';
  if not exists(select 1 from storage.objects o where o.bucket_id = 'moments' and o.name = file)
     and not exists(select 1 from public.media_objects m where m.bucket = 'moments' and m.path = file and m.owner_id = me) then
    raise exception 'photo not uploaded';
  end if;
  if p_mode is not null and p_mode !~ '^[a-z][a-z0-9_]{1,47}$' then raise exception 'invalid activity mode'; end if;
  if p_mode is not null and left(p_mode, 7) = 'custom_' then
    select c.label, c.icon, c.color into mode_label, mode_icon, mode_color
    from public.custom_activity_modes c where c.user_id = me and c.mode = p_mode;
    if mode_label is null then raise exception 'invalid activity mode'; end if;
  end if;
  if p_activate_mode and (p_mode is null or p_mode_minutes is null or p_mode_minutes not in (30, 60, 120, 240, 480)) then
    raise exception 'invalid activity mode or duration';
  end if;
  if p_group_id is not null then
    if p_viewer_ids is not null then raise exception 'invalid audience'; end if;
    if not exists(
      select 1 from public.groups g join public.group_memberships m on m.group_id = g.id and m.user_id = me
      where g.id = p_group_id and g.archived_at is null) then
      raise exception 'group unavailable';
    end if;
  end if;
  if p_viewer_ids is not null then
    chosen := coalesce((select array_agg(distinct v) from unnest(p_viewer_ids) v where v <> me), '{}'::uuid[]);
    if exists(select 1 from unnest(chosen) v where not private.can_contact(me, v)) then raise exception 'viewer not a friend'; end if;
  end if;
  if p_relationship_user_id is not null then
    select relationship.relationship into relationship_label
    from public.friend_relationships relationship
    where relationship.user_a_id = least(me, p_relationship_user_id)
      and relationship.user_b_id = greatest(me, p_relationship_user_id)
      and private.can_contact(me, p_relationship_user_id);
    if relationship_label is null then raise exception 'relationship unavailable'; end if;
    if (chosen is not null and not (p_relationship_user_id = any(chosen)))
       or (p_group_id is not null and not exists(
         select 1 from public.group_memberships m where m.group_id = p_group_id and m.user_id = p_relationship_user_id)) then
      raise exception 'relationship person must see the photo';
    end if;
  end if;

  insert into public.moments(id, owner_id, path, mode, caption, width, height, audience, group_id, mode_label, mode_icon, mode_color, relationship_user_id, relationship_label)
  values (p_id, me, file, nullif(p_mode, ''), words, p_width, p_height,
    case when p_group_id is not null then 'group' when chosen is null then 'friends' else 'selected' end, p_group_id,
    mode_label, mode_icon, mode_color, p_relationship_user_id, relationship_label);
  insert into public.moment_post_days(owner_id, post_day)
  select me, (now() at time zone coalesce(p.timezone, 'UTC'))::date from public.profiles p where p.id = me
  on conflict do nothing;
  if chosen is not null then insert into public.moment_viewers(moment_id, user_id) select p_id, v from unnest(chosen) v; end if;

  if p_activate_mode then
    insert into public.activity_modes(user_id, mode, updated_at, expires_at)
    values (me, p_mode, now(), now() + make_interval(mins => p_mode_minutes))
    on conflict (user_id) do update set mode = excluded.mode, updated_at = excluded.updated_at, expires_at = excluded.expires_at;
  end if;

  if p_group_id is not null then
    for recipient in select private.moment_audience(p_id) loop
      perform private.emit(recipient, 'moments');
    end loop;
    insert into public.conversations(kind, group_id) values ('group', p_group_id) on conflict (group_id) do nothing;
    select c.id into conversation from public.conversations c where c.group_id = p_group_id;
    perform private.write_message(gen_random_uuid(), conversation, words, null, null,
      '/moments/' || me::text || '/' || p_id::text, 'Đã đăng một tấm ảnh');
  else
    select coalesce(nullif(p.display_name, ''), p.username, 'Một người bạn') into poster from public.profiles p where p.id = me;
    for recipient in select private.moment_audience(p_id) loop
      perform private.emit(recipient, 'moments');
      perform private.notify(recipient, 'moment', 'Ảnh mới · ' || poster, '',
        '/moments/' || me::text || '/' || p_id::text, 'moment:' || p_id::text || ':' || recipient::text);
    end loop;
  end if;
  perform private.emit(me, 'moments');
end $$;
revoke all on function public.post_moment(uuid,integer,integer,text,text,uuid[],boolean,integer,uuid,uuid) from public, anon;
grant execute on function public.post_moment(uuid,integer,integer,text,text,uuid[],boolean,integer,uuid,uuid) to authenticated;

create or replace function private.write_message(
  p_id uuid, p_conversation_id uuid, p_body text, p_reply_to_id uuid, p_attachments jsonb, p_ref_path text, p_ref_title text,
  p_mentions jsonb default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); conv public.conversations%rowtype; heading text; recipient uuid;
  text_body text := trim(coalesce(p_body, '')); files jsonb; card text := nullif(trim(coalesce(p_ref_path, '')), '');
  item jsonb; tag_name text; target uuid; tags jsonb := '[]'::jsonb; named uuid[] := '{}'; everyone boolean := false;
  sender_name text; sender_face text; words text; v_title text; v_body text; v_path text := '/chat/' || p_conversation_id::text; v_key text; pushed boolean := false;
  was_read boolean;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into conv from public.conversations c where c.id = p_conversation_id;
  if conv.id is null or not private.is_participant(p_conversation_id, me) then raise exception 'not a participant'; end if;
  if not private.conversation_is_open(p_conversation_id) then raise exception 'conversation closed'; end if;
  if p_reply_to_id is not null and not exists(select 1 from public.messages m where m.id = p_reply_to_id and m.conversation_id = p_conversation_id) then
    raise exception 'message not found';
  end if;
  if conv.kind = 'public' and not exists(select 1 from public.messages m where m.id = p_id) and (
    select count(*) from public.messages m
    where m.conversation_id = p_conversation_id and m.sender_id = me and m.created_at > clock_timestamp() - interval '10 seconds') >= 5 then
    raise exception 'slow down';
  end if;

  if p_attachments is not null and jsonb_typeof(p_attachments) = 'array' and jsonb_array_length(p_attachments) > 0 then
    if jsonb_array_length(p_attachments) > 6
       or exists(
         select 1 from jsonb_array_elements(p_attachments) x
         where coalesce(x->>'path', '') not like p_conversation_id::text || '/' || p_id::text || '/%'
            or coalesce(x->>'width', '') !~ '^[1-9][0-9]{0,3}$' or coalesce(x->>'height', '') !~ '^[1-9][0-9]{0,3}$'
            or (
              not exists(select 1 from storage.objects o where o.bucket_id = 'chat' and o.name = x->>'path' and o.owner_id = me::text)
              and not exists(select 1 from public.media_objects mo where mo.bucket = 'chat' and mo.path = x->>'path' and mo.owner_id = me)
            ))
       or (select count(*) <> count(distinct x->>'path') from jsonb_array_elements(p_attachments) x) then
      raise exception 'invalid attachment';
    end if;
    select jsonb_agg(jsonb_build_object('path', x->>'path', 'width', (x->>'width')::integer, 'height', (x->>'height')::integer)) into files
    from jsonb_array_elements(p_attachments) x;
  end if;
  if card is not null and (card !~ '^/[A-Za-z0-9_/-]*$' or card ~ '//' or length(card) > 200) then raise exception 'invalid card'; end if;
  if text_body = '' and files is null and card is null then raise exception 'invalid message'; end if;
  if length(text_body) > 4000 then raise exception 'invalid message'; end if;

  if conv.kind in ('group', 'room') and p_mentions is not null and jsonb_typeof(p_mentions) = 'array' then
    for item in select x from jsonb_array_elements(p_mentions) x limit 50 loop
      continue when jsonb_typeof(item) <> 'object';
      tag_name := trim(coalesce(item->>'name', ''));
      continue when tag_name = '' or length(tag_name) > 80 or position('@' || tag_name in text_body) = 0;
      if item->'id' is null or jsonb_typeof(item->'id') = 'null' then
        continue when everyone;
        everyone := true;
        tags := tags || jsonb_build_array(jsonb_build_object('id', null, 'name', tag_name));
      else
        target := null;
        begin target := (item->>'id')::uuid; exception when others then target := null; end;
        continue when target is null or target = me or target = any(named) or not private.is_participant(p_conversation_id, target);
        named := named || target;
        tags := tags || jsonb_build_array(jsonb_build_object('id', target, 'name', tag_name));
      end if;
    end loop;
  end if;

  insert into public.messages(id, conversation_id, sender_id, body, reply_to_id, kind, attachments, ref_path, ref_title, mentions)
  values (p_id, p_conversation_id, me, text_body, p_reply_to_id,
    case when files is not null then 'photo' when card is not null then 'card' else 'text' end,
    files, card, case when card is not null then nullif(left(trim(coalesce(p_ref_title, '')), 120), '') end,
    nullif(tags, '[]'::jsonb))
  on conflict (id) do nothing;
  if not found then return; end if;

  update public.conversations c set last_message_at = clock_timestamp() where c.id = p_conversation_id;
  insert into public.conversation_reads(conversation_id, user_id) values (p_conversation_id, me)
  on conflict (conversation_id, user_id) do update set last_read_at = clock_timestamp();

  if conv.kind = 'public' then
    perform private.emit_conversation(p_conversation_id);
    return;
  end if;

  sender_name := private.name_here(p_conversation_id, me);
  select p.avatar_thumb into sender_face from public.profiles p where p.id = me;
  if conv.kind = 'group' then
    select g.name into heading from public.groups g where g.id = conv.group_id;
  elsif conv.kind = 'room' then
    heading := conv.title;
  end if;
  select left(regexp_replace(private.message_preview(m), '\s+', ' ', 'g'), 160) into words from public.messages m where m.id = p_id;

  for recipient in select private.participants(p_conversation_id) loop
    perform private.emit(recipient, 'chat');
    continue when recipient = me;
    if recipient = any(named) or (everyone and not private.is_muted(p_conversation_id, recipient)) then
      insert into public.notifications(user_id, category, title, body, action_path, dedupe_key, icon)
      values (recipient, 'chat_mention', sender_name || ' nhắc đến bạn trong ' || coalesce(heading, 'nhóm'), words, v_path,
        'mention:' || p_id::text || ':' || recipient::text, sender_face)
      on conflict (dedupe_key) do nothing;
      continue;
    end if;
    continue when private.is_muted(p_conversation_id, recipient);
    v_title := case when conv.kind = 'direct' then sender_name else coalesce(heading, sender_name) end;
    v_body := case when conv.kind = 'direct' then words else sender_name || ': ' || words end;
    v_key := 'chat:' || p_conversation_id::text || ':' || recipient::text;
    select n.read_at is not null into was_read from public.notifications n where n.dedupe_key = v_key;
    insert into public.notifications(user_id, category, title, body, action_path, dedupe_key, icon)
    values (recipient, 'chat_message', v_title, v_body, v_path, v_key, sender_face)
    on conflict (dedupe_key) do update
      set title = excluded.title, body = excluded.body, icon = excluded.icon, action_path = excluded.action_path, read_at = null, created_at = now();
    insert into public.reminders(user_id, category, due_at, payload, idempotency_key)
    values (recipient, 'chat_message', now(), jsonb_build_object('title', v_title, 'body', v_body, 'action_path', v_path), v_key)
    on conflict (idempotency_key) do update
      set status = 'pending', attempts = 0, due_at = now(), delivered_at = null, payload = excluded.payload, last_error = null;
    if was_read then perform private.emit(recipient, 'notifications'); end if;
    pushed := true;
  end loop;
  if pushed then perform private.kick_push_worker(); end if;
end $$;
revoke all on function private.write_message(uuid, uuid, text, uuid, jsonb, text, text, jsonb) from public, anon, authenticated;

-- 5. Orphan R2 object discovery & cleanup helpers (service_role only).
create or replace function public.orphan_r2_media_files(p_limit integer default 200)
returns table(bucket text, path text)
language sql stable security definer set search_path = '' as $$
  select mo.bucket, mo.path
  from public.media_objects mo
  where mo.created_at < now() - interval '1 hour' and (
    (mo.bucket = 'moments' and not exists(select 1 from public.moments m where m.path = mo.path))
    or (mo.bucket = 'feed' and not exists(select 1 from public.feed_posts p where p.photo_path = mo.path))
    or (mo.bucket = 'chat' and not exists(
      select 1 from public.messages m
      where m.attachments is not null
        and m.id = case when split_part(mo.path, '/', 2) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then split_part(mo.path, '/', 2)::uuid end
        and m.attachments @> jsonb_build_array(jsonb_build_object('path', mo.path))
    ))
    or (mo.bucket = 'avatars' and mo.path like 'users/%' and not exists(
      select 1 from public.profiles p where p.avatar_url = '/media/avatars/' || mo.path
    ))
    or (mo.bucket = 'avatars' and mo.path like 'groups/%' and not exists(
      select 1 from public.groups g where g.avatar_url = '/media/avatars/' || mo.path
    ))
  )
  order by mo.created_at
  limit least(greatest(coalesce(p_limit, 200), 1), 1000)
$$;
revoke all on function public.orphan_r2_media_files(integer) from public, anon, authenticated;
grant execute on function public.orphan_r2_media_files(integer) to service_role;

create or replace function public.delete_r2_media_object_rows(p_bucket text, p_paths text[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare deleted_count integer;
begin
  if p_bucket is null or p_paths is null or coalesce(array_length(p_paths, 1), 0) = 0 then return 0; end if;
  delete from public.media_objects where bucket = p_bucket and path = any(p_paths);
  get diagnostics deleted_count = row_count;
  return deleted_count;
end $$;
revoke all on function public.delete_r2_media_object_rows(text, text[]) from public, anon, authenticated;
grant execute on function public.delete_r2_media_object_rows(text, text[]) to service_role;
