-- Admin Unified Powers (2026-12-02):
-- Consolidates ALL administrative actions into /admin while keeping /crypto focused on SOC operations
-- and keeping the consumer app purely a user experience when operating in User role:
--   1. `admin_member(p_user)` extended with auth sessions/providers, security roles, friends/blocks/groups,
--      and recent posts/comments/24h moments (migrated from `/crypto/accounts`).
--   2. `admin_account_action(...)` extended with `role.grant`/`role.revoke` (`crypto_admin`/`security_auditor`,
--      strictly requiring the caller to hold `crypto_admin`), extended `feature.grant`/`feature.revoke`,
--      `friend.add`/`friend.remove`/`relationship.remove`/`block.remove`, and `post.delete`/`comment.delete`/`moment.delete`.
--   3. Feed & Public Channel moderation directly from /admin:
--      - `admin_recent_feed_posts`
--      - `admin_remove_content` extended for `feed_post`
--      - `admin_pin_content` (`feed_post` global pin or `channel_message` pin/unpin)
--      - `admin_post_public_message` (official admin announcement to Public Channel, optional immediate pin)
--   4. `admin_health()` extended with `admins_count` and live `runtime` posture snapshot.

-- 1. ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- Rich member detail for the 5-tab MemberDrawer in /admin/members.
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
  select u.email, u.banned_until, u.last_sign_in_at, coalesce(u.raw_app_meta_data->'providers', '[]'::jsonb) as providers
  into account from auth.users u where u.id = p_user;

  return jsonb_build_object(
    'id', person.id,
    'name', coalesce(nullif(person.display_name, ''), person.username, ''),
    'display_name', person.display_name,
    'username', person.username,
    'bio', person.bio,
    'email', account.email,
    'last_sign_in_at', account.last_sign_in_at,
    'auth_sessions', (select count(*) from auth.sessions s where s.user_id = p_user),
    'auth_providers', coalesce(account.providers, '[]'::jsonb),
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
    'roles', (select coalesce(jsonb_agg(jsonb_build_object(
      'role', r.role, 'scope', r.scope, 'granted_at', r.granted_at, 'revoked_at', r.revoked_at,
      'granted_by', (select g.username from public.profiles g where g.id = r.granted_by)
    ) order by r.revoked_at nulls first, r.role), '[]') from public.admin_roles r where r.user_id = p_user),
    'features', (select coalesce(jsonb_agg(g.feature order by g.feature), '[]') from public.feature_grants g where g.user_id = p_user and g.revoked_at is null),
    'friends_list', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id, 'name', coalesce(nullif(o.display_name, ''), o.username, ''), 'username', o.username, 'avatar_url', o.avatar_url,
      'status', f.status, 'direction', case when f.requester_id = p_user then 'sent' else 'received' end,
      'since', coalesce(f.responded_at, f.created_at),
      'relationship', (select fr.relationship from public.friend_relationships fr
                       where fr.user_a_id = least(p_user, o.id) and fr.user_b_id = greatest(p_user, o.id))
    ) order by f.status, coalesce(f.responded_at, f.created_at) desc), '[]')
      from public.friendships f
      join public.profiles o on o.id = case when f.requester_id = p_user then f.addressee_id else f.requester_id end
      where p_user in (f.requester_id, f.addressee_id)),
    'blocks_list', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id, 'name', coalesce(nullif(o.display_name, ''), o.username, ''), 'username', o.username,
      'direction', case when b.blocker_id = p_user then 'blocks' else 'blocked_by' end, 'created_at', b.created_at
    ) order by b.created_at desc), '[]')
      from public.blocks b
      join public.profiles o on o.id = case when b.blocker_id = p_user then b.blocked_id else b.blocker_id end
      where p_user in (b.blocker_id, b.blocked_id)),
    'groups_list', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', g.id, 'name', g.name, 'role', m.role, 'joined_at', m.joined_at, 'archived', g.archived_at is not null
    ) order by m.joined_at desc), '[]')
      from public.group_memberships m join public.groups g on g.id = m.group_id
      where m.user_id = p_user),
    'posts', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'body', p.body, 'has_photo', p.photo_path is not null,
      'music', p.music->>'title', 'created_at', p.created_at,
      'reactions', (select count(*) from public.feed_reactions r where r.post_id = p.id),
      'comments', (select count(*) from public.feed_comments c where c.post_id = p.id),
      'pinned_everyone', exists(select 1 from public.feed_pins fp where fp.post_id = p.id and fp.owner_id is null)
    ) order by p.created_at desc), '[]')
      from (select * from public.feed_posts where author_id = p_user order by created_at desc limit 30) p),
    'comments', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'post_id', c.post_id, 'body', c.body, 'created_at', c.created_at,
      'post_author', (select coalesce(nullif(a.username, ''), a.display_name) from public.feed_posts fp join public.profiles a on a.id = fp.author_id where fp.id = c.post_id)
    ) order by c.created_at desc), '[]')
      from (select * from public.feed_comments where author_id = p_user order by created_at desc limit 30) c),
    'moments', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', m.id, 'caption', m.caption, 'audience', m.audience, 'created_at', m.created_at,
      'expires_at', m.expires_at, 'live', m.expires_at > now()
    ) order by m.created_at desc), '[]')
      from (select * from public.moments where owner_id = p_user order by created_at desc limit 20) m),
    'history', (select coalesce(jsonb_agg(h order by h.created_at desc), '[]') from (
      select a.action, a.detail, a.created_at, private.display_name_of(a.admin_id) as admin_name
      from private.admin_actions a where a.target_kind = 'user' and a.target_id = p_user::text order by a.created_at desc limit 30) h)
  );
end $$;
revoke all on function public.admin_member(uuid) from public, anon, authenticated;
grant execute on function public.admin_member(uuid) to authenticated;

-- 2. ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- Unified account actions in /admin (migrates roles, friendships/blocks, and content deletion from /crypto/accounts).
create or replace function public.admin_account_action(p_user uuid, p_action text, p_args jsonb default '{}', p_reason text default '')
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
  v_other uuid;
  v_id uuid;
  v_recipient uuid;
  v_shown uuid[];
  v_removed integer := 0;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then raise exception 'a reason of 3 to 300 characters is required'; end if;
  if not exists(select 1 from public.profiles p where p.id = p_user) then raise exception 'account not found'; end if;
  if v_args ? 'other_id' then
    v_other := (v_args->>'other_id')::uuid;
    if v_other = p_user then raise exception 'choose another account'; end if;
    if not exists(select 1 from public.profiles p where p.id = v_other) then raise exception 'other account not found'; end if;
  end if;

  case p_action
  when 'account.suspend' then
    if p_user = me then raise exception 'not on your own account'; end if;
    if private.is_any_admin(p_user) then raise exception 'remove the admin role first'; end if;
    v_number := coalesce((v_args->>'hours')::integer, -1);
    if v_number not in (0, 1, 24, 168, 720) then raise exception 'invalid suspension'; end if;
    select jsonb_build_object('suspended_until', u.banned_until) into v_before from auth.users u where u.id = p_user;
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

  when 'role.grant', 'role.revoke' then
    -- Strictly requires active crypto_admin role to prevent cross-plane privilege escalation from sub-admins.
    if not private.has_admin_role('crypto_admin', null) then
      raise exception 'crypto_admin role required';
    end if;
    v_text := v_args->>'role';
    if v_text is null or v_text not in ('crypto_admin', 'security_auditor') then raise exception 'unknown role'; end if;
    v_before := jsonb_build_object('role', v_text, 'active',
      exists(select 1 from public.admin_roles r where r.user_id = p_user and r.role = v_text and r.revoked_at is null));
    if p_action = 'role.grant' then
      insert into public.admin_roles(user_id, role, scope, granted_by) values (p_user, v_text, '*', me)
      on conflict (user_id, role, scope) do update set revoked_at = null, granted_at = now(), granted_by = me;
    else
      if p_user = me and v_text = 'crypto_admin' then
        raise exception 'an admin cannot remove their own admin role';
      end if;
      if v_text = 'crypto_admin' and (select count(distinct r.user_id) from public.admin_roles r
          where r.role = 'crypto_admin' and r.revoked_at is null and r.user_id <> p_user) = 0 then
        raise exception 'the last admin cannot be removed';
      end if;
      update public.admin_roles set revoked_at = now() where user_id = p_user and role = v_text and revoked_at is null;
      if v_text = 'crypto_admin' then
        update public.crypto_admin_sessions set revoked_at = now() where user_id = p_user and revoked_at is null;
      end if;
    end if;
    perform private.emit(p_user, 'features');
    v_after := jsonb_build_object('role', v_text, 'active', p_action = 'role.grant');

  when 'feature.grant', 'feature.revoke' then
    v_text := v_args->>'feature';
    if v_text is null or v_text !~ '^[a-z][a-z_]{1,39}$' or v_text = 'crypto_admin' then raise exception 'unknown feature'; end if;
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

  when 'friend.add' then
    if v_other is null then raise exception 'other_id is required'; end if;
    if exists (select 1 from public.blocks b where (b.blocker_id = p_user and b.blocked_id = v_other) or (b.blocker_id = v_other and b.blocked_id = p_user)) then
      raise exception 'one of the two accounts blocks the other; remove the block first';
    end if;
    select jsonb_agg(jsonb_build_object('requester', f.requester_id, 'status', f.status)) into v_before
      from public.friendships f where (f.requester_id, f.addressee_id) in ((p_user, v_other), (v_other, p_user));
    delete from public.friendships f where f.requester_id = v_other and f.addressee_id = p_user;
    insert into public.friendships(requester_id, addressee_id, status, responded_at) values (p_user, v_other, 'accepted', now())
    on conflict (requester_id, addressee_id) do update set status = 'accepted', responded_at = now();
    v_after := jsonb_build_object('other_id', v_other, 'status', 'accepted');
    perform private.emit(p_user, 'friends');
    perform private.emit(v_other, 'friends');

  when 'friend.remove' then
    if v_other is null then raise exception 'other_id is required'; end if;
    select jsonb_agg(jsonb_build_object('requester', f.requester_id, 'status', f.status)) into v_before
      from public.friendships f where (f.requester_id, f.addressee_id) in ((p_user, v_other), (v_other, p_user));
    delete from public.friendships f where (f.requester_id, f.addressee_id) in ((p_user, v_other), (v_other, p_user));
    get diagnostics v_rows = row_count;
    delete from public.friend_relationships fr where fr.user_a_id = least(p_user, v_other) and fr.user_b_id = greatest(p_user, v_other);
    perform private.revoke_relationship_grants(p_user, v_other);
    v_after := jsonb_build_object('other_id', v_other, 'removed', v_rows);
    perform private.emit(p_user, 'friends');
    perform private.emit(v_other, 'friends');

  when 'relationship.remove' then
    if v_other is null then raise exception 'other_id is required'; end if;
    select to_jsonb(fr.relationship) into v_before from public.friend_relationships fr
      where fr.user_a_id = least(p_user, v_other) and fr.user_b_id = greatest(p_user, v_other);
    delete from public.friend_relationships fr where fr.user_a_id = least(p_user, v_other) and fr.user_b_id = greatest(p_user, v_other);
    get diagnostics v_rows = row_count;
    v_after := jsonb_build_object('other_id', v_other, 'removed', v_rows);
    perform private.emit(p_user, 'friends');
    perform private.emit(v_other, 'friends');

  when 'block.remove' then
    if v_other is null then raise exception 'other_id is required'; end if;
    delete from public.blocks b where (b.blocker_id = p_user and b.blocked_id = v_other) or (b.blocker_id = v_other and b.blocked_id = p_user);
    get diagnostics v_rows = row_count;
    v_after := jsonb_build_object('other_id', v_other, 'removed', v_rows);
    perform private.emit(p_user, 'friends');
    perform private.emit(v_other, 'friends');

  when 'post.delete' then
    v_id := (v_args->>'post_id')::uuid;
    select jsonb_build_object('body', left(p.body, 200), 'has_photo', p.photo_path is not null, 'created_at', p.created_at) into v_before
      from public.feed_posts p where p.id = v_id and p.author_id = p_user;
    if v_before is null then raise exception 'post not found'; end if;
    v_shown := array(select private.feed_authors(p_user));
    delete from public.feed_posts p where p.id = v_id;
    update public.reminders r set status = 'canceled'
      where r.status = 'pending' and r.category like 'feed%' and r.payload->>'action_path' = '/feed/' || v_id::text;
    delete from public.notifications n where n.category like 'feed%' and n.action_path = '/feed/' || v_id::text;
    perform private.settle_reports('feed_post', v_id, 'removed', me);
    foreach v_recipient in array v_shown loop perform private.emit(v_recipient, 'feed'); end loop;
    perform private.emit(p_user, 'feed');
    v_after := jsonb_build_object('post_id', v_id, 'deleted', true);

  when 'comment.delete' then
    v_id := (v_args->>'comment_id')::uuid;
    select jsonb_build_object('body', left(c.body, 200), 'post_id', c.post_id) into v_before
      from public.feed_comments c where c.id = v_id and c.author_id = p_user;
    if v_before is null then raise exception 'comment not found'; end if;
    delete from public.feed_comments c where c.id = v_id;
    perform private.emit(p_user, 'feed');
    perform private.emit((select p.author_id from public.feed_posts p where p.id = (v_before->>'post_id')::uuid), 'feed');
    v_after := jsonb_build_object('comment_id', v_id, 'deleted', true);

  when 'moment.delete' then
    v_id := (v_args->>'moment_id')::uuid;
    select jsonb_build_object('caption', m.caption, 'created_at', m.created_at) into v_before
      from public.moments m where m.id = v_id and m.owner_id = p_user;
    if v_before is null then raise exception 'photo not found'; end if;
    v_shown := array(select private.moment_audience(v_id));
    delete from public.moments m where m.id = v_id;
    perform private.forget_moment_notes();
    foreach v_recipient in array v_shown loop
      perform private.emit(v_recipient, 'moments');
      perform private.emit(v_recipient, 'notifications');
    end loop;
    perform private.emit(p_user, 'moments');
    v_after := jsonb_build_object('moment_id', v_id, 'deleted', true);

  when 'content.purge_public' then
    v_number := coalesce((v_args->>'days')::integer, 0);
    if v_number < 1 or v_number > 90 then raise exception 'invalid purge'; end if;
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

-- 3. ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- Feed & Public Channel moderation + global pinning from /admin.
create function public.admin_recent_feed_posts(p_before timestamptz default null, p_limit integer default 30)
returns table(
  id uuid, author_id uuid, author_name text, author_avatar text, body text, has_photo boolean,
  music_title text, reactions integer, comments integer, reports integer, pinned_everyone boolean, created_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare lines integer := least(greatest(coalesce(p_limit, 30), 1), 80);
begin
  perform private.assert_app_admin();
  return query
  select p.id, p.author_id, private.display_name_of(p.author_id), pr.avatar_url,
    left(coalesce(p.body, ''), 360), p.photo_path is not null, p.music->>'title',
    (select count(*)::integer from public.feed_reactions r where r.post_id = p.id),
    (select count(*)::integer from public.feed_comments c where c.post_id = p.id),
    (select count(*)::integer from public.content_reports cr where cr.target_kind = 'feed_post' and cr.target_id = p.id and cr.status = 'open'),
    exists(select 1 from public.feed_pins fp where fp.post_id = p.id and fp.owner_id is null),
    p.created_at
  from public.feed_posts p
  left join public.profiles pr on pr.id = p.author_id
  where p_before is null or p.created_at < p_before
  order by p.created_at desc
  limit lines;
end $$;
revoke all on function public.admin_recent_feed_posts(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.admin_recent_feed_posts(timestamptz, integer) to authenticated;

-- Extend admin_remove_content to also support 'feed_post' directly from /admin/moderation.
create or replace function public.admin_remove_content(p_kind text, p_id uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_app_admin(); owner uuid; settled integer;
begin
  if p_kind = 'message' then
    if not exists(select 1 from public.messages m join public.conversations c on c.id = m.conversation_id
                  where m.id = p_id and c.kind = 'public') then raise exception 'content not found'; end if;
  elsif p_kind = 'wish' then
    if not exists(select 1 from public.bodhi_wishes w where w.id = p_id and w.visibility in ('public', 'anonymous')) then
      raise exception 'content not found';
    end if;
  elsif p_kind = 'feed_post' then
    if not exists(select 1 from public.feed_posts p where p.id = p_id) then raise exception 'content not found'; end if;
  else
    raise exception 'invalid content';
  end if;
  owner := private.admin_remove_target(p_kind, p_id);
  settled := private.settle_reports(p_kind, p_id, 'removed', me);
  perform private.log_admin(me, 'content.remove', p_kind, p_id::text,
    jsonb_build_object('owner', owner, 'reports', settled, 'reason', nullif(left(trim(coalesce(p_reason, '')), 200), '')));
end $$;
revoke all on function public.admin_remove_content(text, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_remove_content(text, uuid, text) to authenticated;

-- Pin or unpin a feed_post (globally) or a Public Channel message from /admin.
create function public.admin_pin_content(p_kind text, p_id uuid, p_pinned boolean default true, p_reason text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_app_admin();
  v_pinned boolean := coalesce(p_pinned, true);
  v_reason text := left(trim(coalesce(p_reason, '')), 200);
  v_conv uuid;
  v_author uuid;
begin
  if p_kind = 'feed_post' then
    select p.author_id into v_author from public.feed_posts p where p.id = p_id;
    if v_author is null then raise exception 'content not found'; end if;
    if v_pinned then
      if not exists(select 1 from public.feed_pins fp where fp.post_id = p_id and fp.owner_id is null) then
        if (select count(*) from public.feed_pins fp where fp.owner_id is null) >= 3 then
          raise exception 'too many feed pins';
        end if;
        insert into public.feed_pins(post_id, owner_id, pinned_by) values (p_id, null, me);
      end if;
    else
      delete from public.feed_pins fp where fp.post_id = p_id and fp.owner_id is null;
    end if;
    perform private.emit(v_author, 'feed');
    perform private.emit(me, 'feed');
  elsif p_kind = 'channel_message' then
    select c.id into v_conv from public.conversations c where c.kind = 'public';
    if v_conv is null or not exists(select 1 from public.messages m where m.id = p_id and m.conversation_id = v_conv and m.deleted_at is null) then
      raise exception 'content not found';
    end if;
    if v_pinned then
      if not exists(select 1 from public.message_pins mp where mp.conversation_id = v_conv and mp.message_id = p_id) then
        if (select count(*) from public.message_pins mp where mp.conversation_id = v_conv) >= 10 then
          raise exception 'too many pins';
        end if;
        insert into public.message_pins(conversation_id, message_id, pinned_by) values (v_conv, p_id, me)
        on conflict (conversation_id, message_id) do nothing;
      end if;
    else
      delete from public.message_pins mp where mp.conversation_id = v_conv and mp.message_id = p_id;
    end if;
    perform private.emit_conversation(v_conv);
  else
    raise exception 'invalid pin kind';
  end if;

  perform private.log_admin(me, case when v_pinned then 'pin.set' else 'pin.remove' end, p_kind, p_id::text,
    jsonb_build_object('reason', nullif(v_reason, '')));
  perform private.app_admin_account_event(me, coalesce(v_author, me), case when v_pinned then 'pin.set' else 'pin.remove' end,
    coalesce(nullif(v_reason, ''), 'admin moderation'), jsonb_build_object('kind', p_kind, 'target_id', p_id));
end $$;
revoke all on function public.admin_pin_content(text, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.admin_pin_content(text, uuid, boolean, text) to authenticated;

-- Official admin post into Public Channel (with optional immediate pin) directly from /admin/moderation.
create function public.admin_post_public_message(p_body text, p_pin boolean default false, p_reason text default '') returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_app_admin();
  v_body text := trim(coalesce(p_body, ''));
  v_reason text := left(trim(coalesce(p_reason, '')), 200);
  v_conv uuid;
  v_msg uuid := gen_random_uuid();
begin
  if char_length(v_body) < 2 or char_length(v_body) > 2000 then raise exception 'invalid message'; end if;
  select c.id into v_conv from public.conversations c where c.kind = 'public';
  if v_conv is null then raise exception 'public channel not found'; end if;
  perform private.write_message(v_msg, v_conv, v_body, null, null, null, null, null);
  if coalesce(p_pin, false) then
    if (select count(*) from public.message_pins mp where mp.conversation_id = v_conv) < 10 then
      insert into public.message_pins(conversation_id, message_id, pinned_by) values (v_conv, v_msg, me)
      on conflict (conversation_id, message_id) do nothing;
      perform private.emit_conversation(v_conv);
    end if;
  end if;
  perform private.log_admin(me, 'channel.announce', 'message', v_msg::text,
    jsonb_build_object('pinned', coalesce(p_pin, false), 'excerpt', left(v_body, 140), 'reason', nullif(v_reason, '')));
  return v_msg;
end $$;
revoke all on function public.admin_post_public_message(text, boolean, text) from public, anon, authenticated;
grant execute on function public.admin_post_public_message(text, boolean, text) to authenticated;

-- 4. ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- Extend admin_health() with admin count and live runtime posture snapshot.
create or replace function public.admin_health() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  cfg public.app_runtime_config%rowtype;
begin
  if me is null or not private.is_app_admin(me) then raise exception 'not allowed'; end if;
  select * into cfg from public.app_runtime_config c where c.singleton;
  return jsonb_build_object(
    'users', (select count(*) from public.profiles p where private.counted_user(p.id)),
    'new_7d', (select count(*) from public.profiles p where p.created_at > now() - interval '7 days' and private.counted_user(p.id)),
    'dau', (select count(distinct d.user_id) from public.active_days d where d.day = today),
    'wau', (select count(distinct d.user_id) from public.active_days d where d.day > today - 7),
    'mau', (select count(distinct d.user_id) from public.active_days d where d.day > today - 30),
    'daily', (select coalesce(jsonb_agg(jsonb_build_object('day', g.day, 'active', (select count(*) from public.active_days d where d.day = g.day)) order by g.day), '[]')
      from (select x::date as day from generate_series(today - 13, today, interval '1 day') x) as g),
    'push_users', (select count(distinct s.user_id) from public.push_subscriptions s),
    'push_services', (select coalesce(jsonb_object_agg(x.service, x.n), '{}') from (
      select private.push_service(s.endpoint) as service, count(*) as n from public.push_subscriptions s group by 1) x),
    'with_username', (select count(*) from public.profiles p where p.username is not null and private.counted_user(p.id)),
    'with_avatar', (select count(*) from public.profiles p where p.avatar_url is not null and private.counted_user(p.id)),
    'with_name', (select count(*) from public.profiles p where p.display_name <> '' and private.counted_user(p.id)),
    'open_reports', (select count(distinct (r.target_kind, r.target_id)) from public.content_reports r where r.status = 'open'),
    'unread_feedback', (select count(*) from public.admin_feedback f where f.read_at is null),
    'errors_24h', (select coalesce(sum(e.count), 0) from private.client_errors e where e.last_seen > now() - interval '1 day' and e.resolved_at is null),
    'error_kinds_24h', (select count(*) from private.client_errors e where e.last_seen > now() - interval '1 day' and e.resolved_at is null),
    'database_bytes', pg_database_size(current_database()),
    'media_files', (select count(*) from public.media_objects),
    'media_today', (select count(*) from public.media_objects m where m.created_at > now() - interval '1 day'),
    'admins_count', (select count(distinct g.user_id) from public.feature_grants g where g.feature = 'app_admin' and g.revoked_at is null),
    'crypto_admins_count', (select count(distinct r.user_id) from public.admin_roles r where r.role = 'crypto_admin' and r.revoked_at is null),
    'runtime', jsonb_build_object(
      'banner_enabled', coalesce(cfg.banner_enabled, false),
      'banner_tone', coalesce(cfg.banner_tone, 'info'),
      'public_chat_mode', coalesce(cfg.public_chat_mode, 'open'),
      'public_chat_slow_seconds', coalesce(cfg.public_chat_slow_seconds, 0),
      'public_welcome_enabled', coalesce(cfg.public_welcome_enabled, true)
    )
  );
end $$;
revoke all on function public.admin_health() from public, anon, authenticated;
grant execute on function public.admin_health() to authenticated;
