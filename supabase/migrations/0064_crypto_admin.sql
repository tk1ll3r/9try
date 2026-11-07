-- CryptoTrust Gateway: admin role, DPoP sessions, and the append-only security log.
-- The dashboard is reachable only by an account with an active crypto_admin role. The
-- role is keyed by user id, never by username, and only the database owner can grant it.

create table public.admin_roles (
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('crypto_admin', 'security_auditor')),
  scope text not null default 'crypto' check (scope in ('crypto', '*')),
  granted_at timestamptz not null default now(),
  granted_by uuid references public.profiles(id) on delete set null,
  revoked_at timestamptz,
  primary key (user_id, role, scope)
);

alter table public.admin_roles enable row level security;
revoke all on table public.admin_roles from public, anon, authenticated;

create table public.crypto_admin_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  jkt text not null check (length(jkt) between 20 and 200),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  ip_hash text,
  ua_hash text
);

alter table public.crypto_admin_sessions enable row level security;
revoke all on table public.crypto_admin_sessions from public, anon, authenticated;
create index crypto_admin_sessions_user_idx on public.crypto_admin_sessions(user_id, created_at desc);
create index crypto_admin_sessions_active_idx on public.crypto_admin_sessions(expires_at) where revoked_at is null;

create table public.crypto_security_events (
  id bigserial primary key,
  event_time timestamptz not null default now(),
  source text not null check (source in ('edge', 'db', 'auth', 'lab', 'benchmark', 'dashboard')),
  event_type text not null,
  request_id text,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_hash text,
  session_id uuid,
  route text,
  method text,
  status integer,
  decision text check (decision is null or decision in ('allow', 'deny', 'info')),
  reason text,
  policy_version text,
  token_alg text,
  token_kid text,
  dpop_status text,
  tls_version text,
  tls_cipher text,
  country text,
  asn integer,
  latency_ms numeric(10, 3),
  body_hash text,
  metadata jsonb not null default '{}'::jsonb,
  prev_hash text not null,
  event_hash text not null,
  batch_id uuid,
  created_at timestamptz not null default now()
);

alter table public.crypto_security_events enable row level security;
revoke all on table public.crypto_security_events from public, anon, authenticated;
revoke all on sequence public.crypto_security_events_id_seq from public, anon, authenticated;
create index crypto_security_events_time_idx on public.crypto_security_events(event_time desc);
create index crypto_security_events_type_idx on public.crypto_security_events(event_type, event_time desc);
create index crypto_security_events_actor_idx on public.crypto_security_events(actor_id, event_time desc);
create index crypto_security_events_session_idx on public.crypto_security_events(session_id, event_time desc);
create index crypto_security_events_batch_idx on public.crypto_security_events(batch_id) where batch_id is not null;

create table private.crypto_event_chain (
  singleton boolean primary key default true check (singleton),
  last_event_id bigint not null default 0,
  last_hash text not null default '',
  updated_at timestamptz not null default now()
);
insert into private.crypto_event_chain(singleton) values (true) on conflict do nothing;

-- One canonical JSON object is hashed for every event. The same helper is used when
-- the dashboard verifies the chain, so a stored event can be recomputed exactly.
create or replace function private.crypto_event_payload(p_event jsonb) returns text
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'event_time', coalesce((p_event->>'event_time')::timestamptz, now()),
    'source', coalesce(p_event->>'source', 'db'),
    'event_type', coalesce(p_event->>'event_type', 'unknown'),
    'request_id', p_event->>'request_id',
    'actor_id', p_event->>'actor_id',
    'actor_hash', p_event->>'actor_hash',
    'session_id', p_event->>'session_id',
    'route', p_event->>'route',
    'method', p_event->>'method',
    'status', nullif(p_event->>'status', '')::integer,
    'decision', p_event->>'decision',
    'reason', p_event->>'reason',
    'policy_version', p_event->>'policy_version',
    'token_alg', p_event->>'token_alg',
    'token_kid', p_event->>'token_kid',
    'dpop_status', p_event->>'dpop_status',
    'tls_version', p_event->>'tls_version',
    'tls_cipher', p_event->>'tls_cipher',
    'country', p_event->>'country',
    'asn', nullif(p_event->>'asn', '')::integer,
    'latency_ms', nullif(p_event->>'latency_ms', '')::numeric,
    'body_hash', p_event->>'body_hash',
    'metadata', coalesce(p_event->'metadata', '{}'::jsonb)
  )::text
$$;

create or replace function private.append_crypto_event(p_event jsonb)
returns table(event_id bigint, event_hash text)
language plpgsql security definer set search_path = '' as $$
declare
  v_prev text;
  v_hash text;
  v_id bigint;
  v_time timestamptz := coalesce((p_event->>'event_time')::timestamptz, now());
  v_payload text;
begin
  perform pg_advisory_xact_lock(hashtext('crypto_event_chain'));
  select last_hash into v_prev from private.crypto_event_chain where singleton;
  v_prev := coalesce(v_prev, '');
  v_payload := private.crypto_event_payload(p_event);
  v_hash := encode(extensions.digest(v_prev || v_payload, 'sha256'), 'hex');

  insert into public.crypto_security_events (
    event_time, source, event_type, request_id, actor_id, actor_hash, session_id,
    route, method, status, decision, reason, policy_version, token_alg, token_kid,
    dpop_status, tls_version, tls_cipher, country, asn, latency_ms, body_hash,
    metadata, prev_hash, event_hash
  ) values (
    v_time,
    coalesce(p_event->>'source', 'db'),
    coalesce(p_event->>'event_type', 'unknown'),
    p_event->>'request_id',
    nullif(p_event->>'actor_id', '')::uuid,
    p_event->>'actor_hash',
    nullif(p_event->>'session_id', '')::uuid,
    p_event->>'route',
    p_event->>'method',
    nullif(p_event->>'status', '')::integer,
    p_event->>'decision',
    p_event->>'reason',
    p_event->>'policy_version',
    p_event->>'token_alg',
    p_event->>'token_kid',
    p_event->>'dpop_status',
    p_event->>'tls_version',
    p_event->>'tls_cipher',
    p_event->>'country',
    nullif(p_event->>'asn', '')::integer,
    nullif(p_event->>'latency_ms', '')::numeric,
    p_event->>'body_hash',
    coalesce(p_event->'metadata', '{}'::jsonb),
    v_prev,
    v_hash
  ) returning id into v_id;

  update private.crypto_event_chain
  set last_event_id = v_id, last_hash = v_hash, updated_at = now()
  where singleton;

  return query select v_id, v_hash;
end $$;

revoke all on function private.crypto_event_payload(jsonb) from public, anon, authenticated;
revoke all on function private.append_crypto_event(jsonb) from public, anon, authenticated;

create or replace function private.has_admin_role(p_role text, p_scope text default null)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.admin_roles r
    where r.user_id = (select auth.uid())
      and r.role = p_role
      and r.revoked_at is null
      and (p_scope is null or r.scope = '*' or r.scope = p_scope)
  )
$$;

revoke all on function private.has_admin_role(text, text) from public, anon, authenticated;

create or replace function private.assert_crypto_admin(p_scope text, p_session_id uuid)
returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not authenticated' using errcode = '28000';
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

  if p_session_id is not null and not exists (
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

create or replace function public.my_admin_roles()
returns table(role text, scope text, granted_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.role, r.scope, r.granted_at
  from public.admin_roles r
  where r.user_id = (select auth.uid()) and r.revoked_at is null
  order by r.role, r.scope
$$;

revoke all on function public.my_admin_roles() from public, anon;
grant execute on function public.my_admin_roles() to authenticated;

-- The app's capability list drives navigation. It now exposes one synthetic
-- capability, crypto_admin, only while the database role is active.
create or replace function public.my_features() returns setof text
language sql stable security definer set search_path = '' as $$
  select g.feature from public.feature_grants g where g.user_id = (select auth.uid()) and g.revoked_at is null
  union
  select 'expenses' where exists(
    select 1 from public.feature_grants g where g.user_id = (select auth.uid()) and g.feature = 'couple_expenses' and g.revoked_at is null)
    or exists(
      select 1 from public.expense_book_members m join public.expense_books b on b.id = m.book_id
      where m.user_id = (select auth.uid())
        and exists(select 1 from public.feature_grants g where g.user_id = b.owner_id and g.feature = 'couple_expenses' and g.revoked_at is null))
  union
  select 'crypto_admin' where private.has_admin_role('crypto_admin', null)
$$;

revoke all on function public.my_features() from public, anon;
grant execute on function public.my_features() to authenticated;

create or replace function public.crypto_register_session(
  p_session_id uuid,
  p_jkt text,
  p_expires_at timestamptz
)
returns table(session_id uuid, user_id uuid, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', null);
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

revoke all on function public.crypto_register_session(uuid, text, timestamptz) from public, anon;
grant execute on function public.crypto_register_session(uuid, text, timestamptz) to authenticated;

create or replace function public.crypto_touch_session(p_session_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
begin
  update public.crypto_admin_sessions
  set last_seen_at = now()
  where id = p_session_id and user_id = me and revoked_at is null;
end $$;

revoke all on function public.crypto_touch_session(uuid) from public, anon;
grant execute on function public.crypto_touch_session(uuid) to authenticated;

create or replace function public.crypto_revoke_session(p_session_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', null);
begin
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

revoke all on function public.crypto_revoke_session(uuid) from public, anon;
grant execute on function public.crypto_revoke_session(uuid) to authenticated;

create or replace function public.crypto_list_sessions()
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
  me uuid := private.assert_crypto_admin('read', null);
begin
  return query
  select s.id, s.jkt, s.created_at, s.last_seen_at, s.expires_at, s.revoked_at, s.ip_hash, s.ua_hash
  from public.crypto_admin_sessions s
  where s.user_id = me
  order by s.created_at desc
  limit 50;
end $$;

revoke all on function public.crypto_list_sessions() from public, anon;
grant execute on function public.crypto_list_sessions() to authenticated;

create or replace function public.crypto_log_event(
  p_session_id uuid,
  p_event_type text,
  p_metadata jsonb default '{}'::jsonb,
  p_scope text default 'read'
)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin(p_scope, p_session_id);
  v_id bigint;
begin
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

revoke all on function public.crypto_log_event(uuid, text, jsonb, text) from public, anon;
grant execute on function public.crypto_log_event(uuid, text, jsonb, text) to authenticated;

create or replace function private.audit_admin_role_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    perform private.append_crypto_event(jsonb_build_object(
      'source', 'db',
      'event_type', 'admin_role_changed',
      'actor_id', auth.uid(),
      'decision', 'info',
      'metadata', jsonb_build_object(
        'user_id', old.user_id,
        'role', old.role,
        'scope', old.scope,
        'revoked', true
      )
    ));
    return old;
  end if;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'db',
    'event_type', 'admin_role_changed',
    'actor_id', auth.uid(),
    'decision', 'info',
    'metadata', jsonb_build_object(
      'user_id', new.user_id,
      'role', new.role,
      'scope', new.scope,
      'revoked', new.revoked_at is not null
    )
  ));
  return new;
end $$;

revoke all on function private.audit_admin_role_change() from public, anon, authenticated;
create trigger admin_roles_audit
after insert or update or delete on public.admin_roles
for each row execute function private.audit_admin_role_change();

create or replace function public.crypto_ingest_events(p_batch jsonb)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  e jsonb;
  n integer := 0;
begin
  if p_batch is null or jsonb_typeof(p_batch) <> 'array' then
    raise exception 'batch must be a JSON array' using errcode = '22023';
  end if;

  for e in select * from jsonb_array_elements(p_batch) loop
    perform private.append_crypto_event(e);
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function public.crypto_ingest_events(jsonb) from public, anon, authenticated;
grant execute on function public.crypto_ingest_events(jsonb) to service_role;

-- Seed the one admin account if it already exists. A missing or ambiguous username
-- grants nobody; the operator must check the account and grant it deliberately.
do $$
declare
  n bigint;
  target uuid;
begin
  select count(*) into n
  from public.profiles
  where lower(username) = 'tk1ll3r';

  if n = 1 then
    select id into target
    from public.profiles
    where lower(username) = 'tk1ll3r';
    insert into public.admin_roles(user_id, role, scope)
    values (target, 'crypto_admin', '*')
    on conflict do nothing;
    raise notice 'crypto_admin granted to %', target;
  else
    raise notice 'crypto_admin not seeded: % accounts match tk1ll3r', n;
  end if;
end $$;
