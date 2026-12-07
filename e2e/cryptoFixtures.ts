import type { Page, Route } from "@playwright/test";

// A CryptoTrust gateway with plausible content, for tests that look at the console rather than at the
// gateway's own checks (those are in worker/crypto/*.test.js and scripts/crypto-gateway-check.mjs).

const iso = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
const epoch = (minutesAgo: number) => Date.now() - minutesAgo * 60_000;
const ipA = "3fa1c09b77e2d410";
const actor = "710b62b075c5a2d69dec446aabc9891c343852b2d2ef5c094b4b451c1cbd2986";

const rules = [
  ["H1", "Admin token used with a different key", "critical", "dpop_key_mismatch", 1, 300, "T1550.001", "API2:2023"],
  ["H2", "Missing or invalid DPoP proof", "high", "dpop_required, dpop_invalid:*", 3, 300, "T1550.001", "API2:2023"],
  ["H6", "Security log chain break", "critical", "chain recomputation or signed batch mismatch", 1, 0, "T1562.008", null],
  ["H11", "DPoP proof replayed", "high", "dpop_replayed", 1, 300, "T1550.001", "API2:2023"],
  ["H12", "Caller blocked after failed checks", "high", "auto_block_created", 1, 300, "T1499", "API4:2023"],
  ["H13", "Forged or downgraded token", "high", "admin_token_invalid:…", 3, 300, null, "API2:2023"],
] as const;

const detection = (id: number, rule: typeof rules[number], status: string, count: number, minutes: number) => ({
  id, event_id: null, rule_id: rule[0], rule_title: rule[1], title: `${rule[1]} ×${count}`, severity: rule[2], confidence: 0.8, status,
  fingerprint: `${rule[0]}|address:${ipA}|${epoch(minutes)}`, created_at: iso(minutes), acknowledged_at: null, acknowledged_by: null, closed_at: null, closed_by: null, resolution: null,
  evidence: {
    count, threshold: rule[4], window_seconds: rule[5], first_seen: iso(minutes + 2), last_seen: iso(minutes), group: `address:${ipA}`, ip_hash: ipA, actor_hash: actor,
    guard_key: `sandbox:${ipA}`, routes: ["/crypto/api/sandbox/items/{id}"], reasons: [rule[3].split(",")[0]], request_ids: ["8f1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e"],
    ...(rule[6] ? { technique: rule[6] } : {}), ...(rule[7] ? { owasp: rule[7] } : {}),
  },
});

const edgeEvent = (id: number, minutes: number, extra: Record<string, unknown>) => ({
  id, event_time: epoch(minutes), event_type: "sandbox_request", plane: "sandbox", route: "/crypto/api/sandbox/items/{id}", method: "GET", status: 200, decision: "allow",
  reason: null, stage: null, latency_ms: 12, actor_hash: actor, ip_hash: ipA, request_id: `req-${id}`, ...extra,
});

const chainEvent = (id: number, minutes: number, type: string) => ({
  id, event_time: iso(minutes), source: "dashboard", event_type: type, actor_id: null, session_id: null, route: null, method: null, status: null, decision: "info",
  reason: null, request_id: `req-${id}`, prev_hash: "a".repeat(64), event_hash: "b".repeat(64), metadata: {},
});

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const currentHour = () => Math.floor(Date.now() / HOUR_MS) * HOUR_MS;

function buildHourlySample() {
  const nowH = currentHour();
  const buckets: { hour: number; total: number; allow: number; deny: number; unauthorized: number; limited: number; errors: number }[] = [];
  // 5 prior days of calm baseline traffic
  for (let d = 5; d >= 1; d -= 1) {
    for (let h = 23; h >= 0; h -= 1) {
      const hour = nowH - h * HOUR_MS - d * DAY_MS;
      const wave = Math.round(14 + 10 * Math.sin(((24 - h) / 24) * Math.PI * 2));
      const total = Math.max(8, wave + (d % 3));
      const deny = 1 + ((h + d) % 2);
      buckets.push({ hour, total, allow: total - deny, deny, unauthorized: 1, limited: 0, errors: 0 });
    }
  }
  // Last 24h with one clear deny spike 2 hours ago
  for (let h = 23; h >= 0; h -= 1) {
    const hour = nowH - h * HOUR_MS;
    if (h === 2) {
      buckets.push({ hour, total: 68, allow: 22, deny: 46, unauthorized: 34, limited: 12, errors: 0 });
    } else {
      const wave = Math.round(14 + 10 * Math.sin(((24 - h) / 24) * Math.PI * 2));
      const total = Math.max(8, wave + (h % 3));
      const deny = 1 + (h % 2);
      buckets.push({ hour, total, allow: total - deny, deny, unauthorized: 1, limited: 0, errors: 0 });
    }
  }
  return buckets.sort((a, b) => a.hour - b.hour);
}

export const cryptoData = {
  overview: {
    generated_at: iso(0), admin: { user_id: "11111111-1111-4111-8111-111111111111", roles: [{ role: "crypto_admin", scope: "*" }] }, public_metrics: { total_users: 42, landing_page_views: 900 },
    security_events: 412, events_last_24h: 58, allow_last_24h: 40, deny_last_24h: 6, open_detections: 4,
    detections: { open: 4, critical_open: 1, high_open: 3 }, requirements: { total: 31, pass: 27, fail: 0, failing: [] }, sessions: { active: 2, total: 40 },
    benchmarks: { count: 120, last_at: iso(600) }, last_event: null, chain: { head_event_id: 412, head_hash: "c".repeat(64), updated_at: iso(1) },
    audit: { batches: 3, last_sealed_at: iso(30), sealed_until: 400, pending_events: 12, oldest_pending_at: iso(28), failed_batches: 0 }, attestation: "off",
    reviews: { unreviewed: 2, suspicious: 0 },
    approvals: { pending: 1, overdue: 0, waiting_for_others: 1, approved_mine: 0 },
  },
  keys: { active_kid: "gw-eddsa-20261118", overlap_seconds: 360, supported_algorithms: ["ES256", "EdDSA"], items: [
    { kid: "gw-eddsa-20261118", alg: "EdDSA", status: "active", origin: "rotated", verify_until: null },
    { kid: "crypto-admin-local", alg: "ES256", status: "verify", origin: "env", verify_until: Math.floor(Date.now() / 1000) + 240 },
  ] },
  guard: { generated_at: iso(0), limits: { ip: { limit: 300, windowSeconds: 60 }, strike: { limit: 60, windowSeconds: 60, baseSeconds: 60, maxSeconds: 900 } }, items: [
    { key: `sandbox:${ipA}`, reason: "auto_failed_checks", until: Math.floor(Date.now() / 1000) + 300, level: 1, created: Math.floor(Date.now() / 1000) - 30, by: "gateway", refused: 212 },
  ] },
  me: { roles: [{ role: "crypto_admin", scope: "*" }], session_id: "session-1", expires_at: Math.floor(Date.now() / 1000) + 280, scope: "crypto", jkt: "Ut9sbJIgyLUeQx", kid: "gw-eddsa-20261118", alg: "EdDSA", guard_key: "api:0000000000000000" },
  detections: {
    generated_at: iso(0),
    items: [detection(41, rules[0], "open", 1, 6), detection(42, rules[3], "open", 2, 8), detection(43, rules[5], "open", 4, 9), detection(44, rules[4], "open", 1, 9), detection(30, rules[1], "closed", 5, 300)],
    counts: { total: 5, open: 4, acknowledged: 0, closed: 1, critical: 1, critical_open: 1 },
    rules: rules.map(rule => ({ id: rule[0], title: rule[1], description: `Fires on ${rule[3]}.`, severity: rule[2], enabled: true, created_at: iso(10_000),
      config: { source: "edge", signal: rule[3], threshold: rule[4], window_seconds: rule[5], ...(rule[6] ? { technique: rule[6] } : {}), ...(rule[7] ? { owasp: rule[7] } : {}) } })),
  },
  sweep: { swept_at: iso(0), edge_available: true, scanned: { edge_events: 320, edge_truncated: false, chain_events: 57, window_seconds: 86400 }, found: 4, matched: ["H1", "H11", "H12", "H13"], inserted: 0, updated: 1, skipped: 3, rules: [], ids: [], chain: { ok: true, checked: 412, first_bad_event_id: null }, sealed: 0 },
  edgeEvents: { items: [
    edgeEvent(9, 1, { status: 401, decision: "deny", reason: "dpop_replayed", stage: "proof" }),
    edgeEvent(8, 2, { status: 401, decision: "deny", reason: "admin_token_invalid:algorithm_not_allowed", stage: "token" }),
    edgeEvent(7, 3, { status: 429, decision: "deny", reason: "blocked", stage: "guard" }),
    edgeEvent(6, 4, {}),
    edgeEvent(5, 5, { event_type: "key_rotated", plane: "admin", route: "/crypto/api/keys/rotate", method: "POST" }),
    edgeEvent(4, 6, { status: 403, decision: "deny", reason: "policy_denied:not_owner_or_shared", stage: "policy" }),
  ] },
  edgeTelemetry: { generated_at: iso(0), from: epoch(10_080), to: epoch(0), summary: { total: 1130, allow: 680, deny: 450, info: 0, p50_ms: 8, p95_ms: 48, p99_ms: 194 },
    by_route: [{ route: "/crypto/api/sandbox/items/{id}", total: 788 }, { route: "/crypto/api/token", total: 69 }],
    by_status: [{ status: 200, total: 680 }, { status: 401, total: 300 }], by_day: [{ day: iso(0).slice(0, 10), total: 1130 }],
    by_hour: buildHourlySample(),
    by_reason: [{ reason: "admin_token_invalid:malformed", total: 186 }, { reason: "dpop_replayed", total: 18 }, { reason: "policy_denied:zone_mismatch", total: 36 }], recent: [] },
  audit: {
    generated_at: iso(0), chain: { head_event_id: 412, head_hash: "c".repeat(64), updated_at: iso(1) }, counts: { events: 412, batches: 3, keys: 4 },
    pending: { sealed_until: 400, events: 12, oldest_at: iso(28) },
    events: [chainEvent(412, 1, "detections_recorded"), chainEvent(411, 3, "audit_batch_sealed"), chainEvent(405, 30, "key_rotated")],
    batches: [{ id: "9b0e8f1a-1111-4111-8111-111111111111", from_event_id: 348, to_event_id: 400, root_hash: "d".repeat(64), signature: "eyJhbGciOiJFUzI1NiJ9.e30.sig", kid: "audit-es256-20261118", created_at: iso(30), verified_at: iso(29),
      metadata: { format: "crypto-audit-batch-v1", alg: "ES256", count: 53, last_check: { ok: true, at: iso(29) } } }],
    keys: [{ kid: "audit-es256-20261118", algorithm: "ES256", purpose: "audit", public_jwk: { kty: "EC" }, status: "active", created_at: iso(100), activated_at: iso(100), retired_at: null, metadata: { state: "active" } }],
  },
  telemetry: { generated_at: iso(0), from: iso(10_080), to: iso(0), summary: { total: 412, allow: 300, deny: 12, info: 100, p50_ms: 10, p95_ms: 40, p99_ms: 90, error_rate: 0.01 },
    by_day: [{ day: iso(0).slice(0, 10), total: 58, allow: 40, deny: 6 }], by_route: [{ route: "/crypto/api/overview", total: 30, deny: 0 }], by_status: [{ status: 200, total: 300 }], by_tls: [], recent: [] },
  access: { generated_at: iso(0), roles: [{ role: "crypto_admin", scope: "*", granted_at: iso(40_000), revoked_at: null }],
    sessions: [{ id: "session-1", jkt: "Ut9sbJIgyLUeQx", created_at: iso(1), last_seen_at: iso(0), expires_at: new Date(Date.now() + 240_000).toISOString(), revoked_at: null, ip_hash: null, ua_hash: null }],
    events: [chainEvent(410, 2, "token_issued")], policy: { token_ttl_seconds: 300, session_ttl_seconds: 300, dpop_required: true, scopes: ["read", "operate", "audit"], admin_role: "crypto_admin" } },
  runs: { generated_at: iso(0), items: [{ id: "8daa892e-1111-4111-8111-111111111111", experiment: "F6", title: "F6 · Detection and response", environment: "127.0.0.1", commit_sha: null, started_at: iso(60), finished_at: iso(59), passed: 4, failed: 0, total: 4, notes: null, sample_count: 8, settings: {} }] },
  traceability: { generated_at: iso(0), coverage: { total: 31, pass: 27, fail: 0, pending: 4, blocked: 0, with_test: 27 }, items: [
    { id: "CR-05", title: "Signed audit batches", threat: "T9 Telemetry tampering", security_requirement: "Runs of chained events are sealed under a signed Merkle root.", control: "audit.js", test_method: "Seal, verify, change an event.", status: "pass", last_result: "4 of 4", evidence: {}, updated_at: iso(60), latest_test: null },
  ] },
  evidence: { generated_at: iso(0), counts: [{ kind: "bundle", total: 1 }], items: [{ id: "e1", kind: "bundle", title: "Evidence bundle", path: "bundle:cryptotrust-evidence-20261118.zip", checksum: "e".repeat(64), metadata: { files: 31, runs: 9 }, created_at: iso(50) }] },
  accounts: { generated_at: iso(0), total: 2, totals: { accounts: 2, admins: 1, suspended: 0, new: 1 }, items: [
    { id: "11111111-1111-4111-8111-111111111111", username: "vy", display_name: "Vy", email: "vy@example.test", created_at: iso(90_000), last_sign_in_at: iso(5), suspended_until: null, roles: ["crypto_admin"], features: [], friends: 3, posts: 12 },
    { id: "22222222-2222-4222-8222-222222222222", username: "kha", display_name: "Kha", email: null, created_at: iso(3_000), last_sign_in_at: iso(400), suspended_until: null, roles: [], features: [], friends: 5, posts: 2 },
  ] },
  auditKeys: { keys: [{ kid: "audit-es256-20261118", alg: "ES256", status: "active" }] },
};

/** Answers every console request; the lab SIEM is "not running" (503), as on a machine without the lab. */
export async function mockCryptoGateway(page: Page) {
  const answer = (route: Route, json: unknown, status = 200) => route.fulfill({ status, json, headers: { "x-request-id": "req-test" } });
  await page.route("**/crypto/api/**", route => {
    const path = new URL(route.request().url()).pathname.replace(/^\/crypto\/api/, "");
    const method = route.request().method();
    if (path === "/token") return answer(route, { token: "eyJhbGciOiJFUzI1NiIsInR5cCI6ImF0K2p3dCJ9.e30.sig", token_type: "DPoP", expires_in: 300, session_id: "session-1", scope: "crypto", roles: ["crypto_admin", "app_admin"] });
    if (path === "/sandbox/token") return answer(route, { token: "eyJhbGciOiJFUzI1NiIsInR5cCI6ImF0K2p3dCJ9.e30.sandbox", token_type: "DPoP", expires_in: 120 });
    if (path === "/app-admin/rpc/admin_health") return answer(route, {
      users: 61, new_7d: 6, dau: 17, wau: 33, mau: 43, daily: [], push_users: 14, push_services: { google: 9, apple: 5 },
      with_username: 50, with_avatar: 38, with_name: 61, open_reports: 1, unread_feedback: 3, errors_24h: 4, error_kinds_24h: 1,
      suspended_users: 1, database_bytes: 14_500_000, media_files: 42, media_today: 4, admins_count: 2, crypto_admins_count: 2,
      runtime: { banner_enabled: false, banner_tone: "info", public_chat_mode: "open", public_chat_slow_seconds: 0, public_welcome_enabled: true },
    });
    if (path === "/app-admin/rpc/admin_dashboard") {
      const days = 30;
      const dayOf = (offset: number) => {
        const d = new Date(Date.now() - (days - 1 - offset) * DAY_MS);
        return d.toISOString().slice(0, 10);
      };
      return answer(route, {
        days, from: dayOf(0), to: dayOf(days - 1), known: dayOf(0), views_from: dayOf(days - 1),
        current: { dau: 17, wau: 33, mau: 43, active: 40, new_members: 14, activated: 9, d1: 8, d1_base: 13, d7: 7, d7_base: 10, actions: 900, minutes: 400, views: 300, reports: 2 },
        previous: { dau: 14, wau: 28, mau: 38, active: 34, new_members: 10, activated: 7, d1: 6, d1_base: 11, d7: 5, d7_base: 9, actions: 740, minutes: 320, views: 240, reports: 1 },
        push_reach: 13, errors: 4, open_reports: 1, unread_feedback: 3,
        series: Array.from({ length: days }, (_, index) => ({
          day: dayOf(index), dau: 10 + (index % 9), wau: 30, mau: 43, signups: index % 3, members: 50 + index, views: index === days - 1 ? 12 : null,
          moments: 20 + (index % 5), chat: 300, channel: 40, posts: 4, comments: 6, reactions: 50, wishes: 2, events: 1, games: 0, minutes: 120, reports: 0,
        })),
      });
    }
    if (path === "/passkeys" && method === "GET") return answer(route, { passkey_required: false, bootstrap_open: false, bootstrap_until: null, items: [] });
    if (path === "/soc/orgs" && method === "GET") return answer(route, {
      generated_at: iso(0),
      items: [
        { id: "org-9try", slug: "9try", name: "9try Platform", kind: "platform", enabled: true, retention_days: 30, daily_event_quota: 50000, role: "owner" },
      ],
    });
    if (/^\/soc\/orgs\/[^/]+\/members$/.test(path) && method === "GET") return answer(route, {
      generated_at: iso(0),
      org: { id: "org-9try", slug: "9try", name: "9try Platform", kind: "platform", enabled: true, retention_days: 30, daily_event_quota: 50000 },
      my_role: "owner",
      items: [{ user_id: "11111111-1111-4111-8111-111111111111", role: "owner", username: "vy", display_name: "Vy", granted_by: null, granted_at: iso(40_000), revoked_at: null }],
    });
    if (path === "/soc/jobs" && method === "GET") return answer(route, {
      generated_at: iso(0),
      org: "9try",
      items: [
        { name: "soc-tick", kind: "pg_cron", expected_interval_seconds: 120, watermark_id: 0, watermark_time: null, last_started_at: iso(1), last_ok_at: iso(1), last_error_at: null, last_error: null, last_duration_ms: 14, run_count: 120, stalled: false, metadata: {} },
        { name: "hunts:9try", kind: "hunt", expected_interval_seconds: 120, watermark_id: 412, watermark_time: iso(1), last_started_at: iso(1), last_ok_at: iso(1), last_error_at: null, last_error: null, last_duration_ms: 9, run_count: 120, stalled: false, metadata: {} },
        { name: "worker-cron", kind: "worker_cron", expected_interval_seconds: 180, watermark_id: 0, watermark_time: null, last_started_at: iso(1), last_ok_at: iso(1), last_error_at: null, last_error: null, last_duration_ms: 35, run_count: 120, stalled: false, metadata: {} },
      ],
      edge_streams: [{ source_id: "cf-edge", last_seq: 412, last_hash: "c".repeat(64), gap_count: 0, updated_at: iso(1) }],
    });
    if (path === "/soc/hunts/run" && method === "POST") return answer(route, { ...cryptoData.sweep, org: "9try" });
    if (path === "/soc/sources" && method === "GET") return answer(route, {
      generated_at: iso(0),
      org: { id: "org-9try", slug: "9try", name: "9try Platform", kind: "platform", enabled: true, daily_event_quota: 50000 },
      items: [
        {
          id: "src-1",
          keyid: "edge-fwd-1",
          name: "Edge Forwarder",
          kind: "forwarder",
          alg: "ed25519",
          state: "active",
          last_seq: 12,
          last_batch_digest: "a".repeat(64),
          daily_quota: 20000,
          today_events: 420,
          today_rejected: 0,
          today_batches: 4,
          created_at: iso(1200),
          activated_at: iso(1100),
          last_seen_at: iso(2),
          revoked_at: null,
          revoke_reason: null,
        },
      ],
    });
    if (path === "/soc/sources" && method === "POST") {
      const body = route.request().postDataJSON() as { keyid?: string; name?: string; kind?: string; alg?: string; daily_quota?: number } | null;
      return answer(route, {
        id: "src-new",
        keyid: body?.keyid ?? "new-source-1",
        name: body?.name ?? "New Source",
        kind: body?.kind ?? "forwarder",
        alg: body?.alg ?? "ed25519",
        state: "pending",
        last_seq: 0,
        last_batch_digest: "",
        daily_quota: body?.daily_quota ?? 20000,
        created_at: iso(0),
        activated_at: null,
        last_seen_at: null,
        revoked_at: null,
        revoke_reason: null,
      });
    }
    if (/^\/soc\/sources\/[^/]+\/batches$/.test(path) && method === "GET") return answer(route, {
      generated_at: iso(0),
      org: "9try",
      keyid: path.split("/")[3],
      last_seq: 12,
      items: [
        {
          id: "batch-12",
          seq: 12,
          batch_digest: "a".repeat(64),
          prev_batch_digest: "b".repeat(64),
          event_count: 40,
          accepted_count: 40,
          rejected_count: 0,
          rejected_summary: [],
          receipt: "eyJhbGciOiJFUzI1NiIsInR5cCI6InNvYy1yZWNlaXB0K2p3dCJ9.e30.sig",
          receipt_kid: "receipt-es256-20261207",
          sent_at: iso(2),
          received_at: iso(2),
          seq_gap: false,
        },
      ],
    });
    if (/^\/soc\/sources\/[^/]+\/activate$/.test(path) && method === "POST") return answer(route, {
      id: "src-1",
      org: "9try",
      keyid: path.split("/")[3],
      state: "active",
      approval_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      activated_at: iso(0),
    });
    if (/^\/soc\/sources\/[^/]+\/revoke$/.test(path) && method === "POST") return answer(route, {
      id: "src-1",
      org: "9try",
      keyid: path.split("/")[3],
      state: "revoked",
      revoked_at: iso(0),
    });
    if (path === "/approvals/request" && method === "POST") {
      const body = route.request().postDataJSON() as { kind?: string; target?: string; reason?: string } | null;
      return answer(route, {
        id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        kind: body?.kind ?? "source_activate",
        target: body?.target ?? "org-9try:new-source-1",
        args: {},
        reason: body?.reason ?? "Activate source",
        status: "pending",
        requested_by: "11111111-1111-4111-8111-111111111111",
        requested_at: iso(0),
        expires_at: new Date(Date.now() + 24 * 3_600_000).toISOString(),
        decided_by: null,
        decided_at: null,
        decision_note: null,
        self_approved: false,
        execute_by: null,
        executed_by: null,
        executed_at: null,
      });
    }
    if (path === "/app-admin/rpc/admin_my_approvals") return answer(route, { items: [] });
    if (path === "/review/admin-trail" && method === "GET") return answer(route, {
      items: [
        {
          id: 901,
          event_time: iso(18),
          event_type: "account_account.suspend",
          request_id: "req-admin-901",
          actor_id: "22222222-2222-4222-8222-222222222222",
          actor_name: "Kha",
          actor_username: "kha",
          session_id: "session-2",
          decision: "info",
          reason: "spam liên tiếp ở Kênh chung",
          action: "account.suspend",
          target: "33333333-3333-4333-8333-333333333333",
          target_name: "Lan",
          target_username: "lan",
          before: { suspended_until: null },
          after: { suspended_until: new Date(Date.now() + 86_400_000).toISOString() },
          metadata: {},
          verdict: "unreviewed",
          review_note: null,
          reviewed_by: null,
          reviewed_by_name: null,
          reviewed_at: null,
          resolved_by: null,
          resolved_by_name: null,
          resolved_at: null,
        },
      ],
      next_before: null,
      counts: { unreviewed: 1, suspicious: 0, reviewed: 3, total: 4 },
    });
    if (path === "/review/admin-trail" && method === "POST") {
      const body = route.request().postDataJSON() as { ids?: number[]; verdict?: string } | null;
      return answer(route, { updated: body?.ids?.length ?? 1, verdict: body?.verdict ?? "ok", event_id: 905 });
    }
    if (path === "/approvals" && method === "GET") return answer(route, {
      items: [
        {
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          kind: "role_grant",
          target: "33333333-3333-4333-8333-333333333333",
          target_name: "Lan",
          target_username: "lan",
          args: { role: "app_admin" },
          reason: "Bổ sung quản trị trực cuối tuần",
          status: "pending",
          requested_by: "22222222-2222-4222-8222-222222222222",
          requester_name: "Kha",
          requester_username: "kha",
          requested_at: iso(15),
          expires_at: new Date(Date.now() + 23 * 3_600_000).toISOString(),
          decided_by: null,
          decider_name: null,
          decided_at: null,
          decision_note: null,
          self_approved: false,
          execute_by: null,
          executed_by: null,
          executed_at: null,
        },
      ],
      solo_crypto_admin: false,
      self_approve_after_seconds: 1800,
      counts: { pending: 1, overdue: 0, approved: 0, history: 0 },
    });
    if (/^\/approvals\/[^/]+\/decide$/.test(path) && method === "POST") {
      const body = route.request().postDataJSON() as { decision?: string; note?: string } | null;
      return answer(route, {
        id: path.split("/")[2],
        kind: "role_grant",
        target: "33333333-3333-4333-8333-333333333333",
        args: { role: "app_admin" },
        reason: "Bổ sung quản trị trực cuối tuần",
        status: body?.decision === "approve" ? "approved" : "rejected",
        requested_by: "22222222-2222-4222-8222-222222222222",
        requested_at: iso(15),
        expires_at: new Date(Date.now() + 23 * 3_600_000).toISOString(),
        decided_by: "11111111-1111-4111-8111-111111111111",
        decided_at: iso(0),
        decision_note: body?.note ?? "đã xác nhận",
        self_approved: false,
        execute_by: body?.decision === "approve" ? new Date(Date.now() + 3_600_000).toISOString() : null,
        executed_by: null,
        executed_at: null,
      });
    }
    if (/^\/approvals\/[^/]+\/cancel$/.test(path) && method === "POST") {
      return answer(route, { id: path.split("/")[2], status: "cancelled" });
    }
    if (/^\/keys\/[^/]+\/retire\/request$/.test(path) && method === "POST") {
      return answer(route, { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", kind: "key_retire", status: "pending" });
    }
    if (path === "/evidence" && method === "POST") return answer(route, { id: "e2", event_id: 413 });
    if (path.startsWith("/siem")) return answer(route, { error: "siem_unavailable" }, 503);
    const table: Record<string, unknown> = {
      "/overview": cryptoData.overview, "/keys": cryptoData.keys, "/blocks": cryptoData.guard, "/me": cryptoData.me, "/detections": cryptoData.detections,
      "/detections/sweep": cryptoData.sweep, "/edge-events": cryptoData.edgeEvents, "/edge-telemetry": cryptoData.edgeTelemetry, "/audit": cryptoData.audit,
      "/telemetry": cryptoData.telemetry, "/access": cryptoData.access, "/runs": cryptoData.runs, "/traceability": cryptoData.traceability, "/evidence": cryptoData.evidence,
      "/accounts": cryptoData.accounts, "/.well-known/audit-keys.json": cryptoData.auditKeys, "/audit/pending": { sealed_until: 400, from_event_id: 401, to_event_id: 412, pending_total: 12, oldest_pending_at: iso(28), due: false },
      "/lab": { generated_at: iso(0), runs: [], scenarios: [], results: [], summary: { runs: 0, scenarios: 0, passed: 0, failed: 0 } },
      "/benchmarks": { generated_at: iso(0), rows: [], summary: [], runs: [] },
      "/verify": { ok: true, checked: 412, first_bad_event_id: null, computed_head: "c".repeat(64), stored_head: "c".repeat(64), head_event_id: 412, verified_at: iso(0) },
    };
    if (path in table) return answer(route, table[path]);
    if (method !== "GET") return answer(route, { ok: true });
    return answer(route, { error: "crypto_route_not_found" }, 404);
  });
}
