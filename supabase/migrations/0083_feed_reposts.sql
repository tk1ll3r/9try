-- A person can share a friend's post again. That share is a line on Home ("X đã đăng lại"), for the
-- person and for their friends, newest first. It is not an inbox item: the board is the notice.
-- One share per person per post. The author cannot share their own.

create table public.feed_reposts (
  id uuid primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  post_id uuid not null references public.feed_posts(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (user_id, post_id)
);
create index feed_reposts_by_user on public.feed_reposts(user_id, created_at desc, id desc);
alter table public.feed_reposts enable row level security;
revoke all on public.feed_reposts from anon, authenticated;

-- Shares `p_post_id` onto the caller's board. `p_id` is chosen by the device, so a repeat adds nothing.
create function public.repost_feed_post(p_id uuid, p_post_id uuid) returns void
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
    raise exception 'too many posts';
  end if;
  insert into public.feed_reposts(id, user_id, post_id) values (p_id, me, p_post_id);
  for reader in select private.feed_authors(me) loop
    perform private.emit(reader, 'feed');
  end loop;
end $$;

create function public.unrepost_feed_post(p_post_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); reader uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  delete from public.feed_reposts r where r.user_id = me and r.post_id = p_post_id;
  if not found then return; end if;
  for reader in select private.feed_authors(me) loop
    perform private.emit(reader, 'feed');
  end loop;
end $$;

-- The page now also carries a friend's share of a post. A share sorts by its own time, and the cursor
-- is that time plus the share's id (or the post's id when the row is the post itself).
drop function public.list_feed(timestamptz, uuid, integer);
create function public.list_feed(p_before_created_at timestamptz default null, p_before_id uuid default null, p_limit integer default 15)
returns table(
  id uuid, author_id uuid, author_name text, body text, photo_path text, photo_width integer, photo_height integer, music jsonb,
  created_at timestamptz, reactions jsonb, my_reaction text, comment_count integer,
  repost_id uuid, reposter_id uuid, reposter_name text, mine_repost boolean)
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
    exists(select 1 from public.feed_reposts mine where mine.post_id = p.id and mine.user_id = me)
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
  created_at timestamptz, reactions jsonb, my_reaction text, comment_count integer, mine_repost boolean)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not private.can_see_feed_post(p_id, me) then raise exception 'post not found'; end if;
  return query
  select r.id, r.author_id, r.author_name, r.body, r.photo_path, r.photo_width, r.photo_height, r.music,
    r.created_at, r.reactions, r.my_reaction, r.comment_count,
    exists(select 1 from public.feed_reposts x where x.post_id = p_id and x.user_id = me)
  from private.feed_rows(me, array[p_id]) r;
end $$;

create or replace function public.export_my_feed() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'posts', coalesce((select jsonb_agg(to_jsonb(p)) from public.feed_posts p where p.author_id = (select auth.uid())), '[]'::jsonb),
    'comments', coalesce((select jsonb_agg(to_jsonb(c)) from public.feed_comments c where c.author_id = (select auth.uid())), '[]'::jsonb),
    'reactions', coalesce((select jsonb_agg(to_jsonb(r)) from public.feed_reactions r where r.user_id = (select auth.uid())), '[]'::jsonb),
    'reposts', coalesce((select jsonb_agg(to_jsonb(r)) from public.feed_reposts r where r.user_id = (select auth.uid())), '[]'::jsonb))
$$;

revoke execute on function public.repost_feed_post(uuid, uuid) from public, anon;
grant execute on function public.repost_feed_post(uuid, uuid) to authenticated;
revoke execute on function public.unrepost_feed_post(uuid) from public, anon;
grant execute on function public.unrepost_feed_post(uuid) to authenticated;
revoke execute on function public.list_feed(timestamptz, uuid, integer) from public, anon;
grant execute on function public.list_feed(timestamptz, uuid, integer) to authenticated;
revoke execute on function public.get_feed_post(uuid) from public, anon;
grant execute on function public.get_feed_post(uuid) to authenticated;
