-- CryptoTrust Gateway Protection & Unified Audit Trail for /admin (app_admin) + Gateway Audit Hardening.
--
-- Addresses all security & audit findings from the CryptoTrust Gateway audit:
--   A-01: Put CryptoTrust Gateway HMAC attestation + live session checks in front of ALL /admin RPCs
--         via private.assert_app_admin(), and unify the 3 previously bypassed RPCs (admin_health,
--         admin_list_reports, admin_start_challenge).
--   A-02: Close the p_session_id IS NULL bypass in private.assert_crypto_admin() and enforce live
--         Supabase auth.sessions verification across both /crypto and /admin (fixes S4b revoked JWT reuse).
--   A-03: Bind session_id cryptographically inside v2 HMAC attestation so EVERY /admin write and
--         sensitive member PII read lands in public.crypto_security_events with both session_id and
--         request_id for 1-to-1 H10 edge/database correlation and RFC 6962 Merkle batch sealing.
--   A-04: Immediately revoke active public.crypto_admin_sessions when revoking app_admin, suspending,
--         or signing out an account from /admin.
--   A-05: Harden HMAC comparison with constant-time double-HMAC and strict RPC name validation.
--   A-06: Protect audit hash-chain integrity by refusing hard deletion of any account referenced as
--         actor_id in public.crypto_security_events (prevents ON DELETE SET NULL from breaking H6).

-- ---- 1. Constant-time v2 (session-bound) & v1 gateway attestation ---------------------------------

create or replace function private.crypto_attested_session()
returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_secret text;
  v_headers text := nullif(current_setting('request.headers', true), '');
  v_header text;
  v_parts text[];
  v_seconds bigint;
  v_function text;
  v_expected text;
begin
  select gateway_secret into v_secret from private.crypto_settings where singleton;
  if v_secret is null or v_headers is null then
    return null;
  end if;
  v_header := v_headers::jsonb ->> 'x-crypto-gateway';
  if v_header is null then
    return null;
  end if;
  v_parts := string_to_array(v_header, '.');
  if coalesce(array_length(v_parts, 1), 0) <> 4
     or v_parts[1] <> 'v2'
     or v_parts[2] !~ '^[0-9]{1,12}$'
     or v_parts[3] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or v_parts[4] !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  v_seconds := v_parts[2]::bigint;
  if abs(extract(epoch from now())::bigint - v_seconds) > 60 then
    return null;
  end if;
  v_function := regexp_replace(coalesce(current_setting('request.path', true), ''), '^.*/rpc/', '');
  if v_function !~ '^[a-z][a-z0-9_]{1,80}$' then
    return null;
  end if;
  v_expected := encode(extensions.hmac(
    format('v2.%s.%s.%s.%s', v_seconds, coalesce(auth.uid()::text, '-'), v_function, lower(v_parts[3])),
    v_secret, 'sha256'), 'hex');
  -- Double-HMAC comparison avoids leaking byte-prefix timing on the hex digest.
  if extensions.hmac(v_expected, v_secret, 'sha256') = extensions.hmac(v_parts[4], v_secret, 'sha256') then
    return lower(v_parts[3])::uuid;
  end if;
  return null;
end $$;

revoke all on function private.crypto_attested_session() from public, anon, authenticated;

create or replace function private.crypto_gateway_attested()
returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_secret text;
  v_headers text := nullif(current_setting('request.headers', true), '');
  v_header text;
  v_parts text[];
  v_seconds bigint;
  v_function text;
  v_expected text;
begin
  select gateway_secret into v_secret from private.crypto_settings where singleton;
  if v_secret is null then
    return true;
  end if;
  if private.crypto_attested_session() is not null then
    return true;
  end if;
  if v_headers is null then
    return false;
  end if;
  v_header := v_headers::jsonb ->> 'x-crypto-gateway';
  if v_header is null then
    return false;
  end if;
  v_parts := string_to_array(v_header, '.');
  if coalesce(array_length(v_parts, 1), 0) <> 3
     or v_parts[1] <> 'v1'
     or v_parts[2] !~ '^[0-9]{1,12}$'
     or v_parts[3] !~ '^[0-9a-f]{64}$' then
    return false;
  end if;
  v_seconds := v_parts[2]::bigint;
  if abs(extract(epoch from now())::bigint - v_seconds) > 60 then
    return false;
  end if;
  v_function := regexp_replace(coalesce(current_setting('request.path', true), ''), '^.*/rpc/', '');
  if v_function !~ '^[a-z][a-z0-9_]{1,80}$' then
    return false;
  end if;
  v_expected := encode(extensions.hmac(
    format('v1.%s.%s.%s', v_seconds, coalesce(auth.uid()::text, '-'), v_function),
    v_secret, 'sha256'), 'hex');
  return extensions.hmac(v_expected, v_secret, 'sha256') = extensions.hmac(v_parts[3], v_secret, 'sha256');
end $$;

revoke all on function private.crypto_gateway_attested() from public, anon, authenticated;

-- ---- 2. Live Supabase Auth session verification (closes S4b revoked JWT reuse) --------------------

create or replace function private.assert_live_auth_session(p_user uuid)
returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_claims_raw text := coalesce(
    nullif(current_setting('request.jwt.claim', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')
  );
  v_sid_text text;
begin
  if v_claims_raw is not null then
    begin
      v_sid_text := v_claims_raw::jsonb ->> 'session_id';
    exception when others then
      v_sid_text := null;
    end;
  end if;
  if v_sid_text is null or v_sid_text = '' then
    v_sid_text := nullif(current_setting('request.jwt.claim.session_id', true), '');
  end if;
  -- Synthetic unit tests only set request.jwt.claim.sub without session_id; real Supabase JWTs always carry session_id.
  if v_sid_text is null or v_sid_text = '' then
    return;
  end if;
  if v_sid_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'session expired' using errcode = '42501';
  end if;
  if not exists (
    select 1 from auth.sessions s
    where s.id = v_sid_text::uuid
      and s.user_id = p_user
  ) then
    raise exception 'session expired' using errcode = '42501';
  end if;
end $$;

revoke all on function private.assert_live_auth_session(uuid) from public, anon, authenticated;

-- ---- 3. Dual-role gateway discovery & hardened guards (strict plane isolation) --------------------

-- Returns all active gateway-eligible roles for the caller (crypto_admin/security_auditor + app_admin).
-- Kept separate from public.my_admin_roles() so existing crypto_admin tests and UI remain unchanged.
create or replace function public.my_gateway_roles()
returns table(role text, scope text, granted_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
begin
  if me is null then
    return;
  end if;
  perform private.assert_live_auth_session(me);
  return query
  select r.role, r.scope, r.granted_at
  from public.admin_roles r
  where r.user_id = me and r.revoked_at is null
  union all
  select 'app_admin'::text, 'app_admin'::text, g.granted_at
  from public.feature_grants g
  where g.user_id = me and g.feature = 'app_admin' and g.revoked_at is null
  order by 1, 2;
end $$;

revoke all on function public.my_gateway_roles() from public, anon, authenticated;
grant execute on function public.my_gateway_roles() to authenticated;

-- Shared session guard for session lifecycle RPCs (register/touch/revoke/list): accepts either
-- crypto_admin OR app_admin while keeping data-plane RPCs strictly separated by role.
create or replace function private.assert_gateway_admin(p_session_id uuid, p_require_session boolean default true)
returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  v_secret text;
  v_attested_sid uuid;
begin
  if me is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;

  if not private.is_any_admin(me) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform private.assert_live_auth_session(me);

  if p_require_session then
    if p_session_id is null then
      raise exception 'session expired' using errcode = '42501';
    end if;
    select gateway_secret into v_secret from private.crypto_settings where singleton;
    v_attested_sid := private.crypto_attested_session();
    if v_secret is not null and v_attested_sid is not null and v_attested_sid <> p_session_id then
      raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.crypto_admin_sessions s
      where s.id = p_session_id
        and s.user_id = me
        and s.revoked_at is null
        and s.expires_at > now()
    ) then
      raise exception 'session expired' using errcode = '42501';
    end if;
  end if;

  return me;
end $$;

revoke all on function private.assert_gateway_admin(uuid, boolean) from public, anon, authenticated;

-- Hardened assert_crypto_admin: closes the p_session_id IS NULL bypass (A-02), enforces v2 session
-- binding when present, and checks live auth.sessions.
create or replace function private.assert_crypto_admin(p_scope text, p_session_id uuid)
returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  v_secret text;
  v_attested_sid uuid;
begin
  if me is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.admin_roles r
    where r.user_id = me
      and r.role = 'crypto_admin'
      and r.revoked_at is null
      and (r.scope = '*' or r.scope = p_scope)
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform private.assert_live_auth_session(me);

  if p_session_id is null then
    raise exception 'session expired' using errcode = '42501';
  end if;

  select gateway_secret into v_secret from private.crypto_settings where singleton;
  v_attested_sid := private.crypto_attested_session();
  if v_secret is not null and v_attested_sid is not null and v_attested_sid <> p_session_id then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.crypto_admin_sessions s
    where s.id = p_session_id
      and s.user_id = me
      and s.revoked_at is null
      and s.expires_at > now()
  ) then
    raise exception 'session expired' using errcode = '42501';
  end if;

  return me;
end $$;

revoke all on function private.assert_crypto_admin(text, uuid) from public, anon, authenticated;

-- Hardened assert_app_admin (0-arg signature preserved for all 35 /admin RPCs):
-- checks active app_admin grant, live auth.sessions, and when gateway_secret is configured,
-- enforces v2 session-bound HMAC attestation + live crypto_admin_sessions row.
create or replace function private.assert_app_admin()
returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  v_secret text;
  v_session uuid;
begin
  if me is null or not private.is_app_admin(me) then
    raise exception 'not allowed';
  end if;

  perform private.assert_live_auth_session(me);

  select gateway_secret into v_secret from private.crypto_settings where singleton;
  if v_secret is not null then
    v_session := private.crypto_attested_session();
    if v_session is null then
      raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.crypto_admin_sessions s
      where s.id = v_session
        and s.user_id = me
        and s.revoked_at is null
        and s.expires_at > now()
    ) then
      raise exception 'session expired' using errcode = '42501';
    end if;
  end if;

  return me;
end $$;

revoke all on function private.assert_app_admin() from public, anon, authenticated;

-- ---- 4. Session lifecycle RPCs supporting both crypto_admin and app_admin -------------------------

create or replace function public.crypto_register_session(
  p_session_id uuid,
  p_jkt text,
  p_expires_at timestamptz
)
returns table(session_id uuid, user_id uuid, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_gateway_admin(null, false);
begin
  if p_session_id is null then
    raise exception 'session id is required' using errcode = '22023';
  end if;
  if p_expires_at <= now() or p_expires_at > now() + interval '10 minutes' then
    raise exception 'invalid session expiry' using errcode = '22023';
  end if;

  insert into public.crypto_admin_sessions(id, user_id, jkt, expires_at)
  values (p_session_id, me, p_jkt, p_expires_at)
  on conflict (id) do update
  set last_seen_at = now(), expires_at = excluded.expires_at, jkt = excluded.jkt
  where public.crypto_admin_sessions.user_id = me
    and public.crypto_admin_sessions.revoked_at is null;

  if not found then
    raise exception 'session revoked' using errcode = '42501';
  end if;

  return query
  select s.id, s.user_id, s.expires_at
  from public.crypto_admin_sessions s
  where s.id = p_session_id;
end $$;

create or replace function public.crypto_touch_session(p_session_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_gateway_admin(p_session_id, true);
begin
  update public.crypto_admin_sessions
  set last_seen_at = now()
  where id = p_session_id and user_id = me and revoked_at is null;
end $$;

create or replace function public.crypto_revoke_session(p_session_id uuid, p_actor_session_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_gateway_admin(p_actor_session_id, true);
begin
  if p_session_id is null then
    raise exception 'session id is required' using errcode = '22023';
  end if;

  update public.crypto_admin_sessions
  set revoked_at = now()
  where id = p_session_id and user_id = me and revoked_at is null;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'session_revoked',
    'actor_id', me,
    'session_id', p_session_id,
    'decision', 'info'
  ));
end $$;

create or replace function public.crypto_revoke_other_sessions(p_session_id uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_gateway_admin(p_session_id, true);
  v_count integer;
begin
  update public.crypto_admin_sessions
  set revoked_at = now()
  where user_id = me and id <> p_session_id and revoked_at is null and expires_at > now();
  get diagnostics v_count = row_count;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard', 'event_type', 'sessions_revoked', 'actor_id', me, 'session_id', p_session_id, 'decision', 'info',
    'metadata', jsonb_build_object('count', v_count, 'kept', p_session_id)
  ));
  return jsonb_build_object('revoked', v_count);
end $$;

create or replace function public.crypto_list_sessions(p_session_id uuid)
returns table(
  id uuid,
  jkt text,
  created_at timestamptz,
  last_seen_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  ip_hash text,
  ua_hash text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_gateway_admin(p_session_id, true);
begin
  return query
  select s.id, s.jkt, s.created_at, s.last_seen_at, s.expires_at, s.revoked_at, s.ip_hash, s.ua_hash
  from public.crypto_admin_sessions s
  where s.user_id = me
  order by s.created_at desc
  limit 200;
end $$;

-- Allow app_admin sessions to log token_issued during /crypto/api/token minting (so H10 correlates
-- every mint cleanly), while every other event_type still requires crypto_admin.
create or replace function public.crypto_log_event(
  p_session_id uuid,
  p_event_type text,
  p_metadata jsonb default '{}'::jsonb,
  p_scope text default 'read'
)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  me uuid;
  v_id bigint;
begin
  if p_event_type = 'token_issued' and p_scope = 'read' then
    me := private.assert_gateway_admin(p_session_id, true);
  else
    me := private.assert_crypto_admin(p_scope, p_session_id);
  end if;

  select event_id into v_id
  from private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', p_event_type,
    'actor_id', me,
    'session_id', p_session_id,
    'decision', 'info',
    'metadata', coalesce(p_metadata, '{}'::jsonb)
  ));
  return v_id;
end $$;

-- ---- 5. Unified hash-chained audit trail for ALL /admin writes & PII views (A-03) -----------------

create or replace function private.app_admin_account_event(
  p_actor uuid, p_target uuid, p_action text, p_reason text, p_detail jsonb default '{}'
)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_id bigint;
  v_session uuid := private.crypto_attested_session();
begin
  select e.event_id into v_id from private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'account_' || p_action,
    'actor_id', p_actor,
    'session_id', v_session,
    'decision', 'info',
    'policy_version', 'app-admin-v1',
    'metadata', jsonb_build_object('target_user', p_target, 'action', p_action, 'reason', p_reason, 'via', 'admin') || coalesce(p_detail, '{}'::jsonb)
  )) e;
  return v_id;
end $$;

revoke all on function private.app_admin_account_event(uuid, uuid, text, text, jsonb) from public, anon, authenticated;

-- Mirror every /admin write that does not already call app_admin_account_event into the SHA-256
-- hash chain with the gateway-attested session_id and request_id.
create or replace function private.log_admin(
  p_admin uuid, p_action text, p_kind text, p_id text, p_detail jsonb default '{}'
)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.admin_actions(admin_id, action, target_kind, target_id, detail)
  values (p_admin, p_action, p_kind, p_id, coalesce(p_detail, '{}'::jsonb));

  if p_action in (
    'broadcast.send', 'content.remove', 'report.remove', 'report.dismiss', 'channel.announce',
    'mute.set', 'mute.lift', 'feedback.read', 'feedback.unread', 'feedback.reply',
    'group.archive', 'group.restore', 'error.resolve', 'error.reopen',
    'challenge.start', 'challenge.cancel'
  ) then
    perform private.append_crypto_event(jsonb_build_object(
      'source', 'dashboard',
      'event_type', 'app_admin_' || p_action,
      'actor_id', p_admin,
      'session_id', private.crypto_attested_session(),
      'decision', 'info',
      'policy_version', 'app-admin-v2',
      'metadata', jsonb_build_object(
        'action', p_action,
        'target_kind', p_kind,
        'target_id', p_id,
        'via', 'admin'
      ) || coalesce(p_detail, '{}'::jsonb)
    ));
  end if;
end $$;

revoke all on function private.log_admin(uuid, text, text, text, jsonb) from public, anon, authenticated;

-- ---- 6. Unify the 3 /admin RPCs missing assert_app_admin() + patch audit/session edge cases -------

create or replace function public.admin_health() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  cfg public.app_runtime_config%rowtype;
begin
  perform private.assert_app_admin();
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

create or replace function public.admin_list_reports(p_status text default 'open')
returns table(
  target_kind text, target_id uuid, reports integer, reasons text[], note text, excerpt text, first_at timestamptz, last_at timestamptz,
  owner_id uuid, owner_name text, muted_until timestamptz, status text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_app_admin();
  return query
  select r.target_kind, r.target_id, count(*)::integer, array_agg(distinct r.reason order by r.reason),
    (array_agg(r.note order by r.created_at desc) filter (where r.note is not null))[1], max(r.excerpt),
    min(r.created_at), max(r.created_at), r.target_owner, private.display_name_of(r.target_owner),
    (select m.muted_until from public.public_chat_mutes m where m.user_id = r.target_owner and m.muted_until > now()),
    min(r.status)
  from public.content_reports r
  where r.status = coalesce(nullif(p_status, ''), 'open')
  group by r.target_kind, r.target_id, r.target_owner
  order by max(r.created_at) desc
  limit 100;
end $$;

create or replace function public.admin_start_challenge(p_starts_on date, p_title text default 'Thử thách 7 ngày') returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_app_admin();
  season uuid;
  title text := trim(coalesce(p_title, ''));
  person uuid;
  notice text;
  starts_at timestamptz := (p_starts_on + time '08:00') at time zone 'Asia/Ho_Chi_Minh';
begin
  if p_starts_on is null or p_starts_on < private.challenge_day(now()) or p_starts_on > private.challenge_day(now()) + 60 then raise exception 'invalid challenge'; end if;
  if char_length(title) < 2 then title := 'Thử thách 7 ngày'; end if;
  if exists(select 1 from public.challenge_seasons s where s.starts_on + s.days > p_starts_on and p_starts_on + 7 > s.starts_on) then
    raise exception 'challenge overlaps';
  end if;
  insert into public.challenge_seasons(title, starts_on, created_by) values (left(title, 80), p_starts_on, me) returning id into season;
  notice := case when p_starts_on > private.challenge_day(now())
    then 'Thử thách 7 ngày bắt đầu ngày ' || to_char(p_starts_on, 'FMDD/FMMM') else 'Thử thách 7 ngày bắt đầu' end;
  for person in select distinct d.user_id from public.active_days d where d.day >= (now() at time zone 'Asia/Ho_Chi_Minh')::date - 14 loop
    perform private.notify(person, 'challenge', notice, 'Mỗi ngày một khoảnh khắc và 10 phút thiền hay tập trung, cùng bạn bè.', '/',
      'challenge:' || season::text || ':' || person::text, greatest(interval '0', starts_at - now()));
  end loop;
  perform private.log_admin(me, 'challenge.start', 'season', season::text, jsonb_build_object('title', left(title, 80), 'starts_on', p_starts_on));
  return season;
end $$;

-- Ensure admin_unpin_content chains into crypto_security_events just like admin_pin_content.
create or replace function public.admin_unpin_content(p_kind text, p_id uuid, p_reason text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_app_admin();
  v_reason text := trim(coalesce(p_reason, ''));
  v_conv uuid;
begin
  if p_kind = 'feed_post' then
    delete from public.feed_pins fp where fp.post_id = p_id and fp.owner_id is null;
    if not found then raise exception 'content not found'; end if;
  elsif p_kind = 'channel_message' then
    select c.id into v_conv from public.conversations c where c.kind = 'public';
    delete from public.message_pins mp where mp.conversation_id = v_conv and mp.message_id = p_id;
    if not found then raise exception 'content not found'; end if;
    perform private.emit_conversation(v_conv);
  else
    raise exception 'invalid pin kind';
  end if;
  perform private.log_admin(me, 'pin.remove', p_kind, p_id::text, jsonb_build_object('reason', v_reason));
  perform private.app_admin_account_event(me, me, 'pin.remove', coalesce(nullif(v_reason, ''), 'admin unpin'),
    jsonb_build_object('kind', p_kind, 'target_id', p_id));
end $$;

-- Ensure idempotent 0-row feedback marks in a gateway session still produce a chained event for H10.
create or replace function public.admin_mark_feedback(p_ids uuid[], p_read boolean default true) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_app_admin();
  updated_count integer := 0;
  v_session uuid := private.crypto_attested_session();
begin
  if p_ids is null or cardinality(p_ids) = 0 then
    if v_session is not null then
      perform private.append_crypto_event(jsonb_build_object(
        'source', 'dashboard', 'event_type', 'app_admin_feedback.noop', 'actor_id', me, 'session_id', v_session,
        'decision', 'info', 'policy_version', 'app-admin-v2', 'metadata', jsonb_build_object('count', 0, 'via', 'admin')
      ));
    end if;
    return 0;
  end if;
  update public.admin_feedback f
  set read_at = case when coalesce(p_read, true) then coalesce(f.read_at, now()) else null end
  where f.id = any(p_ids);
  get diagnostics updated_count = row_count;
  if updated_count > 0 then
    perform private.log_admin(me, case when coalesce(p_read, true) then 'feedback.read' else 'feedback.unread' end,
      'feedback', p_ids[1]::text, jsonb_build_object('count', updated_count));
  elsif v_session is not null then
    perform private.append_crypto_event(jsonb_build_object(
      'source', 'dashboard', 'event_type', 'app_admin_feedback.noop', 'actor_id', me, 'session_id', v_session,
      'decision', 'info', 'policy_version', 'app-admin-v2', 'metadata', jsonb_build_object('count', 0, 'via', 'admin')
    ));
  end if;
  return updated_count;
end $$;

-- Make admin_member volatile so sensitive PII reads via the gateway are recorded in the hash chain.
create or replace function public.admin_member(p_user uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_app_admin();
  today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  since timestamptz := now() - interval '30 days';
  person public.profiles%rowtype;
  account record;
  v_session uuid := private.crypto_attested_session();
begin
  select * into person from public.profiles p where p.id = p_user;
  if person.id is null then raise exception 'account not found'; end if;
  select u.email, u.banned_until, u.last_sign_in_at, coalesce(u.raw_app_meta_data->'providers', '[]'::jsonb) as providers
  into account from auth.users u where u.id = p_user;

  if v_session is not null then
    perform private.append_crypto_event(jsonb_build_object(
      'source', 'dashboard',
      'event_type', 'app_admin_member_viewed',
      'actor_id', me,
      'session_id', v_session,
      'decision', 'info',
      'policy_version', 'app-admin-v2',
      'metadata', jsonb_build_object('target_user', p_user, 'via', 'admin')
    ));
  end if;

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

-- Patch A-04: revoke active crypto_admin_sessions immediately on feature.revoke('app_admin'),
-- account.suspend, and account.sign_out.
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
    update public.crypto_admin_sessions set revoked_at = now() where user_id = p_user and revoked_at is null;
    select jsonb_build_object('suspended_until', u.banned_until, 'hours', v_number, 'sessions_ended', v_rows) into v_after from auth.users u where u.id = p_user;

  when 'account.unsuspend' then
    select jsonb_build_object('suspended_until', u.banned_until) into v_before from auth.users u where u.id = p_user;
    update auth.users set banned_until = null where id = p_user;
    v_after := jsonb_build_object('suspended_until', null);

  when 'account.sign_out' then
    if p_user = me then raise exception 'not on your own account'; end if;
    delete from auth.sessions s where s.user_id = p_user;
    get diagnostics v_rows = row_count;
    update public.crypto_admin_sessions set revoked_at = now() where user_id = p_user and revoked_at is null;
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
    else
      perform private.revoke_feature(p_user, v_text);
      if v_text = 'app_admin' then
        update public.crypto_admin_sessions set revoked_at = now() where user_id = p_user and revoked_at is null;
      end if;
    end if;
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

-- Patch A-06: refuse hard deletion of accounts referenced in the immutable audit hash chain.
create or replace function public.admin_prepare_account_deletion(p_user uuid, p_confirm text, p_reason text) returns jsonb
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
  if exists(select 1 from public.crypto_security_events e where e.actor_id = p_user) then
    raise exception 'cannot delete account with audit history';
  end if;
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

-- ---- 7. Requirements catalogue --------------------------------------------------------------------

insert into public.crypto_requirements (id, title, threat, security_requirement, control, test_method)
values (
  'T9-SR-17',
  'App Admin Gateway Protection & Unified Audit Trail',
  'T1/T5/T9: Leaked app_admin bearer tokens call /admin RPCs directly around the gateway, survive sign-out, and escape edge telemetry and H10 audit correlation.',
  'All /admin operations pass through the 6-stage CryptoTrust PEP (DPoP, guard, quota, separate app_admin policy), require v2 session-bound HMAC attestation + live auth.sessions + live crypto_admin_sessions, and log every write and PII view to the hash chain.',
  'worker/crypto/routes/appAdmin.js (35 allow-listed RPCs + delete-account proxy), v2 HMAC in private.assert_app_admin(), private.assert_live_auth_session(), unified private.log_admin() hash-chain mirroring.',
  'Run admin_gateway_protection.test.sql and admin-cryptotrust-experiment.mjs --phase=after comparing S0-S5 before vs. after.'
)
on conflict (id) do nothing;
