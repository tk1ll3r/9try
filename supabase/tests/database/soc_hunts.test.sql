-- Disposable local database only; all fixtures roll back.
-- Tests SQL hunts soc.hunt_h1..h13 against the exact shared fixture worker/crypto/vectors/hunts-v1.json,
-- asserting exact rule_id, fingerprint, count, and confidence parity with worker/crypto/detect.js,
-- plus per-org rule overrides and strict multi-org alert isolation.
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

update private.crypto_settings
set gateway_secret = null, attestation_mode = 'dual', request_ids_since = '2026-11-18T11:00:00Z'::timestamptz
where singleton;

-- Isolate test from any pre-existing events/alerts in the rolled-back transaction
delete from soc.alerts;
delete from soc.events;
alter table public.crypto_security_events disable trigger crypto_events_append_only;
delete from public.crypto_security_events where event_time between '2026-11-18T10:00:00Z'::timestamptz and '2026-11-18T13:00:00Z'::timestamptz;
alter table public.crypto_security_events enable trigger crypto_events_append_only;

-- Create a test session for H10 chain events (session_id is required on chained admin events)
insert into auth.users(id, instance_id, aud, role, email)
values ('00000000-0000-4000-8000-0000000d3001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'hunt-test@p2.invalid');
insert into public.crypto_admin_sessions(id, user_id, jkt, expires_at)
values ('00000000-0000-4000-8000-0000000d3101', '00000000-0000-4000-8000-0000000d3001', 'jkt-hunt-test-0000000001', now() + interval '1 hour');

-- Insert the exact 30 edge events from worker/crypto/vectors/hunts-v1.json into org `9try`
insert into soc.events (
  org_id, source_kind, source_id, source_seq, event_time, event_type, plane, route, method, status, decision, reason, stage, latency_ms, actor_ref, ip_hash, request_id
)
select
  soc.platform_org_id(),
  'edge',
  'vector-hunts-v1',
  (x->>'seq')::bigint,
  to_timestamp((x->>'event_time')::bigint / 1000.0),
  x->>'event_type',
  x->>'plane',
  x->>'route',
  x->>'method',
  (x->>'status')::integer,
  x->>'decision',
  x->>'reason',
  x->>'stage',
  (x->>'latency_ms')::real,
  x->>'actor_hash',
  x->>'ip_hash',
  x->>'request_id'
from jsonb_array_elements($json$[
  { "seq": 1, "event_time": 1795003140000, "event_type": "crypto_api_request", "plane": "admin", "route": "/crypto/api/overview", "method": "GET", "status": 200, "decision": "allow", "reason": null, "stage": null, "latency_ms": 35, "actor_hash": "actor-ok", "ip_hash": "0000000000000001", "request_id": "req-v-benign-1" },
  { "seq": 2, "event_time": 1795003140000, "event_type": "crypto_api_request", "plane": "admin", "route": "/crypto/api/overview", "method": "GET", "status": 401, "decision": "deny", "reason": "dpop_key_mismatch", "stage": "proof", "latency_ms": 8, "actor_hash": "actor-h1", "ip_hash": "1111111111111111", "request_id": "req-v-h1-1" },
  { "seq": 3, "event_time": 1795003140000, "event_type": "crypto_api_request", "plane": "admin", "route": "/crypto/api/overview", "method": "GET", "status": 401, "decision": "deny", "reason": "dpop_required", "stage": "proof", "latency_ms": 4, "actor_hash": null, "ip_hash": "2222222222222222", "request_id": "req-v-h2-1" },
  { "seq": 4, "event_time": 1795003141000, "event_type": "crypto_api_request", "plane": "admin", "route": "/crypto/api/overview", "method": "GET", "status": 401, "decision": "deny", "reason": "dpop_invalid:method_mismatch", "stage": "proof", "latency_ms": 4, "actor_hash": null, "ip_hash": "2222222222222222", "request_id": "req-v-h2-2" },
  { "seq": 5, "event_time": 1795003142000, "event_type": "crypto_api_request", "plane": "admin", "route": "/crypto/api/overview", "method": "GET", "status": 401, "decision": "deny", "reason": "dpop_invalid:htu_mismatch", "stage": "proof", "latency_ms": 4, "actor_hash": null, "ip_hash": "2222222222222222", "request_id": "req-v-h2-3" },
  { "seq": 6, "event_time": 1795003140000, "event_type": "crypto_api_request", "plane": "mint", "route": "/crypto/api/token", "method": "POST", "status": 403, "decision": "deny", "reason": "admin_role_required:non_admin_token_request", "stage": "backend", "latency_ms": 20, "actor_hash": "actor-h3", "ip_hash": "3333333333333333", "request_id": "req-v-h3-1" },
  { "seq": 7, "event_time": 1795003140000, "event_type": "crypto_api_request", "plane": "admin", "route": "/crypto/api/overview", "method": "GET", "status": 403, "decision": "deny", "reason": "not_authorized:session_ended", "stage": "backend", "latency_ms": 18, "actor_hash": "actor-h4", "ip_hash": "4444444444444444", "request_id": "req-v-h4-1" },
  { "seq": 8, "event_time": 1795003140000, "event_type": "crypto_api_request", "plane": "mint", "route": "/crypto/api/token", "method": "POST", "status": 429, "decision": "deny", "reason": "rate_limited", "stage": "guard", "latency_ms": 2, "actor_hash": null, "ip_hash": "5555555555555555", "request_id": "req-v-h5-1" },
  { "seq": 9, "event_time": 1795003140000, "event_type": "crypto_api_request", "plane": "admin", "route": "/crypto/api/overview", "method": "GET", "status": 401, "decision": "deny", "reason": "dpop_invalid:stale", "stage": "proof", "latency_ms": 5, "actor_hash": null, "ip_hash": "7777777777777777", "request_id": "req-v-h7-1" },
  { "seq": 10, "event_time": 1795003141000, "event_type": "crypto_api_request", "plane": "admin", "route": "/crypto/api/overview", "method": "GET", "status": 401, "decision": "deny", "reason": "dpop_invalid:stale", "stage": "proof", "latency_ms": 5, "actor_hash": null, "ip_hash": "7777777777777777", "request_id": "req-v-h7-2" },
  { "seq": 11, "event_time": 1795003142000, "event_type": "crypto_api_request", "plane": "admin", "route": "/crypto/api/overview", "method": "GET", "status": 401, "decision": "deny", "reason": "dpop_invalid:issued_in_future", "stage": "proof", "latency_ms": 5, "actor_hash": null, "ip_hash": "7777777777777777", "request_id": "req-v-h7-3" },
  { "seq": 12, "event_time": 1795003140000, "event_type": "crypto_api_request", "plane": "unknown", "route": "/crypto/api/nope-1", "method": "GET", "status": 404, "decision": "deny", "reason": "crypto_route_not_found", "stage": "route", "latency_ms": 1, "actor_hash": null, "ip_hash": "8888888888888888", "request_id": "req-v-h8-1" },
  { "seq": 13, "event_time": 1795003141000, "event_type": "crypto_api_request", "plane": "unknown", "route": "/crypto/api/nope-2", "method": "GET", "status": 404, "decision": "deny", "reason": "crypto_route_not_found", "stage": "route", "latency_ms": 1, "actor_hash": null, "ip_hash": "8888888888888888", "request_id": "req-v-h8-2" },
  { "seq": 14, "event_time": 1795003142000, "event_type": "crypto_api_request", "plane": "unknown", "route": "/crypto/api/nope-3", "method": "GET", "status": 404, "decision": "deny", "reason": "crypto_route_not_found", "stage": "route", "latency_ms": 1, "actor_hash": null, "ip_hash": "8888888888888888", "request_id": "req-v-h8-3" },
  { "seq": 15, "event_time": 1795003143000, "event_type": "crypto_api_request", "plane": "unknown", "route": "/crypto/api/nope-4", "method": "GET", "status": 404, "decision": "deny", "reason": "crypto_route_not_found", "stage": "route", "latency_ms": 1, "actor_hash": null, "ip_hash": "8888888888888888", "request_id": "req-v-h8-4" },
  { "seq": 16, "event_time": 1795003144000, "event_type": "crypto_api_request", "plane": "unknown", "route": "/crypto/api/nope-5", "method": "GET", "status": 404, "decision": "deny", "reason": "crypto_route_not_found", "stage": "route", "latency_ms": 1, "actor_hash": null, "ip_hash": "8888888888888888", "request_id": "req-v-h8-5" },
  { "seq": 17, "event_time": 1795003140000, "event_type": "crypto_api_request", "plane": "admin", "route": "/crypto/api/audit", "method": "GET", "status": 200, "decision": "allow", "reason": null, "stage": null, "latency_ms": 2100, "actor_hash": "actor-ok", "ip_hash": "9999999999999999", "request_id": "req-v-h9-1" },
  { "seq": 18, "event_time": 1795003141000, "event_type": "crypto_api_request", "plane": "admin", "route": "/crypto/api/audit", "method": "GET", "status": 200, "decision": "allow", "reason": null, "stage": null, "latency_ms": 1900, "actor_hash": "actor-ok", "ip_hash": "9999999999999999", "request_id": "req-v-h9-2" },
  { "seq": 19, "event_time": 1795003142000, "event_type": "crypto_api_request", "plane": "admin", "route": "/crypto/api/audit", "method": "GET", "status": 200, "decision": "allow", "reason": null, "stage": null, "latency_ms": 2500, "actor_hash": "actor-ok", "ip_hash": "9999999999999999", "request_id": "req-v-h9-3" },
  { "seq": 20, "event_time": 1795003020000, "event_type": "block_created", "plane": "admin", "route": "/crypto/api/blocks", "method": "POST", "status": 200, "decision": "allow", "reason": null, "stage": null, "latency_ms": 25, "actor_hash": "actor-h10", "ip_hash": "aaaaaaaaaaaaaaaa", "request_id": "req-v-h10-miss" },
  { "seq": 21, "event_time": 1795003020000, "event_type": "run_recorded", "plane": "admin", "route": "/crypto/api/runs", "method": "POST", "status": 200, "decision": "allow", "reason": null, "stage": null, "latency_ms": 25, "actor_hash": "actor-h10", "ip_hash": "aaaaaaaaaaaaaaaa", "request_id": "req-v-h10-ok" },
  { "seq": 22, "event_time": 1795003170000, "event_type": "block_created", "plane": "admin", "route": "/crypto/api/blocks", "method": "POST", "status": 200, "decision": "allow", "reason": null, "stage": null, "latency_ms": 25, "actor_hash": "actor-h10", "ip_hash": "aaaaaaaaaaaaaaaa", "request_id": "req-v-h10-unsettled" },
  { "seq": 23, "event_time": 1795003140000, "event_type": "crypto_api_request", "plane": "sandbox", "route": "/crypto/api/sandbox/items/{id}", "method": "GET", "status": 401, "decision": "deny", "reason": "dpop_replayed", "stage": "proof", "latency_ms": 5, "actor_hash": "actor-h11", "ip_hash": "bbbbbbbbbbbbbbbb", "request_id": "req-v-h11-1" },
  { "seq": 24, "event_time": 1795003140000, "event_type": "auto_block_created", "plane": "admin", "route": "/crypto/api/overview", "method": "GET", "status": 429, "decision": "deny", "reason": "auto_failed_checks", "stage": "guard", "latency_ms": 2, "actor_hash": null, "ip_hash": "cccccccccccccccc", "request_id": "req-v-h12-1" },
  { "seq": 25, "event_time": 1795003140000, "event_type": "crypto_api_request", "plane": "admin", "route": "/crypto/api/overview", "method": "GET", "status": 401, "decision": "deny", "reason": "admin_token_invalid:bad_signature", "stage": "token", "latency_ms": 4, "actor_hash": null, "ip_hash": "dddddddddddddddd", "request_id": "req-v-h13-1" },
  { "seq": 26, "event_time": 1795003141000, "event_type": "crypto_api_request", "plane": "admin", "route": "/crypto/api/overview", "method": "GET", "status": 401, "decision": "deny", "reason": "admin_token_invalid:unknown_kid", "stage": "token", "latency_ms": 4, "actor_hash": null, "ip_hash": "dddddddddddddddd", "request_id": "req-v-h13-2" },
  { "seq": 27, "event_time": 1795003142000, "event_type": "crypto_api_request", "plane": "admin", "route": "/crypto/api/overview", "method": "GET", "status": 401, "decision": "deny", "reason": "admin_token_invalid:algorithm_not_allowed", "stage": "token", "latency_ms": 4, "actor_hash": null, "ip_hash": "dddddddddddddddd", "request_id": "req-v-h13-3" },
  { "seq": 28, "event_time": 1795003140000, "event_type": "crypto_api_request", "plane": "admin", "route": "/crypto/api/overview", "method": "GET", "status": 401, "decision": "deny", "reason": "admin_token_invalid:expired", "stage": "token", "latency_ms": 4, "actor_hash": null, "ip_hash": "eeeeeeeeeeeeeeee", "request_id": "req-v-neg-exp-1" },
  { "seq": 29, "event_time": 1795003141000, "event_type": "crypto_api_request", "plane": "admin", "route": "/crypto/api/overview", "method": "GET", "status": 401, "decision": "deny", "reason": "admin_token_invalid:expired", "stage": "token", "latency_ms": 4, "actor_hash": null, "ip_hash": "eeeeeeeeeeeeeeee", "request_id": "req-v-neg-exp-2" },
  { "seq": 30, "event_time": 1795003142000, "event_type": "crypto_api_request", "plane": "admin", "route": "/crypto/api/overview", "method": "GET", "status": 401, "decision": "deny", "reason": "admin_token_invalid:expired", "stage": "token", "latency_ms": 4, "actor_hash": null, "ip_hash": "eeeeeeeeeeeeeeee", "request_id": "req-v-neg-exp-3" }
]$json$::jsonb) x;

-- Append the exact 2 chained events from worker/crypto/vectors/hunts-v1.json
select private.append_crypto_event(jsonb_build_object(
  'event_time', '2026-11-18T11:57:00Z',
  'source', 'dashboard',
  'event_type', 'run_recorded',
  'request_id', 'req-v-h10-ok',
  'session_id', '00000000-0000-4000-8000-0000000d3101',
  'decision', 'allow'
));
select private.append_crypto_event(jsonb_build_object(
  'event_time', '2026-11-18T11:57:00Z',
  'source', 'dashboard',
  'event_type', 'account_role.grant',
  'request_id', 'req-v-h10-direct',
  'session_id', '00000000-0000-4000-8000-0000000d3101',
  'decision', 'allow'
));

-- ---- 1. Verify each individual hunt H1..H13 ---------------------------------------------------------------
select is((select fingerprint from soc.hunt_h1(soc.platform_org_id(), '2026-11-18T11:00:00Z', '2026-11-18T12:00:00Z')), 'H1|actor:actor-h1|1795002900000', 'H1 fingerprint matches detect.js');
select is((select fingerprint from soc.hunt_h2(soc.platform_org_id(), '2026-11-18T11:00:00Z', '2026-11-18T12:00:00Z')), 'H2|address:2222222222222222|1795002900000', 'H2 fingerprint matches detect.js');
select is((select fingerprint from soc.hunt_h3(soc.platform_org_id(), '2026-11-18T11:00:00Z', '2026-11-18T12:00:00Z')), 'H3|actor:actor-h3|1794999600000', 'H3 fingerprint matches detect.js');
select is((select fingerprint from soc.hunt_h4(soc.platform_org_id(), '2026-11-18T11:00:00Z', '2026-11-18T12:00:00Z')), 'H4|actor:actor-h4|1794999600000', 'H4 fingerprint matches detect.js');
select is((select fingerprint from soc.hunt_h5(soc.platform_org_id(), '2026-11-18T11:00:00Z', '2026-11-18T12:00:00Z')), 'H5|address:5555555555555555|1795002900000', 'H5 fingerprint matches detect.js');
select is((select fingerprint from soc.hunt_h7(soc.platform_org_id(), '2026-11-18T11:00:00Z', '2026-11-18T12:00:00Z')), 'H7|address:7777777777777777|1795002900000', 'H7 fingerprint matches detect.js');
select is((select fingerprint from soc.hunt_h8(soc.platform_org_id(), '2026-11-18T11:00:00Z', '2026-11-18T12:00:00Z')), 'H8|address:8888888888888888|1795002900000', 'H8 fingerprint matches detect.js');
select is((select fingerprint from soc.hunt_h9(soc.platform_org_id(), '2026-11-18T11:00:00Z', '2026-11-18T12:00:00Z')), 'H9|route:/crypto/api/audit|1795002300000', 'H9 fingerprint matches detect.js');
select is(
  (select array_agg(fingerprint order by fingerprint) from soc.hunt_h10(soc.platform_org_id(), '2026-11-18T11:00:00Z', '2026-11-18T12:00:00Z', '2026-11-18T12:00:00Z', '2026-11-18T11:00:00Z')),
  array['H10|missing|1794999600000', 'H10|unknown|1794999600000']::text[],
  'H10 missing & unknown fingerprints match detect.js'
);
select is((select fingerprint from soc.hunt_h11(soc.platform_org_id(), '2026-11-18T11:00:00Z', '2026-11-18T12:00:00Z')), 'H11|actor:actor-h11|1795002900000', 'H11 fingerprint matches detect.js');
select is((select fingerprint from soc.hunt_h12(soc.platform_org_id(), '2026-11-18T11:00:00Z', '2026-11-18T12:00:00Z')), 'H12|address:cccccccccccccccc|1795002900000', 'H12 fingerprint matches detect.js');
select is((select fingerprint from soc.hunt_h13(soc.platform_org_id(), '2026-11-18T11:00:00Z', '2026-11-18T12:00:00Z')), 'H13|address:dddddddddddddddd|1795002900000', 'H13 fingerprint matches detect.js');

-- ---- 2. Full parity check of run_org_hunts against hunts-v1.json expected set ------------------------------
select set_config(
  'test.run1',
  (soc.run_org_hunts(soc.platform_org_id(), '2026-11-18T11:00:00Z', '2026-11-18T12:00:00Z', '2026-11-18T12:00:00Z', '2026-11-18T11:00:00Z'))::text,
  true
);

select is(((current_setting('test.run1')::jsonb)->>'inserted')::int, 13, 'run_org_hunts inserts all 13 expected alerts');

select is(
  (select jsonb_agg(jsonb_build_object(
    'rule_id', a.rule_id,
    'fingerprint', a.fingerprint,
    'count', (a.evidence->>'count')::int,
    'confidence', a.confidence::float8
  ) order by a.fingerprint)
  from soc.alerts a where a.org_id = soc.platform_org_id()),
  (select jsonb_agg(x order by x->>'fingerprint') from jsonb_array_elements($exp$[
    { "rule_id": "H1", "fingerprint": "H1|actor:actor-h1|1795002900000", "count": 1, "confidence": 0.72 },
    { "rule_id": "H2", "fingerprint": "H2|address:2222222222222222|1795002900000", "count": 3, "confidence": 0.72 },
    { "rule_id": "H3", "fingerprint": "H3|actor:actor-h3|1794999600000", "count": 1, "confidence": 0.72 },
    { "rule_id": "H4", "fingerprint": "H4|actor:actor-h4|1794999600000", "count": 1, "confidence": 0.72 },
    { "rule_id": "H5", "fingerprint": "H5|address:5555555555555555|1795002900000", "count": 1, "confidence": 0.72 },
    { "rule_id": "H7", "fingerprint": "H7|address:7777777777777777|1795002900000", "count": 3, "confidence": 0.72 },
    { "rule_id": "H8", "fingerprint": "H8|address:8888888888888888|1795002900000", "count": 5, "confidence": 0.72 },
    { "rule_id": "H9", "fingerprint": "H9|route:/crypto/api/audit|1795002300000", "count": 3, "confidence": 0.72 },
    { "rule_id": "H10", "fingerprint": "H10|missing|1794999600000", "count": 1, "confidence": 0.7 },
    { "rule_id": "H10", "fingerprint": "H10|unknown|1794999600000", "count": 1, "confidence": 0.85 },
    { "rule_id": "H11", "fingerprint": "H11|actor:actor-h11|1795002900000", "count": 1, "confidence": 0.72 },
    { "rule_id": "H12", "fingerprint": "H12|address:cccccccccccccccc|1795002900000", "count": 1, "confidence": 0.72 },
    { "rule_id": "H13", "fingerprint": "H13|address:dddddddddddddddd|1795002900000", "count": 3, "confidence": 0.72 }
  ]$exp$::jsonb) x),
  'SQL hunts match worker/crypto/vectors/hunts-v1.json 100% (rule_id, fingerprint, count, confidence)'
);

-- H11 sandbox guard_key preserves sandbox: prefix
select is(
  (select a.evidence->>'guard_key' from soc.alerts a where a.rule_id = 'H11'),
  'sandbox:bbbbbbbbbbbbbbbb',
  'H11 sandbox event builds sandbox:<ip_hash> guard_key'
);

-- Second sweep is idempotent (0 new inserts)
select is(
  ((soc.run_org_hunts(soc.platform_org_id(), '2026-11-18T11:00:00Z', '2026-11-18T12:00:00Z', '2026-11-18T12:00:00Z', '2026-11-18T11:00:00Z'))->>'inserted')::int,
  0,
  'repeating run_org_hunts inserts zero duplicate alerts'
);

-- ---- 3. Per-org rule_settings override & cross-org hunt isolation ------------------------------------------
update soc.rule_settings set enabled = false where org_id = soc.platform_org_id() and rule_id = 'H11';
select is(
  (select count(*)::int from soc.hunt_h11(soc.platform_org_id(), '2026-11-18T11:00:00Z', '2026-11-18T12:00:00Z')),
  0,
  'disabling H11 in soc.rule_settings suppresses hunt_h11 for that org'
);

update soc.rule_settings set config = '{"threshold": 5}'::jsonb where org_id = soc.platform_org_id() and rule_id = 'H13';
select is(
  (select count(*)::int from soc.hunt_h13(soc.platform_org_id(), '2026-11-18T11:00:00Z', '2026-11-18T12:00:00Z')),
  0,
  'raising H13 threshold in soc.rule_settings is honoured'
);

-- Events in org `lab` stay isolated from org `9try`
insert into soc.events (org_id, source_kind, source_id, source_seq, event_time, event_type, plane, route, status, decision, reason, actor_ref, ip_hash, request_id)
select id, 'ingest', 'lab-envoy', 1, '2026-11-18T11:59:00Z', 'crypto_api_request', 'admin', '/lab/api', 401, 'deny', 'dpop_replayed', 'actor-lab-only', 'ffffffffffffffff', 'req-lab-1'
from soc.orgs where slug = 'lab';

select is(
  ((soc.run_org_hunts((select id from soc.orgs where slug = 'lab'), '2026-11-18T11:00:00Z', '2026-11-18T12:00:00Z', '2026-11-18T12:00:00Z'))->>'inserted')::int,
  1,
  'lab org runs H11 independently on its own events (even while 9try disabled H11)'
);

select ok(
  not exists (select 1 from soc.alerts where org_id = soc.platform_org_id() and evidence->>'actor_ref' = 'actor-lab-only')
  and exists (select 1 from soc.alerts where org_id = (select id from soc.orgs where slug = 'lab') and evidence->>'actor_ref' = 'actor-lab-only'),
  'alerts stay strictly isolated per org'
);

select * from finish();
rollback;
