-- CryptoTrust: the operations that complete the evidence plane.
--
--   1. Gateway attestation: when a secret is configured, every crypto RPC must come through the
--      gateway, which proves it with a short-lived HMAC over the account and the function name.
--      Without the secret nothing changes (the owner turns it on after the Worker has the secret).
--   2. Correlation: every chained event remembers the gateway request id it was written under, so
--      the gateway's edge log and the database chain can be joined event by event.
--   3. Runtime detection: the gateway evaluates rules H1-H13 over its edge log and records what
--      fired here, once per fingerprint. Rules can be switched off, detections closed with a note.
--   4. Signed audit batches: the gateway seals runs of chained events under a Merkle root signed
--      with a key the database never sees; a batch can be checked again at any time.
--   5. Key registry, ending every other session, and recording an evidence bundle's checksum.

-- ---- settings -------------------------------------------------------------------------------------

create table if not exists private.crypto_settings (
  singleton boolean primary key default true check (singleton),
  gateway_secret text,
  -- Chained events written before this moment carry no request id; correlation starts here.
  request_ids_since timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
insert into private.crypto_settings(singleton) values (true) on conflict do nothing;
revoke all on table private.crypto_settings from public, anon, authenticated;

-- ---- 1. gateway attestation -----------------------------------------------------------------------

-- The header is `v1.<unix seconds>.<hex HMAC-SHA256(secret, "v1.<seconds>.<account>.<function>")>`.
-- A copied header is good for one account, one function and sixty seconds.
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
  if v_headers is null then
    return false;
  end if;
  v_header := v_headers::jsonb ->> 'x-crypto-gateway';
  if v_header is null then
    return false;
  end if;
  v_parts := string_to_array(v_header, '.');
  if coalesce(array_length(v_parts, 1), 0) <> 3 or v_parts[1] <> 'v1' or v_parts[2] !~ '^[0-9]{1,12}$' or v_parts[3] !~ '^[0-9a-f]{64}$' then
    return false;
  end if;
  v_seconds := v_parts[2]::bigint;
  if abs(extract(epoch from now())::bigint - v_seconds) > 60 then
    return false;
  end if;
  v_function := regexp_replace(coalesce(current_setting('request.path', true), ''), '^.*/rpc/', '');
  v_expected := encode(extensions.hmac(
    format('v1.%s.%s.%s', v_seconds, coalesce(auth.uid()::text, '-'), v_function),
    v_secret, 'sha256'), 'hex');
  return v_expected = v_parts[3];
end $$;

revoke all on function private.crypto_gateway_attested() from public, anon, authenticated;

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

-- Turning attestation on or off is the owner's act: service role only, and recorded.
create or replace function public.crypto_set_gateway_secret(p_secret text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_secret is not null and length(p_secret) < 32 then
    raise exception 'the gateway secret must have at least 32 characters' using errcode = '22023';
  end if;
  update private.crypto_settings set gateway_secret = p_secret, updated_at = now() where singleton;
  perform private.append_crypto_event(jsonb_build_object(
    'source', 'db',
    'event_type', 'gateway_attestation_changed',
    'decision', 'info',
    'metadata', jsonb_build_object('enforced', p_secret is not null)
  ));
  return jsonb_build_object('enforced', p_secret is not null);
end $$;

revoke all on function public.crypto_set_gateway_secret(text) from public, anon, authenticated;
grant execute on function public.crypto_set_gateway_secret(text) to service_role;

-- ---- 2. correlation: the gateway request id on every chained event --------------------------------

create or replace function private.append_crypto_event(p_event jsonb)
returns table(event_id bigint, event_hash text)
language plpgsql security definer set search_path = '' as $$
declare
  v_prev text;
  v_hash text;
  v_id bigint;
  v_time timestamptz := coalesce((p_event->>'event_time')::timestamptz, now());
  v_payload text;
  v_headers text := nullif(current_setting('request.headers', true), '');
  v_request text;
begin
  -- An event written while the gateway's call is running takes the gateway's request id. It is
  -- part of the hashed payload, so it cannot be changed later without breaking the chain.
  if p_event->>'request_id' is null and v_headers is not null then
    v_request := v_headers::jsonb ->> 'x-crypto-request-id';
    if v_request ~ '^[A-Za-z0-9-]{1,128}$' then
      p_event := p_event || jsonb_build_object('request_id', v_request);
    end if;
  end if;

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

revoke all on function private.append_crypto_event(jsonb) from public, anon, authenticated;
create index if not exists crypto_security_events_request_idx on public.crypto_security_events(request_id) where request_id is not null;

-- The chain check, shared by the verifier and the detection sweep.
create or replace function private.crypto_chain_status()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  e public.crypto_security_events;
  v_prev text := '';
  v_expected text;
  v_bad bigint;
  v_checked integer := 0;
begin
  for e in select * from public.crypto_security_events order by id loop
    v_expected := encode(extensions.digest(v_prev || private.crypto_event_payload(jsonb_build_object(
      'event_time', e.event_time, 'source', e.source, 'event_type', e.event_type,
      'request_id', e.request_id, 'actor_id', e.actor_id, 'actor_hash', e.actor_hash,
      'session_id', e.session_id, 'route', e.route, 'method', e.method,
      'status', e.status, 'decision', e.decision, 'reason', e.reason,
      'policy_version', e.policy_version, 'token_alg', e.token_alg,
      'token_kid', e.token_kid, 'dpop_status', e.dpop_status,
      'tls_version', e.tls_version, 'tls_cipher', e.tls_cipher,
      'country', e.country, 'asn', e.asn, 'latency_ms', e.latency_ms,
      'body_hash', e.body_hash, 'metadata', e.metadata
    )), 'sha256'), 'hex');
    v_checked := v_checked + 1;
    if e.prev_hash <> v_prev or e.event_hash <> v_expected then
      v_bad := e.id;
      exit;
    end if;
    v_prev := e.event_hash;
  end loop;

  return jsonb_build_object(
    'ok', v_bad is null,
    'checked', v_checked,
    'first_bad_event_id', v_bad,
    'computed_head', v_prev,
    'stored_head', (select c.last_hash from private.crypto_event_chain c where c.singleton),
    'head_event_id', (select c.last_event_id from private.crypto_event_chain c where c.singleton),
    'verified_at', now()
  );
end $$;

revoke all on function private.crypto_chain_status() from public, anon, authenticated;

create or replace function public.crypto_verify_chain(p_session_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
begin
  return private.crypto_chain_status();
end $$;

-- ---- 3. runtime detection -------------------------------------------------------------------------

alter table public.crypto_detections add column if not exists fingerprint text;
alter table public.crypto_detections add column if not exists closed_at timestamptz;
alter table public.crypto_detections add column if not exists closed_by uuid references public.profiles(id) on delete set null;
alter table public.crypto_detections add column if not exists resolution text;
create unique index if not exists crypto_detections_fingerprint_idx on public.crypto_detections(fingerprint) where fingerprint is not null;

-- What each rule watches, its threshold and what it maps to. The gateway reads threshold and window;
-- technique and owasp are copied into every detection the rule raises.
update public.crypto_detection_rules r set config = r.config || v.config
from (values
  ('H1', '{"source":"edge","signal":"dpop_key_mismatch","threshold":1,"window_seconds":300,"group_by":"actor","technique":"T1550.001","owasp":"API2:2023"}'::jsonb),
  ('H2', '{"source":"edge","signal":"dpop_required, dpop_invalid:*","threshold":3,"window_seconds":300,"group_by":"address","technique":"T1550.001","owasp":"API2:2023"}'::jsonb),
  ('H3', '{"source":"edge","signal":"admin_role_required:non_admin_token_request","threshold":1,"window_seconds":3600,"group_by":"actor","owasp":"API5:2023"}'::jsonb),
  ('H4', '{"source":"edge","signal":"not_authorized:session_ended","threshold":1,"window_seconds":3600,"group_by":"actor","technique":"T1550.001","owasp":"API2:2023"}'::jsonb),
  ('H5', '{"source":"edge","signal":"429 on /crypto/api/token","threshold":1,"window_seconds":300,"group_by":"address","technique":"T1499.003","owasp":"API4:2023"}'::jsonb),
  ('H6', '{"source":"database","signal":"chain recomputation or signed batch mismatch","threshold":1,"technique":"T1562.008"}'::jsonb),
  ('H7', '{"source":"edge","signal":"dpop_invalid:stale, dpop_invalid:issued_in_future","threshold":3,"window_seconds":300,"group_by":"address"}'::jsonb),
  ('H8', '{"source":"edge","signal":"crypto_route_not_found","threshold":5,"window_seconds":300,"group_by":"address","technique":"T1595.003","owasp":"API9:2023"}'::jsonb),
  ('H9', '{"source":"edge","signal":"allowed request slower than budget_ms","threshold":3,"window_seconds":900,"group_by":"route","budget_ms":1500}'::jsonb),
  ('H10', '{"source":"edge+database","signal":"a gateway write without its chained event, or a chained event without its gateway request","threshold":1,"window_seconds":3600,"group_by":"request","technique":"T1562.008"}'::jsonb)
) as v(id, config)
where r.id = v.id;

update public.crypto_detection_rules
set title = 'Gateway log and evidence chain disagree',
    description = 'A write the gateway allowed has no chained event with its request id, or a chained admin event carries no request id the gateway saw (a call around the gateway).'
where id = 'H10';

insert into public.crypto_detection_rules (id, title, description, severity, config)
values
  ('H11', 'DPoP proof replayed', 'A proof whose jti was already accepted is presented again.', 'high',
   '{"source":"edge","signal":"dpop_replayed","threshold":1,"window_seconds":300,"group_by":"actor","technique":"T1550.001","owasp":"API2:2023"}'),
  ('H12', 'Caller blocked after failed checks', 'The guard blocked an address after repeated failed token or proof checks (a flood or a guessing run).', 'high',
   '{"source":"edge","signal":"auto_block_created","threshold":1,"window_seconds":300,"group_by":"address","technique":"T1499","owasp":"API4:2023"}'),
  ('H13', 'Forged or downgraded token', 'Tokens with a disallowed algorithm, an algorithm that does not match the key, an unknown key id, a bad signature or the wrong type.', 'high',
   '{"source":"edge","signal":"admin_token_invalid:algorithm_not_allowed|algorithm_key_mismatch|unknown_kid|bad_signature|wrong_type|malformed","threshold":3,"window_seconds":300,"group_by":"address","owasp":"API2:2023"}')
on conflict (id) do nothing;

-- Raises one detection unless the rule is off. A fingerprint already recorded is not raised again;
-- when the same burst has grown since, its evidence (count, last seen, request ids) is brought up to
-- date instead. Returns the detection and 'inserted' or 'updated', or nothing.
create or replace function private.crypto_raise_detection(
  p_rule_id text, p_fingerprint text, p_title text, p_confidence numeric, p_evidence jsonb, p_event_id bigint default null
) returns table(detection_id bigint, outcome text)
language plpgsql security definer set search_path = '' as $$
declare
  r public.crypto_detection_rules;
  v_evidence jsonb;
begin
  select * into r from public.crypto_detection_rules where id = p_rule_id;
  if r.id is null or not r.enabled then
    return;
  end if;
  v_evidence := coalesce(p_evidence, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object('technique', r.config->'technique', 'owasp', r.config->'owasp'));
  return query
  insert into public.crypto_detections as d (event_id, rule_id, title, severity, confidence, evidence, fingerprint)
  values (
    p_event_id, r.id, coalesce(nullif(left(p_title, 200), ''), r.title), r.severity,
    least(greatest(coalesce(p_confidence, 0.5), 0), 1), v_evidence, p_fingerprint
  )
  on conflict (fingerprint) where fingerprint is not null do update
  set evidence = excluded.evidence, title = excluded.title, confidence = greatest(d.confidence, excluded.confidence)
  where coalesce((excluded.evidence->>'count')::integer, 0) > coalesce((d.evidence->>'count')::integer, 0)
  returning d.id, case when d.xmax = 0 then 'inserted' else 'updated' end;
end $$;

revoke all on function private.crypto_raise_detection(text, text, text, numeric, jsonb, bigint) from public, anon, authenticated;

-- What a sweep needs from the database: the rules, and the chained admin events of the window.
create or replace function public.crypto_sweep_input(p_session_id uuid, p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
  v_since timestamptz := (select request_ids_since from private.crypto_settings where singleton);
begin
  return jsonb_build_object(
    'since', v_since,
    'rules', (
      select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'enabled', r.enabled, 'severity', r.severity, 'config', r.config) order by r.id), '[]'::jsonb)
      from public.crypto_detection_rules r
    ),
    'events', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', e.id, 'event_time', e.event_time, 'event_type', e.event_type,
        'request_id', e.request_id, 'source', e.source
      ) order by e.id), '[]'::jsonb)
      from (
        select * from public.crypto_security_events
        where session_id is not null
          and event_time >= greatest(p_from, v_since) and event_time <= p_to
        order by id
        limit 5000
      ) e
    )
  );
end $$;

create or replace function public.crypto_record_detections(p_session_id uuid, p_items jsonb, p_scan jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  item jsonb;
  v_id bigint;
  v_outcome text;
  v_ids bigint[] := '{}';
  v_updated bigint[] := '{}';
  v_rules text[] := '{}';
  v_skipped integer := 0;
  v_chain jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 500 then
    raise exception 'items must be an array of at most 500 detections' using errcode = '22023';
  end if;

  for item in select * from jsonb_array_elements(p_items) loop
    if coalesce(length(item->>'fingerprint'), 0) not between 1 and 200 or jsonb_typeof(coalesce(item->'evidence', '{}'::jsonb)) <> 'object' then
      raise exception 'a detection needs a fingerprint and an evidence object' using errcode = '22023';
    end if;
    v_id := null;
    v_outcome := null;
    select detection_id, outcome into v_id, v_outcome
    from private.crypto_raise_detection(item->>'rule_id', item->>'fingerprint', item->>'title', (item->>'confidence')::numeric, item->'evidence');
    if v_outcome = 'inserted' then
      v_ids := v_ids || v_id;
      if not (item->>'rule_id' = any(v_rules)) then v_rules := v_rules || (item->>'rule_id'); end if;
    elsif v_outcome = 'updated' then
      v_updated := v_updated || v_id;
      v_skipped := v_skipped + 1;
    else
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  -- H6 is the database's own rule: the stored chain no longer recomputes.
  v_chain := private.crypto_chain_status();
  if not (v_chain->>'ok')::boolean then
    v_id := null;
    v_outcome := null;
    select detection_id, outcome into v_id, v_outcome
    from private.crypto_raise_detection('H6', 'H6|chain|' || (v_chain->>'first_bad_event_id'),
      'Security log chain broken at event #' || (v_chain->>'first_bad_event_id'), 1,
      jsonb_build_object('first_bad_event_id', (v_chain->>'first_bad_event_id')::bigint, 'checked', (v_chain->>'checked')::integer));
    if v_outcome = 'inserted' then
      v_ids := v_ids || v_id;
      v_rules := v_rules || 'H6'::text;
    end if;
  end if;

  if cardinality(v_ids) > 0 then
    perform private.append_crypto_event(jsonb_build_object(
      'source', 'dashboard', 'event_type', 'detections_recorded', 'actor_id', me, 'session_id', p_session_id, 'decision', 'info',
      'metadata', jsonb_build_object('detection_ids', to_jsonb(v_ids), 'rules', to_jsonb(v_rules), 'scan', coalesce(p_scan, '{}'::jsonb))
    ));
  end if;

  return jsonb_build_object(
    'inserted', cardinality(v_ids), 'updated', cardinality(v_updated), 'skipped', v_skipped, 'ids', to_jsonb(v_ids), 'rules', to_jsonb(v_rules),
    'chain', jsonb_build_object('ok', (v_chain->>'ok')::boolean, 'checked', (v_chain->>'checked')::integer, 'first_bad_event_id', (v_chain->>'first_bad_event_id')::bigint)
  );
end $$;

create or replace function public.crypto_close_detections(p_session_id uuid, p_ids bigint[], p_resolution text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  v_closed bigint[];
begin
  if coalesce(length(trim(p_resolution)), 0) not between 3 and 300 then
    raise exception 'say in 3 to 300 characters why the detections are closed' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_ids), 0) not between 1 and 500 then
    raise exception 'close between 1 and 500 detections at once' using errcode = '22023';
  end if;

  with closed as (
    update public.crypto_detections
    set status = 'closed', closed_at = now(), closed_by = me, resolution = trim(p_resolution)
    where id = any(p_ids) and status <> 'closed'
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
begin
  if p_enabled is null then
    raise exception 'enabled must be true or false' using errcode = '22023';
  end if;
  update public.crypto_detection_rules set enabled = p_enabled where id = p_rule_id and enabled <> p_enabled;
  if found then
    perform private.append_crypto_event(jsonb_build_object(
      'source', 'dashboard', 'event_type', 'detection_rule_changed', 'actor_id', me, 'session_id', p_session_id, 'decision', 'info',
      'metadata', jsonb_build_object('rule_id', p_rule_id, 'enabled', p_enabled)
    ));
  elsif not exists (select 1 from public.crypto_detection_rules where id = p_rule_id) then
    raise exception 'unknown rule' using errcode = 'P0002';
  end if;
  return jsonb_build_object('rule_id', p_rule_id, 'enabled', p_enabled);
end $$;

-- Acknowledging records the request id too, now that the chain correlates with the gateway.
create or replace function public.crypto_detections(
  p_session_id uuid,
  p_status text default null,
  p_limit integer default 100
)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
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
        select * from public.crypto_detections
        where p_status is null or status = p_status
        order by created_at desc, id desc limit v_limit
      ) d
      left join public.crypto_detection_rules r on r.id = d.rule_id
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
      ) from public.crypto_detections
    ),
    'rules', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'title', r.title, 'description', r.description,
        'severity', r.severity, 'enabled', r.enabled, 'config', r.config,
        'created_at', r.created_at
      ) order by length(r.id), r.id), '[]'::jsonb)
      from public.crypto_detection_rules r
    )
  );
end $$;

-- ---- 4. signed audit batches ----------------------------------------------------------------------

-- A batch sealed by the gateway, as opposed to rows a seeding script may have written.
create or replace function private.crypto_sealed_until()
returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(max(to_event_id), 0) from public.crypto_audit_batches where metadata->>'format' = 'crypto-audit-batch-v1'
$$;

revoke all on function private.crypto_sealed_until() from public, anon, authenticated;

create or replace function public.crypto_audit_pending(p_session_id uuid, p_limit integer default 5000)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
  v_after bigint := private.crypto_sealed_until();
  v_limit integer := least(greatest(coalesce(p_limit, 5000), 1), 5000);
  v_hashes jsonb;
  v_from bigint;
  v_to bigint;
  v_count integer;
begin
  select coalesce(jsonb_agg(e.event_hash order by e.id), '[]'::jsonb), min(e.id), max(e.id), count(*)
  into v_hashes, v_from, v_to, v_count
  from (select id, event_hash from public.crypto_security_events where id > v_after order by id limit v_limit) e;

  return jsonb_build_object(
    'sealed_until', v_after,
    'from_event_id', v_from,
    'to_event_id', v_to,
    'count', v_count,
    'hashes', v_hashes,
    'head_hash', (select event_hash from public.crypto_security_events where id = v_to),
    'pending_total', (select count(*) from public.crypto_security_events where id > v_after),
    'oldest_pending_at', (select min(event_time) from public.crypto_security_events where id > v_after)
  );
end $$;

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
     and length(p_kid) between 1 and 120 and p_alg in ('ES256', 'EdDSA') and jsonb_typeof(p_public_jwk) = 'object' and not (p_public_jwk ? 'd'), false) then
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

-- One batch and the hashes stored now for its range, for the gateway to check again.
create or replace function public.crypto_audit_batch(p_session_id uuid, p_batch_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
  b public.crypto_audit_batches;
begin
  select * into b from public.crypto_audit_batches where id = p_batch_id;
  if b.id is null then
    raise exception 'batch not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'id', b.id, 'from_event_id', b.from_event_id, 'to_event_id', b.to_event_id,
    'root_hash', b.root_hash, 'signature', b.signature, 'kid', b.kid,
    'created_at', b.created_at, 'verified_at', b.verified_at, 'metadata', b.metadata,
    'hashes', (
      select coalesce(jsonb_agg(e.event_hash order by e.id), '[]'::jsonb)
      from public.crypto_security_events e where e.id between b.from_event_id and b.to_event_id
    ),
    'head_hash', (select event_hash from public.crypto_security_events where id = b.to_event_id)
  );
end $$;

create or replace function public.crypto_mark_batch(p_session_id uuid, p_batch_id uuid, p_ok boolean, p_detail jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  b public.crypto_audit_batches;
  v_detection bigint;
begin
  select * into b from public.crypto_audit_batches where id = p_batch_id;
  if b.id is null then
    raise exception 'batch not found' using errcode = 'P0002';
  end if;

  update public.crypto_audit_batches
  set verified_at = case when p_ok then now() end,
      metadata = metadata || jsonb_build_object('last_check', jsonb_build_object('ok', p_ok, 'at', now(), 'detail', coalesce(p_detail, '{}'::jsonb)))
  where id = p_batch_id;

  if not p_ok then
    select detection_id into v_detection from private.crypto_raise_detection('H6', 'H6|batch|' || p_batch_id,
      'Signed audit batch no longer matches the log (#' || b.from_event_id || '–#' || b.to_event_id || ')', 1,
      jsonb_build_object('batch_id', p_batch_id, 'from_event_id', b.from_event_id, 'to_event_id', b.to_event_id, 'checks', coalesce(p_detail, '{}'::jsonb)));
    -- Checked and failed before: point at the detection already raised for this batch.
    if v_detection is null then
      select id into v_detection from public.crypto_detections where fingerprint = 'H6|batch|' || p_batch_id;
    end if;
  end if;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard', 'event_type', 'audit_batch_verified', 'actor_id', me, 'session_id', p_session_id,
    'decision', case when p_ok then 'allow' else 'deny' end,
    'metadata', jsonb_build_object('batch_id', p_batch_id, 'ok', p_ok, 'detection_id', v_detection)
  ));
  return jsonb_build_object('ok', p_ok, 'detection_id', v_detection);
end $$;

-- ---- 5. keys, sessions, evidence ------------------------------------------------------------------

-- The public halves of the gateway's keys and their state, mirrored from the key store after a
-- rotation or a retirement. Only changed rows are written; a change is recorded in the chain.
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
    if not coalesce(length(k->>'kid') between 1 and 120 and k->>'alg' in ('ES256', 'EdDSA')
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

create or replace function public.crypto_revoke_other_sessions(p_session_id uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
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

create or replace function public.crypto_record_evidence(
  p_session_id uuid, p_kind text, p_title text, p_path text, p_checksum text, p_metadata jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  v_id uuid;
  v_event bigint;
begin
  if not coalesce(p_kind in ('bundle', 'export', 'report') and length(p_title) between 1 and 200
     and length(p_path) between 1 and 300 and p_checksum ~ '^[0-9a-f]{64}$'
     and jsonb_typeof(coalesce(p_metadata, '{}'::jsonb)) = 'object' and length(coalesce(p_metadata, '{}'::jsonb)::text) <= 20000, false) then
    raise exception 'malformed evidence record' using errcode = '22023';
  end if;

  insert into public.crypto_evidence(kind, title, path, checksum, metadata)
  values (p_kind, p_title, p_path, p_checksum, coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object('recorded_by', me))
  on conflict (path) do update set title = excluded.title, checksum = excluded.checksum, metadata = excluded.metadata, created_at = now()
  returning id into v_id;

  select event_id into v_event from private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard', 'event_type', 'evidence_recorded', 'actor_id', me, 'session_id', p_session_id, 'decision', 'info',
    'metadata', jsonb_build_object('evidence_id', v_id, 'kind', p_kind, 'path', p_path, 'sha256', p_checksum)
  ));
  return jsonb_build_object('id', v_id, 'event_id', v_event);
end $$;

-- ---- the views the console reads ------------------------------------------------------------------

create or replace function public.crypto_overview(p_session_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
  v_after bigint := private.crypto_sealed_until();
begin
  return jsonb_build_object(
    'generated_at', now(),
    'admin', jsonb_build_object(
      'user_id', me,
      'roles', (
        select coalesce(jsonb_agg(jsonb_build_object('role', r.role, 'scope', r.scope, 'granted_at', r.granted_at)), '[]'::jsonb)
        from public.admin_roles r
        where r.user_id = me and r.revoked_at is null
      )
    ),
    'public_metrics', (
      select jsonb_build_object('total_users', m.total_users, 'landing_page_views', m.landing_page_views)
      from public.public_site_metrics m limit 1
    ),
    'security_events', (select count(*) from public.crypto_security_events),
    'events_last_24h', (select count(*) from public.crypto_security_events where event_time > now() - interval '24 hours'),
    'allow_last_24h', (select count(*) from public.crypto_security_events where decision = 'allow' and event_time > now() - interval '24 hours'),
    'deny_last_24h', (select count(*) from public.crypto_security_events where decision = 'deny' and event_time > now() - interval '24 hours'),
    'open_detections', (select count(*) from public.crypto_detections where status = 'open'),
    'detections', jsonb_build_object(
      'open', (select count(*) from public.crypto_detections where status = 'open'),
      'critical_open', (select count(*) from public.crypto_detections where status = 'open' and severity = 'critical'),
      'high_open', (select count(*) from public.crypto_detections where status = 'open' and severity = 'high')
    ),
    'requirements', jsonb_build_object(
      'total', (select count(*) from public.crypto_requirements),
      'pass', (select count(*) from public.crypto_requirements where status = 'pass'),
      'fail', (select count(*) from public.crypto_requirements where status = 'fail'),
      'failing', (select coalesce(jsonb_agg(id order by id), '[]'::jsonb) from public.crypto_requirements where status = 'fail')
    ),
    'sessions', jsonb_build_object(
      'active', (select count(*) from public.crypto_admin_sessions where revoked_at is null and expires_at > now()),
      'total', (select count(*) from public.crypto_admin_sessions)
    ),
    'benchmarks', jsonb_build_object(
      'count', (select count(*) from public.crypto_benchmarks),
      'last_at', (select max(created_at) from public.crypto_benchmarks)
    ),
    'audit', jsonb_build_object(
      'batches', (select count(*) from public.crypto_audit_batches where metadata->>'format' = 'crypto-audit-batch-v1'),
      'last_sealed_at', (select max(created_at) from public.crypto_audit_batches where metadata->>'format' = 'crypto-audit-batch-v1'),
      'sealed_until', v_after,
      'pending_events', (select count(*) from public.crypto_security_events where id > v_after),
      'oldest_pending_at', (select min(event_time) from public.crypto_security_events where id > v_after),
      'failed_batches', (select count(*) from public.crypto_audit_batches where metadata->'last_check'->>'ok' = 'false')
    ),
    'attestation', case when (select gateway_secret from private.crypto_settings where singleton) is null then 'off' else 'enforced' end,
    'last_event', (
      select jsonb_build_object('id', e.id, 'event_time', e.event_time, 'event_type', e.event_type, 'decision', e.decision, 'route', e.route)
      from public.crypto_security_events e order by e.id desc limit 1
    ),
    'chain', (
      select jsonb_build_object('head_event_id', c.last_event_id, 'head_hash', c.last_hash, 'updated_at', c.updated_at)
      from private.crypto_event_chain c where c.singleton
    )
  );
end $$;

create or replace function public.crypto_audit(p_session_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
  v_after bigint := private.crypto_sealed_until();
begin
  return jsonb_build_object(
    'generated_at', now(),
    'chain', (
      select jsonb_build_object(
        'head_event_id', c.last_event_id, 'head_hash', c.last_hash, 'updated_at', c.updated_at
      ) from private.crypto_event_chain c where c.singleton
    ),
    'counts', jsonb_build_object(
      'events', (select count(*) from public.crypto_security_events),
      'batches', (select count(*) from public.crypto_audit_batches),
      'keys', (select count(*) from public.crypto_keys)
    ),
    'pending', jsonb_build_object(
      'sealed_until', v_after,
      'events', (select count(*) from public.crypto_security_events where id > v_after),
      'oldest_at', (select min(event_time) from public.crypto_security_events where id > v_after)
    ),
    'events', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', e.id, 'event_time', e.event_time, 'source', e.source,
        'event_type', e.event_type, 'actor_id', e.actor_id, 'session_id', e.session_id,
        'route', e.route, 'method', e.method, 'status', e.status,
        'decision', e.decision, 'reason', e.reason, 'request_id', e.request_id,
        'dpop_status', e.dpop_status, 'tls_version', e.tls_version,
        'tls_cipher', e.tls_cipher, 'latency_ms', e.latency_ms,
        'prev_hash', e.prev_hash, 'event_hash', e.event_hash, 'metadata', e.metadata
      ) order by e.id desc), '[]'::jsonb)
      from (select * from public.crypto_security_events order by id desc limit 100) e
    ),
    'batches', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', b.id, 'from_event_id', b.from_event_id, 'to_event_id', b.to_event_id,
        'root_hash', b.root_hash, 'signature', b.signature, 'kid', b.kid,
        'created_at', b.created_at, 'verified_at', b.verified_at, 'metadata', b.metadata
      ) order by b.to_event_id desc, b.created_at desc), '[]'::jsonb)
      from (select * from public.crypto_audit_batches order by to_event_id desc, created_at desc limit 50) b
    ),
    'keys', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'kid', k.kid, 'algorithm', k.algorithm, 'purpose', k.purpose,
        'public_jwk', k.public_jwk, 'status', k.status,
        'created_at', k.created_at, 'activated_at', k.activated_at,
        'retired_at', k.retired_at, 'metadata', k.metadata
      ) order by k.created_at desc), '[]'::jsonb)
      from public.crypto_keys k
    )
  );
end $$;

-- ---- requirements ---------------------------------------------------------------------------------

insert into public.crypto_requirements (id, title, threat, security_requirement, control, test_method)
values
  ('T9-SR-14', 'Signed audit batches', 'T9 Telemetry tampering by someone with write access to the database: the hash chain alone can be recomputed after an edit.',
   'Runs of chained events are sealed under a Merkle root signed by a key the database never holds; any batch can be checked again.',
   'audit.js: RFC 6962 root over event hashes, signed in the gateway key store; crypto_record_batch refuses gaps and overlaps; a failed check raises H6.',
   'Seal, verify; change a stored event and verify again; try a batch with a gap or a foreign head.'),
  ('T9-SR-15', 'No path around the gateway', 'T5 Gateway bypass: a stolen database token and a session id call the evidence functions directly, without DPoP, guard or policy.',
   'When attestation is on, every crypto function refuses a call that does not carry a fresh gateway attestation for that account and function.',
   'X-Crypto-Gateway HMAC (account, function, 60 s) checked in assert_crypto_admin; the request id ties each chained event to a gateway request (H10).',
   'Call a crypto function directly with a valid admin session, with an old header, and through the gateway.'),
  ('T9-SR-16', 'Runtime detection and response', 'Misuse is refused but nobody notices, or nobody can act on it.',
   'Rules over the gateway log raise detections once per fingerprint, mapped to ATT&CK and OWASP; an operator can block the caller, close with a note, or switch a rule off, all recorded.',
   'detect.js (H1-H13) over the edge log and the chain; crypto_record_detections, crypto_close_detections, crypto_set_detection_rule.',
   'Replay a proof, forge tokens and flood; sweep twice; block from the detection; close it.')
on conflict (id) do nothing;

-- ---- grants ---------------------------------------------------------------------------------------

revoke all on function public.crypto_sweep_input(uuid, timestamptz, timestamptz) from public, anon;
revoke all on function public.crypto_record_detections(uuid, jsonb, jsonb) from public, anon;
revoke all on function public.crypto_close_detections(uuid, bigint[], text) from public, anon;
revoke all on function public.crypto_set_detection_rule(uuid, text, boolean) from public, anon;
revoke all on function public.crypto_audit_pending(uuid, integer) from public, anon;
revoke all on function public.crypto_record_batch(uuid, bigint, bigint, integer, text, text, text, text, text, jsonb) from public, anon;
revoke all on function public.crypto_audit_batch(uuid, uuid) from public, anon;
revoke all on function public.crypto_mark_batch(uuid, uuid, boolean, jsonb) from public, anon;
revoke all on function public.crypto_register_keys(uuid, jsonb) from public, anon;
revoke all on function public.crypto_revoke_other_sessions(uuid) from public, anon;
revoke all on function public.crypto_record_evidence(uuid, text, text, text, text, jsonb) from public, anon;

grant execute on function public.crypto_sweep_input(uuid, timestamptz, timestamptz) to authenticated;
grant execute on function public.crypto_record_detections(uuid, jsonb, jsonb) to authenticated;
grant execute on function public.crypto_close_detections(uuid, bigint[], text) to authenticated;
grant execute on function public.crypto_set_detection_rule(uuid, text, boolean) to authenticated;
grant execute on function public.crypto_audit_pending(uuid, integer) to authenticated;
grant execute on function public.crypto_record_batch(uuid, bigint, bigint, integer, text, text, text, text, text, jsonb) to authenticated;
grant execute on function public.crypto_audit_batch(uuid, uuid) to authenticated;
grant execute on function public.crypto_mark_batch(uuid, uuid, boolean, jsonb) to authenticated;
grant execute on function public.crypto_register_keys(uuid, jsonb) to authenticated;
grant execute on function public.crypto_revoke_other_sessions(uuid) to authenticated;
grant execute on function public.crypto_record_evidence(uuid, text, text, text, text, jsonb) to authenticated;
