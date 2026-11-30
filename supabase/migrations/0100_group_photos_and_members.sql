-- Groups do more: a photo can be for one group, and the group's chat is told of it with a card; an
-- owner or an admin adds friends to the group by name; the name and the description can be changed;
-- the group's own photos can be listed on its page.
--
-- A photo for a group is seen by everyone in the group, friends or not, as long as the one who posted
-- it is still in the group and the group is not archived. A block between two people still hides it.
-- Leaving a group takes one's photos for it away from the others, and takes theirs away from oneself.

-- 1. Who sees a photo, in one place. The three ways a photo can be for someone: every friend, the
-- friends chosen, or a group. Every reader below asks this function, so the rules stay the same.
alter table public.moments drop constraint moments_audience_check;
alter table public.moments add constraint moments_audience_check check (audience in ('friends', 'selected', 'group'));
alter table public.moments add column group_id uuid references public.groups(id) on delete set null;
alter table public.moments add constraint moments_group_audience check (group_id is null or audience = 'group');
create index moments_by_group on public.moments(group_id, created_at desc) where group_id is not null;

create function private.sees_moment(p_owner uuid, p_audience text, p_group uuid, p_moment uuid, p_user uuid) returns boolean
language sql stable set search_path = '' as $$
  select p_user is not null and (p_owner = p_user or (
    not private.is_blocked_between(p_owner, p_user) and case p_audience
      when 'friends' then private.are_friends(p_owner, p_user)
      when 'selected' then private.are_friends(p_owner, p_user)
        and exists(select 1 from public.moment_viewers v where v.moment_id = p_moment and v.user_id = p_user)
      when 'group' then exists(select 1 from public.groups g where g.id = p_group and g.archived_at is null)
        and exists(select 1 from public.group_memberships m where m.group_id = p_group and m.user_id = p_user)
        and exists(select 1 from public.group_memberships m where m.group_id = p_group and m.user_id = p_owner)
      else false end))
$$;
revoke all on function private.sees_moment(uuid, text, uuid, uuid, uuid) from public, anon, authenticated;

create or replace function private.can_see_moment(p_moment_id uuid, p_user_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists(
    select 1 from public.moments m
    where m.id = p_moment_id and m.expires_at > now()
      and private.sees_moment(m.owner_id, m.audience, m.group_id, m.id, p_user_id))
$$;

create or replace function private.can_see_moment_archive(p_moment_id uuid, p_user_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists(
    select 1 from public.moments m
    where m.id = p_moment_id and private.sees_moment(m.owner_id, m.audience, m.group_id, m.id, p_user_id))
$$;

create or replace function private.moment_audience(p_moment_id uuid) returns setof uuid
language sql stable set search_path = '' as $$
  select case when f.requester_id = m.owner_id then f.addressee_id else f.requester_id end
  from public.moments m
  join public.friendships f on f.status = 'accepted' and m.owner_id in (f.requester_id, f.addressee_id)
  where m.id = p_moment_id and m.audience = 'friends' and not private.is_blocked_between(f.requester_id, f.addressee_id)
  union
  select v.user_id from public.moments m join public.moment_viewers v on v.moment_id = m.id
  where m.id = p_moment_id and m.audience = 'selected' and private.can_contact(m.owner_id, v.user_id)
  union
  select g.user_id from public.moments m join public.group_memberships g on g.group_id = m.group_id
  where m.id = p_moment_id and m.audience = 'group' and g.user_id <> m.owner_id
    and private.sees_moment(m.owner_id, m.audience, m.group_id, m.id, g.user_id)
$$;

-- 2. The photos one may see right now: as in 0085, with the group a photo is for.
drop function public.list_moments();
create function public.list_moments()
returns table(
  id uuid, owner_id uuid, owner_name text, owner_avatar_url text, path text, mode text,
  mode_label text, mode_icon text, mode_color text, caption text, width integer, height integer,
  created_at timestamptz, expires_at timestamptz, audience text, seen boolean, my_reaction text,
  views integer, reactions jsonb,
  repost_id uuid, reposter_id uuid, reposter_name text, mine_repost boolean,
  group_id uuid, group_name text
)
language plpgsql stable security definer set search_path = '' as $$
begin
  return query
  with me as (select (select auth.uid()) as uid),
  visible as (
    select m.*
    from public.moments m
    cross join me
    where m.expires_at > now()
      and me.uid is not null
      and private.sees_moment(m.owner_id, m.audience, m.group_id, m.id, me.uid)
  ),
  rows as (
    select
      m.id, m.owner_id,
      coalesce(nullif(p.display_name, ''), p.username, 'Người dùng') as owner_name,
      p.avatar_url, m.path, m.mode, m.mode_label, m.mode_icon, m.mode_color, m.caption, m.width, m.height,
      m.created_at, m.expires_at, m.audience,
      m.owner_id = me.uid or viewed.moment_id is not null as seen,
      mine_reaction.reaction as my_reaction,
      case when m.owner_id = me.uid then coalesce(view_counts.total, 0) end as views,
      case when m.owner_id = me.uid then coalesce(reaction_counts.reactions, '{}'::jsonb) end as reactions,
      null::uuid as repost_id, null::uuid as reposter_id, null::text as reposter_name,
      exists(select 1 from public.moment_reposts mine where mine.moment_id = m.id and mine.user_id = me.uid) as mine_repost,
      m.group_id, g.name as group_name,
      m.created_at as sort_at, m.id as sort_id
    from visible m
    cross join me
    join public.profiles p on p.id = m.owner_id
    left join public.groups g on g.id = m.group_id
    left join public.moment_views viewed on viewed.moment_id = m.id and viewed.user_id = me.uid
    left join public.moment_reactions mine_reaction on mine_reaction.moment_id = m.id and mine_reaction.user_id = me.uid
    left join lateral (
      select count(*)::integer as total from public.moment_views v where v.moment_id = m.id
    ) view_counts on m.owner_id = me.uid
    left join lateral (
      select coalesce(jsonb_object_agg(x.reaction, x.total), '{}'::jsonb) as reactions
      from (
        select r.reaction, count(*) as total
        from public.moment_reactions r
        where r.moment_id = m.id
        group by r.reaction
      ) x
    ) reaction_counts on m.owner_id = me.uid
    union all
    select
      m.id, m.owner_id,
      coalesce(nullif(p.display_name, ''), p.username, 'Người dùng'),
      p.avatar_url, m.path, m.mode, m.mode_label, m.mode_icon, m.mode_color, m.caption, m.width, m.height,
      r.created_at, m.expires_at, m.audience,
      m.owner_id = me.uid or viewed.moment_id is not null,
      mine_reaction.reaction,
      null::integer, null::jsonb,
      r.id, r.user_id, coalesce(nullif(w.display_name, ''), w.username, 'Người dùng'),
      exists(select 1 from public.moment_reposts mine where mine.moment_id = m.id and mine.user_id = me.uid),
      m.group_id, g.name,
      r.created_at, r.id
    from public.moment_reposts r
    join visible m on m.id = r.moment_id
    cross join me
    join public.profiles p on p.id = m.owner_id
    join public.profiles w on w.id = r.user_id
    left join public.groups g on g.id = m.group_id
    left join public.moment_views viewed on viewed.moment_id = m.id and viewed.user_id = me.uid
    left join public.moment_reactions mine_reaction on mine_reaction.moment_id = m.id and mine_reaction.user_id = me.uid
    where r.user_id = me.uid or private.can_contact(r.user_id, me.uid)
  )
  select
    rows.id, rows.owner_id, rows.owner_name, rows.avatar_url, rows.path, rows.mode, rows.mode_label, rows.mode_icon, rows.mode_color, rows.caption, rows.width, rows.height,
    rows.created_at, rows.expires_at, rows.audience, rows.seen, rows.my_reaction, rows.views, rows.reactions,
    rows.repost_id, rows.reposter_id, rows.reposter_name, rows.mine_repost, rows.group_id, rows.group_name
  from rows
  order by rows.sort_at desc, rows.sort_id desc;
end $$;
revoke all on function public.list_moments() from public, anon;
grant execute on function public.list_moments() to authenticated;

-- 3. Posting, as in 0062, with `p_group_id`: the photo is then for that group, its members are told
-- through the group's chat (a card that opens the photo, with the caption as its words) rather than
-- one notification each, and the chat's own notification follows its mute.
drop function public.post_moment(uuid, integer, integer, text, text, uuid[], boolean, integer, uuid);
create function public.post_moment(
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
  if not exists(select 1 from storage.objects o where o.bucket_id = 'moments' and o.name = file) then raise exception 'photo not uploaded'; end if;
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

-- A photo that is removed takes its card in the group's chat with it, the way a message is taken back.
create function private.drop_moment_chat_card() returns trigger
language plpgsql security definer set search_path = '' as $$
declare gone record;
begin
  if old.group_id is null then return old; end if;
  for gone in
    update public.messages m set body = '', deleted_at = now(), edited_at = null, attachments = null, ref_path = null, ref_title = null
    where m.sender_id = old.owner_id and m.ref_path = '/moments/' || old.owner_id::text || '/' || old.id::text and m.deleted_at is null
    returning m.id, m.conversation_id
  loop
    delete from public.message_reactions r where r.message_id = gone.id;
    delete from public.message_pins p where p.message_id = gone.id;
    perform private.emit_chat(gone.conversation_id);
  end loop;
  return old;
end $$;
create trigger moments_drop_chat_card after delete on public.moments
  for each row execute function private.drop_moment_chat_card();

-- 4. The photos of one group, newest first, for its page. Only a member reads them.
create function public.list_group_moments(p_group_id uuid, p_limit integer default 30)
returns table(id uuid, owner_id uuid, owner_name text, path text, caption text, width integer, height integer, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not public.is_group_member(p_group_id, me) then raise exception 'group unavailable'; end if;
  return query
    select m.id, m.owner_id, coalesce(nullif(p.display_name, ''), p.username, 'Người dùng'), m.path, m.caption, m.width, m.height, m.created_at
    from public.moments m
    join public.profiles p on p.id = m.owner_id
    where m.group_id = p_group_id and m.audience = 'group'
      and private.sees_moment(m.owner_id, m.audience, m.group_id, m.id, me)
    order by m.created_at desc, m.id desc
    limit least(greatest(coalesce(p_limit, 30), 1), 60);
end $$;
revoke all on function public.list_group_moments(uuid, integer) from public, anon;
grant execute on function public.list_group_moments(uuid, integer) to authenticated;

-- 5. Adding friends to a group by name. The owner or an admin adds people they are friends with
-- (and who have not blocked them). Each is told, and the group's chat says who came in.
create function public.add_group_members(p_group_id uuid, p_user_ids uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); added uuid[]; person uuid; adder text; heading text; names text; conversation uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select g.name into heading from public.groups g where g.id = p_group_id and g.archived_at is null;
  if heading is null or not public.is_group_admin(p_group_id, me) then raise exception 'not allowed'; end if;
  if p_user_ids is null or cardinality(p_user_ids) = 0 or cardinality(p_user_ids) > 50 then raise exception 'invalid members'; end if;
  -- Someone already in the group is skipped; anyone else has to be a friend.
  if exists(select 1 from unnest(p_user_ids) u where u is null
            or (not private.can_contact(me, u) and not public.is_group_member(p_group_id, u))) then
    raise exception 'not a friend';
  end if;

  with joined as (
    insert into public.group_memberships(group_id, user_id, role)
    select p_group_id, u, 'member' from (select distinct u from unnest(p_user_ids) u) chosen
    on conflict (group_id, user_id) do nothing
    returning user_id
  )
  select array_agg(user_id) into added from joined;
  if added is null then return 0; end if;

  select coalesce(nullif(p.display_name, ''), p.username, 'Một người bạn') into adder from public.profiles p where p.id = me;
  foreach person in array added loop
    perform private.notify(person, 'group', adder || ' đã thêm bạn vào nhóm ' || heading, '', '/groups/' || p_group_id::text,
      'group-added:' || p_group_id::text || ':' || person::text);
    perform private.emit(person, 'groups');
  end loop;

  select string_agg(coalesce(nullif(p.display_name, ''), p.username, 'Người dùng'), ', ' order by p.display_name) into names
  from public.profiles p where p.id = any(added);
  insert into public.conversations(kind, group_id) values ('group', p_group_id) on conflict (group_id) do nothing;
  select c.id into conversation from public.conversations c where c.group_id = p_group_id;
  perform private.write_message(gen_random_uuid(), conversation, '', null, null, '/groups/' || p_group_id::text,
    left('Đã thêm ' || names || ' vào nhóm', 120));
  return cardinality(added);
end $$;
revoke all on function public.add_group_members(uuid, uuid[]) from public, anon;
grant execute on function public.add_group_members(uuid, uuid[]) to authenticated;

-- 6. The name and the description, changed by the owner or an admin. Members see it at once.
create function public.update_group(p_group_id uuid, p_name text, p_description text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); member uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not exists(select 1 from public.groups g where g.id = p_group_id and g.archived_at is null)
     or not public.is_group_admin(p_group_id, me) then raise exception 'not allowed'; end if;
  if length(trim(coalesce(p_name, ''))) not between 1 and 120 or length(trim(coalesce(p_description, ''))) > 300 then
    raise exception 'invalid group';
  end if;
  update public.groups g set name = trim(p_name), description = trim(coalesce(p_description, '')) where g.id = p_group_id;
  for member in select m.user_id from public.group_memberships m where m.group_id = p_group_id loop
    perform private.emit(member, 'groups');
  end loop;
end $$;
revoke all on function public.update_group(uuid, text, text) from public, anon;
grant execute on function public.update_group(uuid, text, text) to authenticated;
