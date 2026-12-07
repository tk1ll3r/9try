import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { CHAINED_WRITES, SETTLE_MS, evaluate } from "./detect.js";

const NOW = Date.UTC(2026, 10, 18, 12, 0, 0);
let sequence = 0;

/** One edge event, a minute old unless said otherwise. */
const edge = (overrides = {}) => ({
  event_time: NOW - 60_000,
  event_type: "crypto_api_request",
  plane: "admin",
  route: "/crypto/api/overview",
  status: 200,
  decision: "allow",
  reason: null,
  latency_ms: 40,
  actor_hash: "actor-a",
  ip_hash: "0123456789abcdef",
  request_id: `edge-${(sequence += 1)}`,
  ...overrides,
});

const refused = (reason, overrides = {}) => edge({ status: 401, decision: "deny", reason, stage: "proof", ...overrides });
const rulesOf = items => items.map(item => item.rule_id).sort();

test("ordinary traffic raises nothing", () => {
  const events = Array.from({ length: 50 }, () => edge());
  expect(evaluate({ edge: events, now: NOW })).toEqual([]);
});

test("one replayed proof raises H11 with what is needed to act on it", () => {
  const [found] = evaluate({ edge: [refused("dpop_replayed", { plane: "sandbox", route: "/crypto/api/sandbox/items/{id}" })], now: NOW });
  expect(found.rule_id).toBe("H11");
  expect(found.evidence).toMatchObject({ count: 1, guard_key: "sandbox:0123456789abcdef", reasons: ["dpop_replayed"], actor_hash: "actor-a" });
  expect(found.evidence.request_ids).toHaveLength(1);
});

test("a fingerprint is the same in every sweep, so a second sweep records nothing new", () => {
  const events = [refused("dpop_key_mismatch"), refused("dpop_replayed")];
  const first = evaluate({ edge: events, now: NOW }).map(item => item.fingerprint);
  const later = evaluate({ edge: events, now: NOW + 600_000 }).map(item => item.fingerprint);
  expect(later).toEqual(first);
});

test("thresholds count within one window", () => {
  const forged = reason => refused(`admin_token_invalid:${reason}`, { stage: "token" });
  expect(evaluate({ edge: [forged("bad_signature"), forged("unknown_kid")], now: NOW })).toEqual([]);
  const found = evaluate({ edge: [forged("bad_signature"), forged("unknown_kid"), forged("algorithm_not_allowed")], now: NOW });
  expect(rulesOf(found)).toEqual(["H13"]);
  expect(found[0].evidence.reasons).toHaveLength(3);
  // An expired token is not a forgery.
  expect(evaluate({ edge: [forged("expired"), forged("expired"), forged("expired")], now: NOW })).toEqual([]);
});

test("a stale proof is clock skew (H7), not a bad proof (H2)", () => {
  const stale = Array.from({ length: 3 }, () => refused("dpop_invalid:stale"));
  const bad = Array.from({ length: 3 }, () => refused("dpop_invalid:method_mismatch"));
  expect(rulesOf(evaluate({ edge: stale, now: NOW }))).toEqual(["H7"]);
  expect(rulesOf(evaluate({ edge: bad, now: NOW }))).toEqual(["H2"]);
});

test("each signal maps to its rule", () => {
  const events = [
    refused("admin_role_required:non_admin_token_request", { status: 403, route: "/crypto/api/token", plane: "mint" }),
    refused("not_authorized:session_ended", { status: 403, stage: "backend" }),
    edge({ route: "/crypto/api/token", status: 429, decision: "deny", reason: "rate_limited", plane: "mint" }),
    edge({ event_type: "auto_block_created", status: 429, decision: "deny", reason: "auto_failed_checks" }),
    ...Array.from({ length: 5 }, () => edge({ status: 404, decision: "deny", reason: "crypto_route_not_found", plane: "unknown" })),
    ...Array.from({ length: 3 }, () => edge({ latency_ms: 2400 })),
  ];
  expect(rulesOf(evaluate({ edge: events, now: NOW }))).toEqual(["H12", "H3", "H4", "H5", "H8", "H9"]);
});

test("a rule switched off, or a higher threshold, is honoured", () => {
  const replayed = [refused("dpop_replayed"), refused("dpop_replayed")];
  expect(evaluate({ edge: replayed, now: NOW, rules: [{ id: "H11", enabled: false, config: {} }] })).toEqual([]);
  expect(evaluate({ edge: replayed, now: NOW, rules: [{ id: "H11", enabled: true, config: { threshold: 3, window_seconds: 300 } }] })).toEqual([]);
});

test("bursts in two windows are two detections", () => {
  const windowStart = Math.floor((NOW - 3_600_000) / 300_000) * 300_000;
  const events = [refused("dpop_replayed", { event_time: windowStart + 1000 }), refused("dpop_replayed", { event_time: windowStart + 301_000 })];
  expect(evaluate({ edge: events, now: NOW })).toHaveLength(2);
});

test("H10: a gateway write must reach the chain, and a chained admin event must have passed the gateway", () => {
  const old = NOW - SETTLE_MS - 60_000;
  const write = edge({ event_type: "block_created", request_id: "req-write", event_time: old });
  const matched = edge({ event_type: "run_recorded", request_id: "req-run", event_time: old });
  const chain = [
    { id: 10, event_time: new Date(old).toISOString(), event_type: "run_recorded", request_id: "req-run" },
    { id: 11, event_time: new Date(old).toISOString(), event_type: "account_role.grant", request_id: "req-direct" },
    { id: 12, event_time: new Date(old).toISOString(), event_type: "crypto_log_event", request_id: null },
  ];
  const found = evaluate({ edge: [write, matched], chain, coveredFrom: 0, since: 0, now: NOW });
  expect(found.map(item => item.evidence.kind).sort()).toEqual(["missing", "unknown"]);
  expect(found.find(item => item.evidence.kind === "missing").evidence.request_ids).toEqual(["req-write"]);
  expect(found.find(item => item.evidence.kind === "unknown").evidence.chain_event_ids).toEqual([11, 12]);
  expect(CHAINED_WRITES.has("block_created")).toBe(true);
});

test("H10 leaves alone what has not settled, what predates correlation, and what the edge log no longer covers", () => {
  const recent = NOW - 30_000;
  const old = NOW - SETTLE_MS - 60_000;
  const chain = [{ id: 1, event_time: new Date(old).toISOString(), event_type: "run_recorded", request_id: null }];
  expect(evaluate({ edge: [edge({ event_type: "block_created", event_time: recent })], now: NOW })).toEqual([]);
  expect(evaluate({ edge: [], chain, since: new Date(old + 1000).toISOString(), now: NOW })).toEqual([]);
  expect(evaluate({ edge: [], chain, coveredFrom: old + 1000, now: NOW })).toEqual([]);
  expect(evaluate({ edge: [], chain, now: NOW })).toHaveLength(1);
});

test("without the edge log nothing is concluded", () => {
  expect(evaluate({ edge: null, chain: [{ id: 1, event_time: new Date(NOW - 600_000).toISOString(), request_id: null }], now: NOW })).toEqual([]);
});

test("H10 correlates /admin writes and sensitive member views with the database hash chain", () => {
  const old = NOW - SETTLE_MS - 60_000;
  for (const name of ["app_admin_write", "app_admin_delete_account", "app_admin_member_viewed", "audit_sealed", "detections_closed"]) {
    expect(CHAINED_WRITES.has(name)).toBe(true);
  }
  const okWrite = edge({ plane: "app_admin", event_type: "app_admin_write", route: "/crypto/api/app-admin/rpc/admin_account_action", request_id: "req-adm-ok", event_time: old });
  const missingWrite = edge({ plane: "app_admin", event_type: "app_admin_delete_account", route: "/crypto/api/app-admin/delete-account", request_id: "req-adm-miss", event_time: old });
  const chain = [{ id: 50, event_time: new Date(old).toISOString(), event_type: "account_profile.update", request_id: "req-adm-ok" }];
  const found = evaluate({ edge: [okWrite, missingWrite], chain, coveredFrom: 0, since: 0, now: NOW });
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({ rule_id: "H10", evidence: { kind: "missing", request_ids: ["req-adm-miss"] } });
});

test("shared vector hunts-v1.json matches detect.js exactly (same vector tested in SQL soc_hunts.test.sql)", () => {
  const vector = JSON.parse(readFileSync(new URL("./vectors/hunts-v1.json", import.meta.url), "utf8"));
  const found = evaluate({
    edge: vector.edge,
    coveredFrom: vector.covered_from_ms,
    chain: vector.chain,
    since: vector.since_ms,
    now: vector.now_ms,
  });
  const got = found
    .map(item => ({ rule_id: item.rule_id, fingerprint: item.fingerprint, count: item.evidence.count, confidence: item.confidence }))
    .sort((a, b) => a.fingerprint.localeCompare(b.fingerprint));
  const want = [...vector.expected].sort((a, b) => a.fingerprint.localeCompare(b.fingerprint));
  expect(got).toEqual(want);
});
