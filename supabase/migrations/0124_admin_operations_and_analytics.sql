-- The admin's operations and analytics (plan of 2026-12-01, second part).
--   1. Account operations from /admin itself: suspend, unsuspend, sign out, edit a profile, take a photo down, grant or
--      take back the admin and expense features, clear someone's public writing, send them a notice, forget their
--      devices; and preparing an account's deletion (the Edge Function admin-delete-account finishes it).
--      Each needs a written reason and is kept twice: in the admin log (0123) and, with its before and after, in
--      CryptoTrust's hash chain (policy app-admin-v1, no DPoP session: the console's own path stays the one bound to a
--      live session; the H10 sweep compares only events that carry a session, so these raise no false alarm).
--   2. What starts being counted today: visits of the landing page per day, days someone turned a mode on, invites claimed.
--   3. The analytics: a dashboard for a period (7, 30 or 90 days) against the one before, the deeper analysis
--      (activation, feature reach, hours, friends, notifications, the most active), and weekly cohorts.
--   4. The members list and one member, with what the operations need.

-- 1. ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function private.app_admin_account_event(p_actor uuid, p_target uuid, p_action text, p_reason text, p_detail jsonb default '{}')
returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  select e.event_id into v_id from private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'account_' || p_action,
    'actor_id', p_actor,
    'decision', 'info',
    'policy_version', 'app-admin-v1',
    'metadata', jsonb_build_object('target_user', p_target, 'action', p_action, 'reason', p_reason, 'via', 'admin') || coalesce(p_detail, '{}'::jsonb)
  )) e;
  return v_id;
end $$;
revoke all on function private.app_admin_account_event(uuid, uuid, text, text, jsonb) from public, anon, authenticated;

create function private.is_any_admin(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_app_admin(p_user)
      or exists(select 1 from public.admin_roles r where r.user_id = p_user and r.role = 'crypto_admin' and r.revoked_at is null)
$$;
revoke all on function private.is_any_admin(uuid) from public, anon, authenticated;

create function public.admin_account_action(p_user uuid, p_action text, p_args jsonb default '{}', p_reason text default '')
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_app_admin();
  v_reason text := trim(coalesce(p_reason, ''));
  v_args jsonb := coalesce(p_args, '{}'::jsonb);
  v_before jsonb;
  v_after jsonb;
  v_rows integer;
  v_number integer;
  v_text text;
  v_title text;
  v_body text;
  v_message uuid;
  v_removed integer := 0;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then raise exception 'a reason of 3 to 300 characters is required'; end if;
  if not exists(select 1 from public.profiles p where p.id = p_user) then raise exception 'account not found'; end if;

  case p_action
  when 'account.suspend' then
    if p_user = me then raise exception 'not on your own account'; end if;
    if private.is_any_admin(p_user) then raise exception 'remove the admin role first'; end if;
    v_number := coalesce((v_args->>'hours')::integer, -1);
    if v_number not in (0, 1, 24, 168, 720) then raise exception 'invalid suspension'; end if;
    select jsonb_build_object('suspended_until', u.banned_until) into v_before from auth.users u where u.id = p_user;
    -- Sign-in and token refresh stop at once; an access token already issued lives until it expires (an hour at most).
    update auth.users set banned_until = case when v_number = 0 then now() + interval '100 years' else now() + make_interval(hours => v_number) end
    where id = p_user;
    delete from auth.sessions s where s.user_id = p_user;
    get diagnostics v_rows = row_count;
    select jsonb_build_object('suspended_until', u.banned_until, 'hours', v_number, 'sessions_ended', v_rows) into v_after from auth.users u where u.id = p_user;

  when 'account.unsuspend' then
    select jsonb_build_object('suspended_until', u.banned_until) into v_before from auth.users u where u.id = p_user;
    update auth.users set banned_until = null where id = p_user;
    v_after := jsonb_build_object('suspended_until', null);

  when 'account.sign_out' then
    if p_user = me then raise exception 'not on your own account'; end if;
    delete from auth.sessions s where s.user_id = p_user;
    get diagnostics v_rows = row_count;
    v_after := jsonb_build_object('sessions_ended', v_rows);

  when 'profile.update' then
    select jsonb_build_object('display_name', p.display_name, 'username', p.username, 'bio', p.bio) into v_before from public.profiles p where p.id = p_user;
    begin
      update public.profiles set
        display_name = case when v_args ? 'display_name' then trim(v_args->>'display_name') else display_name end,
        username = case when v_args ? 'username' then nullif(lower(trim(regexp_replace(v_args->>'username', '^@', ''))), '') else username end,
        bio = case when v_args ? 'bio' then nullif(trim(v_args->>'bio'), '') else bio end,
        updated_at = now()
      where id = p_user;
    exception
      when unique_violation then raise exception 'username already taken';
      when check_violation then raise exception 'the profile values are not allowed';
    end;
    select jsonb_build_object('display_name', p.display_name, 'username', p.username, 'bio', p.bio) into v_after from public.profiles p where p.id = p_user;
    perform private.emit(p_user, 'profile');

  when 'profile.clear_avatar' then
    select jsonb_build_object('avatar_url', p.avatar_url) into v_before from public.profiles p where p.id = p_user;
    update public.profiles set avatar_url = null, avatar_thumb = null, updated_at = now() where id = p_user;
    v_after := jsonb_build_object('avatar_url', null);
    perform private.emit(p_user, 'profile');

  when 'feature.grant', 'feature.revoke' then
    v_text := v_args->>'feature';
    if v_text is null or v_text not in ('app_admin', 'couple_expenses') then raise exception 'unknown feature'; end if;
    if p_action = 'feature.revoke' and v_text = 'app_admin' then
      if p_user = me then raise exception 'an admin cannot remove their own admin role'; end if;
      if not exists(select 1 from public.feature_grants g where g.feature = 'app_admin' and g.revoked_at is null and g.user_id <> p_user) then
        raise exception 'the last admin cannot be removed';
      end if;
    end if;
    v_before := jsonb_build_object('feature', v_text, 'active',
      exists(select 1 from public.feature_grants g where g.user_id = p_user and g.feature = v_text and g.revoked_at is null));
    if p_action = 'feature.grant' then perform private.grant_feature(p_user, v_text);
    else perform private.revoke_feature(p_user, v_text); end if;
    v_after := jsonb_build_object('feature', v_text, 'active', p_action = 'feature.grant');

  when 'content.purge_public' then
    v_number := coalesce((v_args->>'days')::integer, 0);
    if v_number < 1 or v_number > 90 then raise exception 'invalid purge'; end if;
    -- Through delete_message, so the words leave everyone's inbox too (0123).
    for v_message in
      select m.id from public.messages m join public.conversations c on c.id = m.conversation_id and c.kind = 'public'
      where m.sender_id = p_user and m.deleted_at is null and m.created_at > now() - make_interval(days => v_number)
      order by m.created_at desc limit 500
    loop
      perform public.delete_message(v_message);
      v_removed := v_removed + 1;
    end loop;
    update public.bodhi_wishes w set removed_at = now()
    where w.user_id = p_user and w.removed_at is null and w.visibility in ('public', 'anonymous') and w.created_at > now() - make_interval(days => v_number);
    get diagnostics v_rows = row_count;
    if v_rows > 0 then perform private.emit_bodhi_tree(); end if;
    update public.content_reports r set status = 'removed', resolved_at = now(), resolved_by = me
    where r.status = 'open' and (
      (r.target_kind = 'message' and exists(select 1 from public.messages m where m.id = r.target_id and m.sender_id = p_user and m.deleted_at is not null))
      or (r.target_kind = 'wish' and exists(select 1 from public.bodhi_wishes w where w.id = r.target_id and w.user_id = p_user and w.removed_at is not null)));
    v_after := jsonb_build_object('days', v_number, 'messages', v_removed, 'wishes', v_rows);

  when 'notify.send' then
    v_title := trim(regexp_replace(coalesce(v_args->>'title', ''), '\s+', ' ', 'g'));
    v_body := trim(coalesce(v_args->>'body', ''));
    if char_length(v_title) not between 2 and 80 or char_length(v_body) > 300 then raise exception 'invalid notice'; end if;
    if (select count(*) from private.admin_actions a
        where a.action = 'notify.send' and a.target_id = p_user::text and a.created_at > now() - interval '1 day') >= 5 then
      raise exception 'notice limit reached';
    end if;
    perform private.notify(p_user, 'announcement', v_title, v_body, '/notifications', 'adminnote:' || gen_random_uuid()::text);
    v_after := jsonb_build_object('title', v_title, 'body', v_body);

  when 'push.reset' then
    delete from public.push_subscriptions s where s.user_id = p_user;
    get diagnostics v_rows = row_count;
    v_after := jsonb_build_object('devices_removed', v_rows);

  else
    raise exception 'unknown account action';
  end case;

  perform private.log_admin(me, p_action, 'user', p_user::text, jsonb_build_object('reason', v_reason, 'before', v_before, 'after', v_after));
  perform private.app_admin_account_event(me, p_user, p_action, v_reason, jsonb_build_object('before', v_before, 'after', v_after));
  return jsonb_build_object('ok', true, 'action', p_action, 'before', v_before, 'after', v_after);
end $$;
revoke all on function public.admin_account_action(uuid, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.admin_account_action(uuid, text, jsonb, text) to authenticated;

-- Before an admin deletes an account: the person's @username typed back, groups with others handed to their earliest
-- member, then what prepare_account_deletion (0005) takes away. The Edge Function admin-delete-account deletes the
-- auth user next, which takes everything that hangs on the profile with it.
create function public.admin_prepare_account_deletion(p_user uuid, p_confirm text, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_app_admin();
  v_reason text := trim(coalesce(p_reason, ''));
  person public.profiles%rowtype;
  expected text;
  owned record;
  heir uuid;
  snapshot jsonb;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then raise exception 'a reason of 3 to 300 characters is required'; end if;
  select * into person from public.profiles p where p.id = p_user;
  if person.id is null then raise exception 'account not found'; end if;
  if p_user = me then raise exception 'not on your own account'; end if;
  if private.is_any_admin(p_user) then raise exception 'remove the admin role first'; end if;
  expected := lower(coalesce(nullif(person.username, ''), person.display_name, ''));
  if expected = '' or lower(trim(regexp_replace(coalesce(p_confirm, ''), '^\s*@', ''))) <> expected then raise exception 'confirmation does not match'; end if;

  snapshot := jsonb_build_object(
    'username', person.username, 'display_name', person.display_name, 'joined_at', person.created_at,
    'moments', (select count(*) from public.moments m where m.owner_id = p_user),
    'messages', (select count(*) from public.messages m where m.sender_id = p_user),
    'posts', (select count(*) from public.feed_posts f where f.author_id = p_user),
    'friends', (select count(*) from public.friendships f where f.status = 'accepted' and p_user in (f.requester_id, f.addressee_id)),
    'groups_handed_over', 0);

  for owned in select g.id from public.groups g where g.owner_id = p_user and g.member_count > 1 loop
    select m.user_id into heir from public.group_memberships m where m.group_id = owned.id and m.user_id <> p_user order by m.joined_at limit 1;
    if heir is not null then
      update public.group_memberships set role = 'owner' where group_id = owned.id and user_id = heir;
      update public.groups set owner_id = heir where id = owned.id;
      snapshot := jsonb_set(snapshot, '{groups_handed_over}', to_jsonb((snapshot->>'groups_handed_over')::integer + 1));
    end if;
  end loop;
  delete from public.groups where owner_id = p_user;
  delete from public.group_invites where created_by = p_user;
  delete from public.meetup_comments where author_id = p_user;
  delete from public.meetups where organizer_id = p_user;
  delete from public.group_memberships where user_id = p_user;

  perform private.log_admin(me, 'account.delete', 'user', p_user::text, jsonb_build_object('reason', v_reason, 'before', snapshot));
  perform private.app_admin_account_event(me, p_user, 'account.delete', v_reason, jsonb_build_object('before', snapshot));
  return snapshot;
end $$;
revoke all on function public.admin_prepare_account_deletion(uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_prepare_account_deletion(uuid, text, text) to authenticated;

-- 2. ─────────────────────────────────────────────────────────────────────────────────────────────────────
create table private.landing_days (day date primary key, views integer not null default 0);
create table private.mode_days (user_id uuid not null references public.profiles(id) on delete cascade, day date not null, primary key (user_id, day));
create index mode_days_by_day on private.mode_days(day);
create table private.invite_claims (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  inviter_id uuid references public.profiles(id) on delete set null,
  kind text not null check (kind in ('friend', 'group')),
  claimed_at timestamptz not null default now()
);
create index invite_claims_by_time on private.invite_claims(claimed_at);
revoke all on private.landing_days, private.mode_days, private.invite_claims from public, anon, authenticated;

-- 0119's view of the landing page, now also counted per day (Vietnam's).
create or replace function public.record_public_landing_view()
returns table(total_users bigint, total_visits bigint, hourly_activity integer[])
language plpgsql volatile security definer set search_path = '' as $$
declare headers jsonb; address text; counts boolean := true;
begin
  begin
    headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then headers := null;
  end;
  address := nullif(trim(split_part(coalesce(headers->>'cf-connecting-ip', headers->>'x-forwarded-for', headers->>'x-real-ip', ''), ',', 1)), '');
  if address is not null then
    insert into private.landing_view_marks(mark, seen_at)
    values (encode(sha256(convert_to((select s.salt from private.landing_salt s) || ':' || address, 'UTF8')), 'hex'), now())
    on conflict (mark) do update set seen_at = excluded.seen_at
      where private.landing_view_marks.seen_at < now() - interval '30 minutes';
    counts := found;
  end if;

  if counts then
    insert into private.landing_days(day, views) values ((now() at time zone 'Asia/Ho_Chi_Minh')::date, 1)
    on conflict (day) do update set views = private.landing_days.views + 1;
    update public.public_site_metrics as metrics
    set landing_page_views = metrics.landing_page_views + 1
    where metrics.singleton
    returning metrics.total_users, metrics.landing_page_views, metrics.hourly_activity into total_users, total_visits, hourly_activity;
  else
    select metrics.total_users, metrics.landing_page_views, metrics.hourly_activity into total_users, total_visits, hourly_activity
    from public.public_site_metrics as metrics where metrics.singleton;
  end if;
  if total_users is null then raise exception 'public site metrics are not initialized'; end if;
  return next;
end $$;
revoke all on function public.record_public_landing_view() from public, anon, authenticated;
grant execute on function public.record_public_landing_view() to anon;

-- A day someone turned a mode on: Mode keeps only the current one.
create function private.remember_mode_day() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.mode is not null then
    insert into private.mode_days(user_id, day) values (new.user_id, (now() at time zone 'Asia/Ho_Chi_Minh')::date) on conflict do nothing;
  end if;
  return null;
end $$;
revoke all on function private.remember_mode_day() from public, anon, authenticated;
create trigger activity_modes_remember_day after insert or update of mode, updated_at on public.activity_modes
for each row execute function private.remember_mode_day();

-- A group invite used: its count of uses goes up (0003).
create function private.remember_group_invite() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.use_count > old.use_count and (select auth.uid()) is not null then
    insert into private.invite_claims(user_id, inviter_id, kind) values ((select auth.uid()), new.created_by, 'group');
  end if;
  return null;
end $$;
revoke all on function private.remember_group_invite() from public, anon, authenticated;
create trigger group_invites_remember_claim after update of use_count on public.group_invites
for each row execute function private.remember_group_invite();

-- 0018's friend link, now also remembered.
create or replace function public.claim_friend_invite(p_token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare inviter uuid; me uuid := auth.uid();
begin
  if me is null then raise exception 'not authenticated'; end if;

  select i.owner_id into inviter
  from public.friend_invites i
  where i.token_hash = encode(sha256(convert_to(trim(p_token), 'UTF8')), 'hex') and i.expires_at > now();
  if inviter is null then raise exception 'invite not found'; end if;
  if inviter = me then raise exception 'own invite'; end if;
  if private.is_blocked_between(me, inviter) then raise exception 'link unavailable'; end if;

  if not private.are_friends(me, inviter) then
    delete from public.friendships f
    where (f.requester_id = me and f.addressee_id = inviter) or (f.requester_id = inviter and f.addressee_id = me);
    insert into public.friendships(requester_id, addressee_id, status, responded_at)
    values (inviter, me, 'accepted', now());
    insert into public.notifications(user_id, category, title, body, action_path)
    values (inviter, 'friend_request', 'Có bạn mới qua liên kết', 'Một người vừa dùng liên kết kết bạn của bạn.', '/me/friends');
    insert into private.invite_claims(user_id, inviter_id, kind) values (me, inviter, 'friend');
  end if;

  return inviter;
end $$;
revoke execute on function public.claim_friend_invite(text) from public, anon;
grant execute on function public.claim_friend_invite(text) to authenticated;

-- 3. ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- Everything people did since a moment, one row each: a photo, a message (in Kênh chung or elsewhere), a post, a
-- comment, a reaction, a wish, a calendar event, a seat at a card table. Test and crowd accounts are left out unless
-- `p_everyone` (the members list wants the crowd's numbers too, to spot it).
create function private.admin_acts(p_since timestamptz, p_everyone boolean default false)
returns table(user_id uuid, at timestamptz, kind text)
language sql stable security definer set search_path = '' as $$
  with others as (select p.id from public.profiles p where not p_everyone and not private.counted_user(p.id)),
  acts as (
    select m.owner_id as user_id, m.created_at as at, 'moment'::text as kind from public.moments m where m.created_at >= p_since
    union all
    select m.sender_id, m.created_at, case when c.kind = 'public' then 'channel' else 'chat' end
    from public.messages m join public.conversations c on c.id = m.conversation_id where m.created_at >= p_since
    union all select f.author_id, f.created_at, 'post' from public.feed_posts f where f.created_at >= p_since
    union all select c.author_id, c.created_at, 'comment' from public.feed_comments c where c.created_at >= p_since
    union all select r.user_id, r.created_at, 'reaction' from public.moment_reactions r where r.created_at >= p_since
    union all select r.user_id, r.created_at, 'reaction' from public.feed_reactions r where r.created_at >= p_since
    union all select w.user_id, w.created_at, 'wish' from public.bodhi_wishes w where w.created_at >= p_since
    union all select e.owner_id, e.created_at, 'event' from public.calendar_events e where e.created_at >= p_since
    union all
    select p.user_id, g.created_at, 'game' from public.card_game_players p join public.card_games g on g.id = p.game_id
    where g.created_at >= p_since and not p.is_bot
  )
  select a.user_id, a.at, a.kind from acts a
  where a.user_id is not null and a.user_id not in (select o.id from others o)
$$;
revoke all on function private.admin_acts(timestamptz, boolean) from public, anon, authenticated;

-- The dashboard for the last `p_days` days (7, 30 or 90), Vietnam's days, against the same number of days before.
-- Days before the app counted something are null, not 0: days opened since active_days (about 31/10/2026), visits
-- of the landing page since this migration.
create function public.admin_dashboard(p_days integer default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  first_day date;
  prev_first date;
  since timestamptz;
  known date := (select min(d.day) from public.active_days d);
  seen_from date := (select min(l.day) from private.landing_days l);
begin
  perform private.assert_app_admin();
  if p_days is null or p_days not in (7, 30, 90) then raise exception 'invalid period'; end if;
  first_day := today - p_days + 1;
  prev_first := first_day - p_days;
  since := prev_first::timestamp at time zone 'Asia/Ho_Chi_Minh';
  return (
    with others as (select p.id from public.profiles p where not private.counted_user(p.id)),
    days as (select x::date as day from generate_series(prev_first, today, interval '1 day') x),
    active as (select d.user_id, d.day from public.active_days d where d.day >= prev_first - 29 and d.user_id not in (select o.id from others o)),
    joiners as (
      select p.id, (p.created_at at time zone 'Asia/Ho_Chi_Minh')::date as joined from public.profiles p
      where p.created_at >= since and p.id not in (select o.id from others o)),
    acts as (select a.user_id, (a.at at time zone 'Asia/Ho_Chi_Minh')::date as day, a.kind from private.admin_acts(since) a),
    made as (select a.day, a.kind, count(*) as n from acts a group by 1, 2),
    sat as (select d.day, sum(d.seconds) / 60 as n from public.meditation_days d
            where d.day >= prev_first and d.user_id not in (select o.id from others o) group by 1),
    reported as (select (r.created_at at time zone 'Asia/Ho_Chi_Minh')::date as day, count(*) as n from public.content_reports r where r.created_at >= since group by 1),
    base as (select count(*) as n from public.profiles p where p.created_at < since and p.id not in (select o.id from others o)),
    series as (
      select g.day,
        case when known is null or g.day < known then null else (select count(*) from active a where a.day = g.day) end as dau,
        case when known is null or g.day < known then null else (select count(distinct a.user_id) from active a where a.day between g.day - 6 and g.day) end as wau,
        case when known is null or g.day < known then null else (select count(distinct a.user_id) from active a where a.day between g.day - 29 and g.day) end as mau,
        (select count(*) from joiners j where j.joined = g.day) as signups,
        (select b.n from base b) + (select count(*) from joiners j where j.joined <= g.day) as members,
        case when seen_from is null or g.day < seen_from then null else coalesce((select l.views from private.landing_days l where l.day = g.day), 0) end as views,
        coalesce((select m.n from made m where m.day = g.day and m.kind = 'moment'), 0) as moments,
        coalesce((select m.n from made m where m.day = g.day and m.kind = 'chat'), 0) as chat,
        coalesce((select m.n from made m where m.day = g.day and m.kind = 'channel'), 0) as channel,
        coalesce((select m.n from made m where m.day = g.day and m.kind = 'post'), 0) as posts,
        coalesce((select m.n from made m where m.day = g.day and m.kind = 'comment'), 0) as comments,
        coalesce((select m.n from made m where m.day = g.day and m.kind = 'reaction'), 0) as reactions,
        coalesce((select m.n from made m where m.day = g.day and m.kind = 'wish'), 0) as wishes,
        coalesce((select m.n from made m where m.day = g.day and m.kind = 'event'), 0) as events,
        coalesce((select m.n from made m where m.day = g.day and m.kind = 'game'), 0) as games,
        coalesce((select s.n from sat s where s.day = g.day), 0) as minutes,
        coalesce((select r.n from reported r where r.day = g.day), 0) as reports
      from days g),
    ranges as (select true as current, first_day as a, today as b union all select false, prev_first, first_day - 1),
    figures as (
      select r.current,
        (select round(avg(s.dau)::numeric, 1) from series s where s.day between r.a and r.b) as dau,
        (select s.wau from series s where s.day = r.b) as wau,
        (select s.mau from series s where s.day = r.b) as mau,
        (select count(distinct a.user_id) from active a where a.day between r.a and r.b) as active,
        (select count(*) from joiners j where j.joined between r.a and r.b) as new_members,
        (select count(*) from joiners j where j.joined between r.a and r.b
          and exists(select 1 from public.friendships f where f.status = 'accepted' and j.id in (f.requester_id, f.addressee_id))
          and exists(select 1 from acts x where x.user_id = j.id and x.kind in ('moment', 'chat', 'channel', 'post'))) as activated,
        (select count(*) from joiners j where j.joined between r.a and least(r.b, today - 1)) as d1_base,
        (select count(*) from joiners j where j.joined between r.a and least(r.b, today - 1)
          and exists(select 1 from public.active_days d where d.user_id = j.id and d.day = j.joined + 1)) as d1,
        (select count(*) from joiners j where j.joined between r.a and least(r.b, today - 7)) as d7_base,
        (select count(*) from joiners j where j.joined between r.a and least(r.b, today - 7)
          and exists(select 1 from public.active_days d where d.user_id = j.id and d.day between j.joined + 1 and j.joined + 7)) as d7,
        (select sum(s.moments + s.chat + s.channel + s.posts + s.comments + s.reactions + s.wishes + s.events + s.games) from series s where s.day between r.a and r.b) as actions,
        (select sum(s.minutes) from series s where s.day between r.a and r.b) as minutes,
        (select sum(s.views) from series s where s.day between r.a and r.b) as views,
        (select sum(s.reports) from series s where s.day between r.a and r.b) as reports
      from ranges r)
    select jsonb_build_object(
      'days', p_days, 'from', first_day, 'to', today, 'known', known, 'views_from', seen_from,
      'current', (select to_jsonb(f) - 'current' from figures f where f.current),
      'previous', (select to_jsonb(f) - 'current' from figures f where not f.current),
      'push_reach', (select count(distinct a.user_id) from active a where a.day between first_day and today
        and exists(select 1 from public.push_subscriptions s where s.user_id = a.user_id)),
      'errors', (select coalesce(sum(e.count), 0) from private.client_errors e where e.last_seen >= first_day::timestamp at time zone 'Asia/Ho_Chi_Minh'),
      'open_reports', (select count(distinct (r.target_kind, r.target_id)) from public.content_reports r where r.status = 'open'),
      'unread_feedback', (select count(*) from public.admin_feedback f where f.read_at is null),
      'series', (select coalesce(jsonb_agg(to_jsonb(s) order by s.day), '[]') from series s where s.day >= first_day))
  );
end $$;
revoke all on function public.admin_dashboard(integer) from public, anon, authenticated;
grant execute on function public.admin_dashboard(integer) to authenticated;

-- The deeper look at a period: how newcomers got going, which parts of the app people use, when, how connected they
-- are, how notifications are read, who did the most, and who came through an invite.
create function public.admin_analytics(p_days integer default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  zone constant text := 'Asia/Ho_Chi_Minh';
  today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  first_day date;
  since timestamptz;
begin
  perform private.assert_app_admin();
  if p_days is null or p_days not in (7, 30, 90) then raise exception 'invalid period'; end if;
  first_day := today - p_days + 1;
  since := first_day::timestamp at time zone zone;
  return (
    with others as (select p.id from public.profiles p where not private.counted_user(p.id)),
    acts as (select a.user_id, a.at, a.kind from private.admin_acts(since) a),
    actives as (select distinct d.user_id from public.active_days d where d.day between first_day and today and d.user_id not in (select o.id from others o)),
    joiners as (
      select p.id, p.username, p.avatar_url, (p.created_at at time zone zone)::date as joined from public.profiles p
      where p.created_at >= since and p.id not in (select o.id from others o)),
    friend_counts as (
      select a.user_id, (select count(*) from public.friendships f where f.status = 'accepted' and a.user_id in (f.requester_id, f.addressee_id)) as n
      from actives a),
    users_of as (
      select 'mode'::text as feature, x.user_id from (
        select m.user_id from private.mode_days m where m.day between first_day and today
        union select a.user_id from public.activity_modes a where a.updated_at >= since) x
      where x.user_id not in (select o.id from others o)
      union select 'moments', a.user_id from acts a where a.kind = 'moment'
      union select 'chat', a.user_id from acts a where a.kind = 'chat'
      union select 'channel', a.user_id from acts a where a.kind = 'channel'
      union select 'feed', a.user_id from acts a where a.kind = 'post'
      union select 'reactions', a.user_id from acts a where a.kind in ('comment', 'reaction')
      union select 'meditation', d.user_id from public.meditation_days d
        where d.day between first_day and today and d.seconds > 0 and d.user_id not in (select o.id from others o)
      union select 'wishes', a.user_id from acts a where a.kind = 'wish'
      union select 'calendar', a.user_id from acts a where a.kind = 'event'
      union select 'groups', g.user_id from public.group_memberships g where g.joined_at >= since and g.user_id not in (select o.id from others o)
      union select 'games', a.user_id from acts a where a.kind = 'game'),
    per_person as (
      select a.user_id, count(*) as actions,
        count(*) filter (where a.kind = 'moment') as moments,
        count(*) filter (where a.kind in ('chat', 'channel')) as messages,
        count(*) filter (where a.kind = 'post') as posts
      from acts a group by a.user_id),
    sat as (select d.user_id, sum(d.seconds) / 60 as minutes from public.meditation_days d where d.day between first_day and today group by 1),
    categories as (
      select n.category from public.notifications n where n.created_at >= since
      union select r.category from public.reminders r where r.due_at >= since and r.due_at <= now())
    select jsonb_build_object(
      'days', p_days, 'from', first_day, 'to', today,
      'active', (select count(*) from actives),
      'funnel', jsonb_build_object(
        'joined', (select count(*) from joiners),
        'username', (select count(*) from joiners j where j.username is not null),
        'avatar', (select count(*) from joiners j where j.avatar_url is not null),
        'friend', (select count(*) from joiners j where exists(select 1 from public.friendships f where f.status = 'accepted' and j.id in (f.requester_id, f.addressee_id))),
        'made', (select count(*) from joiners j where exists(select 1 from acts x where x.user_id = j.id and x.kind in ('moment', 'chat', 'channel', 'post'))),
        'push', (select count(*) from joiners j where exists(select 1 from public.push_subscriptions s where s.user_id = j.id)),
        'returned', (select count(*) from joiners j where exists(select 1 from public.active_days d where d.user_id = j.id and d.day > j.joined)),
        'active7', (select count(*) from joiners j where exists(select 1 from public.active_days d where d.user_id = j.id and d.day > today - 7))),
      'reach', (select coalesce(jsonb_object_agg(u.feature, u.n), '{}') from (select f.feature, count(distinct f.user_id) as n from users_of f group by 1) u),
      'hours', (select coalesce(jsonb_agg(jsonb_build_object('dow', h.dow, 'hour', h.hour, 'n', h.n)), '[]') from (
        select extract(isodow from a.at at time zone zone)::integer as dow, extract(hour from a.at at time zone zone)::integer as hour, count(*) as n
        from acts a group by 1, 2) h),
      'friends', jsonb_build_object(
        'none', (select count(*) from friend_counts c where c.n = 0),
        'few', (select count(*) from friend_counts c where c.n between 1 and 2),
        'some', (select count(*) from friend_counts c where c.n between 3 and 5),
        'many', (select count(*) from friend_counts c where c.n between 6 and 10),
        'lots', (select count(*) from friend_counts c where c.n > 10),
        'average', (select round(avg(c.n)::numeric, 1) from friend_counts c),
        'groups', (select count(*) from public.groups g where g.archived_at is null),
        'group_median', (select percentile_cont(.5) within group (order by g.member_count) from public.groups g where g.archived_at is null)),
      'notifications', (select coalesce(jsonb_agg(x order by x.inbox + x.pushed desc), '[]') from (
        select c.category,
          (select count(*) from public.notifications n where n.category = c.category and n.created_at >= since and n.user_id not in (select o.id from others o)) as inbox,
          (select count(*) from public.notifications n where n.category = c.category and n.created_at >= since and n.read_at is not null and n.user_id not in (select o.id from others o)) as read,
          (select count(*) from public.reminders r where r.category = c.category and r.due_at >= since and r.due_at <= now() and r.status = 'delivered') as pushed,
          (select count(*) from public.reminders r where r.category = c.category and r.due_at >= since and r.due_at <= now() and r.status = 'failed') as failed,
          (select count(*) from public.notification_preferences p where p.category_push ->> c.category = 'false') as turned_off
        from categories c) x),
      'top', (select coalesce(jsonb_agg(t order by t.actions desc, t.minutes desc), '[]') from (
        select p.user_id as id, private.display_name_of(p.user_id) as name, pr.username, pr.avatar_url, p.actions, p.moments, p.messages, p.posts,
          coalesce(s.minutes, 0) as minutes, (select max(d.day) from public.active_days d where d.user_id = p.user_id) as last_active
        from per_person p join public.profiles pr on pr.id = p.user_id left join sat s on s.user_id = p.user_id
        order by p.actions desc, coalesce(s.minutes, 0) desc limit 20) t),
      'invites', jsonb_build_object(
        'since', (select min(i.claimed_at) from private.invite_claims i),
        'friend', (select count(*) from private.invite_claims i where i.kind = 'friend' and i.claimed_at >= since),
        'group', (select count(*) from private.invite_claims i where i.kind = 'group' and i.claimed_at >= since),
        'newcomers', (select count(distinct i.user_id) from private.invite_claims i join joiners j on j.id = i.user_id where i.claimed_at >= since),
        'inviters', (select coalesce(jsonb_agg(v order by v.n desc), '[]') from (
          select i.inviter_id as id, private.display_name_of(i.inviter_id) as name, count(*) as n from private.invite_claims i
          where i.claimed_at >= since and i.inviter_id is not null group by i.inviter_id order by 3 desc limit 5) v))
    )
  );
end $$;
revoke all on function public.admin_analytics(integer) from public, anon, authenticated;
grant execute on function public.admin_analytics(integer) to authenticated;

-- Members by the week they joined (Monday to Sunday, Vietnam's), and how many of them opened the app in each week since.
create function public.admin_cohorts(p_weeks integer default 8) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  this_week date := date_trunc('week', (now() at time zone 'Asia/Ho_Chi_Minh'))::date;
  known date := (select min(d.day) from public.active_days d);
  weeks integer := least(greatest(coalesce(p_weeks, 8), 2), 16);
begin
  perform private.assert_app_admin();
  return (
    with others as (select p.id from public.profiles p where not private.counted_user(p.id)),
    cohorts as (select x::date as start from generate_series(this_week - 7 * (weeks - 1), this_week, interval '7 days') x),
    members as (
      select p.id, date_trunc('week', p.created_at at time zone 'Asia/Ho_Chi_Minh')::date as start from public.profiles p
      where p.created_at >= (this_week - 7 * (weeks - 1))::timestamp at time zone 'Asia/Ho_Chi_Minh' and p.id not in (select o.id from others o))
    select jsonb_build_object('known', known, 'weeks', weeks, 'cohorts', (select coalesce(jsonb_agg(jsonb_build_object(
      'start', c.start,
      'size', (select count(*) from members m where m.start = c.start),
      'weeks', (select jsonb_agg(case
          when c.start + 7 * k > today then null
          when known is null or c.start + 7 * k + 6 < known then null
          else (select count(*) from members m where m.start = c.start
            and exists(select 1 from public.active_days d where d.user_id = m.id and d.day between c.start + 7 * k and c.start + 7 * k + 6)) end order by k)
        from generate_series(0, weeks - 1) k)) order by c.start), '[]') from cohorts c))
  );
end $$;
revoke all on function public.admin_cohorts(integer) from public, anon, authenticated;
grant execute on function public.admin_cohorts(integer) to authenticated;

-- 4. ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- 0123's list, now with the email, the last 30 days' actions (the crowd's too), the admins, and more ways to sort.
drop function public.admin_list_members(text, text, text, integer, integer);
create function public.admin_list_members(
  p_query text default '', p_filter text default 'all', p_sort text default 'new', p_limit integer default 50, p_offset integer default 0
) returns table(
  user_id uuid, name text, username text, email text, avatar_url text, joined_at timestamptz, last_active date, friends integer,
  push_devices integer, reports integer, actions_30d integer, muted_until timestamptz, suspended_until timestamptz,
  admin boolean, bot boolean, test boolean, total bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare
  q text := lower(trim(regexp_replace(coalesce(p_query, ''), '^\s*@', '')));
  pattern text;
  today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
begin
  perform private.assert_app_admin();
  if p_filter not in ('all', 'new', 'active', 'inactive', 'reported', 'muted', 'suspended', 'bots', 'admins')
     or p_sort not in ('new', 'active', 'name', 'activity', 'friends', 'reports') then
    raise exception 'invalid filter';
  end if;
  pattern := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
  with acts as (select a.user_id, count(*)::integer as n from private.admin_acts(now() - interval '30 days', true) a group by a.user_id),
  base as (
    select p.id, coalesce(nullif(p.display_name, ''), p.username, '') as shown, p.username as handle, u.email::text as mail, p.avatar_url as face,
      p.created_at as joined, (select max(d.day) from public.active_days d where d.user_id = p.id) as last_day, u.banned_until,
      private.is_any_admin(p.id) as is_admin,
      coalesce(p.username like 'crowd\_%', false) as is_bot,
      not private.counted_user(p.id) and not coalesce(p.username like 'crowd\_%', false) as is_test
    from public.profiles p
    left join auth.users u on u.id = p.id
    where q = '' or lower(coalesce(p.display_name, '')) like pattern or lower(coalesce(p.username, '')) like pattern
      or lower(coalesce(u.email, '')) like pattern or p.id::text = q
  ), counted as (
    select b.*,
      (select count(*)::integer from public.friendships f where f.status = 'accepted' and b.id in (f.requester_id, f.addressee_id)) as friend_count,
      (select count(*)::integer from public.push_subscriptions s where s.user_id = b.id) as devices,
      (select count(*)::integer from public.content_reports r where r.target_owner = b.id) as report_count,
      coalesce((select a.n from acts a where a.user_id = b.id), 0) as acted,
      (select m.muted_until from public.public_chat_mutes m where m.user_id = b.id and m.muted_until > now()) as mute_end
    from base b
  ), kept as (
    select c.* from counted c
    where case p_filter
      when 'new' then c.joined > now() - interval '7 days'
      when 'active' then c.last_day > today - 7
      when 'inactive' then c.last_day is null or c.last_day <= today - 30
      when 'reported' then c.report_count > 0
      when 'muted' then c.mute_end is not null
      when 'suspended' then coalesce(c.banned_until > now(), false)
      when 'bots' then c.is_bot or c.is_test
      when 'admins' then c.is_admin
      else true end
  )
  select k.id, k.shown, k.handle, k.mail, k.face, k.joined, k.last_day, k.friend_count, k.devices, k.report_count, k.acted, k.mute_end,
    case when k.banned_until > now() then k.banned_until end, k.is_admin, k.is_bot, k.is_test, count(*) over ()
  from kept k
  order by
    case when p_sort = 'active' then k.last_day end desc nulls last,
    case when p_sort = 'activity' then k.acted end desc,
    case when p_sort = 'friends' then k.friend_count end desc,
    case when p_sort = 'reports' then k.report_count end desc,
    case when p_sort = 'name' then lower(k.shown) end,
    k.joined desc
  limit least(greatest(coalesce(p_limit, 50), 1), 500) offset greatest(coalesce(p_offset, 0), 0);
end $$;
revoke all on function public.admin_list_members(text, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_list_members(text, text, text, integer, integer) to authenticated;

-- 0123's member, with what the operations need: the email and last sign-in, the raw profile for the edit form,
-- whether they are an admin, their last 30 days' actions, and what admins did to them.
create or replace function public.admin_member(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  since timestamptz := now() - interval '30 days';
  person public.profiles%rowtype;
  account record;
begin
  perform private.assert_app_admin();
  select * into person from public.profiles p where p.id = p_user;
  if person.id is null then raise exception 'account not found'; end if;
  select u.email, u.banned_until, u.last_sign_in_at into account from auth.users u where u.id = p_user;
  return jsonb_build_object(
    'id', person.id,
    'name', coalesce(nullif(person.display_name, ''), person.username, ''),
    'display_name', person.display_name,
    'username', person.username,
    'bio', person.bio,
    'email', account.email,
    'last_sign_in_at', account.last_sign_in_at,
    'avatar_url', person.avatar_url,
    'joined_at', person.created_at,
    'time_zone', person.timezone,
    'admin', private.is_app_admin(p_user),
    'crypto_admin', exists(select 1 from public.admin_roles r where r.user_id = p_user and r.role = 'crypto_admin' and r.revoked_at is null),
    'bot', coalesce(person.username like 'crowd\_%', false),
    'test', not private.counted_user(person.id) and not coalesce(person.username like 'crowd\_%', false),
    'suspended_until', case when account.banned_until > now() then account.banned_until end,
    'muted_until', (select m.muted_until from public.public_chat_mutes m where m.user_id = p_user and m.muted_until > now()),
    'mute_reason', (select m.reason from public.public_chat_mutes m where m.user_id = p_user and m.muted_until > now()),
    'last_active', (select max(d.day) from public.active_days d where d.user_id = p_user),
    'active_days', (select coalesce(jsonb_agg(d.day order by d.day), '[]') from public.active_days d where d.user_id = p_user and d.day > today - 30),
    'friends', (select count(*) from public.friendships f where f.status = 'accepted' and p_user in (f.requester_id, f.addressee_id)),
    'groups', (select count(*) from public.group_memberships g where g.user_id = p_user),
    'actions_30d', (select count(*) from private.admin_acts(since, true) a where a.user_id = p_user),
    'last30', jsonb_build_object(
      'moments', (select count(*) from public.moments m where m.owner_id = p_user and m.created_at > since),
      'messages', (select count(*) from public.messages m where m.sender_id = p_user and m.created_at > since and m.deleted_at is null),
      'posts', (select count(*) from public.feed_posts f where f.author_id = p_user and f.created_at > since),
      'practice_minutes', (select coalesce(sum(d.seconds), 0) / 60 from public.meditation_days d where d.user_id = p_user and d.day > today - 30),
      'wishes', (select count(*) from public.bodhi_wishes w where w.user_id = p_user and w.created_at > since)),
    'devices', (select coalesce(jsonb_agg(jsonb_build_object('service', private.push_service(s.endpoint), 'since', s.created_at) order by s.created_at desc), '[]')
      from public.push_subscriptions s where s.user_id = p_user),
    'reports', (select coalesce(jsonb_agg(x order by x.created_at desc), '[]') from (
      select r.target_kind as kind, r.reason, r.status, r.created_at, r.excerpt
      from public.content_reports r where r.target_owner = p_user order by r.created_at desc limit 10) x),
    'features', (select coalesce(jsonb_agg(g.feature order by g.feature), '[]') from public.feature_grants g where g.user_id = p_user and g.revoked_at is null),
    'history', (select coalesce(jsonb_agg(h order by h.created_at desc), '[]') from (
      select a.action, a.detail, a.created_at, private.display_name_of(a.admin_id) as admin_name
      from private.admin_actions a where a.target_kind = 'user' and a.target_id = p_user::text order by a.created_at desc limit 20) h)
  );
end $$;

-- 5. ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- 0123's taking back of a message: in Kênh chung its line is found by its words, not by the writer's name as it is
-- now, so a message of someone who changed their name since leaves no words behind either.
create or replace function public.delete_message(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); msg public.messages%rowtype; conv public.conversations%rowtype;
  sender_name text; words text; recipient uuid; touched boolean;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into msg from public.messages m where m.id = p_id;
  if msg.id is null or not private.is_participant(msg.conversation_id, me) then raise exception 'message not found'; end if;
  select * into conv from public.conversations c where c.id = msg.conversation_id;
  if conv.kind = 'room' and not private.room_is_open(conv.id) then raise exception 'conversation closed'; end if;
  if msg.sender_id <> me
     and not (conv.kind = 'group' and exists(
       select 1 from public.group_memberships g where g.group_id = conv.group_id and g.user_id = me and g.role in ('owner', 'admin')))
     and not (conv.kind = 'room' and conv.owner_id = me)
     and not (conv.kind = 'public' and private.is_app_admin(me)) then
    raise exception 'message not found';
  end if;
  if msg.deleted_at is not null then return; end if;

  -- What the notifications show of it, as write_message made it (0107), before the words are gone.
  sender_name := private.name_here(msg.conversation_id, msg.sender_id);
  words := left(regexp_replace(private.message_preview(msg), '\s+', ' ', 'g'), 160);

  update public.messages set body = '', deleted_at = now(), edited_at = null, attachments = null, ref_path = null, ref_title = null where id = p_id;
  delete from public.message_reactions r where r.message_id = p_id;
  delete from public.message_pins p where p.message_id = p_id;

  if conv.kind = 'public' then
    -- Kênh chung tells everyone with the words (0120): take them out of every line that still shows them, and
    -- leave unsent every push of them still waiting. The line keeps the name it was written with: the writer may
    -- have changed theirs since (0124).
    for recipient in
      with changed as (
        update public.notifications n set body = left(n.body, char_length(n.body) - char_length(words)) || 'Tin nhắn đã thu hồi'
        where n.dedupe_key like 'chat:' || msg.conversation_id::text || ':%' and n.body like '%: %'
          and right(n.body, char_length(words) + 2) = ': ' || words
        returning n.user_id)
      select distinct c.user_id from changed c
    loop
      update public.reminders r set status = 'canceled'
      where r.idempotency_key = 'chat:' || msg.conversation_id::text || ':' || recipient::text and r.status = 'pending';
      perform private.emit(recipient, 'notifications');
    end loop;
  else
    for recipient in select private.participants(msg.conversation_id) loop
      continue when recipient = msg.sender_id;
      touched := false;
      update public.notifications n
      set body = case when conv.kind = 'direct' then 'Tin nhắn đã thu hồi' else sender_name || ': Tin nhắn đã thu hồi' end
      -- Exactly as it was written there: the same words from someone else in the group are left alone.
      where n.dedupe_key = 'chat:' || msg.conversation_id::text || ':' || recipient::text
        and n.body = case when conv.kind = 'direct' then words else sender_name || ': ' || words end;
      if found then
        touched := true;
        update public.reminders r set status = 'canceled'
        where r.idempotency_key = 'chat:' || msg.conversation_id::text || ':' || recipient::text and r.status = 'pending';
      end if;
      update public.reminders r set status = 'canceled'
      where r.idempotency_key = 'mention:' || p_id::text || ':' || recipient::text and r.status = 'pending';
      delete from public.notifications n where n.dedupe_key = 'mention:' || p_id::text || ':' || recipient::text;
      if found then touched := true; end if;
      if touched then perform private.emit(recipient, 'notifications'); end if;
    end loop;
  end if;
  perform private.emit_chat(msg.conversation_id);
end $$;
