-- CryptoTrust P3: Signed external log ingestion (Spec §B, RFC 9421 + RFC 9530).
--
-- Security model:
--   1. External log sources (e.g., Topic 09 Lab forwarder) authenticate with per-source Ed25519 or
--      ECDSA P-256 keys registered as public JWKs in `soc.sources` (private keys never touch the server).
--   2. New sources start in `pending` state; activating a source is a loosening action requiring
--      two-person approval (`source_activate`, tier `dual` from 0132). Revoking is single-operator tightening.
--   3. Worker ingest plane calls Postgres strictly through `public.gw(text)` as service principal
--      `svc:ingest` (no service_role key), locking the source row FOR UPDATE to enforce contiguous
--      `seq`, `prev_batch_digest` chaining, and daily quotas.
--   4. Every accepted batch appends one `ingest_batch_accepted` event to the v2 audit hash chain.

-- =============================================================================
-- 1. Tables: soc.sources, soc.ingest_batches, soc.ingest_usage
-- =============================================================================
create table if not exists soc.sources (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references soc.orgs(id) on delete cascade,
  keyid text not null unique check (keyid ~ '^[a-z0-9][a-z0-9._-]{2,63}$'),
  name text not null check (char_length(trim(name)) between 1 and 80),
  kind text not null default 'forwarder' check (kind in ('forwarder', 'envoy', 'opa', 'keycloak', 'spire', 'vault', 'bridge', 'custom')),
  public_jwk jsonb not null check (jsonb_typeof(public_jwk) = 'object' and not (public_jwk ? 'd')),
  alg text not null check (alg in ('ed25519', 'ecdsa-p256-sha256')),
  state text not null default 'pending' check (state in ('pending', 'active', 'revoked')),
  last_seq bigint not null default 0 check (last_seq >= 0),
  last_batch_digest text not null default '',
  daily_quota integer not null default 20000 check (daily_quota between 100 and 10000000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  activated_at timestamptz,
  last_seen_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete set null,
  revoke_reason text
);
create index if not exists soc_sources_org_idx on soc.sources(org_id, state);

create table if not exists soc.ingest_batches (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references soc.orgs(id) on delete cascade,
  source_id uuid not null references soc.sources(id) on delete cascade,
  keyid text not null,
  seq bigint not null check (seq >= 1),
  batch_digest text not null,
  prev_batch_digest text not null default '',
  signature_input text not null,
  signature text not null,
  nonce text not null,
  sent_at timestamptz,
  event_count integer not null default 0,
  accepted_count integer not null default 0,
  rejected_count integer not null default 0,
  rejected_summary jsonb not null default '[]'::jsonb,
  receipt text,
  receipt_kid text,
  received_at timestamptz not null default now(),
  unique (source_id, seq)
);
create index if not exists soc_ingest_batches_source_idx on soc.ingest_batches(source_id, seq desc);
create index if not exists soc_ingest_batches_org_time_idx on soc.ingest_batches(org_id, received_at desc);

create table if not exists soc.ingest_usage (
  org_id uuid not null references soc.orgs(id) on delete cascade,
  source_id uuid not null references soc.sources(id) on delete cascade,
  day date not null,
  batches integer not null default 0,
  events_accepted integer not null default 0,
  events_rejected integer not null default 0,
  bytes bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (source_id, day)
);

alter table soc.sources enable row level security;
alter table soc.ingest_batches enable row level security;
alter table soc.ingest_usage enable row level security;
revoke all on table soc.sources, soc.ingest_batches, soc.ingest_usage from public, anon, authenticated;

-- Allow requesting `source_activate` two-person approvals (tier `dual` already seeded in 0132).
alter table public.crypto_security_events drop constraint if exists crypto_security_events_source_check;
alter table public.crypto_security_events add constraint crypto_security_events_source_check
  check (source in ('edge', 'db', 'auth', 'lab', 'benchmark', 'dashboard', 'ingest', 'cron'));

alter table public.crypto_approvals drop constraint if exists crypto_approvals_kind_check;
alter table public.crypto_approvals add constraint crypto_approvals_kind_check
  check (kind in ('role_grant', 'account_delete', 'key_retire', 'rule_disable', 'soc_role_grant', 'source_activate'));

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
  if p_kind not in ('rule_disable', 'key_retire', 'soc_role_grant', 'source_activate') then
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
  elsif p_kind = 'source_activate' then
    -- Format: "<org_slug_or_uuid>:<keyid>"
    v_parts := string_to_array(v_target, ':');
    if coalesce(array_length(v_parts, 1), 0) <> 2 or v_parts[2] !~ '^[a-z0-9][a-z0-9._-]{2,63}$' then
      raise exception 'invalid source_activate target' using errcode = '22023';
    end if;
    select o.id into v_org_id from soc.orgs o where o.slug = v_parts[1] or o.id::text = v_parts[1] limit 1;
    if v_org_id is null or not exists (
      select 1 from soc.members m where m.org_id = v_org_id and m.user_id = me and m.revoked_at is null and m.role in ('owner', 'admin')
    ) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    if not exists (select 1 from soc.sources s where s.org_id = v_org_id and s.keyid = v_parts[2] and s.state = 'pending') then
      raise exception 'pending source not found' using errcode = 'P0002';
    end if;
    v_target := v_org_id::text || ':' || v_parts[2];
    v_args := '{}'::jsonb;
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
-- 2. Service principal `svc:ingest` RPCs (through public.gw(text) only)
-- =============================================================================
create or replace function public.soc_svc_lookup_source(p_keyid text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_row record;
begin
  perform private.assert_service_principal('svc:ingest');

  select
    s.id, s.org_id, o.slug as org_slug, o.enabled as org_enabled, o.daily_event_quota as org_daily_quota,
    s.keyid, s.name, s.kind, s.public_jwk, s.alg, s.state, s.last_seq, s.last_batch_digest, s.daily_quota
  into v_row
  from soc.sources s
  join soc.orgs o on o.id = s.org_id
  where s.keyid = p_keyid
  limit 1;

  if v_row.id is null then
    return jsonb_build_object('found', false);
  end if;

  return jsonb_build_object(
    'found', true,
    'id', v_row.id,
    'org_id', v_row.org_id,
    'org_slug', v_row.org_slug,
    'org_enabled', v_row.org_enabled,
    'org_daily_quota', v_row.org_daily_quota,
    'keyid', v_row.keyid,
    'name', v_row.name,
    'kind', v_row.kind,
    'public_jwk', v_row.public_jwk,
    'alg', v_row.alg,
    'state', v_row.state,
    'last_seq', v_row.last_seq,
    'last_batch_digest', v_row.last_batch_digest,
    'daily_quota', v_row.daily_quota
  );
end $$;

create or replace function public.soc_svc_ingest_batch(
  p_keyid text,
  p_seq bigint,
  p_prev_batch_digest text,
  p_batch_digest text,
  p_signature_input text,
  p_signature text,
  p_nonce text,
  p_sent_at timestamptz,
  p_events jsonb,
  p_rejected jsonb default '[]'::jsonb,
  p_bytes integer default 0
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_src soc.sources%rowtype;
  v_org soc.orgs%rowtype;
  v_today date := (now() at time zone 'UTC')::date;
  v_used_src integer := 0;
  v_used_org integer := 0;
  v_accept_n integer;
  v_reject_n integer;
  v_batch_id uuid;
  v_item jsonb;
  v_idx integer := 0;
  v_time timestamptz;
  v_scopes text[];
  v_inserted integer := 0;
begin
  perform private.assert_service_principal('svc:ingest');

  if p_seq is null or p_seq < 1 then
    raise exception 'invalid_seq' using errcode = '22023';
  end if;
  if p_events is null or jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 200 then
    raise exception 'events_limit_exceeded' using errcode = '22023';
  end if;
  if p_rejected is not null and jsonb_typeof(p_rejected) <> 'array' then
    raise exception 'invalid_rejected' using errcode = '22023';
  end if;
  if coalesce(p_batch_digest, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_batch_digest' using errcode = '22023';
  end if;

  -- Lock the source row FOR UPDATE so concurrent batches serialize strictly on seq & quota.
  select * into v_src from soc.sources where keyid = p_keyid for update;
  if v_src.id is null then
    raise exception 'unknown_source' using errcode = '42501';
  end if;
  select * into v_org from soc.orgs where id = v_src.org_id;
  if v_src.state <> 'active' then
    raise exception 'source_not_active' using errcode = '42501';
  end if;
  if not v_org.enabled then
    raise exception 'org_disabled' using errcode = '42501';
  end if;

  if p_seq <> v_src.last_seq + 1 then
    raise exception 'seq_mismatch:%:%', (v_src.last_seq + 1), v_src.last_batch_digest using errcode = 'P0001';
  end if;
  if coalesce(p_prev_batch_digest, '') <> v_src.last_batch_digest then
    raise exception 'prev_digest_mismatch:%:%', (v_src.last_seq + 1), v_src.last_batch_digest using errcode = 'P0001';
  end if;

  v_accept_n := jsonb_array_length(p_events);
  v_reject_n := coalesce(jsonb_array_length(p_rejected), 0);

  select coalesce(u.events_accepted, 0) into v_used_src
  from soc.ingest_usage u where u.source_id = v_src.id and u.day = v_today;

  select coalesce(sum(u.events_accepted), 0)::integer into v_used_org
  from soc.ingest_usage u where u.org_id = v_org.id and u.day = v_today;

  if v_used_src + v_accept_n > v_src.daily_quota or v_used_org + v_accept_n > v_org.daily_event_quota then
    raise exception 'daily_quota_exceeded' using errcode = 'P0001';
  end if;

  insert into soc.ingest_batches (
    org_id, source_id, keyid, seq, batch_digest, prev_batch_digest,
    signature_input, signature, nonce, sent_at,
    event_count, accepted_count, rejected_count, rejected_summary
  ) values (
    v_org.id, v_src.id, v_src.keyid, p_seq, p_batch_digest, coalesce(p_prev_batch_digest, ''),
    left(coalesce(p_signature_input, ''), 1024),
    left(coalesce(p_signature, ''), 1024),
    left(coalesce(p_nonce, ''), 160),
    p_sent_at,
    v_accept_n + v_reject_n, v_accept_n, v_reject_n, coalesce(p_rejected, '[]'::jsonb)
  ) returning id into v_batch_id;

  for v_item in select x from jsonb_array_elements(p_events) x loop
    v_idx := v_idx + 1;
    v_time := case
      when (v_item->>'event_time') ~ '^[0-9]+$' then to_timestamp((v_item->>'event_time')::bigint / 1000.0)
      else coalesce((v_item->>'event_time')::timestamptz, now())
    end;
    v_scopes := case
      when jsonb_typeof(v_item->'scope_set') = 'array' then array(select jsonb_array_elements_text(v_item->'scope_set'))
      else null
    end;

    insert into soc.events (
      org_id, source_kind, source_id, source_seq, event_time, request_id, source, event_type,
      plane, route, method, status, decision, reason, stage, stages,
      actor_ref, ip_hash, session_id, client_id, workload_id, authn_method, token_type,
      token_alg, token_kid, iss, aud_hash, scope_set, proof_status, proof_jti_hash,
      token_binding, signature_status, policy_id, policy_version, backend_object_authz,
      object_ref_hash, credential_change, tls_version, tls_cipher, tls_peer_fingerprint,
      country, asn, latency_ms, gateway_cycles, crypto_verify_cycles, policy_eval_us,
      kms_calls, body_hash, batch_id
    ) values (
      v_org.id, 'ingest', v_src.keyid, (p_seq * 1000) + v_idx, v_time,
      v_item->>'request_id',
      coalesce(nullif(v_item->>'source', ''), v_src.kind),
      coalesce(nullif(v_item->>'event_type', ''), 'ingested_event'),
      v_item->>'plane',
      coalesce(v_item->>'route_template', v_item->>'route'),
      v_item->>'method',
      coalesce(nullif(v_item->>'status_code', '')::integer, nullif(v_item->>'status', '')::integer),
      v_item->>'decision',
      coalesce(v_item->>'decision_reason', v_item->>'reason'),
      v_item->>'stage',
      case when jsonb_typeof(v_item->'stages') = 'array' then v_item->'stages' else '[]'::jsonb end,
      coalesce(v_item->>'principal_hash', v_item->>'actor_ref'),
      v_item->>'ip_hash',
      v_item->>'session_id',
      v_item->>'client_id',
      coalesce(v_item->>'workload_id', v_item->>'workload_identity'),
      v_item->>'authn_method',
      v_item->>'token_type',
      coalesce(v_item->>'alg', v_item->>'token_alg'),
      coalesce(v_item->>'kid', v_item->>'token_kid'),
      v_item->>'iss',
      v_item->>'aud_hash',
      v_scopes,
      coalesce(v_item->>'proof_status', v_item->>'dpop_status'),
      v_item->>'proof_jti_hash',
      v_item->>'token_binding',
      v_item->>'signature_status',
      v_item->>'policy_id',
      v_item->>'policy_version',
      v_item->>'backend_object_authz',
      v_item->>'object_ref_hash',
      v_item->>'credential_change',
      v_item->>'tls_version',
      v_item->>'tls_cipher',
      v_item->>'tls_peer_fingerprint',
      v_item->>'country',
      nullif(v_item->>'asn', '')::integer,
      nullif(v_item->>'latency_ms', '')::real,
      nullif(v_item->>'gateway_cycles', '')::bigint,
      nullif(v_item->>'crypto_verify_cycles', '')::bigint,
      nullif(v_item->>'policy_eval_us', '')::real,
      nullif(v_item->>'kms_calls', '')::integer,
      v_item->>'body_hash',
      v_batch_id
    ) on conflict (org_id, source_kind, source_id, source_seq) do nothing;

    if found then
      v_inserted := v_inserted + 1;
    end if;
  end loop;

  update soc.sources
  set last_seq = p_seq,
      last_batch_digest = p_batch_digest,
      last_seen_at = now()
  where id = v_src.id;

  insert into soc.ingest_usage (org_id, source_id, day, batches, events_accepted, events_rejected, bytes, updated_at)
  values (v_org.id, v_src.id, v_today, 1, v_inserted, v_reject_n, greatest(coalesce(p_bytes, 0), 0), now())
  on conflict (source_id, day) do update
    set batches = soc.ingest_usage.batches + 1,
        events_accepted = soc.ingest_usage.events_accepted + excluded.events_accepted,
        events_rejected = soc.ingest_usage.events_rejected + excluded.events_rejected,
        bytes = soc.ingest_usage.bytes + excluded.bytes,
        updated_at = now();

  -- One hash-chained audit event per accepted batch (no raw event payload ever enters the chain).
  perform private.append_crypto_event(jsonb_build_object(
    'source', 'ingest',
    'event_type', 'ingest_batch_accepted',
    'decision', 'allow',
    'policy_version', 'soc-ingest-v1',
    'token_alg', v_src.alg,
    'token_kid', v_src.keyid,
    'metadata', jsonb_build_object(
      'org', v_org.slug,
      'keyid', v_src.keyid,
      'batch_id', v_batch_id,
      'seq', p_seq,
      'batch_digest', p_batch_digest,
      'accepted', v_inserted,
      'rejected', v_reject_n
    )
  ));

  return jsonb_build_object(
    'batch_id', v_batch_id,
    'org', v_org.slug,
    'keyid', v_src.keyid,
    'seq', p_seq,
    'next_seq', p_seq + 1,
    'accepted', v_inserted,
    'rejected_count', v_reject_n
  );
end $$;

create or replace function public.soc_svc_attach_receipt(
  p_batch_id uuid,
  p_receipt text,
  p_receipt_kid text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_service_principal('svc:ingest');
  update soc.ingest_batches
  set receipt = left(p_receipt, 4096),
      receipt_kid = left(p_receipt_kid, 120)
  where id = p_batch_id and receipt is null;
  return jsonb_build_object('batch_id', p_batch_id, 'attached', found);
end $$;

revoke all on function public.soc_svc_lookup_source(text) from public, anon, authenticated;
revoke all on function public.soc_svc_ingest_batch(text, bigint, text, text, text, text, text, timestamptz, jsonb, jsonb, integer) from public, anon, authenticated;
revoke all on function public.soc_svc_attach_receipt(uuid, text, text) from public, anon, authenticated;

-- =============================================================================
-- 3. User-facing source management RPCs (strict per-org isolation -> 42501)
-- =============================================================================
create or replace function public.soc_register_source(
  p_session_id uuid,
  p_org text,
  p_keyid text,
  p_name text,
  p_kind text,
  p_alg text,
  p_public_jwk jsonb,
  p_daily_quota integer default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ctx record;
  v_keyid text := lower(trim(coalesce(p_keyid, '')));
  v_name text := trim(coalesce(p_name, ''));
  v_kind text := lower(trim(coalesce(nullif(p_kind, ''), 'forwarder')));
  v_alg text := lower(trim(coalesce(p_alg, '')));
  v_quota integer;
  v_row soc.sources%rowtype;
begin
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  select * into v_ctx from soc.assert_member(p_session_id, p_org, array['owner', 'admin']);

  if v_keyid !~ '^[a-z0-9][a-z0-9._-]{2,63}$' then
    raise exception 'invalid source keyid' using errcode = '22023';
  end if;
  if char_length(v_name) not between 1 and 80 then
    raise exception 'invalid source name' using errcode = '22023';
  end if;
  if v_kind not in ('forwarder', 'envoy', 'opa', 'keycloak', 'spire', 'vault', 'bridge', 'custom') then
    raise exception 'invalid source kind' using errcode = '22023';
  end if;
  if v_alg not in ('ed25519', 'ecdsa-p256-sha256') then
    raise exception 'unsupported source algorithm' using errcode = '22023';
  end if;
  if p_public_jwk is null or jsonb_typeof(p_public_jwk) <> 'object' or p_public_jwk ? 'd' then
    raise exception 'public_jwk must be a public JWK without private fields' using errcode = '22023';
  end if;
  if v_alg = 'ed25519' and (p_public_jwk->>'kty' <> 'OKP' or p_public_jwk->>'crv' <> 'Ed25519' or coalesce(length(p_public_jwk->>'x'), 0) < 32) then
    raise exception 'ed25519 requires OKP/Ed25519 public JWK' using errcode = '22023';
  end if;
  if v_alg = 'ecdsa-p256-sha256' and (p_public_jwk->>'kty' <> 'EC' or p_public_jwk->>'crv' <> 'P-256' or coalesce(length(p_public_jwk->>'x'), 0) < 32 or coalesce(length(p_public_jwk->>'y'), 0) < 32) then
    raise exception 'ecdsa-p256-sha256 requires EC/P-256 public JWK' using errcode = '22023';
  end if;

  v_quota := coalesce(p_daily_quota, (select o.daily_event_quota from soc.orgs o where o.id = v_ctx.org_id));
  if v_quota < 100 or v_quota > 10000000 then
    raise exception 'invalid daily quota' using errcode = '22023';
  end if;

  insert into soc.sources (org_id, keyid, name, kind, public_jwk, alg, state, daily_quota, created_by)
  values (v_ctx.org_id, v_keyid, v_name, v_kind, p_public_jwk, v_alg, 'pending', v_quota, v_ctx.user_id)
  returning * into v_row;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'ingest_source_registered',
    'actor_id', v_ctx.user_id,
    'session_id', p_session_id,
    'decision', 'allow',
    'policy_version', 'crypto-soc-v2',
    'token_alg', v_row.alg,
    'token_kid', v_row.keyid,
    'metadata', jsonb_build_object('org', v_ctx.org_slug, 'keyid', v_row.keyid, 'kind', v_row.kind, 'alg', v_row.alg, 'state', v_row.state)
  ));

  return jsonb_build_object(
    'id', v_row.id,
    'org', v_ctx.org_slug,
    'keyid', v_row.keyid,
    'name', v_row.name,
    'kind', v_row.kind,
    'alg', v_row.alg,
    'state', v_row.state,
    'daily_quota', v_row.daily_quota,
    'created_at', v_row.created_at
  );
end $$;

-- Activating a source is a loosening action (tier `dual`, two-person approval `source_activate`).
create or replace function public.soc_activate_source(
  p_session_id uuid,
  p_org text,
  p_keyid text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ctx record;
  v_approval uuid;
  v_row soc.sources%rowtype;
begin
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  select * into v_ctx from soc.assert_member(p_session_id, p_org, array['owner', 'admin']);

  select * into v_row from soc.sources where org_id = v_ctx.org_id and keyid = p_keyid for update;
  if v_row.id is null then
    raise exception 'source not found' using errcode = 'P0002';
  end if;
  if v_row.state <> 'pending' then
    raise exception 'source is not pending' using errcode = 'P0001';
  end if;

  if current_setting('role', true) = 'authenticated' and private.crypto_action_tier('source_activate') = 'dual' then
    v_approval := private.take_approval('source_activate', v_ctx.org_id::text || ':' || v_row.keyid, '{}'::jsonb, v_ctx.user_id);
  end if;

  update soc.sources
  set state = 'active', activated_at = now()
  where id = v_row.id
  returning * into v_row;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'ingest_source_activated',
    'actor_id', v_ctx.user_id,
    'session_id', p_session_id,
    'decision', 'allow',
    'policy_version', 'crypto-soc-v2',
    'token_kid', v_row.keyid,
    'metadata', jsonb_build_object('org', v_ctx.org_slug, 'keyid', v_row.keyid, 'approval_id', v_approval)
  ));

  return jsonb_build_object('id', v_row.id, 'org', v_ctx.org_slug, 'keyid', v_row.keyid, 'state', v_row.state, 'approval_id', v_approval, 'activated_at', v_row.activated_at);
end $$;

-- Revoking a source is tightening (single operator, owner/admin, chained immediately).
create or replace function public.soc_revoke_source(
  p_session_id uuid,
  p_org text,
  p_keyid text,
  p_reason text default 'revoked by operator'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ctx record;
  v_reason text := trim(coalesce(nullif(p_reason, ''), 'revoked by operator'));
  v_row soc.sources%rowtype;
begin
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  select * into v_ctx from soc.assert_member(p_session_id, p_org, array['owner', 'admin']);

  if char_length(v_reason) not between 3 and 300 then
    raise exception 'a reason of 3 to 300 characters is required' using errcode = '22023';
  end if;

  update soc.sources
  set state = 'revoked',
      revoked_at = now(),
      revoked_by = v_ctx.user_id,
      revoke_reason = v_reason
  where org_id = v_ctx.org_id and keyid = p_keyid and state <> 'revoked'
  returning * into v_row;

  if v_row.id is null then
    raise exception 'source not found or already revoked' using errcode = 'P0002';
  end if;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'ingest_source_revoked',
    'actor_id', v_ctx.user_id,
    'session_id', p_session_id,
    'decision', 'allow',
    'policy_version', 'crypto-soc-v2',
    'token_kid', v_row.keyid,
    'metadata', jsonb_build_object('org', v_ctx.org_slug, 'keyid', v_row.keyid, 'reason', v_reason)
  ));

  return jsonb_build_object('id', v_row.id, 'org', v_ctx.org_slug, 'keyid', v_row.keyid, 'state', v_row.state, 'revoked_at', v_row.revoked_at);
end $$;

create or replace function public.soc_sources(p_session_id uuid, p_org text default '9try')
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ctx record;
  v_org soc.orgs%rowtype;
  v_today date := (now() at time zone 'UTC')::date;
begin
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  select * into v_ctx from soc.assert_member(p_session_id, p_org);
  select * into v_org from soc.orgs where id = v_ctx.org_id;

  return jsonb_build_object(
    'generated_at', now(),
    'org', jsonb_build_object('id', v_org.id, 'slug', v_org.slug, 'name', v_org.name, 'kind', v_org.kind, 'enabled', v_org.enabled, 'daily_event_quota', v_org.daily_event_quota),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id,
        'keyid', s.keyid,
        'name', s.name,
        'kind', s.kind,
        'alg', s.alg,
        'state', s.state,
        'last_seq', s.last_seq,
        'last_batch_digest', s.last_batch_digest,
        'daily_quota', s.daily_quota,
        'today_events', coalesce(u.events_accepted, 0),
        'today_rejected', coalesce(u.events_rejected, 0),
        'today_batches', coalesce(u.batches, 0),
        'created_at', s.created_at,
        'activated_at', s.activated_at,
        'last_seen_at', s.last_seen_at,
        'revoked_at', s.revoked_at,
        'revoke_reason', s.revoke_reason
      ) order by case s.state when 'active' then 0 when 'pending' then 1 else 2 end, s.created_at desc)
      from soc.sources s
      left join soc.ingest_usage u on u.source_id = s.id and u.day = v_today
      where s.org_id = v_org.id
    ), '[]'::jsonb)
  );
end $$;

create or replace function public.soc_source_batches(
  p_session_id uuid,
  p_org text,
  p_keyid text,
  p_limit integer default 50
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ctx record;
  v_src soc.sources%rowtype;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  select * into v_ctx from soc.assert_member(p_session_id, p_org);

  select * into v_src from soc.sources where org_id = v_ctx.org_id and keyid = p_keyid;
  if v_src.id is null then
    raise exception 'source not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'generated_at', now(),
    'org', v_ctx.org_slug,
    'keyid', v_src.keyid,
    'last_seq', v_src.last_seq,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id,
        'seq', b.seq,
        'batch_digest', b.batch_digest,
        'prev_batch_digest', b.prev_batch_digest,
        'event_count', b.event_count,
        'accepted_count', b.accepted_count,
        'rejected_count', b.rejected_count,
        'rejected_summary', b.rejected_summary,
        'receipt', b.receipt,
        'receipt_kid', b.receipt_kid,
        'sent_at', b.sent_at,
        'received_at', b.received_at,
        'seq_gap', (b.prev_seq is not null and b.seq <> b.prev_seq + 1)
      ) order by b.seq desc)
      from (
        select b.*, lag(b.seq) over (order by b.seq asc) as prev_seq
        from soc.ingest_batches b
        where b.source_id = v_src.id
        order by b.seq desc
        limit v_limit
      ) b
    ), '[]'::jsonb)
  );
end $$;

revoke all on function public.soc_register_source(uuid, text, text, text, text, text, jsonb, integer) from public, anon;
grant execute on function public.soc_register_source(uuid, text, text, text, text, text, jsonb, integer) to authenticated;
revoke all on function public.soc_activate_source(uuid, text, text) from public, anon;
grant execute on function public.soc_activate_source(uuid, text, text) to authenticated;
revoke all on function public.soc_revoke_source(uuid, text, text, text) from public, anon;
grant execute on function public.soc_revoke_source(uuid, text, text, text) to authenticated;
revoke all on function public.soc_sources(uuid, text) from public, anon;
grant execute on function public.soc_sources(uuid, text) to authenticated;
revoke all on function public.soc_source_batches(uuid, text, text, integer) from public, anon;
grant execute on function public.soc_source_batches(uuid, text, text, integer) to authenticated;

-- =============================================================================
-- 4. Register P3 routes & `svc:ingest` principal in gateway attestation v3
-- =============================================================================
insert into private.gw_routes(fn, kind) values
  ('soc_svc_lookup_source', 'service'),
  ('soc_svc_ingest_batch', 'service'),
  ('soc_svc_attach_receipt', 'service'),
  ('soc_register_source', 'user'),
  ('soc_activate_source', 'user'),
  ('soc_revoke_source', 'user'),
  ('soc_sources', 'user'),
  ('soc_source_batches', 'user')
on conflict (fn) do update set kind = excluded.kind;

insert into private.gw_principals(name, fns)
values (
  'svc:ingest',
  array[
    'soc_svc_lookup_source',
    'soc_svc_ingest_batch',
    'soc_svc_attach_receipt'
  ]
)
on conflict (name) do update set fns = excluded.fns;
