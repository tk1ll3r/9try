-- CryptoTrust P2: Multi-org SOC schema, svc:cron service identity, chained edge ingestion,
-- SQL hunts H1..H13, continuous pg_cron jobs (soc-tick, soc-retention) and H23 stalled-job check.
--
-- Security model:
--   1. The `soc` schema is not exposed by PostgREST. Every table has RLS enabled with zero policies
--      and all privileges revoked from public, anon, and authenticated.
--   2. Every user-facing `public.soc_*` RPC checks gateway attestation v3, an active non-idle SOC
--      session, and explicit membership/role in `soc.members` for the requested org; outsiders get 42501.
--   3. Background Worker cron calls enter exclusively through `public.gw(text)` under service principal
--      `svc:cron` (never a service_role key), with its own per-function allow-list in `private.gw_principals`.
--   4. `public.crypto_detections` is migrated into `soc.alerts` (backfilled into org `9try`), the old
--      table renamed to `public.crypto_detections_legacy`, and a private compatibility view + trigger
--      keeps existing RPCs and tests working seamlessly (expand-then-contract).

-- =============================================================================
-- 1. Schema `soc`, organizations and memberships
-- =============================================================================
create schema if not exists soc;
revoke all on schema soc from public, anon, authenticated;

create table if not exists soc.orgs (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,31}$'),
  name text not null check (char_length(trim(name)) between 1 and 80),
  kind text not null check (kind in ('platform', 'lab', 'customer')),
  enabled boolean not null default true,
  retention_days integer not null default 30 check (retention_days between 1 and 365),
  daily_event_quota integer not null default 50000 check (daily_event_quota between 100 and 10000000),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists soc.members (
  org_id uuid not null references soc.orgs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'analyst', 'viewer', 'auditor')),
  granted_by uuid references auth.users(id) on delete set null,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (org_id, user_id)
);
create index if not exists soc_members_user_idx on soc.members(user_id) where revoked_at is null;

alter table soc.orgs enable row level security;
alter table soc.members enable row level security;
revoke all on table soc.orgs, soc.members from public, anon, authenticated;

-- Seed Org 1 (`9try`, platform, active) and Org 2 (`lab`, verification lab, disabled until P3/P4).
insert into soc.orgs (slug, name, kind, enabled, retention_days, daily_event_quota)
values
  ('9try', '9try Platform', 'platform', true, 30, 50000),
  ('lab', 'Verification Lab', 'lab', false, 14, 25000)
on conflict (slug) do nothing;

create or replace function soc.platform_org_id()
returns uuid
language sql stable security definer set search_path = '' as $$
  select id from soc.orgs where slug = '9try' limit 1
$$;
revoke all on function soc.platform_org_id() from public, anon, authenticated;

-- Seed Org 1 members from active admin_roles (crypto_admin -> owner, security_auditor -> auditor).
insert into soc.members (org_id, user_id, role, granted_by, granted_at)
select
  soc.platform_org_id(),
  r.user_id,
  case when bool_or(r.role = 'crypto_admin') then 'owner' else 'auditor' end,
  (array_agg(r.granted_by order by r.granted_at desc))[1],
  min(r.granted_at)
from public.admin_roles r
where r.role in ('crypto_admin', 'security_auditor')
  and r.revoked_at is null
group by r.user_id
on conflict (org_id, user_id) do nothing;

-- Extend approval kinds and action tiers for granting SOC org owner/admin roles.
alter table public.crypto_approvals drop constraint if exists crypto_approvals_kind_check;
alter table public.crypto_approvals add constraint crypto_approvals_kind_check
  check (kind in ('role_grant', 'account_delete', 'key_retire', 'rule_disable', 'soc_role_grant'));

insert into private.crypto_action_tiers (action, tier, note) values
  ('soc_role_grant', 'dual', 'loosening: someone gains owner or admin powers in a SOC org')
on conflict (action) do update set tier = excluded.tier, note = excluded.note;

-- DB-level dual-control trigger on soc.members for granting owner/admin interactively.
create or replace function soc.trg_require_member_approval()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('role', true) <> 'authenticated' then
    return new;
  end if;
  if current_setting('soc.syncing_admin_role', true) = 'on' then
    return new;
  end if;

  if new.role in ('owner', 'admin') and new.revoked_at is null then
    if tg_op = 'INSERT' then
      -- Defer to BEFORE UPDATE on upsert so the approval is consumed once.
      if exists (
        select 1 from soc.members m
        where m.org_id = new.org_id and m.user_id = new.user_id
      ) then
        return new;
      end if;
      perform private.take_approval(
        'soc_role_grant',
        new.org_id::text || ':' || new.user_id::text,
        jsonb_build_object('role', new.role),
        auth.uid()
      );
    elsif tg_op = 'UPDATE' and (old.revoked_at is not null or old.role is distinct from new.role) then
      perform private.take_approval(
        'soc_role_grant',
        new.org_id::text || ':' || new.user_id::text,
        jsonb_build_object('role', new.role),
        auth.uid()
      );
    end if;
  end if;

  return new;
end $$;

revoke all on function soc.trg_require_member_approval() from public, anon, authenticated;

drop trigger if exists soc_members_require_approval on soc.members;
create trigger soc_members_require_approval
  before insert or update on soc.members
  for each row execute function soc.trg_require_member_approval();

-- Keep platform org (`9try`) memberships in sync when admin_roles changes (tests + admin console).
create or replace function soc.trg_sync_admin_role_to_platform_org()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid := soc.platform_org_id();
  v_has_admin boolean;
  v_has_auditor boolean;
begin
  if v_org is null or new.role not in ('crypto_admin', 'security_auditor') then
    return new;
  end if;

  perform set_config('soc.syncing_admin_role', 'on', true);

  select
    exists (select 1 from public.admin_roles r where r.user_id = new.user_id and r.role = 'crypto_admin' and r.revoked_at is null),
    exists (select 1 from public.admin_roles r where r.user_id = new.user_id and r.role = 'security_auditor' and r.revoked_at is null)
  into v_has_admin, v_has_auditor;

  if v_has_admin then
    insert into soc.members (org_id, user_id, role, granted_by, granted_at, revoked_at)
    values (v_org, new.user_id, 'owner', new.granted_by, coalesce(new.granted_at, now()), null)
    on conflict (org_id, user_id) do update
      set role = case when soc.members.role = 'owner' then 'owner' else 'owner' end,
          revoked_at = null;
  elsif v_has_auditor then
    insert into soc.members (org_id, user_id, role, granted_by, granted_at, revoked_at)
    values (v_org, new.user_id, 'auditor', new.granted_by, coalesce(new.granted_at, now()), null)
    on conflict (org_id, user_id) do update
      set role = 'auditor',
          revoked_at = null;
  else
    update soc.members
    set revoked_at = now()
    where org_id = v_org and user_id = new.user_id and revoked_at is null;
  end if;

  perform set_config('soc.syncing_admin_role', '', true);
  return new;
end $$;

revoke all on function soc.trg_sync_admin_role_to_platform_org() from public, anon, authenticated;

drop trigger if exists admin_roles_sync_soc_platform_org on public.admin_roles;
create trigger admin_roles_sync_soc_platform_org
  after insert or update on public.admin_roles
  for each row execute function soc.trg_sync_admin_role_to_platform_org();

-- =============================================================================
-- 2. Unified §13.1 events, chained edge stream and edge batches
-- =============================================================================
create table if not exists soc.edge_stream (
  org_id uuid not null references soc.orgs(id) on delete cascade,
  source_id text not null check (char_length(source_id) between 1 and 80),
  last_seq bigint not null default 0,
  last_hash text not null default '',
  gap_count bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (org_id, source_id)
);

create table if not exists soc.edge_batches (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references soc.orgs(id) on delete cascade,
  source_id text not null,
  from_seq bigint not null,
  to_seq bigint not null,
  event_count integer not null check (event_count >= 0),
  first_prev_hash text not null default '',
  last_hash text not null default '',
  batch_digest text not null,
  signature text,
  kid text,
  alg text,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  unique (org_id, source_id, from_seq, to_seq)
);

create table if not exists soc.events (
  id bigserial primary key,
  org_id uuid not null references soc.orgs(id) on delete cascade,
  source_kind text not null check (source_kind in ('edge', 'audit', 'ingest', 'system')),
  source_id text not null check (char_length(source_id) between 1 and 80),
  source_seq bigint not null check (source_seq >= 0),
  event_time timestamptz not null,
  ingested_at timestamptz not null default now(),
  request_id text,
  source text not null default 'edge',
  event_type text not null,
  plane text,
  route text,
  method text,
  status integer,
  decision text,
  reason text,
  stage text,
  stages jsonb not null default '[]'::jsonb,
  actor_ref text,
  ip_hash text,
  session_id text,
  client_id text,
  workload_id text,
  authn_method text,
  token_type text,
  token_alg text,
  token_kid text,
  iss text,
  aud_hash text,
  scope_set text[],
  proof_status text,
  proof_jti_hash text,
  token_binding text,
  signature_status text,
  policy_id text,
  policy_version text,
  backend_object_authz text,
  object_ref_hash text,
  credential_change text,
  tls_version text,
  tls_cipher text,
  tls_peer_fingerprint text,
  country text,
  asn integer,
  latency_ms real,
  gateway_cycles bigint,
  crypto_verify_cycles bigint,
  policy_eval_us real,
  kms_calls integer,
  body_hash text,
  prev_hash text,
  row_hash text,
  batch_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  unique (org_id, source_kind, source_id, source_seq)
);

create index if not exists soc_events_org_time_idx on soc.events(org_id, event_time desc, id desc);
create index if not exists soc_events_org_req_idx on soc.events(org_id, request_id) where request_id is not null;
create index if not exists soc_events_org_actor_idx on soc.events(org_id, actor_ref, event_time desc) where actor_ref is not null;
create index if not exists soc_events_org_ip_idx on soc.events(org_id, ip_hash, event_time desc) where ip_hash is not null;
create index if not exists soc_events_org_id_idx on soc.events(org_id, id);

alter table soc.edge_stream enable row level security;
alter table soc.edge_batches enable row level security;
alter table soc.events enable row level security;
revoke all on table soc.edge_stream, soc.edge_batches, soc.events from public, anon, authenticated;
revoke all on sequence soc.events_id_seq from public, anon, authenticated;

-- =============================================================================
-- 3. Rules catalogue, per-org rule settings, and soc.alerts (migrated from crypto_detections)
-- =============================================================================
create table if not exists soc.rules (
  id text primary key,
  title text not null,
  description text not null,
  severity text not null check (severity in ('low', 'medium', 'high', 'critical')),
  default_enabled boolean not null default true,
  default_config jsonb not null default '{}'::jsonb,
  impl_fn text,
  created_at timestamptz not null default now()
);

create table if not exists soc.rule_settings (
  org_id uuid not null references soc.orgs(id) on delete cascade,
  rule_id text not null references soc.rules(id) on delete cascade,
  enabled boolean not null default true,
  config jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (org_id, rule_id)
);

alter table soc.rules enable row level security;
alter table soc.rule_settings enable row level security;
revoke all on table soc.rules, soc.rule_settings from public, anon, authenticated;

-- Seed soc.rules from public.crypto_detection_rules (H1..H14) + H23 stalled-job check.
insert into soc.rules (id, title, description, severity, default_enabled, default_config, impl_fn, created_at)
select
  r.id,
  r.title,
  r.description,
  r.severity,
  r.enabled,
  r.config,
  case r.id
    when 'H1' then 'soc.hunt_h1'
    when 'H2' then 'soc.hunt_h2'
    when 'H3' then 'soc.hunt_h3'
    when 'H4' then 'soc.hunt_h4'
    when 'H5' then 'soc.hunt_h5'
    when 'H7' then 'soc.hunt_h7'
    when 'H8' then 'soc.hunt_h8'
    when 'H9' then 'soc.hunt_h9'
    when 'H10' then 'soc.hunt_h10'
    when 'H11' then 'soc.hunt_h11'
    when 'H12' then 'soc.hunt_h12'
    when 'H13' then 'soc.hunt_h13'
    else null
  end,
  r.created_at
from public.crypto_detection_rules r
on conflict (id) do update
  set title = excluded.title,
      description = excluded.description,
      severity = excluded.severity,
      default_config = excluded.default_config,
      impl_fn = excluded.impl_fn;

insert into soc.rules (id, title, description, severity, default_enabled, default_config, impl_fn)
values (
  'H23',
  'Scheduled SOC job stalled',
  'A continuous Worker or Postgres SOC job has not reported a heartbeat within its expected interval.',
  'high',
  true,
  '{"source":"system","signal":"job_heartbeat_overdue","threshold":1,"window_seconds":300,"technique":"T1562.001"}'::jsonb,
  null
)
on conflict (id) do nothing;

-- Seed per-org rule_settings for all orgs.
insert into soc.rule_settings (org_id, rule_id, enabled, config)
select o.id, r.id, r.default_enabled, r.default_config
from soc.orgs o
cross join soc.rules r
on conflict (org_id, rule_id) do nothing;

-- Rename public.crypto_detections -> public.crypto_detections_legacy and create soc.alerts.
alter table public.crypto_detections rename to crypto_detections_legacy;
revoke all on table public.crypto_detections_legacy from public, anon, authenticated;

create table if not exists soc.alerts (
  id bigserial primary key,
  org_id uuid not null references soc.orgs(id) on delete cascade,
  event_id bigint references public.crypto_security_events(id) on delete set null,
  rule_id text not null references soc.rules(id),
  title text not null,
  severity text not null check (severity in ('low', 'medium', 'high', 'critical')),
  confidence numeric(4, 3) not null default 0.5 check (confidence >= 0 and confidence <= 1),
  status text not null default 'open' check (status in ('open', 'acknowledged', 'closed')),
  evidence jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid references public.profiles(id) on delete set null,
  fingerprint text,
  closed_at timestamptz,
  closed_by uuid references public.profiles(id) on delete set null,
  resolution text,
  unique (org_id, event_id, rule_id)
);

create unique index if not exists soc_alerts_org_fingerprint_idx on soc.alerts(org_id, fingerprint) where fingerprint is not null;
create index if not exists soc_alerts_org_status_idx on soc.alerts(org_id, status, created_at desc);
create index if not exists soc_alerts_org_rule_idx on soc.alerts(org_id, rule_id, created_at desc);

alter table soc.alerts enable row level security;
revoke all on table soc.alerts from public, anon, authenticated;
revoke all on sequence soc.alerts_id_seq from public, anon, authenticated;

-- Backfill existing detections into org `9try`, keeping exact ids.
insert into soc.alerts (
  id, org_id, event_id, rule_id, title, severity, confidence, status, evidence,
  created_at, updated_at, acknowledged_at, acknowledged_by, fingerprint, closed_at, closed_by, resolution
)
select
  d.id, soc.platform_org_id(), d.event_id, d.rule_id, d.title, d.severity, d.confidence, d.status, d.evidence,
  d.created_at, coalesce(d.closed_at, d.acknowledged_at, d.created_at), d.acknowledged_at, d.acknowledged_by,
  d.fingerprint, d.closed_at, d.closed_by, d.resolution
from public.crypto_detections_legacy d
on conflict (id) do nothing;

select setval(
  pg_get_serial_sequence('soc.alerts', 'id'),
  coalesce((select max(id) from soc.alerts), 1),
  (select count(*) > 0 from soc.alerts)
);

-- Private compatibility view so existing internal SQL & tests referencing public.crypto_detections keep working.
create or replace view public.crypto_detections as
select
  a.id,
  a.event_id,
  a.rule_id,
  a.title,
  a.severity,
  a.confidence,
  a.status,
  a.evidence,
  a.created_at,
  a.acknowledged_at,
  a.acknowledged_by,
  a.fingerprint,
  a.closed_at,
  a.closed_by,
  a.resolution
from soc.alerts a
where a.org_id = soc.platform_org_id();

revoke all on public.crypto_detections from public, anon, authenticated;

create or replace function private.crypto_detections_view_dml()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid := soc.platform_org_id();
  v_id bigint;
begin
  if tg_op = 'INSERT' then
    if new.id is not null then
      insert into soc.alerts (
        id, org_id, event_id, rule_id, title, severity, confidence, status, evidence,
        created_at, updated_at, acknowledged_at, acknowledged_by, fingerprint, closed_at, closed_by, resolution
      ) values (
        new.id, v_org, new.event_id, new.rule_id, new.title, new.severity,
        coalesce(new.confidence, 0.5), coalesce(new.status, 'open'), coalesce(new.evidence, '{}'::jsonb),
        coalesce(new.created_at, now()), now(), new.acknowledged_at, new.acknowledged_by,
        new.fingerprint, new.closed_at, new.closed_by, new.resolution
      ) returning id into v_id;
      perform setval(
        pg_get_serial_sequence('soc.alerts', 'id'),
        greatest(v_id, (select last_value from soc.alerts_id_seq)),
        true
      );
    else
      insert into soc.alerts (
        org_id, event_id, rule_id, title, severity, confidence, status, evidence,
        created_at, updated_at, acknowledged_at, acknowledged_by, fingerprint, closed_at, closed_by, resolution
      ) values (
        v_org, new.event_id, new.rule_id, new.title, new.severity,
        coalesce(new.confidence, 0.5), coalesce(new.status, 'open'), coalesce(new.evidence, '{}'::jsonb),
        coalesce(new.created_at, now()), now(), new.acknowledged_at, new.acknowledged_by,
        new.fingerprint, new.closed_at, new.closed_by, new.resolution
      ) returning id into v_id;
      new.id := v_id;
    end if;
    return new;
  elsif tg_op = 'UPDATE' then
    update soc.alerts
    set event_id = new.event_id,
        rule_id = new.rule_id,
        title = new.title,
        severity = new.severity,
        confidence = new.confidence,
        status = new.status,
        evidence = new.evidence,
        created_at = new.created_at,
        updated_at = now(),
        acknowledged_at = new.acknowledged_at,
        acknowledged_by = new.acknowledged_by,
        fingerprint = new.fingerprint,
        closed_at = new.closed_at,
        closed_by = new.closed_by,
        resolution = new.resolution
    where id = old.id and org_id = v_org;
    return new;
  elsif tg_op = 'DELETE' then
    delete from soc.alerts where id = old.id and org_id = v_org;
    return old;
  end if;
  return null;
end $$;

revoke all on function private.crypto_detections_view_dml() from public, anon, authenticated;

drop trigger if exists crypto_detections_view_dml_trg on public.crypto_detections;
create trigger crypto_detections_view_dml_trg
  instead of insert or update or delete on public.crypto_detections
  for each row execute function private.crypto_detections_view_dml();

-- =============================================================================
-- 4. Multi-org alert raising + backward-compatible crypto_* detection RPCs
-- =============================================================================
create or replace function soc.rule_effective(p_org_id uuid, p_rule_id text)
returns table(rule_id text, title text, severity text, enabled boolean, config jsonb)
language sql stable security definer set search_path = '' as $$
  select
    r.id,
    r.title,
    r.severity,
    coalesce(s.enabled, r.default_enabled) as enabled,
    r.default_config || coalesce(s.config, '{}'::jsonb) as config
  from soc.rules r
  left join soc.rule_settings s on s.org_id = p_org_id and s.rule_id = r.id
  where r.id = p_rule_id
$$;
revoke all on function soc.rule_effective(uuid, text) from public, anon, authenticated;

create or replace function soc.raise_alert(
  p_org_id uuid,
  p_rule_id text,
  p_fingerprint text,
  p_title text,
  p_confidence numeric,
  p_evidence jsonb,
  p_event_id bigint default null
) returns table(alert_id bigint, outcome text)
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_evidence jsonb;
begin
  select * into r from soc.rule_effective(p_org_id, p_rule_id);
  if r.rule_id is null or not r.enabled then
    return;
  end if;
  v_evidence := coalesce(p_evidence, '{}'::jsonb)
    || jsonb_strip_nulls(jsonb_build_object('technique', r.config->'technique', 'owasp', r.config->'owasp'));

  return query
  insert into soc.alerts as a (org_id, event_id, rule_id, title, severity, confidence, evidence, fingerprint)
  values (
    p_org_id,
    p_event_id,
    r.rule_id,
    coalesce(nullif(left(p_title, 200), ''), r.title),
    r.severity,
    least(greatest(coalesce(p_confidence, 0.5), 0), 1),
    v_evidence,
    p_fingerprint
  )
  on conflict (org_id, fingerprint) where fingerprint is not null do update
    set evidence = excluded.evidence,
        title = excluded.title,
        confidence = greatest(a.confidence, excluded.confidence),
        updated_at = now()
    where coalesce((excluded.evidence->>'count')::integer, 0) > coalesce((a.evidence->>'count')::integer, 0)
  returning a.id, case when a.xmax = 0 then 'inserted' else 'updated' end;
end $$;
revoke all on function soc.raise_alert(uuid, text, text, text, numeric, jsonb, bigint) from public, anon, authenticated;

-- Delegate legacy private.crypto_raise_detection to soc.raise_alert on org `9try`.
create or replace function private.crypto_raise_detection(
  p_rule_id text, p_fingerprint text, p_title text, p_confidence numeric, p_evidence jsonb, p_event_id bigint default null
) returns table(detection_id bigint, outcome text)
language sql security definer set search_path = '' as $$
  select a.alert_id as detection_id, a.outcome
  from soc.raise_alert(soc.platform_org_id(), p_rule_id, p_fingerprint, p_title, p_confidence, p_evidence, p_event_id) a
$$;
revoke all on function private.crypto_raise_detection(text, text, text, numeric, jsonb, bigint) from public, anon, authenticated;

-- Update legacy RPCs to target soc.alerts directly for org `9try` and keep soc.rule_settings synced.
create or replace function public.crypto_detections(
  p_session_id uuid,
  p_status text default null,
  p_limit integer default 100
)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
  v_org uuid := soc.platform_org_id();
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 500);
begin
  return jsonb_build_object(
    'generated_at', now(),
    'items', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', d.id, 'event_id', d.event_id, 'rule_id', d.rule_id,
        'rule_title', r.title, 'title', d.title, 'severity', d.severity,
        'confidence', d.confidence, 'status', d.status, 'evidence', d.evidence,
        'fingerprint', d.fingerprint,
        'created_at', d.created_at, 'acknowledged_at', d.acknowledged_at,
        'acknowledged_by', d.acknowledged_by, 'closed_at', d.closed_at,
        'closed_by', d.closed_by, 'resolution', d.resolution,
        'event_type', e.event_type, 'event_time', e.event_time
      ) order by d.created_at desc, d.id desc), '[]'::jsonb)
      from (
        select * from soc.alerts
        where org_id = v_org and (p_status is null or status = p_status)
        order by created_at desc, id desc limit v_limit
      ) d
      left join soc.rules r on r.id = d.rule_id
      left join public.crypto_security_events e on e.id = d.event_id
    ),
    'counts', (
      select jsonb_build_object(
        'total', count(*),
        'open', count(*) filter (where status = 'open'),
        'acknowledged', count(*) filter (where status = 'acknowledged'),
        'closed', count(*) filter (where status = 'closed'),
        'critical', count(*) filter (where severity = 'critical'),
        'critical_open', count(*) filter (where severity = 'critical' and status = 'open')
      ) from soc.alerts where org_id = v_org
    ),
    'rules', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'title', r.title, 'description', r.description,
        'severity', r.severity, 'enabled', coalesce(s.enabled, r.enabled),
        'config', r.config || coalesce(s.config, '{}'::jsonb),
        'created_at', r.created_at
      ) order by length(r.id), r.id), '[]'::jsonb)
      from public.crypto_detection_rules r
      left join soc.rule_settings s on s.org_id = v_org and s.rule_id = r.id
    )
  );
end $$;

create or replace function public.crypto_ack_detection(p_session_id uuid, p_detection_id bigint)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  v_org uuid := soc.platform_org_id();
  v_alert soc.alerts;
begin
  update soc.alerts
  set status = 'acknowledged', acknowledged_at = now(), acknowledged_by = me, updated_at = now()
  where id = p_detection_id and org_id = v_org and status = 'open'
  returning * into v_alert;

  if v_alert.id is null then
    raise exception 'detection not found or already acknowledged' using errcode = 'P0002';
  end if;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'detection_acknowledged',
    'actor_id', me,
    'session_id', p_session_id,
    'decision', 'info',
    'metadata', jsonb_build_object('detection_id', p_detection_id)
  ));

  return jsonb_build_object('id', v_alert.id, 'status', v_alert.status);
end $$;

create or replace function public.crypto_close_detections(p_session_id uuid, p_ids bigint[], p_resolution text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  v_org uuid := soc.platform_org_id();
  v_closed bigint[];
begin
  if coalesce(length(trim(p_resolution)), 0) not between 3 and 300 then
    raise exception 'say in 3 to 300 characters why the detections are closed' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_ids), 0) not between 1 and 500 then
    raise exception 'close between 1 and 500 detections at once' using errcode = '22023';
  end if;

  with closed as (
    update soc.alerts
    set status = 'closed', closed_at = now(), closed_by = me, resolution = trim(p_resolution), updated_at = now()
    where org_id = v_org and id = any(p_ids) and status <> 'closed'
    returning id
  ) select coalesce(array_agg(id order by id), '{}') into v_closed from closed;

  if cardinality(v_closed) > 0 then
    perform private.append_crypto_event(jsonb_build_object(
      'source', 'dashboard', 'event_type', 'detections_closed', 'actor_id', me, 'session_id', p_session_id, 'decision', 'info',
      'metadata', jsonb_build_object('detection_ids', to_jsonb(v_closed), 'resolution', trim(p_resolution))
    ));
  end if;
  return jsonb_build_object('closed', cardinality(v_closed), 'ids', to_jsonb(v_closed));
end $$;

create or replace function public.crypto_set_detection_rule(p_session_id uuid, p_rule_id text, p_enabled boolean)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  v_org uuid := soc.platform_org_id();
  v_approval uuid;
  v_was_enabled boolean;
begin
  if p_enabled is null then
    raise exception 'enabled must be true or false' using errcode = '22023';
  end if;
  select enabled into v_was_enabled from soc.rule_effective(v_org, p_rule_id);
  if v_was_enabled is null then
    raise exception 'unknown rule' using errcode = 'P0002';
  end if;
  if p_enabled = false and p_rule_id in ('H6', 'H10', 'H14')
     and v_was_enabled
     and private.crypto_action_tier('rule_disable_critical') = 'dual' then
    v_approval := private.take_approval('rule_disable', p_rule_id, '{}'::jsonb, me);
  end if;

  insert into soc.rule_settings (org_id, rule_id, enabled, updated_by, updated_at)
  values (v_org, p_rule_id, p_enabled, me, now())
  on conflict (org_id, rule_id) do update
    set enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = now();

  update public.crypto_detection_rules set enabled = p_enabled where id = p_rule_id and enabled <> p_enabled;

  if v_was_enabled <> p_enabled then
    perform private.append_crypto_event(jsonb_build_object(
      'source', 'dashboard', 'event_type', 'detection_rule_changed', 'actor_id', me, 'session_id', p_session_id, 'decision', 'info',
      'metadata', jsonb_build_object('rule_id', p_rule_id, 'enabled', p_enabled, 'approval_id', v_approval)
    ));
  end if;
  return jsonb_build_object('rule_id', p_rule_id, 'enabled', p_enabled, 'approval_id', v_approval);
end $$;

-- Allow requesting soc_role_grant approvals through crypto_request_approval (keeping 4-arg signature).
create or replace function public.crypto_request_approval(
  p_session_id uuid,
  p_kind text,
  p_target text,
  p_reason text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  v_target text := trim(coalesce(p_target, ''));
  v_reason text := trim(coalesce(p_reason, ''));
  v_args jsonb := '{}'::jsonb;
  v_parts text[];
  v_org_id uuid;
  v_user_id uuid;
  v_role text;
  v_row public.crypto_approvals%rowtype;
begin
  if p_kind not in ('rule_disable', 'key_retire', 'soc_role_grant') then
    raise exception 'this action is not requested from the console' using errcode = '22023';
  end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then
    raise exception 'a reason of 3 to 300 characters is required' using errcode = '22023';
  end if;

  if p_kind = 'rule_disable' then
    if not exists (select 1 from soc.rules where id = v_target) then
      raise exception 'unknown rule' using errcode = 'P0002';
    end if;
  elsif p_kind = 'soc_role_grant' then
    -- Format: "<org_slug_or_uuid>:<user_uuid>:<owner|admin>"
    v_parts := string_to_array(v_target, ':');
    if coalesce(array_length(v_parts, 1), 0) <> 3 or v_parts[3] not in ('owner', 'admin')
       or v_parts[2] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'invalid soc_role_grant target' using errcode = '22023';
    end if;
    select o.id into v_org_id from soc.orgs o where o.slug = v_parts[1] or o.id::text = v_parts[1] limit 1;
    if v_org_id is null or not exists (
      select 1 from soc.members m where m.org_id = v_org_id and m.user_id = me and m.revoked_at is null and m.role in ('owner', 'admin')
    ) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    v_user_id := v_parts[2]::uuid;
    v_role := v_parts[3];
    v_target := v_org_id::text || ':' || v_user_id::text;
    v_args := jsonb_build_object('role', v_role);
  else
    if char_length(v_target) < 1 or char_length(v_target) > 120 then
      raise exception 'invalid target' using errcode = '22023';
    end if;
  end if;

  perform private.expire_stale_approvals();
  insert into public.crypto_approvals (kind, target, args, reason, requested_by)
  values (p_kind, v_target, v_args, v_reason, me)
  returning * into v_row;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard', 'event_type', 'approval_requested', 'actor_id', me, 'session_id', p_session_id,
    'decision', 'info', 'policy_version', 'crypto-soc-v2',
    'metadata', jsonb_build_object('approval_id', v_row.id, 'kind', v_row.kind, 'target', v_row.target, 'args', v_row.args, 'reason', v_row.reason, 'via', 'crypto')
  ));
  return private.approval_to_json(v_row);
end $$;

-- =============================================================================
-- 5. SQL Hunts H1..H13 (exact fingerprint & confidence parity with detect.js)
-- =============================================================================
create or replace function soc.confidence_of(p_count integer, p_threshold integer)
returns numeric
language sql immutable set search_path = '' as $$
  select round(least(0.95::numeric, 0.6::numeric + 0.12::numeric * (ln((p_count::numeric / greatest(p_threshold, 1)::numeric) + 1) / ln(2::numeric))), 2)
$$;

create or replace function soc.window_start_ms(p_time timestamptz, p_window_sec integer)
returns bigint
language sql immutable set search_path = '' as $$
  select ((trunc(extract(epoch from p_time) * 1000)::bigint) / (p_window_sec::bigint * 1000)) * (p_window_sec::bigint * 1000)
$$;

create or replace function soc.distinct_top5(p_vals text[])
returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce((
    select jsonb_agg(v order by first_ord)
    from (
      select v, min(ord) as first_ord
      from unnest(coalesce(p_vals, '{}'::text[])) with ordinality as u(v, ord)
      where v is not null and v <> ''
      group by v
      order by min(ord)
      limit 5
    ) s
  ), '[]'::jsonb)
$$;

revoke all on function soc.confidence_of(integer, integer) from public, anon, authenticated;
revoke all on function soc.window_start_ms(timestamptz, integer) from public, anon, authenticated;
revoke all on function soc.distinct_top5(text[]) from public, anon, authenticated;

-- Shared grouping & evidence builder for edge hunts (H1..H5, H7..H9, H11..H13).
create or replace function soc.eval_edge_hunt(
  p_org_id uuid,
  p_rule_id text,
  p_title_prefix text,
  p_group_kind text,
  p_default_threshold integer,
  p_default_window integer,
  p_from timestamptz,
  p_to timestamptz
) returns table(rule_id text, fingerprint text, title text, confidence numeric, evidence jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_rule record;
  v_threshold integer;
  v_window integer;
  v_budget numeric;
begin
  select * into v_rule from soc.rule_effective(p_org_id, p_rule_id);
  if v_rule.rule_id is null or not v_rule.enabled then
    return;
  end if;

  v_threshold := greatest(1, coalesce((v_rule.config->>'threshold')::integer, p_default_threshold));
  v_window := greatest(1, coalesce((v_rule.config->>'window_seconds')::integer, p_default_window));
  v_budget := coalesce((v_rule.config->>'budget_ms')::numeric, 1500);

  return query
  with matched as (
    select
      e.*,
      case p_group_kind
        when 'actor' then
          case when e.actor_ref is not null and e.actor_ref <> '' then 'actor:' || e.actor_ref
               else 'address:' || coalesce(nullif(e.ip_hash, ''), 'unknown') end
        when 'route' then 'route:' || coalesce(nullif(e.route, ''), 'unknown')
        else 'address:' || coalesce(nullif(e.ip_hash, ''), 'unknown')
      end as grp,
      soc.window_start_ms(e.event_time, v_window) as win_start
    from soc.events e
    where e.org_id = p_org_id
      and e.event_time >= p_from
      and e.event_time <= p_to
      and (
        (p_rule_id = 'H1'  and e.reason = 'dpop_key_mismatch')
        or (p_rule_id = 'H2'  and (e.reason = 'dpop_required' or (e.reason like 'dpop_invalid:%' and e.reason not in ('dpop_invalid:stale', 'dpop_invalid:issued_in_future'))))
        or (p_rule_id = 'H3'  and e.reason = 'admin_role_required:non_admin_token_request')
        or (p_rule_id = 'H4'  and e.reason = 'not_authorized:session_ended')
        or (p_rule_id = 'H5'  and e.status = 429 and e.route = '/crypto/api/token')
        or (p_rule_id = 'H7'  and e.reason in ('dpop_invalid:stale', 'dpop_invalid:issued_in_future'))
        or (p_rule_id = 'H8'  and e.reason = 'crypto_route_not_found')
        or (p_rule_id = 'H9'  and e.decision = 'allow' and coalesce(e.plane, '') <> 'public' and coalesce(e.latency_ms, 0) > v_budget)
        or (p_rule_id = 'H11' and e.reason = 'dpop_replayed')
        or (p_rule_id = 'H12' and e.event_type = 'auto_block_created')
        or (p_rule_id = 'H13' and coalesce(e.reason, '') ~ '^admin_token_invalid:(algorithm_not_allowed|algorithm_key_mismatch|unknown_kid|bad_signature|wrong_type|malformed)$')
      )
  ),
  grouped as (
    select
      m.grp,
      m.win_start,
      count(*)::integer as cnt,
      min(m.event_time) as first_seen,
      max(m.event_time) as last_seen,
      (array_agg(m.plane order by m.event_time asc, m.id asc))[1] as first_plane,
      (array_agg(m.ip_hash order by m.event_time asc, m.id asc))[1] as first_ip,
      (array_agg(m.actor_ref order by m.event_time asc, m.id asc))[1] as first_actor,
      array_agg(m.plane order by m.event_time asc, m.id asc) as planes_arr,
      array_agg(m.route order by m.event_time asc, m.id asc) as routes_arr,
      array_agg(m.reason order by m.event_time asc, m.id asc) as reasons_arr,
      array_agg(m.request_id order by m.event_time asc, m.id asc) as reqs_arr
    from matched m
    group by m.grp, m.win_start
    having count(*) >= v_threshold
  )
  select
    p_rule_id,
    p_rule_id || '|' || g.grp || '|' || g.win_start::text,
    p_title_prefix || ' ×' || g.cnt::text,
    soc.confidence_of(g.cnt, v_threshold),
    jsonb_build_object(
      'count', g.cnt,
      'threshold', v_threshold,
      'window_seconds', v_window,
      'window_start', to_char(to_timestamp(g.win_start / 1000.0) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'first_seen', g.first_seen,
      'last_seen', g.last_seen,
      'group', g.grp,
      'ip_hash', g.first_ip,
      'actor_hash', g.first_actor,
      'actor_ref', g.first_actor,
      'guard_key', case when g.first_ip is not null then (case when g.first_plane = 'sandbox' then 'sandbox' else 'api' end) || ':' || g.first_ip else null end,
      'planes', soc.distinct_top5(g.planes_arr),
      'routes', soc.distinct_top5(g.routes_arr),
      'reasons', soc.distinct_top5(g.reasons_arr),
      'request_ids', soc.distinct_top5(g.reqs_arr)
    )
  from grouped g;
end $$;
revoke all on function soc.eval_edge_hunt(uuid, text, text, text, integer, integer, timestamptz, timestamptz) from public, anon, authenticated;

-- Named per-rule SQL hunts matching soc.rules.impl_fn (H1..H5, H7..H9, H11..H13).
create or replace function soc.hunt_h1(p_org_id uuid, p_from timestamptz, p_to timestamptz)
returns table(rule_id text, fingerprint text, title text, confidence numeric, evidence jsonb)
language sql stable security definer set search_path = '' as $$
  select * from soc.eval_edge_hunt(p_org_id, 'H1', 'Token presented with another key', 'actor', 1, 300, p_from, p_to)
$$;

create or replace function soc.hunt_h2(p_org_id uuid, p_from timestamptz, p_to timestamptz)
returns table(rule_id text, fingerprint text, title text, confidence numeric, evidence jsonb)
language sql stable security definer set search_path = '' as $$
  select * from soc.eval_edge_hunt(p_org_id, 'H2', 'Missing or invalid DPoP proof', 'address', 3, 300, p_from, p_to)
$$;

create or replace function soc.hunt_h3(p_org_id uuid, p_from timestamptz, p_to timestamptz)
returns table(rule_id text, fingerprint text, title text, confidence numeric, evidence jsonb)
language sql stable security definer set search_path = '' as $$
  select * from soc.eval_edge_hunt(p_org_id, 'H3', 'Normal account asked for an admin token', 'actor', 1, 3600, p_from, p_to)
$$;

create or replace function soc.hunt_h4(p_org_id uuid, p_from timestamptz, p_to timestamptz)
returns table(rule_id text, fingerprint text, title text, confidence numeric, evidence jsonb)
language sql stable security definer set search_path = '' as $$
  select * from soc.eval_edge_hunt(p_org_id, 'H4', 'Ended admin session used again', 'actor', 1, 3600, p_from, p_to)
$$;

create or replace function soc.hunt_h5(p_org_id uuid, p_from timestamptz, p_to timestamptz)
returns table(rule_id text, fingerprint text, title text, confidence numeric, evidence jsonb)
language sql stable security definer set search_path = '' as $$
  select * from soc.eval_edge_hunt(p_org_id, 'H5', 'Token endpoint burst', 'address', 1, 300, p_from, p_to)
$$;

create or replace function soc.hunt_h7(p_org_id uuid, p_from timestamptz, p_to timestamptz)
returns table(rule_id text, fingerprint text, title text, confidence numeric, evidence jsonb)
language sql stable security definer set search_path = '' as $$
  select * from soc.eval_edge_hunt(p_org_id, 'H7', 'Proof clock skew', 'address', 3, 300, p_from, p_to)
$$;

create or replace function soc.hunt_h8(p_org_id uuid, p_from timestamptz, p_to timestamptz)
returns table(rule_id text, fingerprint text, title text, confidence numeric, evidence jsonb)
language sql stable security definer set search_path = '' as $$
  select * from soc.eval_edge_hunt(p_org_id, 'H8', 'Unknown routes probed', 'address', 5, 300, p_from, p_to)
$$;

create or replace function soc.hunt_h9(p_org_id uuid, p_from timestamptz, p_to timestamptz)
returns table(rule_id text, fingerprint text, title text, confidence numeric, evidence jsonb)
language sql stable security definer set search_path = '' as $$
  select * from soc.eval_edge_hunt(p_org_id, 'H9', 'Slow protected requests', 'route', 3, 900, p_from, p_to)
$$;

create or replace function soc.hunt_h11(p_org_id uuid, p_from timestamptz, p_to timestamptz)
returns table(rule_id text, fingerprint text, title text, confidence numeric, evidence jsonb)
language sql stable security definer set search_path = '' as $$
  select * from soc.eval_edge_hunt(p_org_id, 'H11', 'DPoP proof replayed', 'actor', 1, 300, p_from, p_to)
$$;

create or replace function soc.hunt_h12(p_org_id uuid, p_from timestamptz, p_to timestamptz)
returns table(rule_id text, fingerprint text, title text, confidence numeric, evidence jsonb)
language sql stable security definer set search_path = '' as $$
  select * from soc.eval_edge_hunt(p_org_id, 'H12', 'Caller blocked after failed checks', 'address', 1, 300, p_from, p_to)
$$;

create or replace function soc.hunt_h13(p_org_id uuid, p_from timestamptz, p_to timestamptz)
returns table(rule_id text, fingerprint text, title text, confidence numeric, evidence jsonb)
language sql stable security definer set search_path = '' as $$
  select * from soc.eval_edge_hunt(p_org_id, 'H13', 'Forged or downgraded tokens', 'address', 3, 300, p_from, p_to)
$$;

-- H10: SQL join between soc.events (edge) and public.crypto_security_events (hash chain).
create or replace function soc.hunt_h10(
  p_org_id uuid,
  p_from timestamptz,
  p_to timestamptz,
  p_now timestamptz default now(),
  p_covered_from timestamptz default null
) returns table(rule_id text, fingerprint text, title text, confidence numeric, evidence jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_rule record;
  v_since timestamptz;
  v_covered timestamptz;
  v_from timestamptz;
  v_until timestamptz := least(p_to, p_now - interval '120 seconds');
  v_chained_writes constant text[] := array[
    'token_issued', 'block_created', 'block_removed', 'key_rotated', 'key_retired',
    'session_revoked', 'sessions_revoked', 'detection_acknowledged', 'detections_closed',
    'detection_rule_changed', 'audit_sealed', 'audit_key_rotated', 'run_recorded',
    'account_changed', 'account_viewed', 'evidence_recorded', 'audit_batch_verified',
    'app_admin_write', 'app_admin_delete_account', 'app_admin_member_viewed',
    'admin_events_reviewed', 'approval_requested', 'approval_decided', 'approval_cancelled'
  ];
begin
  if p_org_id <> soc.platform_org_id() then
    return;
  end if;

  select * into v_rule from soc.rule_effective(p_org_id, 'H10');
  if v_rule.rule_id is null or not v_rule.enabled then
    return;
  end if;

  select s.request_ids_since into v_since from private.crypto_settings s where s.singleton;
  v_covered := coalesce(
    p_covered_from,
    (select min(e.event_time) from soc.events e where e.org_id = p_org_id and e.source_kind = 'edge')
  );
  if v_covered is null then
    return;
  end if;

  v_from := greatest(p_from, v_covered, coalesce(v_since, '-infinity'::timestamptz));
  if v_until < v_from then
    return;
  end if;

  -- Missing: allowed gateway writes without a matching chained event.
  return query
  with missing as (
    select e.*, soc.window_start_ms(e.event_time, 3600) as win_start
    from soc.events e
    where e.org_id = p_org_id
      and e.source_kind = 'edge'
      and e.decision = 'allow'
      and e.event_type = any(v_chained_writes)
      and e.request_id is not null
      and e.event_time >= v_from
      and e.event_time <= v_until
      and not exists (
        select 1 from public.crypto_security_events c
        where c.request_id = e.request_id
      )
  )
  select
    'H10'::text,
    'H10|missing|' || m.win_start::text,
    count(*)::text || ' gateway write' || case when count(*) = 1 then '' else 's' end || ' without a chained event',
    0.7::numeric,
    jsonb_build_object(
      'kind', 'missing',
      'count', count(*)::integer,
      'window_start', to_char(to_timestamp(m.win_start / 1000.0) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'compared_from', v_from,
      'compared_until', v_until,
      'event_types', soc.distinct_top5(array_agg(m.event_type order by m.event_time, m.id)),
      'request_ids', soc.distinct_top5(array_agg(m.request_id order by m.event_time, m.id)),
      'chain_event_ids', '[]'::jsonb
    )
  from missing m
  group by m.win_start;

  -- Unknown: chained admin events with a session_id whose request_id never appeared at the edge.
  return query
  with unknown as (
    select c.*, soc.window_start_ms(c.event_time, 3600) as win_start
    from public.crypto_security_events c
    where c.session_id is not null
      and c.event_time >= v_from
      and c.event_time <= v_until
      and (
        c.request_id is null
        or not exists (
          select 1 from soc.events e
          where e.org_id = p_org_id
            and e.source_kind = 'edge'
            and e.request_id = c.request_id
        )
      )
  )
  select
    'H10'::text,
    'H10|unknown|' || u.win_start::text,
    count(*)::text || ' chained admin event' || case when count(*) = 1 then '' else 's' end || ' the gateway never saw',
    0.85::numeric,
    jsonb_build_object(
      'kind', 'unknown',
      'count', count(*)::integer,
      'window_start', to_char(to_timestamp(u.win_start / 1000.0) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'compared_from', v_from,
      'compared_until', v_until,
      'event_types', soc.distinct_top5(array_agg(u.event_type order by u.event_time, u.id)),
      'request_ids', soc.distinct_top5(array_agg(u.request_id order by u.event_time, u.id)),
      'chain_event_ids', coalesce((
        select jsonb_agg(cid order by first_ord)
        from (
          select cid, min(ord) as first_ord
          from unnest(array_agg(u.id order by u.event_time, u.id)) with ordinality as x(cid, ord)
          group by cid order by min(ord) limit 5
        ) s
      ), '[]'::jsonb)
    )
  from unknown u
  group by u.win_start;
end $$;

revoke all on function soc.hunt_h1(uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function soc.hunt_h2(uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function soc.hunt_h3(uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function soc.hunt_h4(uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function soc.hunt_h5(uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function soc.hunt_h7(uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function soc.hunt_h8(uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function soc.hunt_h9(uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function soc.hunt_h10(uuid, timestamptz, timestamptz, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function soc.hunt_h11(uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function soc.hunt_h12(uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function soc.hunt_h13(uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- Runs all enabled SQL hunts for an org over [p_from, p_to] + H6 chain verification for the platform org.
create or replace function soc.run_org_hunts(
  p_org_id uuid,
  p_from timestamptz,
  p_to timestamptz,
  p_now timestamptz default now(),
  p_covered_from timestamptz default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_hit record;
  v_id bigint;
  v_outcome text;
  v_ids bigint[] := '{}';
  v_updated bigint[] := '{}';
  v_rules text[] := '{}';
  v_matched text[] := '{}';
  v_found integer := 0;
  v_skipped integer := 0;
  v_scanned integer;
  v_chain jsonb := jsonb_build_object('ok', true, 'checked', 0, 'first_bad_event_id', null);
  v_problem text;
  v_bad text;
begin
  select count(*)::integer into v_scanned
  from soc.events e
  where e.org_id = p_org_id and e.event_time >= p_from and e.event_time <= p_to;

  for v_hit in
    select * from soc.hunt_h1(p_org_id, p_from, p_to)
    union all select * from soc.hunt_h2(p_org_id, p_from, p_to)
    union all select * from soc.hunt_h3(p_org_id, p_from, p_to)
    union all select * from soc.hunt_h4(p_org_id, p_from, p_to)
    union all select * from soc.hunt_h5(p_org_id, p_from, p_to)
    union all select * from soc.hunt_h7(p_org_id, p_from, p_to)
    union all select * from soc.hunt_h8(p_org_id, p_from, p_to)
    union all select * from soc.hunt_h9(p_org_id, p_from, p_to)
    union all select * from soc.hunt_h10(p_org_id, p_from, p_to, p_now, p_covered_from)
    union all select * from soc.hunt_h11(p_org_id, p_from, p_to)
    union all select * from soc.hunt_h12(p_org_id, p_from, p_to)
    union all select * from soc.hunt_h13(p_org_id, p_from, p_to)
  loop
    v_found := v_found + 1;
    if not (v_hit.rule_id = any(v_matched)) then
      v_matched := v_matched || v_hit.rule_id;
    end if;
    v_id := null;
    v_outcome := null;
    select alert_id, outcome into v_id, v_outcome
    from soc.raise_alert(p_org_id, v_hit.rule_id, v_hit.fingerprint, v_hit.title, v_hit.confidence, v_hit.evidence);
    if v_outcome = 'inserted' then
      v_ids := v_ids || v_id;
      if not (v_hit.rule_id = any(v_rules)) then v_rules := v_rules || v_hit.rule_id; end if;
    elsif v_outcome = 'updated' then
      v_updated := v_updated || v_id;
      v_skipped := v_skipped + 1;
    else
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  if p_org_id = soc.platform_org_id() then
    v_chain := private.crypto_chain_status();
    if not (v_chain->>'ok')::boolean then
      v_id := null;
      v_outcome := null;
      v_problem := coalesce(v_chain->>'problem', 'link');
      v_bad := coalesce(v_chain->>'first_bad_event_id', v_problem);
      select alert_id, outcome into v_id, v_outcome
      from soc.raise_alert(
        p_org_id,
        'H6',
        'H6|chain|' || v_bad,
        case
          when v_problem = 'head_mismatch' then 'Security log tail truncated (head mismatch)'
          when v_problem = 'leaf_gap' then 'Security log leaf index gap at event #' || v_bad
          else 'Security log chain broken at event #' || v_bad
        end,
        1,
        jsonb_build_object(
          'problem', v_problem,
          'first_bad_event_id', (v_chain->>'first_bad_event_id')::bigint,
          'checked', (v_chain->>'checked')::integer,
          'computed_head', v_chain->>'computed_head',
          'stored_head', v_chain->>'stored_head'
        )
      );
      if v_outcome = 'inserted' then
        v_ids := v_ids || v_id;
        if not ('H6' = any(v_rules)) then v_rules := v_rules || 'H6'::text; end if;
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'swept_at', p_now,
    'edge_available', true,
    'scanned', jsonb_build_object(
      'edge_events', v_scanned,
      'edge_truncated', false,
      'chain_events', coalesce((v_chain->>'checked')::integer, 0),
      'window_seconds', greatest(1, floor(extract(epoch from (p_to - p_from)))::integer)
    ),
    'found', v_found,
    'matched', to_jsonb(v_matched),
    'inserted', cardinality(v_ids),
    'updated', cardinality(v_updated),
    'skipped', v_skipped,
    'rules', to_jsonb(v_rules),
    'ids', to_jsonb(v_ids),
    'chain', jsonb_build_object(
      'ok', coalesce((v_chain->>'ok')::boolean, true),
      'problem', v_chain->>'problem',
      'checked', coalesce((v_chain->>'checked')::integer, 0),
      'first_bad_event_id', (v_chain->>'first_bad_event_id')::bigint
    ),
    'sealed', 0
  );
end $$;
revoke all on function soc.run_org_hunts(uuid, timestamptz, timestamptz, timestamptz, timestamptz) from public, anon, authenticated;

-- =============================================================================
-- 6. Continuous jobs, platform action queue, private.soc_tick() & pg_cron
-- =============================================================================
create table if not exists soc.jobs (
  name text primary key check (char_length(name) between 1 and 80),
  kind text not null check (kind in ('pg_cron', 'worker_cron', 'hunt')),
  org_id uuid references soc.orgs(id) on delete cascade,
  expected_interval_seconds integer not null default 120 check (expected_interval_seconds >= 0),
  watermark_id bigint not null default 0,
  watermark_time timestamptz,
  last_started_at timestamptz,
  last_ok_at timestamptz,
  last_error_at timestamptz,
  last_error text,
  last_duration_ms integer,
  run_count bigint not null default 0,
  metadata jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists soc.platform_actions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references soc.orgs(id) on delete cascade,
  action text not null check (action in ('guard_block', 'guard_unblock', 'revoke_sessions', 'rotate_key')),
  target text not null check (char_length(target) between 1 and 200),
  params jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed', 'cancelled')),
  requested_by uuid references auth.users(id) on delete set null,
  result jsonb,
  error text,
  created_at timestamptz not null default now(),
  executed_at timestamptz
);
create index if not exists soc_platform_actions_pending_idx on soc.platform_actions(created_at asc) where status = 'pending';

alter table soc.jobs enable row level security;
alter table soc.platform_actions enable row level security;
revoke all on table soc.jobs, soc.platform_actions from public, anon, authenticated;

insert into soc.jobs (name, kind, org_id, expected_interval_seconds)
values
  ('soc-tick', 'pg_cron', null, 120),
  ('soc-retention', 'pg_cron', null, 7200),
  ('worker-cron', 'worker_cron', null, 180),
  ('hunts:9try', 'hunt', soc.platform_org_id(), 120),
  ('hunts:lab', 'hunt', (select id from soc.orgs where slug = 'lab' limit 1), 120)
on conflict (name) do nothing;

-- Minute Postgres tick: expire stale approvals, run incremental org hunts, check H23 stalled jobs.
create or replace function private.soc_tick(p_now timestamptz default now())
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_start timestamptz := clock_timestamp();
  v_org record;
  v_job soc.jobs%rowtype;
  v_max_id bigint;
  v_from timestamptz;
  v_res jsonb;
  v_orgs_run integer := 0;
  v_alerts_inserted integer := 0;
  v_stalled record;
  v_stalled_count integer := 0;
  v_hour_bucket bigint := soc.window_start_ms(p_now, 3600);
  v_dur integer;
begin
  update soc.jobs set last_started_at = p_now, updated_at = p_now where name = 'soc-tick';

  perform private.expire_stale_approvals();

  for v_org in select * from soc.orgs where enabled order by slug loop
    insert into soc.jobs (name, kind, org_id, expected_interval_seconds)
    values ('hunts:' || v_org.slug, 'hunt', v_org.id, 120)
    on conflict (name) do nothing;

    select * into v_job from soc.jobs where name = 'hunts:' || v_org.slug for update;
    select coalesce(max(e.id), v_job.watermark_id) into v_max_id
    from soc.events e where e.org_id = v_org.id;

    -- Run when new events arrived, or every 5 minutes for the platform org (H6/H10 settle).
    if v_max_id > v_job.watermark_id
       or v_job.last_ok_at is null
       or (v_org.kind = 'platform' and v_job.last_ok_at < p_now - interval '5 minutes') then
      v_from := coalesce(v_job.watermark_time - interval '1 hour', p_now - interval '24 hours');
      v_res := soc.run_org_hunts(v_org.id, v_from, p_now, p_now);
      v_orgs_run := v_orgs_run + 1;
      v_alerts_inserted := v_alerts_inserted + coalesce((v_res->>'inserted')::integer, 0);

      update soc.jobs
      set watermark_id = v_max_id,
          watermark_time = p_now,
          last_started_at = p_now,
          last_ok_at = p_now,
          last_error = null,
          run_count = run_count + 1,
          metadata = jsonb_build_object('inserted', v_res->'inserted', 'updated', v_res->'updated', 'scanned', v_res->'scanned'),
          updated_at = p_now
      where name = 'hunts:' || v_org.slug;
    else
      update soc.jobs
      set last_ok_at = p_now,
          run_count = run_count + 1,
          updated_at = p_now
      where name = 'hunts:' || v_org.slug;
    end if;
  end loop;

  -- H23: raise alert if any active job that previously reported a heartbeat is overdue (> 3× expected interval).
  for v_stalled in
    select j.name, j.kind, j.expected_interval_seconds, j.last_ok_at,
           extract(epoch from (p_now - j.last_ok_at))::integer as age_seconds
    from soc.jobs j
    left join soc.orgs o on o.id = j.org_id
    where j.name <> 'soc-tick'
      and (j.org_id is null or o.enabled)
      and j.expected_interval_seconds > 0
      and j.last_ok_at is not null
      and j.last_ok_at < p_now - make_interval(secs => j.expected_interval_seconds * 3)
  loop
    v_stalled_count := v_stalled_count + 1;
    perform soc.raise_alert(
      soc.platform_org_id(),
      'H23',
      'H23|job|' || v_stalled.name || '|' || v_hour_bucket::text,
      'Scheduled SOC job stalled: ' || v_stalled.name,
      0.9,
      jsonb_build_object(
        'job', v_stalled.name,
        'kind', v_stalled.kind,
        'expected_interval_seconds', v_stalled.expected_interval_seconds,
        'last_ok_at', v_stalled.last_ok_at,
        'age_seconds', v_stalled.age_seconds,
        'count', 1
      )
    );
  end loop;

  v_dur := floor(extract(epoch from (clock_timestamp() - v_start)) * 1000)::integer;
  update soc.jobs
  set last_ok_at = p_now,
      last_error = null,
      last_duration_ms = v_dur,
      run_count = run_count + 1,
      metadata = jsonb_build_object('orgs_run', v_orgs_run, 'alerts_inserted', v_alerts_inserted, 'stalled_jobs', v_stalled_count),
      updated_at = p_now
  where name = 'soc-tick';

  return jsonb_build_object(
    'ok', true,
    'ran_at', p_now,
    'duration_ms', v_dur,
    'orgs_run', v_orgs_run,
    'alerts_inserted', v_alerts_inserted,
    'stalled_jobs', v_stalled_count
  );
end $$;
revoke all on function private.soc_tick(timestamptz) from public, anon, authenticated;

-- Hourly retention: prune expired soc.events in bounded batches (<= 10,000 per org) + stale gw_nonces.
create or replace function private.soc_retention(p_now timestamptz default now(), p_batch_limit integer default 10000)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_start timestamptz := clock_timestamp();
  v_org record;
  v_deleted integer := 0;
  v_step integer;
  v_limit integer := least(greatest(coalesce(p_batch_limit, 10000), 1), 50000);
  v_nonces integer := 0;
  v_dur integer;
begin
  update soc.jobs set last_started_at = p_now, updated_at = p_now where name = 'soc-retention';

  for v_org in select id, slug, retention_days from soc.orgs loop
    with doomed as (
      select id from soc.events
      where org_id = v_org.id
        and event_time < p_now - make_interval(days => v_org.retention_days)
      order by event_time asc, id asc
      limit v_limit
    ),
    gone as (
      delete from soc.events e using doomed d where e.id = d.id returning 1
    )
    select count(*)::integer into v_step from gone;
    v_deleted := v_deleted + v_step;
  end loop;

  with gone_n as (
    delete from private.gw_nonces where created_at < p_now - interval '1 hour' returning 1
  )
  select count(*)::integer into v_nonces from gone_n;

  v_dur := floor(extract(epoch from (clock_timestamp() - v_start)) * 1000)::integer;
  update soc.jobs
  set last_ok_at = p_now,
      last_error = null,
      last_duration_ms = v_dur,
      run_count = run_count + 1,
      metadata = jsonb_build_object('events_deleted', v_deleted, 'nonces_deleted', v_nonces),
      updated_at = p_now
  where name = 'soc-retention';

  return jsonb_build_object('ok', true, 'events_deleted', v_deleted, 'nonces_deleted', v_nonces, 'duration_ms', v_dur);
end $$;
revoke all on function private.soc_retention(timestamptz, integer) from public, anon, authenticated;

-- Schedule pg_cron jobs.
select cron.schedule('soc-tick', '* * * * *', 'select private.soc_tick();');
select cron.schedule('soc-retention', '23 * * * *', 'select private.soc_retention();');

-- =============================================================================
-- 7. Service identity `svc:cron` RPCs (authenticated strictly through public.gw)
-- =============================================================================
create or replace function private.assert_service_principal(p_expected text)
returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ctx jsonb := private.gw_ctx();
begin
  if v_ctx is null or v_ctx->>'kind' <> 'service' or v_ctx->>'subject' <> p_expected then
    raise exception 'not authorized: service principal % required', p_expected using errcode = '42501';
  end if;
  return v_ctx->>'subject';
end $$;
revoke all on function private.assert_service_principal(text) from public, anon, authenticated;

-- 7.1 Ingest a chained + CryptoKeyStore-signed batch of edge telemetry rows into org `9try`.
create or replace function public.soc_svc_edge_ingest(
  p_source_id text,
  p_events jsonb,
  p_batch_digest text default null,
  p_signature text default null,
  p_kid text default null,
  p_alg text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid := soc.platform_org_id();
  v_source text := trim(coalesce(nullif(p_source_id, ''), 'cf-edge'));
  v_stream soc.edge_stream%rowtype;
  v_item jsonb;
  v_seq bigint;
  v_first_seq bigint;
  v_last_seq bigint;
  v_first_prev text := '';
  v_last_hash text := '';
  v_expected_seq bigint;
  v_expected_prev text;
  v_gap boolean := false;
  v_accepted integer := 0;
  v_duplicate integer := 0;
  v_batch_id uuid;
  v_digest text;
  v_time timestamptz;
begin
  perform private.assert_service_principal('svc:cron');

  if char_length(v_source) not between 1 and 80 then
    raise exception 'invalid source_id' using errcode = '22023';
  end if;
  if p_events is null or jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 500 then
    raise exception 'p_events must be a JSON array of at most 500 events' using errcode = '22023';
  end if;
  if jsonb_array_length(p_events) = 0 then
    return jsonb_build_object('accepted', 0, 'duplicate', 0, 'gap_detected', false);
  end if;

  if p_alg is not null and not private.crypto_alg_allowed('edge-batch', p_alg) then
    raise exception 'edge batch algorithm not allowed' using errcode = '22023';
  end if;

  insert into soc.edge_stream (org_id, source_id) values (v_org, v_source) on conflict do nothing;
  select * into v_stream from soc.edge_stream where org_id = v_org and source_id = v_source for update;
  v_expected_seq := v_stream.last_seq;
  v_expected_prev := v_stream.last_hash;

  -- Compute batch bounds and digest.
  select
    min((x->>'seq')::bigint),
    max((x->>'seq')::bigint)
  into v_first_seq, v_last_seq
  from jsonb_array_elements(p_events) x;

  if v_first_seq is null or v_first_seq < 1 then
    raise exception 'each edge event requires a positive seq' using errcode = '22023';
  end if;

  v_first_prev := coalesce((select x->>'prev_hash' from jsonb_array_elements(p_events) x order by (x->>'seq')::bigint asc limit 1), '');
  v_last_hash := coalesce((select x->>'row_hash' from jsonb_array_elements(p_events) x order by (x->>'seq')::bigint desc limit 1), '');
  v_digest := coalesce(nullif(p_batch_digest, ''), encode(extensions.digest(p_events::text, 'sha256'), 'hex'));

  insert into soc.edge_batches (
    org_id, source_id, from_seq, to_seq, event_count, first_prev_hash, last_hash, batch_digest, signature, kid, alg
  ) values (
    v_org, v_source, v_first_seq, v_last_seq, jsonb_array_length(p_events), v_first_prev, v_last_hash, v_digest, p_signature, p_kid, p_alg
  )
  on conflict (org_id, source_id, from_seq, to_seq) do update
    set signature = coalesce(soc.edge_batches.signature, excluded.signature)
  returning id into v_batch_id;

  for v_item in
    select x from jsonb_array_elements(p_events) x order by (x->>'seq')::bigint asc
  loop
    v_seq := (v_item->>'seq')::bigint;
    if v_seq is null or v_seq < 1 then
      raise exception 'event seq must be positive' using errcode = '22023';
    end if;

    -- Verify contiguous chain only for events newer than what the stream already accepted.
    if v_seq > v_expected_seq then
      if v_expected_seq > 0 and (v_seq <> v_expected_seq + 1 or coalesce(v_item->>'prev_hash', '') <> v_expected_prev) then
        v_gap := true;
      end if;
      v_expected_seq := v_seq;
      v_expected_prev := coalesce(v_item->>'row_hash', '');
    end if;

    v_time := case
      when (v_item->>'event_time') ~ '^[0-9]+$' then to_timestamp((v_item->>'event_time')::bigint / 1000.0)
      else coalesce((v_item->>'event_time')::timestamptz, now())
    end;

    insert into soc.events (
      org_id, source_kind, source_id, source_seq, event_time, request_id, source, event_type,
      plane, route, method, status, decision, reason, stage, actor_ref, ip_hash, session_id,
      proof_status, token_type, token_alg, token_kid, policy_id, policy_version,
      backend_object_authz, tls_version, tls_cipher, country, asn, latency_ms, body_hash,
      prev_hash, row_hash, batch_id
    ) values (
      v_org, 'edge', v_source, v_seq, v_time, v_item->>'request_id',
      coalesce(nullif(v_item->>'source', ''), 'edge'),
      coalesce(nullif(v_item->>'event_type', ''), 'crypto_api_request'),
      v_item->>'plane', v_item->>'route', v_item->>'method',
      nullif(v_item->>'status', '')::integer,
      v_item->>'decision', v_item->>'reason', v_item->>'stage',
      coalesce(nullif(v_item->>'actor_ref', ''), nullif(v_item->>'actor_hash', '')),
      v_item->>'ip_hash', v_item->>'session_id',
      coalesce(v_item->>'proof_status', v_item->>'dpop_status'),
      v_item->>'token_type', v_item->>'token_alg', v_item->>'token_kid',
      v_item->>'policy_id', v_item->>'policy_version',
      v_item->>'backend_object_authz', v_item->>'tls_version', v_item->>'tls_cipher',
      v_item->>'country', nullif(v_item->>'asn', '')::integer,
      nullif(v_item->>'latency_ms', '')::real, v_item->>'body_hash',
      v_item->>'prev_hash', v_item->>'row_hash', v_batch_id
    )
    on conflict (org_id, source_kind, source_id, source_seq) do nothing;

    if found then
      v_accepted := v_accepted + 1;
    else
      v_duplicate := v_duplicate + 1;
    end if;
  end loop;

  if v_gap then
    perform soc.raise_alert(
      v_org,
      'H6',
      'H6|edge_stream|' || v_source || '|' || v_first_seq::text,
      'Edge telemetry stream gap or hash mismatch on ' || v_source,
      0.95,
      jsonb_build_object(
        'source_id', v_source,
        'prev_last_seq', v_stream.last_seq,
        'prev_last_hash', v_stream.last_hash,
        'batch_from_seq', v_first_seq,
        'batch_to_seq', v_last_seq,
        'batch_first_prev_hash', v_first_prev,
        'count', 1
      )
    );
  end if;

  update soc.edge_stream
  set last_seq = greatest(last_seq, v_expected_seq),
      last_hash = case when v_expected_seq > last_seq then v_expected_prev else last_hash end,
      gap_count = gap_count + case when v_gap then 1 else 0 end,
      updated_at = now()
  where org_id = v_org and source_id = v_source;

  return jsonb_build_object(
    'accepted', v_accepted,
    'duplicate', v_duplicate,
    'from_seq', v_first_seq,
    'to_seq', v_last_seq,
    'last_seq', greatest(v_stream.last_seq, v_expected_seq),
    'gap_detected', v_gap,
    'batch_id', v_batch_id
  );
end $$;

-- 7.2 Merkle head for svc:cron STH signing.
create or replace function public.soc_svc_merkle_head(p_since bigint default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_size bigint;
  v_last_id bigint;
  v_root text;
  v_proof text[] := array[]::text[];
begin
  perform private.assert_service_principal('svc:cron');

  select coalesce(c.last_leaf_index + 1, 0), c.last_event_id into v_size, v_last_id
  from private.crypto_event_chain c where c.singleton;
  v_size := coalesce(v_size, 0);

  if v_size = 0 then
    return jsonb_build_object('tree_size', 0, 'root_hash', null, 'last_event_id', null, 'consistency', '[]'::jsonb);
  end if;

  v_root := private.crypto_merkle_root(v_size);
  if p_since is not null and p_since >= 1 and p_since < v_size then
    v_proof := private.crypto_merkle_consistency(p_since, v_size);
  end if;

  return jsonb_build_object(
    'tree_size', v_size,
    'root_hash', v_root,
    'last_event_id', v_last_id,
    'consistency', to_jsonb(v_proof)
  );
end $$;

-- 7.3 Merkle consistency proof for svc:cron.
create or replace function public.soc_svc_merkle_consistency(p_first bigint, p_second bigint)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_size bigint;
begin
  perform private.assert_service_principal('svc:cron');

  select coalesce(c.last_leaf_index + 1, 0) into v_size from private.crypto_event_chain c where c.singleton;
  if p_first is null or p_second is null or p_first < 1 or p_first > p_second or p_second > coalesce(v_size, 0) then
    raise exception 'consistency sizes out of range' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'first', p_first,
    'second', p_second,
    'first_root', private.crypto_merkle_root(p_first),
    'second_root', private.crypto_merkle_root(p_second),
    'consistency', to_jsonb(private.crypto_merkle_consistency(p_first, p_second))
  );
end $$;

-- 7.4 Record a Signed Tree Head from svc:cron.
create or replace function public.soc_svc_record_sth(
  p_tree_size bigint,
  p_root_hash text,
  p_timestamp_ms bigint,
  p_signature text,
  p_kid text,
  p_alg text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_expected text;
  v_id bigint;
begin
  perform private.assert_service_principal('svc:cron');

  if p_tree_size is null or p_tree_size < 1 or coalesce(p_root_hash, '') !~ '^[0-9a-f]{64}$'
     or p_timestamp_ms is null or p_timestamp_ms < 1
     or coalesce(length(p_signature), 0) not between 16 and 2048
     or coalesce(length(p_kid), 0) not between 1 and 120
     or not private.crypto_alg_allowed('audit', p_alg) then
    raise exception 'malformed signed tree head' using errcode = '22023';
  end if;

  v_expected := private.crypto_merkle_root(p_tree_size);
  if v_expected is distinct from p_root_hash then
    raise exception 'tree head root does not match stored Merkle tree' using errcode = '22023';
  end if;

  insert into public.crypto_sths (tree_size, root_hash, timestamp_ms, signature, kid, alg)
  values (p_tree_size, p_root_hash, p_timestamp_ms, p_signature, p_kid, p_alg)
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'tree_size', p_tree_size, 'root_hash', p_root_hash, 'timestamp_ms', p_timestamp_ms, 'kid', p_kid, 'alg', p_alg);
end $$;

-- 7.5 Fetch pending platform actions for Worker cron to execute against Edge DOs.
create or replace function public.soc_svc_pending_platform_actions(p_limit integer default 5)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 5), 1), 10);
  v_items jsonb;
begin
  perform private.assert_service_principal('svc:cron');

  with picked as (
    select id from soc.platform_actions
    where status = 'pending'
    order by created_at asc
    limit v_limit
    for update skip locked
  ),
  claimed as (
    update soc.platform_actions a
    set status = 'running'
    from picked p
    where a.id = p.id
    returning a.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'org_id', c.org_id, 'action', c.action, 'target', c.target, 'params', c.params, 'created_at', c.created_at
  ) order by c.created_at asc), '[]'::jsonb)
  into v_items
  from claimed c;

  return jsonb_build_object('items', v_items);
end $$;

-- 7.6 Record execution result of a platform action.
create or replace function public.soc_svc_action_result(
  p_action_id uuid,
  p_ok boolean,
  p_result jsonb default '{}'::jsonb,
  p_error text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row soc.platform_actions%rowtype;
begin
  perform private.assert_service_principal('svc:cron');

  update soc.platform_actions
  set status = case when p_ok then 'done' else 'failed' end,
      result = coalesce(p_result, '{}'::jsonb),
      error = left(p_error, 300),
      executed_at = now()
  where id = p_action_id
  returning * into v_row;

  if v_row.id is null then
    raise exception 'platform action not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object('id', v_row.id, 'status', v_row.status, 'executed_at', v_row.executed_at);
end $$;

-- 7.7 Record Worker cron heartbeat (and raise H6 immediately if an STH consistency conflict occurred).
create or replace function public.soc_svc_heartbeat(
  p_job text,
  p_ok boolean,
  p_duration_ms integer default null,
  p_meta jsonb default '{}'::jsonb,
  p_error text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := trim(coalesce(nullif(p_job, ''), 'worker-cron'));
  v_now timestamptz := now();
  v_conflict jsonb;
begin
  perform private.assert_service_principal('svc:cron');

  if v_name not in ('worker-cron') then
    raise exception 'unknown worker job' using errcode = '22023';
  end if;

  insert into soc.jobs (name, kind, expected_interval_seconds)
  values (v_name, 'worker_cron', 180)
  on conflict (name) do nothing;

  update soc.jobs
  set last_started_at = v_now,
      last_ok_at = case when p_ok then v_now else last_ok_at end,
      last_error_at = case when not p_ok then v_now else last_error_at end,
      last_error = case when not p_ok then left(coalesce(p_error, 'failed'), 300) else null end,
      last_duration_ms = p_duration_ms,
      run_count = run_count + 1,
      metadata = coalesce(p_meta, '{}'::jsonb),
      updated_at = v_now
  where name = v_name;

  if coalesce(p_meta, '{}'::jsonb) ? 'sth_conflict' and jsonb_typeof(p_meta->'sth_conflict') = 'object' then
    v_conflict := p_meta->'sth_conflict';
    perform soc.raise_alert(
      soc.platform_org_id(),
      'H6',
      'H6|sth|' || coalesce(v_conflict->>'reason', 'conflict') || '|' || coalesce(v_conflict->>'last_tree_size', '0') || '|' || coalesce(v_conflict->>'observed_tree_size', '0'),
      'Transparency tree consistency failed (' || coalesce(v_conflict->>'reason', 'conflict') || ')',
      1,
      v_conflict || jsonb_build_object('source', 'worker_cron', 'count', 1)
    );
  end if;

  return jsonb_build_object('job', v_name, 'ok', p_ok, 'recorded_at', v_now);
end $$;

revoke all on function public.soc_svc_edge_ingest(text, jsonb, text, text, text, text) from public, anon, authenticated;
revoke all on function public.soc_svc_merkle_head(bigint) from public, anon, authenticated;
revoke all on function public.soc_svc_merkle_consistency(bigint, bigint) from public, anon, authenticated;
revoke all on function public.soc_svc_record_sth(bigint, text, bigint, text, text, text) from public, anon, authenticated;
revoke all on function public.soc_svc_pending_platform_actions(integer) from public, anon, authenticated;
revoke all on function public.soc_svc_action_result(uuid, boolean, jsonb, text) from public, anon, authenticated;
revoke all on function public.soc_svc_heartbeat(text, boolean, integer, jsonb, text) from public, anon, authenticated;

-- =============================================================================
-- 8. User-facing multi-org SOC RPCs (strict per-org isolation -> 42501 for outsiders)
-- =============================================================================
create or replace function soc.assert_session(p_session_id uuid)
returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  perform private.assert_live_auth_session(me);
  if p_session_id is null then
    raise exception 'session expired' using errcode = '42501';
  end if;
  perform private.crypto_assert_attested_session(p_session_id);
  if not exists (
    select 1 from public.crypto_admin_sessions s
    where s.id = p_session_id
      and s.user_id = me
      and s.revoked_at is null
      and s.expires_at > now()
      and (s.idle_expires_at is null or s.idle_expires_at > now())
  ) then
    raise exception 'session expired' using errcode = '42501';
  end if;
  return me;
end $$;
revoke all on function soc.assert_session(uuid) from public, anon, authenticated;

create or replace function soc.assert_member(
  p_session_id uuid,
  p_org text,
  p_roles text[] default array['owner', 'admin', 'analyst', 'viewer', 'auditor']
) returns table(user_id uuid, org_id uuid, org_slug text, role text)
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := soc.assert_session(p_session_id);
  v_org soc.orgs%rowtype;
  v_role text;
begin
  select * into v_org from soc.orgs o
  where o.slug = p_org or o.id::text = p_org
  limit 1;
  if v_org.id is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select m.role into v_role
  from soc.members m
  where m.org_id = v_org.id and m.user_id = me and m.revoked_at is null;

  if v_role is null or not (v_role = any(p_roles)) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query select me, v_org.id, v_org.slug, v_role;
end $$;
revoke all on function soc.assert_member(uuid, text, text[]) from public, anon, authenticated;

-- 8.1 List organizations the caller belongs to (outsiders with zero memberships get 42501).
create or replace function public.soc_my_orgs(p_session_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid;
  v_items jsonb;
begin
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  me := soc.assert_session(p_session_id);

  select jsonb_agg(jsonb_build_object(
    'id', o.id,
    'slug', o.slug,
    'name', o.name,
    'kind', o.kind,
    'enabled', o.enabled,
    'retention_days', o.retention_days,
    'daily_event_quota', o.daily_event_quota,
    'role', m.role,
    'granted_at', m.granted_at
  ) order by case o.kind when 'platform' then 0 when 'lab' then 1 else 2 end, o.slug)
  into v_items
  from soc.members m
  join soc.orgs o on o.id = m.org_id
  where m.user_id = me and m.revoked_at is null;

  if v_items is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return jsonb_build_object('generated_at', now(), 'items', v_items);
end $$;

-- 8.2 List members of an organization (caller must be an active member of p_org).
create or replace function public.soc_org_members(p_session_id uuid, p_org text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ctx record;
  v_org soc.orgs%rowtype;
begin
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  select * into v_ctx from soc.assert_member(p_session_id, p_org);
  select * into v_org from soc.orgs where id = v_ctx.org_id;

  return jsonb_build_object(
    'generated_at', now(),
    'org', jsonb_build_object(
      'id', v_org.id, 'slug', v_org.slug, 'name', v_org.name,
      'kind', v_org.kind, 'enabled', v_org.enabled,
      'retention_days', v_org.retention_days, 'daily_event_quota', v_org.daily_event_quota
    ),
    'my_role', v_ctx.role,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', m.user_id,
        'role', m.role,
        'username', p.username,
        'display_name', p.display_name,
        'granted_by', m.granted_by,
        'granted_at', m.granted_at,
        'revoked_at', m.revoked_at
      ) order by m.revoked_at nulls first, m.granted_at asc)
      from soc.members m
      left join public.profiles p on p.id = m.user_id
      where m.org_id = v_org.id
    ), '[]'::jsonb)
  );
end $$;

-- 8.3 Grant, update, or revoke a member in an organization (owner/admin + fresh passkey when enrolled/required;
--     owner/admin grants additionally enforce the DB-level two-person approval trigger on soc.members).
create or replace function public.soc_set_member(
  p_session_id uuid,
  p_org text,
  p_user_id uuid,
  p_role text default 'viewer',
  p_revoke boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ctx record;
  v_required boolean;
  v_has_passkeys boolean;
  v_stepup timestamptz;
  v_existing soc.members%rowtype;
  v_active_owners integer;
  v_row soc.members%rowtype;
begin
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  select * into v_ctx from soc.assert_member(p_session_id, p_org, array['owner', 'admin']);

  if p_user_id is null or not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'user not found' using errcode = 'P0002';
  end if;
  if not coalesce(p_revoke, false) and p_role not in ('owner', 'admin', 'analyst', 'viewer', 'auditor') then
    raise exception 'invalid soc role' using errcode = '22023';
  end if;

  -- Fresh passkey confirmation (<= 5 min) when passkeys are active or enforced.
  select s.passkey_required into v_required from private.crypto_settings s where s.singleton;
  v_has_passkeys := exists (select 1 from public.crypto_passkeys k where k.user_id = v_ctx.user_id and k.revoked_at is null);
  if coalesce(v_required, false) or v_has_passkeys then
    select s.stepup_at into v_stepup
    from public.crypto_admin_sessions s
    where s.id = p_session_id and s.user_id = v_ctx.user_id and s.acr = 'aal2-passkey';
    if v_stepup is null or v_stepup < now() - interval '5 minutes' then
      raise exception 'stepup_fresh_required' using errcode = '42501';
    end if;
  end if;

  select * into v_existing from soc.members where org_id = v_ctx.org_id and user_id = p_user_id for update;

  -- Only an owner can grant, demote, or revoke an owner.
  if (p_role = 'owner' or v_existing.role = 'owner') and v_ctx.role <> 'owner' then
    raise exception 'not authorized: owner role required' using errcode = '42501';
  end if;

  -- Prevent removing or demoting the last active owner of an org.
  if v_existing.role = 'owner' and v_existing.revoked_at is null
     and (coalesce(p_revoke, false) or p_role <> 'owner') then
    select count(*)::integer into v_active_owners
    from soc.members where org_id = v_ctx.org_id and role = 'owner' and revoked_at is null;
    if v_active_owners <= 1 then
      raise exception 'cannot remove the last active owner of an org' using errcode = 'P0001';
    end if;
  end if;

  if coalesce(p_revoke, false) then
    if v_existing.user_id is null then
      raise exception 'member not found' using errcode = 'P0002';
    end if;
    update soc.members
    set revoked_at = now()
    where org_id = v_ctx.org_id and user_id = p_user_id
    returning * into v_row;
  else
    insert into soc.members (org_id, user_id, role, granted_by, granted_at, revoked_at)
    values (v_ctx.org_id, p_user_id, p_role, v_ctx.user_id, now(), null)
    on conflict (org_id, user_id) do update
      set role = excluded.role,
          granted_by = excluded.granted_by,
          granted_at = now(),
          revoked_at = null
    returning * into v_row;
  end if;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'soc_member_changed',
    'actor_id', v_ctx.user_id,
    'session_id', p_session_id,
    'decision', 'allow',
    'policy_version', 'crypto-soc-v2',
    'metadata', jsonb_build_object(
      'org', v_ctx.org_slug,
      'target_user_id', p_user_id,
      'role', v_row.role,
      'revoked', v_row.revoked_at is not null
    )
  ));

  return jsonb_build_object(
    'org', v_ctx.org_slug,
    'user_id', v_row.user_id,
    'role', v_row.role,
    'revoked_at', v_row.revoked_at
  );
end $$;

-- 8.4 List continuous SOC jobs and edge stream health for an organization.
create or replace function public.soc_jobs(p_session_id uuid, p_org text default '9try')
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ctx record;
  v_is_platform boolean;
begin
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  select * into v_ctx from soc.assert_member(p_session_id, p_org);
  v_is_platform := v_ctx.org_id = soc.platform_org_id();

  return jsonb_build_object(
    'generated_at', now(),
    'org', v_ctx.org_slug,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', j.name,
        'kind', j.kind,
        'expected_interval_seconds', j.expected_interval_seconds,
        'watermark_id', j.watermark_id,
        'watermark_time', j.watermark_time,
        'last_started_at', j.last_started_at,
        'last_ok_at', j.last_ok_at,
        'last_error_at', j.last_error_at,
        'last_error', j.last_error,
        'last_duration_ms', j.last_duration_ms,
        'run_count', j.run_count,
        'stalled', (j.expected_interval_seconds > 0 and j.last_ok_at is not null and j.last_ok_at < now() - make_interval(secs => j.expected_interval_seconds * 3)),
        'metadata', j.metadata
      ) order by j.kind, j.name)
      from soc.jobs j
      where j.org_id = v_ctx.org_id or (v_is_platform and j.org_id is null)
    ), '[]'::jsonb),
    'edge_streams', case when v_is_platform then coalesce((
      select jsonb_agg(jsonb_build_object(
        'source_id', s.source_id,
        'last_seq', s.last_seq,
        'last_hash', s.last_hash,
        'gap_count', s.gap_count,
        'updated_at', s.updated_at
      ) order by s.source_id)
      from soc.edge_stream s where s.org_id = v_ctx.org_id
    ), '[]'::jsonb) else '[]'::jsonb end
  );
end $$;

-- 8.5 Trigger an immediate SQL hunt pass for an org ("Quét ngay" in Console).
create or replace function public.soc_run_hunts_now(
  p_session_id uuid,
  p_org text default '9try',
  p_window_seconds integer default 86400
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ctx record;
  v_window integer := least(greatest(coalesce(p_window_seconds, 86400), 300), 7 * 86400);
  v_now timestamptz := now();
  v_res jsonb;
begin
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  select * into v_ctx from soc.assert_member(p_session_id, p_org, array['owner', 'admin', 'analyst']);

  v_res := soc.run_org_hunts(v_ctx.org_id, v_now - make_interval(secs => v_window), v_now, v_now);

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'soc_hunts_run',
    'actor_id', v_ctx.user_id,
    'session_id', p_session_id,
    'decision', 'info',
    'policy_version', 'crypto-soc-v2',
    'metadata', jsonb_build_object(
      'org', v_ctx.org_slug,
      'window_seconds', v_window,
      'inserted', v_res->'inserted',
      'updated', v_res->'updated',
      'rules', v_res->'rules'
    )
  ));

  return v_res || jsonb_build_object('org', v_ctx.org_slug);
end $$;

revoke all on function public.soc_my_orgs(uuid) from public, anon;
grant execute on function public.soc_my_orgs(uuid) to authenticated;
revoke all on function public.soc_org_members(uuid, text) from public, anon;
grant execute on function public.soc_org_members(uuid, text) to authenticated;
revoke all on function public.soc_set_member(uuid, text, uuid, text, boolean) from public, anon;
grant execute on function public.soc_set_member(uuid, text, uuid, text, boolean) to authenticated;
revoke all on function public.soc_jobs(uuid, text) from public, anon;
grant execute on function public.soc_jobs(uuid, text) to authenticated;
revoke all on function public.soc_run_hunts_now(uuid, text, integer) from public, anon;
grant execute on function public.soc_run_hunts_now(uuid, text, integer) to authenticated;

-- =============================================================================
-- 9. Register P2 routes & `svc:cron` principal in gateway attestation v3
-- =============================================================================
insert into private.gw_routes(fn, kind) values
  ('soc_my_orgs', 'user'),
  ('soc_org_members', 'user'),
  ('soc_set_member', 'user'),
  ('soc_jobs', 'user'),
  ('soc_run_hunts_now', 'user'),
  ('soc_svc_edge_ingest', 'service'),
  ('soc_svc_merkle_head', 'service'),
  ('soc_svc_merkle_consistency', 'service'),
  ('soc_svc_record_sth', 'service'),
  ('soc_svc_pending_platform_actions', 'service'),
  ('soc_svc_action_result', 'service'),
  ('soc_svc_heartbeat', 'service')
on conflict (fn) do update set kind = excluded.kind;

insert into private.gw_principals(name, fns)
values (
  'svc:cron',
  array[
    'soc_svc_edge_ingest',
    'soc_svc_merkle_head',
    'soc_svc_merkle_consistency',
    'soc_svc_record_sth',
    'soc_svc_pending_platform_actions',
    'soc_svc_action_result',
    'soc_svc_heartbeat'
  ]
)
on conflict (name) do update set fns = excluded.fns;
