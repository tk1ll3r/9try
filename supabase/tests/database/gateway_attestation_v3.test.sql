-- Disposable local database only; all fixtures roll back.
-- Tests 0130_gateway_attestation_v3.sql: the gw door (RFC 9421 hmac-sha256 + RFC 9530 Content-Digest),
-- its refusals, the invocation shapes, service principals, and the dual → v3 switch.
begin;
create extension if not exists pgtap with schema extensions;
select plan(35);

-- ---- 1. The shared vector (worker/crypto/vectors/gw-v3.json): both ends compute the same bytes -------------
select is(
  private.gw_content_digest('{"fn":"crypto_overview","args":{"p_session_id":"0b9e3c52-0000-4000-8000-000000000001"}}'),
  'sha-256=:kyLsru2M32qx5jE2p5q82yKvFA+oMfCLmcRxykTeJAc=:',
  'vector: Content-Digest of the body equals the Worker''s'
);
select is(
  'gw=:' || encode(extensions.hmac(private.gw_signature_base('POST',
    'sha-256=:kyLsru2M32qx5jE2p5q82yKvFA+oMfCLmcRxykTeJAc=:', 'req-vector-1', '0b9e3c52-0000-4000-8000-000000000001',
    '11111111-1111-4111-8111-111111111111',
    '("@method" "content-digest" "x-crypto-request-id" "x-crypto-session" "x-crypto-subject");created=1764900000;nonce="AAAAAAAAAAAAAAAAAAAAAA";keyid="u-vector";alg="hmac-sha256";tag="9try-gw-db-v3"'),
    'gw-vector-user-key-0123456789abcdef0123', 'sha256'), 'base64') || ':',
  'gw=:SqHcD6cYLbj7643K1kvanGWwsMrDTsLU28OzHLXGKu8=:',
  'vector: the signature over the RFC 9421 base equals the Worker''s'
);

-- ---- Fixtures ------------------------------------------------------------------------------------------------
update private.crypto_settings set gateway_secret = null, attestation_mode = 'dual' where singleton;
create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000c3' || lpad(p, 3, '0'))::uuid $$;

insert into auth.users(id, instance_id, aud, role, email) values
  (pg_temp.u('1'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'gw-admin@gw3.invalid'),
  (pg_temp.u('2'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'gw-other@gw3.invalid');
insert into public.admin_roles(user_id, role, scope) values (pg_temp.u('1'), 'crypto_admin', '*')
on conflict (user_id, role, scope) do update set revoked_at = null;
insert into public.crypto_admin_sessions(id, user_id, jkt, expires_at) values
  (pg_temp.u('11'), pg_temp.u('1'), 'jkt-gw3-test-thumbprint-0001', now() + interval '1 hour'),
  (pg_temp.u('12'), pg_temp.u('1'), 'jkt-gw3-test-thumbprint-0001', now() + interval '1 hour');

select is(
  public.crypto_install_gw_key('u-test', 'user', 'gw-user-key-for-tests-0123456789abcdef') ->> 'state', 'active',
  'the owner installs a user key'
);
select public.crypto_install_gw_key('s-test', 'service', 'gw-service-key-for-tests-0123456789abcd');
select is(
  (select count(*)::int from vault.decrypted_secrets where name in ('crypto_gw_u-test', 'crypto_gw_s-test')), 2,
  'the keys live in Vault'
);
select ok(
  not exists (select 1 from information_schema.columns where table_schema = 'private' and table_name = 'gw_keys' and column_name ~ 'secret'),
  'no table column holds key material'
);

-- Every function a signed-in account can reach through gw checks the attestation itself, so a direct
-- call (authenticated keeps EXECUTE) is refused in v3 mode.
select is(
  (select coalesce(string_agg(r.fn, ', ' order by r.fn), '')
   from private.gw_routes r
   join pg_catalog.pg_proc p on p.proname = r.fn
   join pg_catalog.pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
   where r.kind in ('user', 'both')
     and r.fn <> 'get_tournament_game_state'  -- every player reads it directly; the gateway adds nothing it hides
     and p.prosrc !~ '(assert_crypto_admin|assert_gateway_admin|assert_app_admin|assert_tournament_admin|crypto_gateway_attested)'),
  '', 'every user route checks the attestation inside'
);
select ok(
  not has_function_privilege('anon', 'public.crypto_overview(uuid)', 'execute')
    and not has_function_privilege('anon', 'public.admin_health()', 'execute')
    and has_function_privilege('anon', 'public.gw(text)', 'execute'),
  'anon cannot execute gateway-only functions, only the gw door'
);

-- Builds the headers the Worker would send, with the same functions the database checks with.
create function pg_temp.signed(p_body text, p_subject text, p_session text default '-', p_keyid text default 'u-test',
  p_secret text default 'gw-user-key-for-tests-0123456789abcdef', p_offset integer default 0, p_nonce text default null,
  p_alg text default 'hmac-sha256') returns text language plpgsql as $$
declare
  v_created bigint := extract(epoch from now())::bigint + p_offset;
  v_nonce text := coalesce(p_nonce, translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_'));
  v_params text;
  v_digest text := private.gw_content_digest(p_body);
begin
  v_nonce := left(v_nonce, 22);
  v_params := '("@method" "content-digest" "x-crypto-request-id" "x-crypto-session" "x-crypto-subject");created=' || v_created
    || ';nonce="' || v_nonce || '";keyid="' || p_keyid || '";alg="' || p_alg || '";tag="9try-gw-db-v3"';
  return jsonb_build_object(
    'content-digest', v_digest,
    'x-crypto-request-id', 'req-gw3-1',
    'x-crypto-session', p_session,
    'x-crypto-subject', p_subject,
    'signature-input', 'gw=' || v_params,
    'signature', 'gw=:' || encode(extensions.hmac(private.gw_signature_base('POST', v_digest, 'req-gw3-1', p_session, p_subject, v_params), p_secret, 'sha256'), 'base64') || ':'
  )::text;
end $$;

create function pg_temp.call_as(p_user uuid, p_headers text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true),
         set_config('request.method', 'POST', true),
         set_config('request.headers', p_headers, true),
         set_config('crypto.gw', '', true)
$$;

-- Bodies: overview for session 11, a set-returning call, a void call.
create function pg_temp.overview_body(p_session uuid) returns text language sql immutable as $$
  select '{"fn":"crypto_overview","args":{"p_session_id":"' || p_session || '"}}' $$;

-- ---- 2. The door opens for a correct call ------------------------------------------------------------------------
select pg_temp.call_as(pg_temp.u('1'), pg_temp.signed(pg_temp.overview_body(pg_temp.u('11')), pg_temp.u('1')::text, pg_temp.u('11')::text, p_nonce => 'nonce-gw3-0000000000001'));
set local role authenticated;
select ok(public.gw(pg_temp.overview_body(pg_temp.u('11'))) ? 'chain', 'a signed call reaches crypto_overview and answers as PostgREST would');
reset role;
select is(
  (select count(*)::int from private.gw_nonces where nonce = 'nonce-gw3-000000000000'), 1,
  'the nonce is recorded with this transaction'
);

-- ---- 3. Refusals -----------------------------------------------------------------------------------------------------
set local role authenticated;
select throws_ok(
  format('select public.gw(%L)', pg_temp.overview_body(pg_temp.u('11'))),
  '42501', 'not authorized: gateway attestation replayed', 'the same nonce twice is a replay'
);
reset role;

select pg_temp.call_as(pg_temp.u('1'), pg_temp.signed(pg_temp.overview_body(pg_temp.u('11')), pg_temp.u('1')::text, pg_temp.u('11')::text));
set local role authenticated;
select throws_ok(
  format('select public.gw(%L)', pg_temp.overview_body(pg_temp.u('12'))),
  '42501', 'not authorized: gateway attestation digest_mismatch', 'a body other than the signed one fails its digest'
);
reset role;

select pg_temp.call_as(pg_temp.u('1'),
  (pg_temp.signed(pg_temp.overview_body(pg_temp.u('11')), pg_temp.u('1')::text, pg_temp.u('11')::text)::jsonb
    || jsonb_build_object('x-crypto-session', pg_temp.u('12')::text))::text);
set local role authenticated;
select throws_ok(
  format('select public.gw(%L)', pg_temp.overview_body(pg_temp.u('11'))),
  '42501', 'not authorized: gateway attestation bad_signature', 'a covered header changed after signing breaks the signature'
);
reset role;

select pg_temp.call_as(pg_temp.u('1'), pg_temp.signed(pg_temp.overview_body(pg_temp.u('11')), pg_temp.u('1')::text, pg_temp.u('11')::text, p_offset => -120));
set local role authenticated;
select throws_ok(format('select public.gw(%L)', pg_temp.overview_body(pg_temp.u('11'))), '42501', 'not authorized: gateway attestation stale', 'a signature two minutes old is stale');
reset role;

select pg_temp.call_as(pg_temp.u('1'), pg_temp.signed(pg_temp.overview_body(pg_temp.u('11')), pg_temp.u('2')::text, pg_temp.u('11')::text));
set local role authenticated;
select throws_ok(format('select public.gw(%L)', pg_temp.overview_body(pg_temp.u('11'))), '42501', 'not authorized: gateway attestation subject_mismatch', 'the signed subject must be the signed-in account');
reset role;

select pg_temp.call_as(pg_temp.u('1'), pg_temp.signed(pg_temp.overview_body(pg_temp.u('11')), pg_temp.u('1')::text, pg_temp.u('11')::text, p_keyid => 'u-nope'));
set local role authenticated;
select throws_ok(format('select public.gw(%L)', pg_temp.overview_body(pg_temp.u('11'))), '42501', 'not authorized: gateway attestation unknown_key', 'an unknown key id is refused');
reset role;

select pg_temp.call_as(pg_temp.u('1'), pg_temp.signed(pg_temp.overview_body(pg_temp.u('11')), pg_temp.u('1')::text, pg_temp.u('11')::text, p_alg => 'ed25519'));
set local role authenticated;
select throws_ok(format('select public.gw(%L)', pg_temp.overview_body(pg_temp.u('11'))), '42501', 'not authorized: gateway attestation malformed_signature_input', 'only the exact v3 profile is accepted');
reset role;

select pg_temp.call_as(pg_temp.u('1'), pg_temp.signed('{"fn":"crypto_set_gateway_secret","args":{"p_secret":null}}', pg_temp.u('1')::text));
set local role authenticated;
select throws_ok($$ select public.gw('{"fn":"crypto_set_gateway_secret","args":{"p_secret":null}}') $$, '42501', 'not authorized: gateway attestation route_not_allowed', 'a function off the allow-list cannot be reached through gw');
reset role;

select pg_temp.call_as(pg_temp.u('1'), (pg_temp.signed(pg_temp.overview_body(pg_temp.u('11')), pg_temp.u('1')::text, pg_temp.u('11')::text)::jsonb - 'signature')::text);
set local role authenticated;
select throws_ok(format('select public.gw(%L)', pg_temp.overview_body(pg_temp.u('11'))), '42501', 'not authorized: gateway attestation malformed_signature', 'a missing Signature field is refused');
reset role;

-- The signed session must be the session the call names.
select pg_temp.call_as(pg_temp.u('1'), pg_temp.signed(pg_temp.overview_body(pg_temp.u('12')), pg_temp.u('1')::text, pg_temp.u('11')::text));
set local role authenticated;
select throws_ok(format('select public.gw(%L)', pg_temp.overview_body(pg_temp.u('12'))), '42501', 'not authorized: gateway attestation session_mismatch', 'a call signed for one session cannot act in another');
reset role;

-- ---- 4. Invocation shapes ----------------------------------------------------------------------------------------
select pg_temp.call_as(pg_temp.u('1'), pg_temp.signed('{"fn":"my_gateway_roles","args":{}}', pg_temp.u('1')::text));
set local role authenticated;
select is(jsonb_typeof(public.gw('{"fn":"my_gateway_roles","args":{}}')), 'array', 'a set-returning function answers with an array of rows');
reset role;

select pg_temp.call_as(pg_temp.u('1'), pg_temp.signed('{"fn":"crypto_touch_session","args":{"p_session_id":"' || pg_temp.u('11') || '"}}', pg_temp.u('1')::text, pg_temp.u('11')::text));
set local role authenticated;
select is(public.gw('{"fn":"crypto_touch_session","args":{"p_session_id":"' || pg_temp.u('11') || '"}}'), 'null'::jsonb, 'a void function answers null');
reset role;

select pg_temp.call_as(pg_temp.u('1'), pg_temp.signed('{"fn":"crypto_overview","args":{"p_nope":1}}', pg_temp.u('1')::text, pg_temp.u('11')::text));
set local role authenticated;
select throws_ok($$ select public.gw('{"fn":"crypto_overview","args":{"p_nope":1}}') $$, '42883', 'gw: crypto_overview has no argument p_nope', 'an unknown argument is refused');
reset role;

create function public.gw_test_invoker() returns jsonb language sql as $$ select '{"invoker":true}'::jsonb $$;
insert into private.gw_routes(fn) values ('gw_test_invoker');
select pg_temp.call_as(pg_temp.u('1'), pg_temp.signed('{"fn":"gw_test_invoker","args":{}}', pg_temp.u('1')::text));
set local role authenticated;
select throws_ok($$ select public.gw('{"fn":"gw_test_invoker","args":{}}') $$, '42501', 'gw: gw_test_invoker is not security definer', 'only security-definer functions run behind the door');
reset role;

-- ---- 5. Service principals ----------------------------------------------------------------------------------------
create function public.gw_test_service() returns jsonb language sql security definer set search_path = '' as $$ select jsonb_build_object('uid', auth.uid()) $$;
insert into private.gw_routes(fn, kind) values ('gw_test_service', 'service');
insert into private.gw_principals(name, fns) values ('svc:test', array['gw_test_service']);

select pg_temp.call_as(null, pg_temp.signed('{"fn":"gw_test_service","args":{}}', 'svc:test', p_keyid => 's-test', p_secret => 'gw-service-key-for-tests-0123456789abcd'));
set local role anon;
select is(public.gw('{"fn":"gw_test_service","args":{}}'), '{"uid": null}'::jsonb, 'the gateway itself calls a service function with the service key and no account');
reset role;

select pg_temp.call_as(null, pg_temp.signed('{"fn":"gw_test_service","args":{}}', 'svc:test'));
set local role anon;
select throws_ok($$ select public.gw('{"fn":"gw_test_service","args":{}}') $$, '42501', 'not authorized: gateway attestation subject_mismatch', 'a user key cannot sign for a service principal');
reset role;

select pg_temp.call_as(pg_temp.u('1'), pg_temp.signed('{"fn":"gw_test_service","args":{}}', 'svc:test', p_keyid => 's-test', p_secret => 'gw-service-key-for-tests-0123456789abcd'));
set local role authenticated;
select throws_ok($$ select public.gw('{"fn":"gw_test_service","args":{}}') $$, '42501', 'not authorized: gateway attestation subject_mismatch', 'a service call cannot carry a signed-in account');
reset role;

select pg_temp.call_as(pg_temp.u('1'), pg_temp.signed('{"fn":"gw_test_service","args":{}}', pg_temp.u('1')::text));
set local role authenticated;
select throws_ok($$ select public.gw('{"fn":"gw_test_service","args":{}}') $$, '42501', 'not authorized: gateway attestation route_not_allowed', 'a user cannot reach a service-only function');
reset role;

select pg_temp.call_as(null, pg_temp.signed('{"fn":"my_gateway_roles","args":{}}', 'svc:test', p_keyid => 's-test', p_secret => 'gw-service-key-for-tests-0123456789abcd'));
set local role anon;
select throws_ok($$ select public.gw('{"fn":"my_gateway_roles","args":{}}') $$, '42501', 'not authorized: gateway attestation route_not_allowed', 'a service principal reaches only its own functions');
reset role;

-- ---- 6. Dual mode keeps the live Worker working; v3 closes every other way ------------------------------------
select pg_temp.call_as(pg_temp.u('1'), '{}');
set local role authenticated;
select ok((public.crypto_overview(pg_temp.u('11')) ? 'chain'), 'dual mode, no legacy secret: a direct call still passes, as before 0130');
reset role;

select is(public.crypto_set_attestation_mode('v3') ->> 'after', 'v3', 'the owner switches to v3');
select ok(exists (select 1 from public.crypto_security_events where event_type = 'gateway_attestation_mode_changed'), 'the switch is chained');

select pg_temp.call_as(pg_temp.u('1'), '{}');
set local role authenticated;
select throws_ok(format('select public.crypto_overview(%L::uuid)', pg_temp.u('11')), '42501', 'not authorized: gateway attestation missing', 'v3: a direct call is refused');
reset role;

-- A GUC set by hand is not a mark: the nonce row of this transaction must exist.
select pg_temp.call_as(pg_temp.u('1'), '{}');
select set_config('crypto.gw', '{"keyid":"u-test","nonce":"forged-nonce-000000000","session":"' || pg_temp.u('11') || '"}', true);
set local role authenticated;
select throws_ok(format('select public.crypto_overview(%L::uuid)', pg_temp.u('11')), '42501', 'not authorized: gateway attestation missing', 'v3: a forged crypto.gw value does not attest');
reset role;

select pg_temp.call_as(pg_temp.u('1'), pg_temp.signed(pg_temp.overview_body(pg_temp.u('11')), pg_temp.u('1')::text, pg_temp.u('11')::text));
set local role authenticated;
select ok(public.gw(pg_temp.overview_body(pg_temp.u('11'))) ? 'chain', 'v3: the signed door still opens');
reset role;

select ok((select n from private.gw_stats where day = current_date and outcome = 'ok:user') >= 3, 'passed calls are counted by kind');

select * from finish();
rollback;
