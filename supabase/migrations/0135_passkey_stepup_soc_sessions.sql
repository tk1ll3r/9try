-- CryptoTrust passkey step-up, 8-hour SOC sessions with 30-minute idle expiry, and fresh approval
-- confirmation (P1e of the 2026-12-04 plan; closes 4.6 and 4.21 of topic09-independent-review.md).
--
-- Why this closes the stolen-Supabase-token attack:
--   A sign-in token alone cannot open an aal2-passkey SOC session because the WebAuthn challenge is
--   HMAC-bound to (sub || jkt). Even if an attacker steals the bearer token from localStorage, they
--   cannot obtain a passkey assertion for their own DPoP key thumbprint jkt.
--
-- Expand-then-contract rollout:
--   private.crypto_settings.passkey_required defaults to false so live sessions and existing suites
--   keep working. The owner opens a temporary bootstrap window with crypto_open_passkey_bootstrap(30),
--   enrolls their passkey(s), and enables enforcement via crypto_set_passkey_required(true). Once an
--   admin has at least one active passkey, their account automatically requires passkey step-up.

-- ---- 1. Passkeys table and session metadata --------------------------------------------------------------

create table if not exists public.crypto_passkeys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  credential_id text not null unique check (length(credential_id) between 16 and 512),
  public_jwk jsonb not null,
  alg text not null check (alg in ('ES256', 'EdDSA', 'RS256')),
  sign_count bigint not null default 0 check (sign_count >= 0),
  transports text[] not null default '{}',
  label text not null default 'Passkey' check (length(trim(label)) between 1 and 80),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index if not exists crypto_passkeys_user_idx on public.crypto_passkeys(user_id) where revoked_at is null;
alter table public.crypto_passkeys enable row level security;
revoke all on table public.crypto_passkeys from public, anon, authenticated;

alter table public.crypto_admin_sessions
  add column if not exists acr text not null default 'aal1',
  add column if not exists stepup_at timestamptz,
  add column if not exists idle_expires_at timestamptz,
  add column if not exists ua_hash text,
  add column if not exists asn integer,
  add column if not exists country text,
  add column if not exists passkey_id uuid references public.crypto_passkeys(id) on delete set null;

alter table private.crypto_settings
  add column if not exists passkey_bootstrap_until timestamptz,
  add column if not exists passkey_required boolean not null default false;

-- ---- 2. Owner controls (service_role only, chained) ------------------------------------------------------

create or replace function public.crypto_open_passkey_bootstrap(p_minutes integer default 30)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_until timestamptz;
begin
  if p_minutes is null or p_minutes < 0 or p_minutes > 1440 then
    raise exception 'minutes must be between 0 and 1440' using errcode = '22023';
  end if;
  v_until := case when p_minutes = 0 then null else now() + make_interval(mins => p_minutes) end;
  update private.crypto_settings set passkey_bootstrap_until = v_until, updated_at = now() where singleton;
  perform private.append_crypto_event(jsonb_build_object(
    'source', 'db', 'event_type', 'passkey_bootstrap_changed', 'decision', 'info',
    'metadata', jsonb_build_object('minutes', p_minutes, 'bootstrap_until', v_until)
  ));
  return jsonb_build_object('bootstrap_until', v_until, 'open', v_until is not null and v_until > now());
end $$;

create or replace function public.crypto_set_passkey_required(p_required boolean)
returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_required is null then
    raise exception 'p_required must be boolean' using errcode = '22023';
  end if;
  update private.crypto_settings set passkey_required = p_required, updated_at = now() where singleton;
  perform private.append_crypto_event(jsonb_build_object(
    'source', 'db', 'event_type', 'passkey_policy_changed', 'decision', 'info',
    'metadata', jsonb_build_object('passkey_required', p_required)
  ));
  return jsonb_build_object('passkey_required', p_required);
end $$;

revoke all on function public.crypto_open_passkey_bootstrap(integer) from public, anon, authenticated;
grant execute on function public.crypto_open_passkey_bootstrap(integer) to service_role;
revoke all on function public.crypto_set_passkey_required(boolean) from public, anon, authenticated;
grant execute on function public.crypto_set_passkey_required(boolean) to service_role;

-- ---- 3. Idle-expiry enforcement on session checks & touches ----------------------------------------------

create or replace function private.assert_gateway_admin(p_session_id uuid, p_require_session boolean default true)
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

  if not private.is_any_admin(me) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform private.assert_live_auth_session(me);

  if p_require_session then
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
  end if;

  return me;
end $$;

revoke all on function private.assert_gateway_admin(uuid, boolean) from public, anon, authenticated;

create or replace function private.assert_crypto_admin(p_scope text, p_session_id uuid)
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

  if not (p_scope = any (private.crypto_capabilities(me))) then
    raise exception 'not authorized' using errcode = '42501';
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

revoke all on function private.assert_crypto_admin(text, uuid) from public, anon, authenticated;

create or replace function public.crypto_touch_session(p_session_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_gateway_admin(p_session_id, true);
begin
  update public.crypto_admin_sessions
  set last_seen_at = now(),
      idle_expires_at = case
        when idle_expires_at is not null then least(expires_at, now() + interval '30 minutes')
        else null
      end
  where id = p_session_id and user_id = me and revoked_at is null;
end $$;

-- ---- 4. SOC session lifecycle (8h max, 30m idle, bound to DPoP jkt) --------------------------------------

create or replace function public.crypto_find_soc_session(p_jkt text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_gateway_admin(null, false);
  v_required boolean;
  v_bootstrap timestamptz;
  v_has_passkeys boolean;
  v_session public.crypto_admin_sessions%rowtype;
begin
  select s.passkey_required, s.passkey_bootstrap_until into v_required, v_bootstrap
  from private.crypto_settings s where s.singleton;

  v_has_passkeys := exists (
    select 1 from public.crypto_passkeys k where k.user_id = me and k.revoked_at is null
  );

  select * into v_session
  from public.crypto_admin_sessions s
  where s.user_id = me
    and s.jkt = p_jkt
    and s.acr = 'aal2-passkey'
    and s.revoked_at is null
    and s.expires_at > now()
    and (s.idle_expires_at is null or s.idle_expires_at > now())
  order by s.stepup_at desc nulls last, s.created_at desc
  limit 1;

  return jsonb_build_object(
    'passkey_required', coalesce(v_required, false),
    'has_passkeys', v_has_passkeys,
    'bootstrap_open', v_bootstrap is not null and v_bootstrap > now(),
    'bootstrap_until', v_bootstrap,
    'session', case when v_session.id is not null then jsonb_build_object(
      'id', v_session.id,
      'acr', v_session.acr,
      'stepup_at', v_session.stepup_at,
      'expires_at', v_session.expires_at,
      'idle_expires_at', v_session.idle_expires_at
    ) else null end
  );
end $$;

create or replace function public.crypto_open_soc_session(
  p_session_id uuid,
  p_jkt text,
  p_passkey_id uuid,
  p_ip_hash text default null,
  p_ua_hash text default null,
  p_asn integer default null,
  p_country text default null
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_gateway_admin(null, false);
  v_expires timestamptz := now() + interval '8 hours';
  v_idle timestamptz := now() + interval '30 minutes';
  v_now timestamptz := now();
begin
  if p_session_id is null or coalesce(length(p_jkt), 0) < 16 then
    raise exception 'session id and jkt are required' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.crypto_passkeys k
    where k.id = p_passkey_id and k.user_id = me and k.revoked_at is null
  ) then
    raise exception 'passkey not found' using errcode = '42501';
  end if;

  insert into public.crypto_admin_sessions(
    id, user_id, jkt, expires_at, idle_expires_at, acr, stepup_at,
    ip_hash, ua_hash, asn, country, passkey_id, last_seen_at
  ) values (
    p_session_id, me, p_jkt, v_expires, v_idle, 'aal2-passkey', v_now,
    p_ip_hash, p_ua_hash, p_asn, p_country, p_passkey_id, v_now
  );

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'soc_session_opened',
    'actor_id', me,
    'session_id', p_session_id,
    'decision', 'allow',
    'country', p_country,
    'asn', p_asn,
    'metadata', jsonb_build_object('acr', 'aal2-passkey', 'jkt', p_jkt, 'passkey_id', p_passkey_id, 'expires_at', v_expires)
  ));

  return jsonb_build_object(
    'session_id', p_session_id,
    'acr', 'aal2-passkey',
    'stepup_at', v_now,
    'expires_at', v_expires,
    'idle_expires_at', v_idle
  );
end $$;

create or replace function public.crypto_reauth_soc_session(
  p_session_id uuid,
  p_passkey_id uuid
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_gateway_admin(p_session_id, true);
  v_now timestamptz := now();
  v_row public.crypto_admin_sessions%rowtype;
begin
  if not exists (
    select 1 from public.crypto_passkeys k
    where k.id = p_passkey_id and k.user_id = me and k.revoked_at is null
  ) then
    raise exception 'passkey not found' using errcode = '42501';
  end if;

  update public.crypto_admin_sessions
  set acr = 'aal2-passkey',
      stepup_at = v_now,
      passkey_id = p_passkey_id,
      last_seen_at = v_now,
      idle_expires_at = least(expires_at, v_now + interval '30 minutes')
  where id = p_session_id and user_id = me and revoked_at is null
  returning * into v_row;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'soc_session_reauthed',
    'actor_id', me,
    'session_id', p_session_id,
    'decision', 'allow',
    'metadata', jsonb_build_object('passkey_id', p_passkey_id)
  ));

  return jsonb_build_object(
    'session_id', v_row.id,
    'acr', v_row.acr,
    'stepup_at', v_row.stepup_at,
    'expires_at', v_row.expires_at,
    'idle_expires_at', v_row.idle_expires_at
  );
end $$;

revoke all on function public.crypto_find_soc_session(text) from public, anon;
grant execute on function public.crypto_find_soc_session(text) to authenticated;
revoke all on function public.crypto_open_soc_session(uuid, text, uuid, text, text, integer, text) from public, anon;
grant execute on function public.crypto_open_soc_session(uuid, text, uuid, text, text, integer, text) to authenticated;
revoke all on function public.crypto_reauth_soc_session(uuid, uuid) from public, anon;
grant execute on function public.crypto_reauth_soc_session(uuid, uuid) to authenticated;

-- ---- 5. Passkey management RPCs --------------------------------------------------------------------------

create or replace function public.crypto_list_passkeys()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_gateway_admin(null, false);
  v_required boolean;
  v_bootstrap timestamptz;
begin
  select s.passkey_required, s.passkey_bootstrap_until into v_required, v_bootstrap
  from private.crypto_settings s where s.singleton;

  return jsonb_build_object(
    'passkey_required', coalesce(v_required, false),
    'bootstrap_open', v_bootstrap is not null and v_bootstrap > now(),
    'bootstrap_until', v_bootstrap,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', k.id,
        'credential_id', k.credential_id,
        'public_jwk', k.public_jwk,
        'alg', k.alg,
        'sign_count', k.sign_count,
        'transports', k.transports,
        'label', k.label,
        'created_at', k.created_at,
        'last_used_at', k.last_used_at
      ) order by k.created_at desc)
      from public.crypto_passkeys k
      where k.user_id = me and k.revoked_at is null
    ), '[]'::jsonb)
  );
end $$;

create or replace function public.crypto_register_passkey(
  p_credential_id text,
  p_public_jwk jsonb,
  p_alg text,
  p_transports text[] default '{}',
  p_label text default 'Passkey',
  p_session_id uuid default null
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_gateway_admin(p_session_id, p_session_id is not null);
  v_bootstrap timestamptz;
  v_bootstrap_open boolean;
  v_has_stepup boolean := false;
  v_label text := trim(coalesce(nullif(p_label, ''), 'Passkey'));
  v_row public.crypto_passkeys%rowtype;
begin
  if coalesce(length(p_credential_id), 0) not between 16 and 512 then
    raise exception 'malformed credential_id' using errcode = '22023';
  end if;
  if p_alg not in ('ES256', 'EdDSA', 'RS256') or p_public_jwk is null or jsonb_typeof(p_public_jwk) <> 'object' or p_public_jwk ? 'd' then
    raise exception 'malformed passkey public key' using errcode = '22023';
  end if;
  if length(v_label) not between 1 and 80 then
    raise exception 'label must be 1 to 80 characters' using errcode = '22023';
  end if;

  select s.passkey_bootstrap_until into v_bootstrap from private.crypto_settings s where s.singleton;
  v_bootstrap_open := v_bootstrap is not null and v_bootstrap > now();

  if p_session_id is not null then
    v_has_stepup := exists (
      select 1 from public.crypto_admin_sessions s
      where s.id = p_session_id
        and s.user_id = me
        and s.acr = 'aal2-passkey'
        and s.revoked_at is null
        and s.expires_at > now()
        and (s.idle_expires_at is null or s.idle_expires_at > now())
    );
  end if;

  -- First passkey requires an owner-opened bootstrap window; subsequent passkeys require an active aal2 session.
  if not v_bootstrap_open and not v_has_stepup then
    raise exception 'passkey_bootstrap_closed' using errcode = '42501';
  end if;

  insert into public.crypto_passkeys(user_id, credential_id, public_jwk, alg, transports, label)
  values (me, p_credential_id, p_public_jwk, p_alg, coalesce(p_transports, '{}'), v_label)
  returning * into v_row;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'passkey_registered',
    'actor_id', me,
    'session_id', p_session_id,
    'decision', 'allow',
    'metadata', jsonb_build_object('passkey_id', v_row.id, 'alg', v_row.alg, 'label', v_row.label, 'bootstrap', v_bootstrap_open)
  ));

  return jsonb_build_object(
    'id', v_row.id,
    'credential_id', v_row.credential_id,
    'alg', v_row.alg,
    'label', v_row.label,
    'created_at', v_row.created_at
  );
end $$;

create or replace function public.crypto_use_passkey(
  p_credential_id text,
  p_new_sign_count bigint
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_gateway_admin(null, false);
  v_row public.crypto_passkeys%rowtype;
begin
  select * into v_row
  from public.crypto_passkeys k
  where k.credential_id = p_credential_id and k.user_id = me and k.revoked_at is null
  for update;

  if v_row.id is null then
    raise exception 'passkey not found' using errcode = 'P0002';
  end if;
  if p_new_sign_count < 0 or ((v_row.sign_count > 0 or p_new_sign_count > 0) and p_new_sign_count <= v_row.sign_count) then
    raise exception 'passkey_sign_count_rollback' using errcode = '42501';
  end if;

  update public.crypto_passkeys
  set sign_count = p_new_sign_count, last_used_at = now()
  where id = v_row.id
  returning * into v_row;

  return jsonb_build_object('id', v_row.id, 'credential_id', v_row.credential_id, 'sign_count', v_row.sign_count);
end $$;

create or replace function public.crypto_revoke_passkey(
  p_session_id uuid,
  p_passkey_id uuid
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_gateway_admin(p_session_id, true);
  v_required boolean;
  v_remaining integer;
  v_row public.crypto_passkeys%rowtype;
begin
  select s.passkey_required into v_required from private.crypto_settings s where s.singleton;
  select count(*) into v_remaining
  from public.crypto_passkeys k
  where k.user_id = me and k.revoked_at is null and k.id <> p_passkey_id;

  if coalesce(v_required, false) and v_remaining = 0 then
    raise exception 'cannot revoke your last passkey while passkeys are required' using errcode = '22023';
  end if;

  update public.crypto_passkeys
  set revoked_at = now()
  where id = p_passkey_id and user_id = me and revoked_at is null
  returning * into v_row;

  if v_row.id is null then
    raise exception 'passkey not found' using errcode = 'P0002';
  end if;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'passkey_revoked',
    'actor_id', me,
    'session_id', p_session_id,
    'decision', 'info',
    'metadata', jsonb_build_object('passkey_id', v_row.id, 'label', v_row.label)
  ));

  return jsonb_build_object('id', v_row.id, 'revoked', true);
end $$;

revoke all on function public.crypto_list_passkeys() from public, anon;
grant execute on function public.crypto_list_passkeys() to authenticated;
revoke all on function public.crypto_register_passkey(text, jsonb, text, text[], text, uuid) from public, anon;
grant execute on function public.crypto_register_passkey(text, jsonb, text, text[], text, uuid) to authenticated;
revoke all on function public.crypto_use_passkey(text, bigint) from public, anon;
grant execute on function public.crypto_use_passkey(text, bigint) to authenticated;
revoke all on function public.crypto_revoke_passkey(uuid, uuid) from public, anon;
grant execute on function public.crypto_revoke_passkey(uuid, uuid) to authenticated;

-- ---- 6. Fresh passkey confirmation (<= 5 min) on two-person approvals when passkeys are active -----------

create or replace function public.crypto_decide_approval(
  p_session_id uuid,
  p_id uuid,
  p_decision text,
  p_note text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  v_note text := trim(coalesce(p_note, ''));
  v_row public.crypto_approvals%rowtype;
  v_other_admin boolean;
  v_event_id bigint;
  v_required boolean;
  v_has_passkeys boolean;
  v_stepup timestamptz;
begin
  if p_decision not in ('approve', 'reject') then
    raise exception 'invalid decision';
  end if;
  if char_length(v_note) < 3 or char_length(v_note) > 300 then
    raise exception 'a note of 3 to 300 characters is required';
  end if;

  -- When passkeys are enforced or enrolled for this admin, approving requires a fresh passkey check (<= 5 min).
  select s.passkey_required into v_required from private.crypto_settings s where s.singleton;
  v_has_passkeys := exists (select 1 from public.crypto_passkeys k where k.user_id = me and k.revoked_at is null);
  if p_decision = 'approve' and (coalesce(v_required, false) or v_has_passkeys) then
    select s.stepup_at into v_stepup
    from public.crypto_admin_sessions s
    where s.id = p_session_id and s.user_id = me and s.acr = 'aal2-passkey';
    if v_stepup is null or v_stepup < now() - interval '5 minutes' then
      raise exception 'stepup_fresh_required' using errcode = '42501';
    end if;
  end if;

  select * into v_row from public.crypto_approvals where id = p_id for update;
  if v_row.id is null then
    raise exception 'approval not found';
  end if;

  if v_row.status = 'expired' or (v_row.status = 'pending' and v_row.expires_at <= now()) then
    if v_row.status <> 'expired' then
      update public.crypto_approvals set status = 'expired' where id = v_row.id;
    end if;
    raise exception 'approval_expired';
  end if;

  if v_row.status <> 'pending' then
    raise exception 'approval is not pending';
  end if;

  if v_row.requested_by = me then
    if p_decision = 'reject' then
      raise exception 'approval_self' using errcode = '42501';
    end if;

    v_other_admin := exists (
      select 1
      from public.admin_roles r
      where r.role = 'crypto_admin'
        and r.revoked_at is null
        and r.user_id <> me
        and private.crypto_approver_eligible(r.user_id, me)
    );
    if v_other_admin then
      raise exception 'approval_self' using errcode = '42501';
    end if;

    if now() - v_row.requested_at < interval '30 minutes' then
      raise exception 'approval_wait';
    end if;

    update public.crypto_approvals
    set status = 'approved',
        decided_by = me,
        decided_at = now(),
        decision_note = v_note,
        self_approved = true,
        execute_by = now() + interval '1 hour'
    where id = v_row.id
    returning * into v_row;

    select e.event_id into v_event_id
    from private.append_crypto_event(jsonb_build_object(
      'source', 'dashboard',
      'event_type', 'approval_self_approved',
      'actor_id', me,
      'session_id', p_session_id,
      'decision', 'allow',
      'policy_version', 'crypto-soc-v1',
      'metadata', jsonb_build_object(
        'approval_id', v_row.id,
        'kind', v_row.kind,
        'target', v_row.target,
        'args', v_row.args,
        'note', v_note,
        'waited_seconds', floor(extract(epoch from (now() - v_row.requested_at)))::bigint
      )
    )) e;

    perform private.crypto_raise_detection(
      'H14',
      'H14|approval|' || v_row.id::text,
      format('Solo crypto_admin self-approved %s on %s', v_row.kind, v_row.target),
      0.95,
      jsonb_build_object(
        'approval_id', v_row.id,
        'kind', v_row.kind,
        'target', v_row.target,
        'args', v_row.args,
        'actor_id', me,
        'note', v_note,
        'count', 1
      ),
      v_event_id
    );

    return private.approval_to_json(v_row);
  end if;

  if p_decision = 'approve' and not private.crypto_approver_eligible(me, v_row.requested_by) then
    raise exception 'approval_ineligible' using errcode = '42501';
  end if;

  update public.crypto_approvals
  set status = case when p_decision = 'approve' then 'approved' else 'rejected' end,
      decided_by = me,
      decided_at = now(),
      decision_note = v_note,
      self_approved = false,
      execute_by = case when p_decision = 'approve' then now() + interval '1 hour' else null end
  where id = v_row.id
  returning * into v_row;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'approval_decided',
    'actor_id', me,
    'session_id', p_session_id,
    'decision', case when p_decision = 'approve' then 'allow' else 'deny' end,
    'policy_version', 'crypto-soc-v1',
    'metadata', jsonb_build_object(
      'approval_id', v_row.id,
      'decision', p_decision,
      'kind', v_row.kind,
      'target', v_row.target,
      'args', v_row.args,
      'note', v_note
    )
  ));

  return private.approval_to_json(v_row);
end $$;

-- ---- 7. Register new gateway routes ----------------------------------------------------------------------

insert into private.gw_routes(fn, kind) values
  ('crypto_find_soc_session', 'user'),
  ('crypto_open_soc_session', 'user'),
  ('crypto_reauth_soc_session', 'user'),
  ('crypto_list_passkeys', 'user'),
  ('crypto_register_passkey', 'user'),
  ('crypto_use_passkey', 'user'),
  ('crypto_revoke_passkey', 'user')
on conflict (fn) do update set kind = excluded.kind;
