-- CryptoTrust gateway → database attestation, version 3 (expand phase).
--
-- Why: until now a database call proved it came through the gateway with a custom HMAC header (v1/v2,
-- migrations 0090 and 0127). That header did not cover the call's arguments or its request id, could be
-- replayed for 60 seconds, its secret sat in clear in private.crypto_settings, and with no secret set
-- every check passed (fail open). Topic 09's checklist also asks for RFC 9421 instead of a custom MAC.
--
-- What: one door, public.gw(text). The Worker sends the call as text/plain, so PostgREST hands this
-- function the exact bytes it signed:
--
--   POST /rest/v1/rpc/gw            Content-Type: text/plain; charset=utf-8
--   body                            {"fn":"crypto_overview","args":{"p_session_id":"…"}}
--   Content-Digest                  sha-256=:<base64 SHA-256 of the body>:               (RFC 9530)
--   X-Crypto-Request-Id             the gateway's request id (joins the chained events)
--   X-Crypto-Session                the gateway session id, or "-"
--   X-Crypto-Subject                the signed-in account (uuid), or svc:<name> for the gateway itself
--   Signature-Input                 gw=("@method" "content-digest" "x-crypto-request-id" "x-crypto-session"
--                                   "x-crypto-subject");created=<unix>;nonce="<22 b64url>";keyid="<id>";
--                                   alg="hmac-sha256";tag="9try-gw-db-v3"                  (RFC 9421 §2.3)
--   Signature                       gw=:<base64 HMAC-SHA-256 over the signature base>:
--
-- The signature base is RFC 9421 §2.5: one line per covered component, then "@signature-params" with
-- the inner list exactly as received. @path is not covered because Supabase rewrites it; the function
-- name is inside the signed body. HMAC keys live in Supabase Vault, never in a table.
--
-- private.gw_verify checks, in order, and every failure refuses (42501): the exact Signature-Input
-- shape, |now − created| ≤ 30 s, the digest of the body, the key (active, in Vault), the HMAC (compared
-- through a second HMAC so timing leaks nothing), the subject (the JWT's account, or a known service
-- principal allowed to call this function), the route allow-list, and a nonce never seen before. It
-- then marks the transaction (GUC crypto.gw + the nonce row with this transaction id), and every
-- existing check (crypto_gateway_attested, crypto_attested_session, assert_*) accepts that mark.
--
-- Modes (private.crypto_settings.attestation_mode):
--   dual  (this migration): v3 calls pass; v1/v2 headers keep working exactly as in 0127, so the
--         Worker that is live today is unaffected.
--   v3    (0131, after the v3 Worker has run cleanly): only v3 counts, nothing passes without a key.
--
-- Keys are installed by the owner with public.crypto_install_gw_key(keyid, kind, secret) as service
-- role; the Worker receives the same values in the secret CRYPTO_GW_KEYS.

-- ---- 1. Settings, keys, nonces, routes, principals, counts ----------------------------------------------

alter table private.crypto_settings
  add column if not exists attestation_mode text not null default 'dual' check (attestation_mode in ('dual', 'v3'));

create table if not exists private.gw_keys (
  keyid text primary key check (keyid ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  kind text not null check (kind in ('user', 'service')),
  vault_name text not null unique,
  state text not null default 'active' check (state in ('active', 'verify', 'retired')),
  created_at timestamptz not null default now(),
  not_after timestamptz
);

create table if not exists private.gw_nonces (
  keyid text not null,
  nonce text not null,
  xid text not null,
  created_at timestamptz not null default now(),
  primary key (keyid, nonce)
);
create index if not exists gw_nonces_by_time on private.gw_nonces(created_at);

-- kind: who may reach the function through gw. 'user' = a signed-in account, 'service' = the gateway itself.
create table if not exists private.gw_routes (
  fn text primary key check (fn ~ '^[a-z][a-z0-9_]{2,80}$'),
  kind text not null default 'user' check (kind in ('user', 'service', 'both'))
);

create table if not exists private.gw_principals (
  name text primary key check (name ~ '^svc:[a-z][a-z0-9_-]{1,30}$'),
  fns text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists private.gw_stats (
  day date not null,
  outcome text not null,
  n bigint not null default 0,
  primary key (day, outcome)
);

revoke all on table private.gw_keys, private.gw_nonces, private.gw_routes, private.gw_principals, private.gw_stats
  from public, anon, authenticated;

-- The database functions the CryptoTrust Worker calls (scripts/gateway-rpcs.mjs; a test keeps both equal).
insert into private.gw_routes(fn) values
  ('admin_account_action'),
  ('admin_add_tournament_category'),
  ('admin_adjust_tournament_coins'),
  ('admin_analytics'),
  ('admin_archive_group'),
  ('admin_broadcast'),
  ('admin_bulk_action'),
  ('admin_cancel_approval'),
  ('admin_cancel_challenge'),
  ('admin_cohorts'),
  ('admin_dashboard'),
  ('admin_delete_tournament_category'),
  ('admin_health'),
  ('admin_list_actions'),
  ('admin_list_broadcasts'),
  ('admin_list_challenges'),
  ('admin_list_client_errors'),
  ('admin_list_feedback'),
  ('admin_list_groups'),
  ('admin_list_members'),
  ('admin_list_mutes'),
  ('admin_list_pins'),
  ('admin_list_reports'),
  ('admin_list_tournament_wallets'),
  ('admin_mark_feedback'),
  ('admin_member'),
  ('admin_my_approvals'),
  ('admin_pin_content'),
  ('admin_post_public_message'),
  ('admin_prepare_account_deletion'),
  ('admin_push_stats'),
  ('admin_recent_feed_posts'),
  ('admin_recent_public'),
  ('admin_remove_content'),
  ('admin_rename_tournament_entrant'),
  ('admin_reply_feedback'),
  ('admin_request_approval'),
  ('admin_resolve_error'),
  ('admin_resolve_report'),
  ('admin_set_tournament_live_score'),
  ('admin_set_tournament_match'),
  ('admin_start_challenge'),
  ('admin_start_tournament_match'),
  ('admin_system'),
  ('admin_tournament_ledger'),
  ('admin_unpin_content'),
  ('admin_unstart_tournament_match'),
  ('admin_update_runtime_config'),
  ('admin_update_tournament_category'),
  ('cancel_tournament_bet_market'),
  ('crypto_access'),
  ('crypto_account'),
  ('crypto_account_action'),
  ('crypto_accounts'),
  ('crypto_ack_detection'),
  ('crypto_admin_trail'),
  ('crypto_audit'),
  ('crypto_audit_batch'),
  ('crypto_audit_pending'),
  ('crypto_benchmarks'),
  ('crypto_cancel_approval'),
  ('crypto_close_detections'),
  ('crypto_decide_approval'),
  ('crypto_detections'),
  ('crypto_evidence'),
  ('crypto_lab'),
  ('crypto_list_approvals'),
  ('crypto_list_sessions'),
  ('crypto_log_event'),
  ('crypto_mark_batch'),
  ('crypto_overview'),
  ('crypto_record_batch'),
  ('crypto_record_detections'),
  ('crypto_record_evidence'),
  ('crypto_record_run'),
  ('crypto_register_keys'),
  ('crypto_register_session'),
  ('crypto_request_key_retire_approval'),
  ('crypto_review_admin_events'),
  ('crypto_revoke_other_sessions'),
  ('crypto_revoke_session'),
  ('crypto_run'),
  ('crypto_runs'),
  ('crypto_set_detection_rule'),
  ('crypto_sweep_input'),
  ('crypto_take_key_retire_approval'),
  ('crypto_telemetry'),
  ('crypto_touch_session'),
  ('crypto_traceability'),
  ('crypto_verify_chain'),
  ('decide_tournament_coin_request'),
  ('get_tournament_game_state'),
  ('lock_tournament_bet_market'),
  ('mute_public_chat_user'),
  ('my_admin_roles'),
  ('my_gateway_roles'),
  ('open_tournament_bet_market'),
  ('save_tournament_result')
on conflict (fn) do nothing;

-- ---- 2. Verification ----------------------------------------------------------------------------------

create or replace function private.gw_refuse(p_reason text)
returns void
language plpgsql volatile set search_path = '' as $$
begin
  raise exception 'not authorized: gateway attestation %', p_reason using errcode = '42501';
end $$;

revoke all on function private.gw_refuse(text) from public, anon, authenticated;

-- RFC 9530 Content-Digest of the exact body text (UTF-8), and the RFC 9421 §2.5 signature base of the
-- five covered components. Kept apart so a test can compare them with the Worker's shared vector
-- (worker/crypto/vectors/gw-v3.json).
create or replace function private.gw_content_digest(p_body text)
returns text
language sql immutable set search_path = '' as $$
  select 'sha-256=:' || encode(extensions.digest(p_body, 'sha256'), 'base64') || ':'
$$;

create or replace function private.gw_signature_base(p_method text, p_digest text, p_request text, p_session text, p_subject text, p_params text)
returns text
language sql immutable set search_path = '' as $$
  select '"@method": ' || p_method || E'\n'
    || '"content-digest": ' || p_digest || E'\n'
    || '"x-crypto-request-id": ' || p_request || E'\n'
    || '"x-crypto-session": ' || p_session || E'\n'
    || '"x-crypto-subject": ' || p_subject || E'\n'
    || '"@signature-params": ' || p_params
$$;

revoke all on function private.gw_content_digest(text) from public, anon, authenticated;
revoke all on function private.gw_signature_base(text, text, text, text, text, text) from public, anon, authenticated;

-- The mark gw_verify left on this transaction, or null. Setting the GUC alone is not enough: the
-- nonce row must exist and belong to the current transaction.
create or replace function private.gw_ctx()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_text text := nullif(current_setting('crypto.gw', true), '');
  v_ctx jsonb;
begin
  if v_text is null then
    return null;
  end if;
  begin
    v_ctx := v_text::jsonb;
  exception when others then
    return null;
  end;
  if not exists (
    select 1 from private.gw_nonces n
    where n.keyid = v_ctx->>'keyid'
      and n.nonce = v_ctx->>'nonce'
      and n.xid = pg_catalog.pg_current_xact_id()::text
  ) then
    return null;
  end if;
  return v_ctx;
end $$;

revoke all on function private.gw_ctx() from public, anon, authenticated;

create or replace function private.gw_verify(p_body text)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_headers jsonb := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
  v_method text := coalesce(current_setting('request.method', true), '');
  v_input text := v_headers->>'signature-input';
  v_signature text := v_headers->>'signature';
  v_digest text := v_headers->>'content-digest';
  v_request text := v_headers->>'x-crypto-request-id';
  v_session text := v_headers->>'x-crypto-session';
  v_subject text := v_headers->>'x-crypto-subject';
  v_match text[];
  v_params text;
  v_created bigint;
  v_nonce text;
  v_keyid text;
  v_mac text;
  v_kind text;
  v_vault text;
  v_secret text;
  v_base text;
  v_expected text;
  v_body jsonb;
  v_fn text;
  v_route_kind text;
  v_ctx jsonb;
begin
  if v_method <> 'POST' then
    perform private.gw_refuse('method');
  end if;

  v_match := regexp_match(coalesce(v_input, ''),
    '^gw=(\("@method" "content-digest" "x-crypto-request-id" "x-crypto-session" "x-crypto-subject"\);created=([0-9]{10});nonce="([A-Za-z0-9_-]{22})";keyid="([a-z0-9][a-z0-9-]{0,39})";alg="hmac-sha256";tag="9try-gw-db-v3")$');
  if v_match is null then
    perform private.gw_refuse('malformed_signature_input');
  end if;
  v_params := v_match[1];
  v_created := v_match[2]::bigint;
  v_nonce := v_match[3];
  v_keyid := v_match[4];

  v_mac := (regexp_match(coalesce(v_signature, ''), '^gw=:([A-Za-z0-9+/]{43}=):$'))[1];
  if v_mac is null then
    perform private.gw_refuse('malformed_signature');
  end if;

  if coalesce(v_request, '') !~ '^[A-Za-z0-9-]{1,128}$'
     or coalesce(v_session, '') !~ '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|-)$'
     or coalesce(v_subject, '') !~ '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|svc:[a-z][a-z0-9_-]{1,30})$' then
    perform private.gw_refuse('malformed_header');
  end if;

  if abs(extract(epoch from now())::bigint - v_created) > 30 then
    perform private.gw_refuse('stale');
  end if;

  if v_digest is distinct from private.gw_content_digest(p_body) then
    perform private.gw_refuse('digest_mismatch');
  end if;

  select k.kind, k.vault_name into v_kind, v_vault
  from private.gw_keys k
  where k.keyid = v_keyid
    and k.state in ('active', 'verify')
    and (k.not_after is null or k.not_after > now());
  if v_kind is null then
    perform private.gw_refuse('unknown_key');
  end if;
  select s.decrypted_secret into v_secret from vault.decrypted_secrets s where s.name = v_vault;
  if v_secret is null or length(v_secret) < 32 then
    perform private.gw_refuse('key_unavailable');
  end if;

  v_base := private.gw_signature_base(v_method, v_digest, v_request, v_session, v_subject, v_params);
  v_expected := encode(extensions.hmac(v_base, v_secret, 'sha256'), 'base64');
  -- Compare through a second HMAC so the comparison's timing says nothing about the expected value.
  if extensions.hmac(v_expected, v_secret, 'sha256') <> extensions.hmac(v_mac, v_secret, 'sha256') then
    perform private.gw_refuse('bad_signature');
  end if;

  begin
    v_body := p_body::jsonb;
  exception when others then
    perform private.gw_refuse('malformed_body');
  end;
  v_fn := v_body->>'fn';
  if jsonb_typeof(v_body) <> 'object' or coalesce(v_fn, '') !~ '^[a-z][a-z0-9_]{2,80}$'
     or (v_body ? 'args' and jsonb_typeof(v_body->'args') <> 'object') then
    perform private.gw_refuse('malformed_body');
  end if;

  select r.kind into v_route_kind from private.gw_routes r where r.fn = v_fn;
  if v_route_kind is null then
    perform private.gw_refuse('route_not_allowed');
  end if;

  if v_kind = 'user' then
    if v_subject !~ '^[0-9a-f]{8}-' or auth.uid() is null or auth.uid()::text <> v_subject then
      perform private.gw_refuse('subject_mismatch');
    end if;
    if v_route_kind = 'service' then
      perform private.gw_refuse('route_not_allowed');
    end if;
  else
    if v_subject !~ '^svc:' or auth.uid() is not null then
      perform private.gw_refuse('subject_mismatch');
    end if;
    if v_route_kind = 'user' or not exists (
      select 1 from private.gw_principals p where p.name = v_subject and v_fn = any (p.fns)
    ) then
      perform private.gw_refuse('route_not_allowed');
    end if;
  end if;

  insert into private.gw_nonces(keyid, nonce, xid)
  values (v_keyid, v_nonce, pg_catalog.pg_current_xact_id()::text)
  on conflict do nothing;
  if not found then
    perform private.gw_refuse('replayed');
  end if;

  insert into private.gw_stats(day, outcome, n) values (current_date, 'ok:' || v_kind, 1)
  on conflict (day, outcome) do update set n = private.gw_stats.n + 1;

  v_ctx := jsonb_build_object(
    'keyid', v_keyid,
    'nonce', v_nonce,
    'kind', v_kind,
    'subject', v_subject,
    'session', v_session,
    'request_id', v_request,
    'fn', v_fn
  );
  perform set_config('crypto.gw', v_ctx::text, true);
  return v_ctx || jsonb_build_object('args', coalesce(v_body->'args', '{}'::jsonb));
end $$;

revoke all on function private.gw_verify(text) from public, anon, authenticated;

-- ---- 3. Invocation --------------------------------------------------------------------------------------

-- Calls public.<fn> with named arguments taken from a JSON object, and answers in the shape PostgREST
-- gives for the same call: the value for json/jsonb and scalars, null for void, an array of row objects
-- for set-returning functions. Only SECURITY DEFINER functions are callable: they run as their owner
-- whatever role invokes them, exactly as when the browser called them directly.
create or replace function private.gw_invoke(p_fn text, p_args jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_oid oid;
  v_count integer;
  v_secdef boolean;
  v_retset boolean;
  v_rettype oid;
  v_cols text := '';
  v_call text := '';
  v_key text;
  v_type text;
  v_from text;
  v_result jsonb;
begin
  select count(*), min(p.oid) into v_count, v_oid
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = p_fn;
  if v_count <> 1 then
    raise exception 'gw: % has % definitions', p_fn, v_count using errcode = '42883';
  end if;
  select p.prosecdef, p.proretset, p.prorettype into v_secdef, v_retset, v_rettype
  from pg_catalog.pg_proc p where p.oid = v_oid;
  if not v_secdef then
    raise exception 'gw: % is not security definer', p_fn using errcode = '42501';
  end if;

  for v_key in select jsonb_object_keys(coalesce(p_args, '{}'::jsonb)) order by 1 loop
    select format_type(a.type, null) into v_type
    from pg_catalog.pg_proc p,
      lateral unnest(coalesce(p.proallargtypes, p.proargtypes::oid[]), p.proargnames,
        coalesce(p.proargmodes, array_fill('i'::"char", array[coalesce(cardinality(p.proargnames), 0)]))) as a(type, name, mode)
    where p.oid = v_oid and a.name = v_key and a.mode in ('i', 'b', 'v');
    if v_type is null then
      raise exception 'gw: % has no argument %', p_fn, v_key using errcode = '42883';
    end if;
    v_cols := v_cols || case when v_cols = '' then '' else ', ' end || format('%I %s', v_key, v_type);
    v_call := v_call || case when v_call = '' then '' else ', ' end || format('%I => r.%I', v_key, v_key);
  end loop;

  v_from := case when v_cols = '' then '' else format(' from jsonb_to_record($1) as r(%s)', v_cols) end;

  if v_retset then
    if v_cols = '' then
      execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from public.%I() t', p_fn) into v_result;
    else
      execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from jsonb_to_record($1) as r(%s), lateral public.%I(%s) t',
        v_cols, p_fn, v_call) into v_result using p_args;
    end if;
    return v_result;
  end if;

  if v_rettype = 'pg_catalog.void'::regtype::oid then
    execute format('select public.%I(%s)%s', p_fn, v_call, v_from) using p_args;
    return 'null'::jsonb;
  end if;

  execute format('select to_jsonb(public.%I(%s))%s', p_fn, v_call, v_from) into v_result using p_args;
  return coalesce(v_result, 'null'::jsonb);
end $$;

revoke all on function private.gw_invoke(text, jsonb) from public, anon, authenticated;

-- The one door. Anyone may knock; only a signed call gets through.
create or replace function public.gw(text)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_ctx jsonb := private.gw_verify($1);
begin
  return private.gw_invoke(v_ctx->>'fn', v_ctx->'args');
end $$;

revoke all on function public.gw(text) from public;
grant execute on function public.gw(text) to anon, authenticated;

-- ---- 4. Existing checks accept the v3 mark --------------------------------------------------------------

create or replace function private.crypto_attestation_mode()
returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select attestation_mode from private.crypto_settings where singleton), 'dual')
$$;

revoke all on function private.crypto_attestation_mode() from public, anon, authenticated;

-- Strict: the call is bound to a session it signed (v3), or the owner turned v2 on, or v3 is the only mode.
create or replace function private.crypto_attestation_strict()
returns boolean
language sql stable security definer set search_path = '' as $$
  select private.gw_ctx() is not null
    or private.crypto_attestation_mode() = 'v3'
    or exists (select 1 from private.crypto_settings where singleton and gateway_secret is not null)
$$;

revoke all on function private.crypto_attestation_strict() from public, anon, authenticated;

create or replace function private.crypto_attested_session()
returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ctx jsonb := private.gw_ctx();
  v_secret text;
  v_headers text := nullif(current_setting('request.headers', true), '');
  v_header text;
  v_parts text[];
  v_seconds bigint;
  v_function text;
  v_expected text;
begin
  if v_ctx is not null then
    if v_ctx->>'session' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      return (v_ctx->>'session')::uuid;
    end if;
    return null;
  end if;
  if private.crypto_attestation_mode() = 'v3' then
    return null;
  end if;

  -- Legacy v2 header (0127), accepted only in 'dual' mode.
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
  if private.gw_ctx() is not null then
    return true;
  end if;
  if private.crypto_attestation_mode() = 'v3' then
    return false;
  end if;

  -- Legacy behaviour of 0127, accepted only in 'dual' mode.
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

-- The session the call signed must be the session it names. Legacy v2 keeps 0127's looser rule.
create or replace function private.crypto_assert_attested_session(p_session_id uuid)
returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_attested uuid := private.crypto_attested_session();
begin
  if private.gw_ctx() is not null or private.crypto_attestation_mode() = 'v3' then
    if v_attested is distinct from p_session_id then
      raise exception 'not authorized: gateway attestation session_mismatch' using errcode = '42501';
    end if;
  elsif exists (select 1 from private.crypto_settings where singleton and gateway_secret is not null)
     and v_attested is not null and v_attested <> p_session_id then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
end $$;

revoke all on function private.crypto_assert_attested_session(uuid) from public, anon, authenticated;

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

  perform private.crypto_assert_attested_session(p_session_id);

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

create or replace function private.assert_app_admin()
returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  v_session uuid;
begin
  if me is null or not private.is_app_admin(me) then
    raise exception 'not allowed';
  end if;

  perform private.assert_live_auth_session(me);

  if private.crypto_attestation_strict() then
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

-- ---- 5. Owner controls (service role only, each change chained) -------------------------------------------

create or replace function public.crypto_install_gw_key(p_keyid text, p_kind text, p_secret text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := 'crypto_gw_' || p_keyid;
  v_id uuid;
begin
  if p_keyid !~ '^[a-z0-9][a-z0-9-]{0,39}$' or p_kind not in ('user', 'service') then
    raise exception 'invalid key id or kind' using errcode = '22023';
  end if;
  if p_secret is null or length(p_secret) < 32 then
    raise exception 'the key must have at least 32 characters' using errcode = '22023';
  end if;
  select s.id into v_id from vault.secrets s where s.name = v_name;
  if v_id is null then
    perform vault.create_secret(p_secret, v_name, 'CryptoTrust gateway → database attestation key ' || p_keyid);
  else
    perform vault.update_secret(v_id, p_secret);
  end if;
  insert into private.gw_keys(keyid, kind, vault_name) values (p_keyid, p_kind, v_name)
  on conflict (keyid) do update set kind = excluded.kind, state = 'active', not_after = null;
  perform private.append_crypto_event(jsonb_build_object(
    'source', 'db',
    'event_type', 'gateway_key_installed',
    'decision', 'info',
    'metadata', jsonb_build_object('keyid', p_keyid, 'kind', p_kind)
  ));
  return jsonb_build_object('keyid', p_keyid, 'kind', p_kind, 'state', 'active');
end $$;

revoke all on function public.crypto_install_gw_key(text, text, text) from public, anon, authenticated;
grant execute on function public.crypto_install_gw_key(text, text, text) to service_role;

create or replace function public.crypto_retire_gw_key(p_keyid text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  update private.gw_keys set state = 'retired', not_after = now() where keyid = p_keyid;
  if not found then
    raise exception 'unknown key' using errcode = '22023';
  end if;
  perform private.append_crypto_event(jsonb_build_object(
    'source', 'db', 'event_type', 'gateway_key_retired', 'decision', 'info',
    'metadata', jsonb_build_object('keyid', p_keyid)
  ));
  return jsonb_build_object('keyid', p_keyid, 'state', 'retired');
end $$;

revoke all on function public.crypto_retire_gw_key(text) from public, anon, authenticated;
grant execute on function public.crypto_retire_gw_key(text) to service_role;

create or replace function public.crypto_set_attestation_mode(p_mode text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_before text := private.crypto_attestation_mode();
begin
  if p_mode not in ('dual', 'v3') then
    raise exception 'mode must be dual or v3' using errcode = '22023';
  end if;
  if p_mode = 'v3' and not exists (select 1 from private.gw_keys where kind = 'user' and state = 'active') then
    raise exception 'install a user key before switching to v3' using errcode = '22023';
  end if;
  update private.crypto_settings set attestation_mode = p_mode, updated_at = now() where singleton;
  perform private.append_crypto_event(jsonb_build_object(
    'source', 'db',
    'event_type', 'gateway_attestation_mode_changed',
    'decision', 'info',
    'metadata', jsonb_build_object('before', v_before, 'after', p_mode)
  ));
  return jsonb_build_object('before', v_before, 'after', p_mode);
end $$;

revoke all on function public.crypto_set_attestation_mode(text) from public, anon, authenticated;
grant execute on function public.crypto_set_attestation_mode(text) to service_role;

-- What the console shows about attestation: the mode, the keys (ids only) and today's counts.
create or replace function private.crypto_attestation_status()
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'mode', private.crypto_attestation_mode(),
    'legacy_secret', exists (select 1 from private.crypto_settings where singleton and gateway_secret is not null),
    'keys', coalesce((select jsonb_agg(jsonb_build_object('keyid', k.keyid, 'kind', k.kind, 'state', k.state) order by k.keyid)
                      from private.gw_keys k), '[]'::jsonb),
    'today', coalesce((select jsonb_object_agg(s.outcome, s.n) from private.gw_stats s where s.day = current_date), '{}'::jsonb)
  )
$$;

revoke all on function private.crypto_attestation_status() from public, anon, authenticated;

-- ---- 6. Housekeeping --------------------------------------------------------------------------------------

select cron.schedule('gw-nonce-purge', '* * * * *',
  $$delete from private.gw_nonces where created_at < now() - interval '2 minutes'$$);

-- ---- 7. The overview says what attestation really does -------------------------------------------------
-- enforced: only signed calls pass (v3), or the legacy secret is on; dual: signed calls arrive but a
-- direct call would still pass; off: nothing is checked.
create or replace function private.crypto_attestation_label()
returns text
language sql stable security definer set search_path = '' as $$
  select case
    when private.crypto_attestation_mode() = 'v3' then 'enforced'
    when exists (select 1 from private.crypto_settings where singleton and gateway_secret is not null) then 'enforced'
    when exists (select 1 from private.gw_keys where state = 'active') then 'dual'
    else 'off'
  end
$$;

revoke all on function private.crypto_attestation_label() from public, anon, authenticated;

-- crypto_overview as in 0129, with the attestation label above and its detail.
create or replace function public.crypto_overview(p_session_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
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
    'reviews', jsonb_build_object(
      'unreviewed', (
        select count(*)
        from public.crypto_security_events e
        left join public.crypto_admin_reviews r on r.event_id = e.id
        where e.source = 'dashboard'
          and e.policy_version in ('app-admin-v1', 'app-admin-v2')
          and r.event_id is null
      ),
      'suspicious', (
        select count(*)
        from public.crypto_admin_reviews r
        where r.verdict = 'suspicious'
      )
    ),
    'approvals', jsonb_build_object(
      'pending', (
        select count(*)
        from public.crypto_approvals a
        where a.status = 'pending' and a.expires_at > now()
      ),
      'overdue', (
        select count(*)
        from public.crypto_approvals a
        where a.status = 'pending' and a.expires_at > now()
          and a.requested_at < now() - interval '1 hour'
      ),
      'waiting_for_others', (
        select count(*)
        from public.crypto_approvals a
        where a.status = 'pending' and a.expires_at > now()
          and a.requested_by <> me
      ),
      'approved_mine', (
        select count(*)
        from public.crypto_approvals a
        where a.status = 'approved' and a.execute_by > now()
          and a.requested_by = me
      )
    ),
    'attestation', private.crypto_attestation_label(),
    'attestation_detail', private.crypto_attestation_status(),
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

revoke all on function public.crypto_overview(uuid) from public, anon;
grant execute on function public.crypto_overview(uuid) to authenticated;
