-- One algorithm policy (crypto-agility, Track F) and the key store's events (P1c of the 2026-12-04 plan).
--
-- worker/crypto/algorithms.js and private.crypto_alg_policy hold the same rows; a test compares them.
-- The batch recorder and the key registry ask this table instead of repeating ('ES256', 'EdDSA')
-- (review: the list was copied in five places). The Worker's key store (CryptoKeyStore, a Durable
-- Object that signs and never hands out a private key) adds an emergency revocation, logged as
-- key_revoked before it happens.

create table if not exists private.crypto_alg_policy (
  purpose text not null,
  alg text not null,
  state text not null check (state in ('active', 'verify')),
  primary key (purpose, alg)
);
revoke all on table private.crypto_alg_policy from public, anon, authenticated;

insert into private.crypto_alg_policy(purpose, alg, state) values
  ('token', 'ES256', 'active'), ('token', 'EdDSA', 'active'),
  ('audit', 'ES256', 'active'), ('audit', 'EdDSA', 'active'),
  ('receipt', 'ES256', 'active'), ('receipt', 'EdDSA', 'active'),
  ('action', 'ES256', 'active'),
  ('edge-batch', 'ES256', 'active'), ('edge-batch', 'EdDSA', 'active'),
  ('dpop', 'ES256', 'active')
on conflict (purpose, alg) do update set state = excluded.state;

create or replace function private.crypto_alg_allowed(p_purpose text, p_alg text)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.crypto_alg_policy where purpose = p_purpose and alg = p_alg)
$$;

revoke all on function private.crypto_alg_allowed(text, text) from public, anon, authenticated;

create or replace function public.crypto_record_batch(
  p_session_id uuid, p_from bigint, p_to bigint, p_count integer, p_root text, p_head text,
  p_signature text, p_kid text, p_alg text, p_public_jwk jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  v_after bigint := private.crypto_sealed_until();
  v_first bigint;
  v_count integer;
  v_head text;
  v_id uuid;
begin
  if not coalesce(p_root ~ '^[0-9a-f]{64}$' and p_head ~ '^[0-9a-f]{64}$' and length(p_signature) between 20 and 4000
     and length(p_kid) between 1 and 120 and private.crypto_alg_allowed('audit', p_alg) and jsonb_typeof(p_public_jwk) = 'object' and not (p_public_jwk ? 'd'), false) then
    raise exception 'malformed batch' using errcode = '22023';
  end if;

  select min(id), count(*) into v_first, v_count from public.crypto_security_events where id > v_after and id <= p_to;
  -- The batch starts right after the last sealed one and covers every event up to its end.
  if p_from is distinct from v_first or p_to < p_from then
    raise exception 'the batch must start right after the last sealed batch' using errcode = '22023';
  end if;
  if v_count is distinct from p_count then
    raise exception 'the batch does not cover the events of its range' using errcode = '22023';
  end if;
  select event_hash into v_head from public.crypto_security_events where id = p_to;
  if v_head is distinct from p_head then
    raise exception 'the batch head does not match the stored event' using errcode = '22023';
  end if;

  insert into public.crypto_keys(kid, algorithm, purpose, public_jwk, status, activated_at, metadata)
  values (p_kid, p_alg, 'audit', p_public_jwk, 'active', now(), jsonb_build_object('state', 'active'))
  on conflict (kid) do nothing;
  if exists (select 1 from public.crypto_keys where kid = p_kid and public_jwk <> p_public_jwk) then
    raise exception 'the key id is registered with another public key' using errcode = '22023';
  end if;

  insert into public.crypto_audit_batches(from_event_id, to_event_id, root_hash, signature, kid, metadata)
  values (p_from, p_to, p_root, p_signature, p_kid, jsonb_build_object(
    'format', 'crypto-audit-batch-v1', 'merkle', 'RFC 6962 SHA-256 over event_hash', 'alg', p_alg,
    'count', p_count, 'head_hash', p_head, 'sealed_by', me, 'session_id', p_session_id
  )) returning id into v_id;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard', 'event_type', 'audit_batch_sealed', 'actor_id', me, 'session_id', p_session_id, 'decision', 'info',
    'metadata', jsonb_build_object('batch_id', v_id, 'from_event_id', p_from, 'to_event_id', p_to, 'count', p_count, 'root_hash', p_root, 'kid', p_kid)
  ));

  return jsonb_build_object('id', v_id, 'from_event_id', p_from, 'to_event_id', p_to, 'count', p_count, 'root_hash', p_root, 'kid', p_kid);
end $$;

create or replace function public.crypto_register_keys(p_session_id uuid, p_keys jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  k jsonb;
  v_status text;
  v_changed text[] := '{}';
begin
  if jsonb_typeof(p_keys) <> 'array' or jsonb_array_length(p_keys) > 50 then
    raise exception 'keys must be an array of at most 50 keys' using errcode = '22023';
  end if;
  for k in select * from jsonb_array_elements(p_keys) loop
    if not coalesce(length(k->>'kid') between 1 and 120 and private.crypto_alg_allowed(coalesce(k->>'purpose', 'token'), k->>'alg')
       and jsonb_typeof(k->'public_jwk') = 'object' and not ((k->'public_jwk') ? 'd') and k->>'state' in ('active', 'verify', 'retired', 'revoked'), false) then
      raise exception 'malformed key' using errcode = '22023';
    end if;
    v_status := case k->>'state' when 'verify' then 'active' else k->>'state' end;
    insert into public.crypto_keys(kid, algorithm, purpose, public_jwk, status, activated_at, retired_at, metadata)
    values (k->>'kid', k->>'alg', coalesce(k->>'purpose', 'token'), k->'public_jwk', v_status,
            now(), case when v_status in ('retired', 'revoked') then now() end,
            jsonb_build_object('state', k->>'state', 'origin', k->>'origin', 'verify_until', k->'verify_until'))
    on conflict (kid) do update
    set status = excluded.status,
        retired_at = case when excluded.status in ('retired', 'revoked') then coalesce(public.crypto_keys.retired_at, now()) end,
        metadata = public.crypto_keys.metadata || excluded.metadata
    where public.crypto_keys.metadata->>'state' is distinct from excluded.metadata->>'state';
    if found then v_changed := v_changed || (k->>'kid'); end if;
  end loop;

  if cardinality(v_changed) > 0 then
    perform private.append_crypto_event(jsonb_build_object(
      'source', 'dashboard', 'event_type', 'keys_registered', 'actor_id', me, 'session_id', p_session_id, 'decision', 'info',
      'metadata', jsonb_build_object('kids', to_jsonb(v_changed))
    ));
  end if;
  return jsonb_build_object('changed', to_jsonb(v_changed));
end $$;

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

  -- The gateway's own events, or client.* from the console. Nothing else can be written in the
  -- chain under a name that looks like the gateway's (key_rotated, block_created, …).
  if not (
    p_event_type in ('token_issued', 'key_rotation_requested', 'audit_key_rotation_requested', 'key_rotated', 'key_retired', 'key_revoked', 'block_created', 'block_removed')
    or p_event_type ~ '^client\.[a-z0-9][a-z0-9._-]{0,60}$'
  ) then
    raise exception 'event type not allowed' using errcode = '22023';
  end if;
  if pg_column_size(coalesce(p_metadata, '{}'::jsonb)) > 8192 then
    raise exception 'metadata too large' using errcode = '22023';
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
