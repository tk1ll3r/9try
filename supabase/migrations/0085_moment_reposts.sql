-- A person can share a friend's story photo again. That share is another slide on the Mode
-- frame ("X đã đăng lại"), for the person and for their friends who can already see the photo.
-- The author gets one inbox note that opens the photo. The author cannot share their own.
-- The share and the note end when the photo does.

create table public.moment_reposts (
  id uuid primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  moment_id uuid not null references public.moments(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (user_id, moment_id)
);
create index moment_reposts_by_moment on public.moment_reposts(moment_id);
alter table public.moment_reposts enable row level security;
revoke all on public.moment_reposts from anon, authenticated;

-- Shares `p_moment_id` onto the caller's story. `p_id` is chosen by the device, so a repeat adds nothing.
create function public.repost_moment(p_id uuid, p_moment_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); reader uuid; owner uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_id is null or p_moment_id is null then raise exception 'photo not found'; end if;
  if exists(select 1 from public.moment_reposts r where r.id = p_id and r.user_id = me) then return; end if;
  if exists(select 1 from public.moment_reposts r where r.id = p_id) then raise exception 'photo not found'; end if;
  if not private.can_see_moment(p_moment_id, me) then raise exception 'photo not found'; end if;
  select m.owner_id into owner from public.moments m where m.id = p_moment_id;
  if owner is null or owner = me then raise exception 'cannot repost'; end if;
  if exists(select 1 from public.moment_reposts r where r.user_id = me and r.moment_id = p_moment_id) then return; end if;
  if (select count(*) from public.moment_reposts r where r.user_id = me and r.created_at > now() - interval '24 hours') >= 30 then
    raise exception 'too many reposts';
  end if;
  insert into public.moment_reposts(id, user_id, moment_id) values (p_id, me, p_moment_id);
  -- One note for the author. A repeat of the same share does not get here, so it does not write again.
  perform private.notify(owner, 'moment_repost', private.display_name_of(me) || ' đã đăng lại ảnh của bạn', '',
    '/moments/' || owner::text || '/' || p_moment_id::text,
    'momentrepost:' || p_moment_id::text || ':' || me::text || ':' || owner::text);
  perform private.emit(me, 'moments');
  for reader in
    select case when f.requester_id = me then f.addressee_id else f.requester_id end
    from public.friendships f
    where f.status = 'accepted' and me in (f.requester_id, f.addressee_id)
      and private.can_contact(me, case when f.requester_id = me then f.addressee_id else f.requester_id end)
      and private.can_see_moment(p_moment_id, case when f.requester_id = me then f.addressee_id else f.requester_id end)
  loop
    perform private.emit(reader, 'moments');
  end loop;
end $$;

create function public.unrepost_moment(p_moment_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); reader uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  delete from public.moment_reposts r where r.user_id = me and r.moment_id = p_moment_id;
  if not found then return; end if;
  perform private.emit(me, 'moments');
  for reader in
    select case when f.requester_id = me then f.addressee_id else f.requester_id end
    from public.friendships f
    where f.status = 'accepted' and me in (f.requester_id, f.addressee_id)
      and private.can_contact(me, case when f.requester_id = me then f.addressee_id else f.requester_id end)
  loop
    perform private.emit(reader, 'moments');
  end loop;
end $$;

-- The story now also carries a friend's share. A share sorts by its own time and keeps the photo's
-- expiry. Drop is required: a new column cannot be added with create or replace.
drop function public.list_moments();
create function public.list_moments()
returns table(
  id uuid, owner_id uuid, owner_name text, owner_avatar_url text, path text, mode text,
  mode_label text, mode_icon text, mode_color text, caption text, width integer, height integer,
  created_at timestamptz, expires_at timestamptz, audience text, seen boolean, my_reaction text,
  views integer, reactions jsonb,
  repost_id uuid, reposter_id uuid, reposter_name text, mine_repost boolean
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
      and (
        m.owner_id = me.uid
        or (
          private.can_contact(m.owner_id, me.uid)
          and (
            m.audience = 'friends'
            or exists(select 1 from public.moment_viewers v where v.moment_id = m.id and v.user_id = me.uid)
          )
        )
      )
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
      m.created_at as sort_at, m.id as sort_id
    from visible m
    cross join me
    join public.profiles p on p.id = m.owner_id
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
      r.created_at, r.id
    from public.moment_reposts r
    join visible m on m.id = r.moment_id
    cross join me
    join public.profiles p on p.id = m.owner_id
    join public.profiles w on w.id = r.user_id
    left join public.moment_views viewed on viewed.moment_id = m.id and viewed.user_id = me.uid
    left join public.moment_reactions mine_reaction on mine_reaction.moment_id = m.id and mine_reaction.user_id = me.uid
    where r.user_id = me.uid or private.can_contact(r.user_id, me.uid)
  )
  select
    rows.id, rows.owner_id, rows.owner_name, rows.avatar_url, rows.path, rows.mode, rows.mode_label, rows.mode_icon, rows.mode_color, rows.caption, rows.width, rows.height,
    rows.created_at, rows.expires_at, rows.audience, rows.seen, rows.my_reaction, rows.views, rows.reactions,
    rows.repost_id, rows.reposter_id, rows.reposter_name, rows.mine_repost
  from rows
  order by rows.sort_at desc, rows.sort_id desc;
end $$;

-- Taking the share off, or deleting the photo, takes the author's note with it.
create function private.drop_moment_repost_note() returns trigger
language plpgsql security definer set search_path = '' as $$
declare reader uuid;
begin
  for reader in
    select n.user_id from public.notifications n
    where n.dedupe_key like 'momentrepost:' || old.moment_id::text || ':' || old.user_id::text || ':%'
  loop
    perform private.emit(reader, 'notifications');
  end loop;
  update public.reminders r set status = 'canceled'
  where r.idempotency_key like 'momentrepost:' || old.moment_id::text || ':' || old.user_id::text || ':%' and r.status = 'pending';
  delete from public.notifications n
  where n.dedupe_key like 'momentrepost:' || old.moment_id::text || ':' || old.user_id::text || ':%';
  return null;
end $$;

create trigger moment_reposts_drop_note
after delete on public.moment_reposts
for each row execute function private.drop_moment_repost_note();

revoke execute on function public.repost_moment(uuid, uuid) from public, anon;
grant execute on function public.repost_moment(uuid, uuid) to authenticated;
revoke execute on function public.unrepost_moment(uuid) from public, anon;
grant execute on function public.unrepost_moment(uuid) to authenticated;
revoke all on function public.list_moments() from public, anon;
grant execute on function public.list_moments() to authenticated;
