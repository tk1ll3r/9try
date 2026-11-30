-- CryptoTrust: the admin manages every account from the console.
--
-- The admin role is the CryptoTrust role (crypto_admin): whoever holds it opens /crypto, and from there
-- reads and changes any account: profile, roles and features, friendships, posts, comments, 24-hour
-- photos, and whether the account may sign in.
--
-- Every change goes through one function, crypto_account_action, which
--   * checks the role, the operate scope and the live DPoP session (private.assert_crypto_admin),
--   * requires a written reason,
--   * writes the change, with its before and after, into the hash-chained security log first.
-- Opening one account's details is logged too: reading someone's data is an access worth recording.

-- 1. The record of an action on an account.
create or replace function private.crypto_account_event(
  p_actor uuid, p_session_id uuid, p_target uuid, p_action text, p_reason text, p_detail jsonb default '{}'::jsonb
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  select event_id into v_id from private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'account_' || p_action,
    'actor_id', p_actor,
    'session_id', p_session_id,
    'decision', 'info',
    'policy_version', 'crypto-accounts-v1',
    'metadata', jsonb_build_object('target_user', p_target, 'action', p_action, 'reason', p_reason) || coalesce(p_detail, '{}'::jsonb)
  ));
  return v_id;
end $$;

revoke all on function private.crypto_account_event(uuid, uuid, uuid, text, text, jsonb) from public, anon, authenticated;

-- 2. The list of accounts. `p_filter`: all, admins, suspended, new (joined in the last 7 days).
create or replace function public.crypto_accounts(
  p_session_id uuid, p_query text default '', p_filter text default 'all', p_limit integer default 50, p_offset integer default 0
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
  v_query text := nullif(trim(coalesce(p_query, '')), '');
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if p_filter not in ('all', 'admins', 'suspended', 'new') then
    raise exception 'unknown account filter' using errcode = '22023';
  end if;
  return (
    with matched as (
      select p.id, p.username, p.display_name, p.created_at, u.email, u.last_sign_in_at, u.banned_until
      from public.profiles p
      left join auth.users u on u.id = p.id
      where (v_query is null
          or p.username ilike '%' || v_query || '%'
          or p.display_name ilike '%' || v_query || '%'
          or u.email ilike '%' || v_query || '%'
          or p.id::text = v_query)
        and (p_filter = 'all'
          or (p_filter = 'admins' and exists (select 1 from public.admin_roles r where r.user_id = p.id and r.revoked_at is null))
          or (p_filter = 'suspended' and u.banned_until > now())
          or (p_filter = 'new' and p.created_at > now() - interval '7 days'))
    )
    select jsonb_build_object(
      'generated_at', now(),
      'total', (select count(*) from matched),
      'totals', jsonb_build_object(
        'accounts', (select count(*) from public.profiles),
        'admins', (select count(distinct r.user_id) from public.admin_roles r where r.revoked_at is null),
        'suspended', (select count(*) from auth.users u where u.banned_until > now()),
        'new', (select count(*) from public.profiles p where p.created_at > now() - interval '7 days')
      ),
      'items', coalesce((
        select jsonb_agg(row_data order by created_at desc)
        from (
          select m.created_at, jsonb_build_object(
            'id', m.id,
            'username', m.username,
            'display_name', m.display_name,
            'email', m.email,
            'created_at', m.created_at,
            'last_sign_in_at', m.last_sign_in_at,
            'suspended_until', case when m.banned_until > now() then m.banned_until end,
            'roles', coalesce((select jsonb_agg(r.role order by r.role) from public.admin_roles r where r.user_id = m.id and r.revoked_at is null), '[]'::jsonb),
            'features', coalesce((select jsonb_agg(g.feature order by g.feature) from public.feature_grants g where g.user_id = m.id and g.revoked_at is null), '[]'::jsonb),
            'friends', (select count(*) from public.friendships f where f.status = 'accepted' and m.id in (f.requester_id, f.addressee_id)),
            'posts', (select count(*) from public.feed_posts fp where fp.author_id = m.id)
          ) as row_data
          from matched m
          order by m.created_at desc
          limit v_limit offset v_offset
        ) page
      ), '[]'::jsonb)
    )
  );
end $$;

revoke all on function public.crypto_accounts(uuid, text, text, integer, integer) from public, anon;
grant execute on function public.crypto_accounts(uuid, text, text, integer, integer) to authenticated;

-- 3. One account, whole. Opening it is recorded.
create or replace function public.crypto_account(p_session_id uuid, p_user_id uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
  v_profile public.profiles;
begin
  select * into v_profile from public.profiles where id = p_user_id;
  if not found then raise exception 'account not found' using errcode = 'P0002'; end if;
  perform private.crypto_account_event(me, p_session_id, p_user_id, 'viewed', null);

  return jsonb_build_object(
    'generated_at', now(),
    'profile', jsonb_build_object(
      'id', v_profile.id, 'username', v_profile.username, 'display_name', v_profile.display_name,
      'bio', v_profile.bio, 'avatar_url', v_profile.avatar_url, 'birthday', v_profile.birthday,
      'timezone', v_profile.timezone, 'created_at', v_profile.created_at, 'updated_at', v_profile.updated_at
    ),
    'auth', (
      select jsonb_build_object(
        'email', u.email,
        'created_at', u.created_at,
        'last_sign_in_at', u.last_sign_in_at,
        'suspended_until', case when u.banned_until > now() then u.banned_until end,
        'sessions', (select count(*) from auth.sessions s where s.user_id = u.id),
        'providers', coalesce(u.raw_app_meta_data->'providers', '[]'::jsonb)
      ) from auth.users u where u.id = p_user_id
    ),
    'roles', coalesce((
      select jsonb_agg(jsonb_build_object('role', r.role, 'scope', r.scope, 'granted_at', r.granted_at, 'revoked_at', r.revoked_at,
        'granted_by', (select g.username from public.profiles g where g.id = r.granted_by)) order by r.revoked_at nulls first, r.role)
      from public.admin_roles r where r.user_id = p_user_id
    ), '[]'::jsonb),
    'features', coalesce((
      select jsonb_agg(jsonb_build_object('feature', g.feature, 'granted_at', g.granted_at, 'revoked_at', g.revoked_at) order by g.revoked_at nulls first, g.feature)
      from public.feature_grants g where g.user_id = p_user_id
    ), '[]'::jsonb),
    'friends', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id, 'username', o.username, 'display_name', o.display_name,
        'status', f.status, 'direction', case when f.requester_id = p_user_id then 'sent' else 'received' end,
        'since', coalesce(f.responded_at, f.created_at),
        'relationship', (select fr.relationship from public.friend_relationships fr
                         where fr.user_a_id = least(p_user_id, o.id) and fr.user_b_id = greatest(p_user_id, o.id))
      ) order by f.status, coalesce(f.responded_at, f.created_at) desc)
      from public.friendships f
      join public.profiles o on o.id = case when f.requester_id = p_user_id then f.addressee_id else f.requester_id end
      where p_user_id in (f.requester_id, f.addressee_id)
    ), '[]'::jsonb),
    'blocks', coalesce((
      select jsonb_agg(jsonb_build_object('id', o.id, 'username', o.username, 'display_name', o.display_name,
        'direction', case when b.blocker_id = p_user_id then 'blocks' else 'blocked_by' end, 'created_at', b.created_at) order by b.created_at desc)
      from public.blocks b
      join public.profiles o on o.id = case when b.blocker_id = p_user_id then b.blocked_id else b.blocker_id end
      where p_user_id in (b.blocker_id, b.blocked_id)
    ), '[]'::jsonb),
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'role', m.role, 'joined_at', m.joined_at, 'archived', g.archived_at is not null) order by m.joined_at desc)
      from public.group_memberships m join public.groups g on g.id = m.group_id
      where m.user_id = p_user_id
    ), '[]'::jsonb),
    'posts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'body', p.body, 'has_photo', p.photo_path is not null,
        'music', p.music->>'title', 'created_at', p.created_at,
        'reactions', (select count(*) from public.feed_reactions r where r.post_id = p.id),
        'comments', (select count(*) from public.feed_comments c where c.post_id = p.id)
      ) order by p.created_at desc)
      from (select * from public.feed_posts where author_id = p_user_id order by created_at desc limit 50) p
    ), '[]'::jsonb),
    'comments', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'post_id', c.post_id, 'body', c.body, 'created_at', c.created_at,
        'post_author', (select a.username from public.feed_posts fp join public.profiles a on a.id = fp.author_id where fp.id = c.post_id)) order by c.created_at desc)
      from (select * from public.feed_comments where author_id = p_user_id order by created_at desc limit 50) c
    ), '[]'::jsonb),
    'moments', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'caption', m.caption, 'audience', m.audience, 'created_at', m.created_at,
        'expires_at', m.expires_at, 'live', m.expires_at > now()) order by m.created_at desc)
      from (select * from public.moments where owner_id = p_user_id order by created_at desc limit 30) m
    ), '[]'::jsonb),
    'counts', jsonb_build_object(
      'friends', (select count(*) from public.friendships f where f.status = 'accepted' and p_user_id in (f.requester_id, f.addressee_id)),
      'pending', (select count(*) from public.friendships f where f.status = 'pending' and p_user_id in (f.requester_id, f.addressee_id)),
      'posts', (select count(*) from public.feed_posts p where p.author_id = p_user_id),
      'comments', (select count(*) from public.feed_comments c where c.author_id = p_user_id),
      'moments', (select count(*) from public.moments m where m.owner_id = p_user_id),
      'groups', (select count(*) from public.group_memberships m where m.user_id = p_user_id),
      'messages', (select count(*) from public.messages m where m.sender_id = p_user_id)
    ),
    'admin_actions', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'event_time', e.event_time, 'action', e.metadata->>'action',
        'reason', e.metadata->>'reason', 'actor', (select a.username from public.profiles a where a.id = e.actor_id),
        'detail', e.metadata - 'target_user' - 'action' - 'reason') order by e.id desc)
      from (select * from public.crypto_security_events
            where event_type like 'account\_%' and metadata->>'target_user' = p_user_id::text and event_type <> 'account_viewed'
            order by id desc limit 50) e
    ), '[]'::jsonb)
  );
end $$;

revoke all on function public.crypto_account(uuid, uuid) from public, anon;
grant execute on function public.crypto_account(uuid, uuid) to authenticated;

-- 4. Every change to an account. `p_args` holds the action's own fields; the answer says what changed.
--
--   profile.update     { display_name?, username?, bio? }
--   profile.clear_avatar
--   role.grant / role.revoke         { role: crypto_admin | security_auditor }
--   feature.grant / feature.revoke   { feature }
--   friend.add / friend.remove       { other_id }
--   relationship.remove              { other_id }   the label two friends gave each other
--   block.remove                     { other_id }   either direction
--   post.delete      { post_id }     comment.delete { comment_id }     moment.delete { moment_id }
--   account.suspend  { hours: 1 … 8760, or 0 for until lifted }
--   account.unsuspend
--   account.sign_out                 ends every sign-in session of the account
create or replace function public.crypto_account_action(
  p_session_id uuid, p_user_id uuid, p_action text, p_args jsonb, p_reason text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  v_reason text := trim(coalesce(p_reason, ''));
  v_args jsonb := coalesce(p_args, '{}'::jsonb);
  v_before jsonb;
  v_after jsonb;
  v_other uuid;
  v_id uuid;
  v_text text;
  v_rows integer;
  v_hours integer;
  v_recipient uuid;
  v_shown uuid[];
begin
  if length(v_reason) < 3 or length(v_reason) > 300 then
    raise exception 'a reason of 3 to 300 characters is required' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'account not found' using errcode = 'P0002';
  end if;
  if v_args ? 'other_id' then
    v_other := (v_args->>'other_id')::uuid;
    if v_other = p_user_id then raise exception 'choose another account' using errcode = '22023'; end if;
    if not exists (select 1 from public.profiles where id = v_other) then raise exception 'other account not found' using errcode = 'P0002'; end if;
  end if;

  case p_action
  when 'profile.update' then
    select jsonb_build_object('display_name', display_name, 'username', username, 'bio', bio) into v_before from public.profiles where id = p_user_id;
    begin
      update public.profiles set
        display_name = case when v_args ? 'display_name' then trim(v_args->>'display_name') else display_name end,
        username = case when v_args ? 'username' then nullif(lower(trim(v_args->>'username')), '') else username end,
        bio = case when v_args ? 'bio' then nullif(trim(v_args->>'bio'), '') else bio end,
        updated_at = now()
      where id = p_user_id;
    exception
      when unique_violation then raise exception 'username already taken' using errcode = '23505';
      when check_violation then raise exception 'the profile values are not allowed (length or format)' using errcode = '23514';
    end;
    select jsonb_build_object('display_name', display_name, 'username', username, 'bio', bio) into v_after from public.profiles where id = p_user_id;
    perform private.emit(p_user_id, 'profile');

  when 'profile.clear_avatar' then
    update public.profiles set avatar_url = null, updated_at = now() where id = p_user_id and avatar_url is not null;
    get diagnostics v_rows = row_count;
    v_after := jsonb_build_object('cleared', v_rows > 0);
    perform private.emit(p_user_id, 'profile');

  when 'role.grant', 'role.revoke' then
    v_text := v_args->>'role';
    if v_text not in ('crypto_admin', 'security_auditor') then raise exception 'unknown role' using errcode = '22023'; end if;
    if p_action = 'role.grant' then
      insert into public.admin_roles(user_id, role, scope, granted_by) values (p_user_id, v_text, '*', me)
      on conflict (user_id, role, scope) do update set revoked_at = null, granted_at = now(), granted_by = me;
    else
      if p_user_id = me and v_text = 'crypto_admin' then
        raise exception 'an admin cannot remove their own admin role' using errcode = '42501';
      end if;
      if v_text = 'crypto_admin' and (select count(distinct r.user_id) from public.admin_roles r
          where r.role = 'crypto_admin' and r.revoked_at is null and r.user_id <> p_user_id) = 0 then
        raise exception 'the last admin cannot be removed' using errcode = '42501';
      end if;
      update public.admin_roles set revoked_at = now() where user_id = p_user_id and role = v_text and revoked_at is null;
      -- A removed admin's console stops at its next request.
      if v_text = 'crypto_admin' then
        update public.crypto_admin_sessions set revoked_at = now() where user_id = p_user_id and revoked_at is null;
      end if;
    end if;
    v_after := jsonb_build_object('role', v_text, 'active', p_action = 'role.grant');

  when 'feature.grant', 'feature.revoke' then
    v_text := v_args->>'feature';
    if v_text is null or v_text !~ '^[a-z][a-z_]{1,39}$' or v_text = 'crypto_admin' then
      raise exception 'unknown feature' using errcode = '22023';
    end if;
    if p_action = 'feature.grant' then perform private.grant_feature(p_user_id, v_text);
    else perform private.revoke_feature(p_user_id, v_text); end if;
    v_after := jsonb_build_object('feature', v_text, 'active', p_action = 'feature.grant');

  when 'friend.add' then
    if v_other is null then raise exception 'other_id is required' using errcode = '22023'; end if;
    if exists (select 1 from public.blocks b where (b.blocker_id = p_user_id and b.blocked_id = v_other) or (b.blocker_id = v_other and b.blocked_id = p_user_id)) then
      raise exception 'one of the two accounts blocks the other; remove the block first' using errcode = '42501';
    end if;
    select jsonb_agg(jsonb_build_object('requester', f.requester_id, 'status', f.status)) into v_before
      from public.friendships f where (f.requester_id, f.addressee_id) in ((p_user_id, v_other), (v_other, p_user_id));
    delete from public.friendships f where f.requester_id = v_other and f.addressee_id = p_user_id;
    insert into public.friendships(requester_id, addressee_id, status, responded_at) values (p_user_id, v_other, 'accepted', now())
    on conflict (requester_id, addressee_id) do update set status = 'accepted', responded_at = now();
    v_after := jsonb_build_object('other_id', v_other, 'status', 'accepted');
    perform private.emit(p_user_id, 'friends');
    perform private.emit(v_other, 'friends');

  when 'friend.remove' then
    if v_other is null then raise exception 'other_id is required' using errcode = '22023'; end if;
    select jsonb_agg(jsonb_build_object('requester', f.requester_id, 'status', f.status)) into v_before
      from public.friendships f where (f.requester_id, f.addressee_id) in ((p_user_id, v_other), (v_other, p_user_id));
    delete from public.friendships f where (f.requester_id, f.addressee_id) in ((p_user_id, v_other), (v_other, p_user_id));
    get diagnostics v_rows = row_count;
    delete from public.friend_relationships fr where fr.user_a_id = least(p_user_id, v_other) and fr.user_b_id = greatest(p_user_id, v_other);
    perform private.revoke_relationship_grants(p_user_id, v_other);
    v_after := jsonb_build_object('other_id', v_other, 'removed', v_rows);
    perform private.emit(p_user_id, 'friends');
    perform private.emit(v_other, 'friends');

  when 'relationship.remove' then
    if v_other is null then raise exception 'other_id is required' using errcode = '22023'; end if;
    select to_jsonb(fr.relationship) into v_before from public.friend_relationships fr
      where fr.user_a_id = least(p_user_id, v_other) and fr.user_b_id = greatest(p_user_id, v_other);
    delete from public.friend_relationships fr where fr.user_a_id = least(p_user_id, v_other) and fr.user_b_id = greatest(p_user_id, v_other);
    get diagnostics v_rows = row_count;
    v_after := jsonb_build_object('other_id', v_other, 'removed', v_rows);
    perform private.emit(p_user_id, 'friends');
    perform private.emit(v_other, 'friends');

  when 'block.remove' then
    if v_other is null then raise exception 'other_id is required' using errcode = '22023'; end if;
    delete from public.blocks b where (b.blocker_id = p_user_id and b.blocked_id = v_other) or (b.blocker_id = v_other and b.blocked_id = p_user_id);
    get diagnostics v_rows = row_count;
    v_after := jsonb_build_object('other_id', v_other, 'removed', v_rows);
    perform private.emit(p_user_id, 'friends');
    perform private.emit(v_other, 'friends');

  when 'post.delete' then
    v_id := (v_args->>'post_id')::uuid;
    select jsonb_build_object('body', left(p.body, 200), 'has_photo', p.photo_path is not null, 'created_at', p.created_at) into v_before
      from public.feed_posts p where p.id = v_id and p.author_id = p_user_id;
    if v_before is null then raise exception 'post not found' using errcode = 'P0002'; end if;
    -- Readers are told before the post goes, while it still says who could see it.
    v_shown := array(select private.feed_authors(p_user_id));
    delete from public.feed_posts p where p.id = v_id;
    update public.reminders r set status = 'canceled'
      where r.status = 'pending' and r.category like 'feed%' and r.payload->>'action_path' = '/feed/' || v_id::text;
    delete from public.notifications n where n.category like 'feed%' and n.action_path = '/feed/' || v_id::text;
    foreach v_recipient in array v_shown loop perform private.emit(v_recipient, 'feed'); end loop;
    perform private.emit(p_user_id, 'feed');
    v_after := jsonb_build_object('post_id', v_id, 'deleted', true);

  when 'comment.delete' then
    v_id := (v_args->>'comment_id')::uuid;
    select jsonb_build_object('body', left(c.body, 200), 'post_id', c.post_id) into v_before
      from public.feed_comments c where c.id = v_id and c.author_id = p_user_id;
    if v_before is null then raise exception 'comment not found' using errcode = 'P0002'; end if;
    delete from public.feed_comments c where c.id = v_id;
    perform private.emit(p_user_id, 'feed');
    perform private.emit((select p.author_id from public.feed_posts p where p.id = (v_before->>'post_id')::uuid), 'feed');
    v_after := jsonb_build_object('comment_id', v_id, 'deleted', true);

  when 'moment.delete' then
    v_id := (v_args->>'moment_id')::uuid;
    select jsonb_build_object('caption', m.caption, 'created_at', m.created_at) into v_before
      from public.moments m where m.id = v_id and m.owner_id = p_user_id;
    if v_before is null then raise exception 'photo not found' using errcode = 'P0002'; end if;
    v_shown := array(select private.moment_audience(v_id));
    delete from public.moments m where m.id = v_id;
    perform private.forget_moment_notes();
    foreach v_recipient in array v_shown loop
      perform private.emit(v_recipient, 'moments');
      perform private.emit(v_recipient, 'notifications');
    end loop;
    perform private.emit(p_user_id, 'moments');
    v_after := jsonb_build_object('moment_id', v_id, 'deleted', true);

  when 'account.suspend' then
    if p_user_id = me then raise exception 'an admin cannot suspend their own account' using errcode = '42501'; end if;
    if exists (select 1 from public.admin_roles r where r.user_id = p_user_id and r.role = 'crypto_admin' and r.revoked_at is null) then
      raise exception 'remove the admin role before suspending this account' using errcode = '42501';
    end if;
    v_hours := coalesce((v_args->>'hours')::integer, -1);
    if v_hours < 0 or v_hours > 8760 then raise exception 'hours must be 0 to 8760' using errcode = '22023'; end if;
    select to_jsonb(u.banned_until) into v_before from auth.users u where u.id = p_user_id;
    -- Sign-in and token refresh stop at once; an access token already issued lives until it expires.
    update auth.users set banned_until = case when v_hours = 0 then now() + interval '100 years' else now() + make_interval(hours => v_hours) end
      where id = p_user_id;
    delete from auth.sessions s where s.user_id = p_user_id;
    get diagnostics v_rows = row_count;
    select jsonb_build_object('suspended_until', u.banned_until, 'sessions_ended', v_rows) into v_after from auth.users u where u.id = p_user_id;

  when 'account.unsuspend' then
    select to_jsonb(u.banned_until) into v_before from auth.users u where u.id = p_user_id;
    update auth.users set banned_until = null where id = p_user_id;
    v_after := jsonb_build_object('suspended_until', null);

  when 'account.sign_out' then
    delete from auth.sessions s where s.user_id = p_user_id;
    get diagnostics v_rows = row_count;
    update public.crypto_admin_sessions set revoked_at = now() where user_id = p_user_id and revoked_at is null and p_user_id <> me;
    v_after := jsonb_build_object('sessions_ended', v_rows);

  else
    raise exception 'unknown account action' using errcode = '22023';
  end case;

  return jsonb_build_object(
    'ok', true,
    'action', p_action,
    'event_id', private.crypto_account_event(me, p_session_id, p_user_id, p_action, v_reason,
      jsonb_build_object('before', v_before, 'after', v_after) || case when v_other is null then '{}'::jsonb else jsonb_build_object('other_user', v_other) end),
    'before', v_before,
    'after', v_after
  );
end $$;

revoke all on function public.crypto_account_action(uuid, uuid, text, jsonb, text) from public, anon;
grant execute on function public.crypto_account_action(uuid, uuid, text, jsonb, text) to authenticated;

insert into public.crypto_requirements (id, title, threat, security_requirement, control, test_method)
values ('T9-SR-13', 'Accountable account administration', 'T11 Cloud-account abuse: an admin, or whoever holds an admin token, changes accounts unseen.',
  'Every change to another account needs the admin role, a live bound session, a written reason, and leaves its before and after in the chained log; an admin cannot lock every admin out.',
  'crypto_account_action behind the gateway (DPoP, quota, policy) with assert_crypto_admin(operate); last-admin and self-lockout guards.',
  'Change, then read back each kind of field; try the action as a normal account, without a reason, and against the last admin.')
on conflict (id) do nothing;
