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

  const socMembers = [
    { user_id: "11111111-1111-4111-8111-111111111111", role: "owner", display_name: "Vy Trần", username: "tk1ll3r" },
    { user_id: "22222222-2222-4222-8222-222222222222", role: "analyst", display_name: "Kha Lê", username: "kha" },
  ];

  const socAlerts: {
    id: number;
    event_id: number | null;
    rule_id: string;
    rule_title: string;
    title: string;
    severity: "critical" | "high" | "medium" | "low";
    confidence: number;
    status: "open" | "triaged" | "investigating" | "resolved" | "closed";
    disposition: "true_positive" | "false_positive" | "benign" | "duplicate" | null;
    fingerprint: string;
    evidence: Record<string, unknown>;
    created_at: string;
    updated_at: string;
    acknowledged_at: string | null;
    triaged_at: string | null;
    resolved_at: string | null;
    closed_at: string | null;
    reopened_at: string | null;
    reopen_count: number;
    resolution: string | null;
    ack_sla_at: string;
    resolve_sla_at: string;
    assignee_id: string | null;
  }[] = [
    {
      id: 101,
      event_id: 410,
      rule_id: "H6",
      rule_title: "Audit chain head anomaly",
      title: "Chênh lệch đầu chuỗi Audit SHA-256 trên nút sao lưu",
      severity: "critical",
      confidence: 0.98,
      status: "open",
      disposition: null,
      fingerprint: "H6|chain|head-mismatch|1795003200",
      evidence: { count: 1, group: "chain:audit-head", technique: "T1565", owasp: "API8:2023", request_ids: ["req-audit-410"] },
      created_at: iso(25),
      updated_at: iso(25),
      acknowledged_at: null,
      triaged_at: null,
      resolved_at: null,
      closed_at: null,
      reopened_at: null,
      reopen_count: 0,
      resolution: null,
      ack_sla_at: iso(10), // 10 minutes overdue!
      resolve_sla_at: new Date(Date.now() + 215 * 60_000).toISOString(),
      assignee_id: null,
    },
    {
      id: 102,
      event_id: 411,
      rule_id: "H1",
      rule_title: "DPoP key mismatch",
      title: "4 lần dùng token quản trị kèm khóa DPoP không khớp",
      severity: "high",
      confidence: 0.91,
      status: "investigating",
      disposition: null,
      fingerprint: "H1|ip:91af0c22|1795003200",
      evidence: { count: 4, group: "ip:91af0c22", guard_key: "api:91af0c22", technique: "T1528", owasp: "API2:2023", request_ids: ["req-dpop-102"] },
      created_at: iso(18),
      updated_at: iso(6),
      acknowledged_at: iso(12),
      triaged_at: iso(12),
      resolved_at: null,
      closed_at: null,
      reopened_at: null,
      reopen_count: 0,
      resolution: null,
      ack_sla_at: new Date(Date.now() + 42 * 60_000).toISOString(),
      resolve_sla_at: new Date(Date.now() + 23 * 3_600_000).toISOString(),
      assignee_id: "22222222-2222-4222-8222-222222222222",
    },
    {
      id: 103,
      event_id: 412,
      rule_id: "H11",
      rule_title: "DPoP proof replay",
      title: "Phát lại cùng mã jti DPoP trên 2 tuyến API khác nhau",
      severity: "medium",
      confidence: 0.84,
      status: "open",
      disposition: null,
      fingerprint: "H11|ip:91af0c22|1795003200",
      evidence: { count: 3, group: "ip:91af0c22", technique: "T1550", owasp: "API2:2023", request_ids: ["req-replay-103"] },
      created_at: iso(8),
      updated_at: iso(8),
      acknowledged_at: null,
      triaged_at: null,
      resolved_at: null,
      closed_at: null,
      reopened_at: null,
      reopen_count: 0,
      resolution: null,
      ack_sla_at: new Date(Date.now() + 472 * 60_000).toISOString(),
      resolve_sla_at: new Date(Date.now() + 71 * 3_600_000).toISOString(),
      assignee_id: null,
    },
  ];

  let nextCaseId = 2;
  let nextNoteId = 10;
  const socCases: {
    id: number;
    code: string;
    title: string;
    summary: string | null;
    severity: "critical" | "high" | "medium" | "low";
    status: "open" | "investigating" | "contained" | "resolved" | "closed";
    disposition: "true_positive" | "false_positive" | "benign" | "duplicate" | null;
    entity_key: string | null;
    auto_grouped: boolean;
    reopen_count: number;
    reopened_at: string | null;
    resolved_at: string | null;
    closed_at: string | null;
    created_at: string;
    updated_at: string;
    assignee_id: string | null;
    alert_ids: number[];
    notes: { id: number; kind: string; body: string; metadata: Record<string, unknown>; author_id: string | null; author_name: string | null; author_username: string | null; created_at: string }[];
  }[] = [
    {
      id: 1,
      code: "CS-0001",
      title: "[Tự động] H1: Cụm lạm dụng token DPoP từ ip:91af0c22 (2 cảnh báo)",
      summary: "Tự động gom nhóm H1 + H11 chia sẻ cùng nguồn băm ip:91af0c22 trong cửa sổ 2 giờ.",
      severity: "high",
      status: "investigating",
      disposition: null,
      entity_key: "ip:91af0c22",
      auto_grouped: true,
      reopen_count: 0,
      reopened_at: null,
      resolved_at: null,
      closed_at: null,
      created_at: iso(15),
      updated_at: iso(5),
      assignee_id: "22222222-2222-4222-8222-222222222222",
      alert_ids: [102, 103],
      notes: [
        {
          id: 1,
          kind: "auto_grouped",
          body: "Tự động gom 2 cảnh báo chia sẻ thực thể ip:91af0c22 (mức cao nhất: high).",
          metadata: { entity_key: "ip:91af0c22", alert_ids: [102, 103] },
          author_id: null,
          author_name: "system",
          author_username: null,
          created_at: iso(15),
        },
        {
          id: 2,
          kind: "note",
          body: "Đã đối chiếu dấu vân tay khóa công khai DPoP: khác thiết bị đăng ký gốc.",
          metadata: {},
          author_id: "22222222-2222-4222-8222-222222222222",
          author_name: "Kha Lê",
          author_username: "kha",
          created_at: iso(5),
        },
      ],
    },
  ];

  const memberById = (id: string | null) => socMembers.find(m => m.user_id === id) ?? null;
  const enrichAlert = (a: (typeof socAlerts)[number]) => {
    const nowMs = Date.now();
    const m = memberById(a.assignee_id);
    const linkedCase = socCases.find(c => c.alert_ids.includes(a.id)) ?? null;
    const ackDone = a.triaged_at ?? a.acknowledged_at ?? a.resolved_at ?? a.closed_at;
    const resDone = a.resolved_at ?? a.closed_at;
    return {
      ...a,
      raw_status: a.status,
      ack_sla_breached: (ackDone ? Date.parse(ackDone) : nowMs) > Date.parse(a.ack_sla_at),
      resolve_sla_breached: (resDone ? Date.parse(resDone) : nowMs) > Date.parse(a.resolve_sla_at),
      assignee_name: m?.display_name ?? null,
      assignee_username: m?.username ?? null,
      case_id: linkedCase?.id ?? null,
      case_code: linkedCase?.code ?? null,
      case_status: linkedCase?.status ?? null,
    };
  };

  await page.route("**/crypto/api/**", route => {
    const reqUrl = new URL(route.request().url());
    const path = reqUrl.pathname.replace(/^\/crypto\/api/, "");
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

    // ---- P5.1 Alert Queue & Cases stateful mocks ----
    if (path === "/soc/alerts" && method === "GET") {
      const sp = reqUrl.searchParams;
      const st = sp.get("status");
      const sev = sp.get("severity");
      const asg = sp.get("assignee");
      const sla = sp.get("sla");
      const all = socAlerts.map(enrichAlert);
      const filtered = all.filter(a => {
        if (st && st !== "all") {
          if (st === "active" && !["open", "triaged", "investigating"].includes(a.status)) return false;
          if (st !== "active" && a.status !== st) return false;
        }
        if (sev && sev !== "all" && a.severity !== sev) return false;
        if (asg && asg !== "all") {
          if (asg === "me" && a.assignee_id !== "11111111-1111-4111-8111-111111111111") return false;
          else if (asg === "unassigned" && a.assignee_id !== null) return false;
          else if (asg !== "me" && asg !== "unassigned" && a.assignee_id !== asg) return false;
        }
        if (sla === "breached" && !(a.ack_sla_breached || a.resolve_sla_breached)) return false;
        if (sla === "ok" && (a.ack_sla_breached || a.resolve_sla_breached)) return false;
        return true;
      });
      return answer(route, {
        org: sp.get("org") ?? "9try",
        generated_at: iso(0),
        items: filtered,
        counts: {
          total: all.length,
          open: all.filter(a => a.status === "open").length,
          triaged: all.filter(a => a.status === "triaged").length,
          investigating: all.filter(a => a.status === "investigating").length,
          resolved: all.filter(a => a.status === "resolved").length,
          closed: all.filter(a => a.status === "closed").length,
          active: all.filter(a => ["open", "triaged", "investigating"].includes(a.status)).length,
          critical_open: all.filter(a => a.severity === "critical" && ["open", "triaged", "investigating"].includes(a.status)).length,
          unassigned: all.filter(a => a.assignee_id === null && ["open", "triaged", "investigating"].includes(a.status)).length,
          ack_sla_breached: all.filter(a => a.status === "open" && a.ack_sla_breached).length,
          resolve_sla_breached: all.filter(a => ["open", "triaged", "investigating"].includes(a.status) && a.resolve_sla_breached).length,
        },
        rules: cryptoData.detections.rules,
        members: socMembers,
      });
    }
    if (/^\/soc\/alerts\/\d+$/.test(path) && method === "POST") {
      const id = Number(path.split("/")[3]);
      const body = (route.request().postDataJSON() ?? {}) as {
        status?: "open" | "triaged" | "investigating" | "resolved" | "closed";
        disposition?: "true_positive" | "false_positive" | "benign" | "duplicate";
        assignee_id?: string | null;
        clear_assignee?: boolean;
        note?: string;
      };
      const alert = socAlerts.find(a => a.id === id);
      if (!alert) return answer(route, { error: "alert_not_found" }, 404);
      const wasClosed = alert.status === "resolved" || alert.status === "closed";
      if (body.status) alert.status = body.status;
      if (body.disposition) alert.disposition = body.disposition;
      if (body.clear_assignee) alert.assignee_id = null;
      else if (body.assignee_id !== undefined) alert.assignee_id = body.assignee_id;
      if (body.note) alert.resolution = body.note;
      if (["triaged", "investigating", "resolved", "closed"].includes(alert.status) && !alert.triaged_at) {
        alert.triaged_at = iso(0);
        alert.acknowledged_at = iso(0);
      }
      if (wasClosed && ["open", "triaged", "investigating"].includes(alert.status)) {
        alert.reopen_count += 1;
        alert.reopened_at = iso(0);
        alert.resolved_at = null;
        alert.closed_at = null;
      } else if (alert.status === "resolved") {
        alert.resolved_at = iso(0);
        alert.closed_at = null;
      } else if (alert.status === "closed") {
        alert.resolved_at = alert.resolved_at ?? iso(0);
        alert.closed_at = iso(0);
      }
      alert.updated_at = iso(0);
      return answer(route, { id: alert.id, status: alert.status, disposition: alert.disposition, assignee_id: alert.assignee_id, reopen_count: alert.reopen_count });
    }
    if (path === "/soc/cases" && method === "GET") {
      const sp = reqUrl.searchParams;
      const st = sp.get("status");
      const all = socCases.map(c => {
        const m = memberById(c.assignee_id);
        const linked = c.alert_ids.map(id => socAlerts.find(a => a.id === id)).filter(Boolean).map(a => enrichAlert(a!));
        return {
          id: c.id,
          code: c.code,
          title: c.title,
          summary: c.summary,
          severity: c.severity,
          status: c.status,
          disposition: c.disposition,
          entity_key: c.entity_key,
          auto_grouped: c.auto_grouped,
          reopen_count: c.reopen_count,
          reopened_at: c.reopened_at,
          resolved_at: c.resolved_at,
          closed_at: c.closed_at,
          created_at: c.created_at,
          updated_at: c.updated_at,
          assignee_id: c.assignee_id,
          assignee_name: m?.display_name ?? null,
          assignee_username: m?.username ?? null,
          alert_count: linked.length,
          note_count: c.notes.length,
          sla_breached_count: linked.filter(a => a.ack_sla_breached || a.resolve_sla_breached).length,
        };
      });
      const filtered = all.filter(c => {
        if (!st || st === "all") return true;
        if (st === "active") return ["open", "investigating", "contained"].includes(c.status);
        return c.status === st;
      });
      return answer(route, {
        org: sp.get("org") ?? "9try",
        generated_at: iso(0),
        items: filtered,
        counts: {
          total: all.length,
          open: all.filter(c => c.status === "open").length,
          investigating: all.filter(c => c.status === "investigating").length,
          contained: all.filter(c => c.status === "contained").length,
          resolved: all.filter(c => c.status === "resolved").length,
          closed: all.filter(c => c.status === "closed").length,
          active: all.filter(c => ["open", "investigating", "contained"].includes(c.status)).length,
          critical_open: all.filter(c => c.severity === "critical" && ["open", "investigating", "contained"].includes(c.status)).length,
        },
        members: socMembers,
      });
    }
    if (path === "/soc/cases" && method === "POST") {
      const body = (route.request().postDataJSON() ?? {}) as {
        title?: string;
        severity?: "critical" | "high" | "medium" | "low";
        summary?: string;
        assignee_id?: string | null;
        alert_ids?: number[];
      };
      const id = nextCaseId++;
      const code = `CS-${String(id).padStart(4, "0")}`;
      const created = {
        id,
        code,
        title: body.title ?? "Hồ sơ sự cố mới",
        summary: body.summary ?? null,
        severity: body.severity ?? "high",
        status: "open" as const,
        disposition: null,
        entity_key: null,
        auto_grouped: false,
        reopen_count: 0,
        reopened_at: null,
        resolved_at: null,
        closed_at: null,
        created_at: iso(0),
        updated_at: iso(0),
        assignee_id: body.assignee_id ?? null,
        alert_ids: body.alert_ids ?? [],
        notes: [
          {
            id: nextNoteId++,
            kind: "status_change",
            body: `Opened ${code} (${body.severity ?? "high"})`,
            metadata: {},
            author_id: "11111111-1111-4111-8111-111111111111",
            author_name: "Vy Trần",
            author_username: "tk1ll3r",
            created_at: iso(0),
          },
        ],
      };
      socCases.unshift(created);
      return answer(route, { id: created.id, code: created.code, title: created.title, severity: created.severity, status: created.status, alert_count: created.alert_ids.length });
    }
    if (/^\/soc\/cases\/\d+$/.test(path) && method === "GET") {
      const id = Number(path.split("/")[3]);
      const c = socCases.find(item => item.id === id);
      if (!c) return answer(route, { error: "case_not_found" }, 404);
      const m = memberById(c.assignee_id);
      const linked = c.alert_ids.map(aid => socAlerts.find(a => a.id === aid)).filter(Boolean).map(a => ({ ...enrichAlert(a!), added_at: c.created_at }));
      const timeline = [
        { id: `case-created-${c.id}`, at: c.created_at, kind: c.auto_grouped ? "auto_grouped" : "case_created", title: `${c.code} · ${c.title}`, detail: c.summary ?? "", actor: "Vy Trần" },
        ...linked.map(a => ({ id: `alert-${a.id}`, at: a.created_at, kind: "alert_raised", title: `${a.rule_id} · ${a.title}`, detail: a.fingerprint, severity: a.severity, alert_id: a.id })),
        ...c.notes.map(n => ({ id: `note-${n.id}`, at: n.created_at, kind: n.kind, title: n.body, actor: n.author_name ?? "system", metadata: n.metadata })),
      ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
      return answer(route, {
        org: reqUrl.searchParams.get("org") ?? "9try",
        generated_at: iso(0),
        case: { ...c, assignee_name: m?.display_name ?? null, assignee_username: m?.username ?? null },
        alerts: linked,
        notes: c.notes,
        timeline,
      });
    }
    if (/^\/soc\/cases\/\d+$/.test(path) && method === "POST") {
      const id = Number(path.split("/")[3]);
      const c = socCases.find(item => item.id === id);
      if (!c) return answer(route, { error: "case_not_found" }, 404);
      const body = (route.request().postDataJSON() ?? {}) as {
        status?: "open" | "investigating" | "contained" | "resolved" | "closed";
        disposition?: "true_positive" | "false_positive" | "benign" | "duplicate";
        assignee_id?: string | null;
        clear_assignee?: boolean;
        note?: string;
      };
      const oldStatus = c.status;
      if (body.status) c.status = body.status;
      if (body.disposition) c.disposition = body.disposition;
      if (body.clear_assignee) c.assignee_id = null;
      else if (body.assignee_id !== undefined) c.assignee_id = body.assignee_id;
      const reopened = (oldStatus === "resolved" || oldStatus === "closed") && ["open", "investigating", "contained"].includes(c.status);
      if (reopened) {
        c.reopen_count += 1;
        c.reopened_at = iso(0);
        c.resolved_at = null;
        c.closed_at = null;
      } else if (c.status === "closed") {
        c.closed_at = iso(0);
        c.resolved_at = c.resolved_at ?? iso(0);
      } else if (c.status === "resolved") {
        c.resolved_at = iso(0);
      }
      c.updated_at = iso(0);
      if (oldStatus !== c.status || body.note) {
        c.notes.push({
          id: nextNoteId++,
          kind: "status_change",
          body: body.note ? `Status ${oldStatus} -> ${c.status}: ${body.note}` : `Status ${oldStatus} -> ${c.status}`,
          metadata: { from_status: oldStatus, to_status: c.status, reopened },
          author_id: "11111111-1111-4111-8111-111111111111",
          author_name: "Vy Trần",
          author_username: "tk1ll3r",
          created_at: iso(0),
        });
      }
      return answer(route, { id: c.id, code: c.code, status: c.status, disposition: c.disposition, reopen_count: c.reopen_count });
    }
    if (/^\/soc\/cases\/\d+\/notes$/.test(path) && method === "POST") {
      const id = Number(path.split("/")[3]);
      const c = socCases.find(item => item.id === id);
      if (!c) return answer(route, { error: "case_not_found" }, 404);
      const body = (route.request().postDataJSON() ?? {}) as { body?: string };
      const note = {
        id: nextNoteId++,
        kind: "note",
        body: body.body ?? "",
        metadata: {},
        author_id: "11111111-1111-4111-8111-111111111111",
        author_name: "Vy Trần",
        author_username: "tk1ll3r",
        created_at: iso(0),
      };
      c.notes.push(note);
      c.updated_at = iso(0);
      return answer(route, note);
    }
    if (/^\/soc\/cases\/\d+\/alerts$/.test(path) && method === "POST") {
      const id = Number(path.split("/")[3]);
      const c = socCases.find(item => item.id === id);
      if (!c) return answer(route, { error: "case_not_found" }, 404);
      const body = (route.request().postDataJSON() ?? {}) as { alert_id?: number; unlink?: boolean };
      const aid = Number(body.alert_id);
      if (body.unlink) {
        c.alert_ids = c.alert_ids.filter(x => x !== aid);
      } else if (!c.alert_ids.includes(aid)) {
        c.alert_ids.push(aid);
      }
      c.updated_at = iso(0);
      return answer(route, { case_id: c.id, code: c.code, alert_id: aid, linked: !body.unlink });
    }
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
