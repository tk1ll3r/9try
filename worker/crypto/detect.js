// Runtime detection over the gateway's own log (threat T9/T10 response, requirement T9-SR-16).
//
// `evaluate` is a pure function: the edge events of a window, the chained database events of the
// same window and the rule settings in, the detections out. It reads reason codes the gateway
// already writes (pep.js, dpop.js, tokens.js), never a token or a body.
//
// Counting uses fixed windows aligned to the epoch, so the same burst always lands in the same
// window and a detection's fingerprint (rule | group | window start) is the same in every sweep:
// sweeping again records nothing twice. A burst split by a window boundary may stay under a
// threshold above one; that is the price of fingerprints that do not move.
//
// To add a rule: seed it in the database (crypto_detection_rules), then add its matcher here.

const SKEW = new Set(["dpop_invalid:stale", "dpop_invalid:issued_in_future"]);
const FORGERY = /^admin_token_invalid:(algorithm_not_allowed|algorithm_key_mismatch|unknown_kid|bad_signature|wrong_type|malformed)$/;

/**
 * Edge rules: which event counts, what the count is grouped by, and the default threshold and window
 * (seconds). The rule's config in the database overrides threshold, window_seconds and budget_ms.
 */
export const MATCHERS = {
  H1: { title: "Token presented with another key", group: "actor", threshold: 1, window: 300, match: event => event.reason === "dpop_key_mismatch" },
  H2: { title: "Missing or invalid DPoP proof", group: "address", threshold: 3, window: 300, match: event => event.reason === "dpop_required" || (event.reason?.startsWith("dpop_invalid:") && !SKEW.has(event.reason)) },
  H3: { title: "Normal account asked for an admin token", group: "actor", threshold: 1, window: 3600, match: event => event.reason === "admin_role_required:non_admin_token_request" },
  H4: { title: "Ended admin session used again", group: "actor", threshold: 1, window: 3600, match: event => event.reason === "not_authorized:session_ended" },
  H5: { title: "Token endpoint burst", group: "address", threshold: 1, window: 300, match: event => event.status === 429 && event.route === "/crypto/api/token" },
  H7: { title: "Proof clock skew", group: "address", threshold: 3, window: 300, match: event => SKEW.has(event.reason) },
  H8: { title: "Unknown routes probed", group: "address", threshold: 5, window: 300, match: event => event.reason === "crypto_route_not_found" },
  H9: { title: "Slow protected requests", group: "route", threshold: 3, window: 900, match: (event, config) => event.decision === "allow" && event.plane !== "public" && Number(event.latency_ms) > (config.budget_ms ?? 1500) },
  H11: { title: "DPoP proof replayed", group: "actor", threshold: 1, window: 300, match: event => event.reason === "dpop_replayed" },
  H12: { title: "Caller blocked after failed checks", group: "address", threshold: 1, window: 300, match: event => event.event_type === "auto_block_created" },
  H13: { title: "Forged or downgraded tokens", group: "address", threshold: 3, window: 300, match: event => FORGERY.test(event.reason ?? "") },
};

/** Gateway writes that always chain an event under the same request id when they succeed. */
export const CHAINED_WRITES = new Set([
  "token_issued", "block_created", "block_removed", "key_rotated", "key_retired", "session_revoked", "sessions_revoked",
  "detection_acknowledged", "detections_closed", "detection_rule_changed", "audit_sealed", "audit_key_rotated",
  "run_recorded", "account_changed", "account_viewed", "evidence_recorded", "audit_batch_verified",
  "app_admin_write", "app_admin_delete_account", "app_admin_member_viewed",
  "admin_events_reviewed", "approval_requested", "approval_decided", "approval_cancelled",
]);

/** How long a write may take to appear in both logs before a difference counts. */
export const SETTLE_MS = 120_000;
const H10_WINDOW_MS = 3_600_000;


function groupOf(kind, event) {
  if (kind === "actor") return event.actor_hash ? `actor:${event.actor_hash}` : `address:${event.ip_hash ?? "unknown"}`;
  if (kind === "route") return `route:${event.route ?? "unknown"}`;
  return `address:${event.ip_hash ?? "unknown"}`;
}

const distinct = (values, limit = 5) => [...new Set(values.filter(Boolean))].slice(0, limit);
const iso = time => new Date(time).toISOString();

/** Confidence grows with how far the count is over the threshold, and never reaches 1 from counting alone. */
function confidenceOf(count, threshold) {
  return Math.round(Math.min(0.95, 0.6 + 0.12 * Math.log2(count / threshold + 1)) * 100) / 100;
}

function settingsOf(rules, id) {
  const rule = rules.find(item => item.id === id);
  const defaults = MATCHERS[id] ? { threshold: MATCHERS[id].threshold, window_seconds: MATCHERS[id].window } : {};
  return { enabled: rule ? rule.enabled !== false : true, config: { ...defaults, ...(rule?.config ?? {}) } };
}

function edgeDetections(edge, rules) {
  const found = [];
  for (const [id, matcher] of Object.entries(MATCHERS)) {
    const { enabled, config } = settingsOf(rules, id);
    if (!enabled) continue;
    const windowMs = Number(config.window_seconds) * 1000;
    const threshold = Math.max(1, Number(config.threshold) || 1);
    const groups = new Map();
    for (const event of edge) {
      if (!matcher.match(event, config)) continue;
      const start = Math.floor(event.event_time / windowMs) * windowMs;
      const key = `${groupOf(matcher.group, event)}|${start}`;
      if (!groups.has(key)) groups.set(key, { group: groupOf(matcher.group, event), start, events: [] });
      groups.get(key).events.push(event);
    }
    for (const { group, start, events } of groups.values()) {
      if (events.length < threshold) continue;
      const first = events[0];
      const plane = first.plane === "sandbox" ? "sandbox" : "api";
      found.push({
        rule_id: id,
        fingerprint: `${id}|${group}|${start}`,
        title: `${matcher.title} ×${events.length}`,
        confidence: confidenceOf(events.length, threshold),
        evidence: {
          count: events.length,
          threshold,
          window_seconds: Number(config.window_seconds),
          window_start: iso(start),
          first_seen: iso(first.event_time),
          last_seen: iso(events.at(-1).event_time),
          group,
          ip_hash: first.ip_hash ?? null,
          actor_hash: first.actor_hash ?? null,
          // The guard's own key for this caller, so the console can block it from the detection.
          guard_key: first.ip_hash ? `${plane}:${first.ip_hash}` : null,
          planes: distinct(events.map(event => event.plane)),
          routes: distinct(events.map(event => event.route)),
          reasons: distinct(events.map(event => event.reason)),
          request_ids: distinct(events.map(event => event.request_id)),
        },
      });
    }
  }
  return found;
}

/**
 * H10: the two logs must agree. A write the gateway allowed must have a chained event with its
 * request id; a chained admin event must carry a request id the gateway saw. Only the part of the
 * window both logs cover, and that is older than SETTLE_MS, is compared.
 */
function correlation({ edge, coveredFrom, chain, since, now, rules }) {
  const { enabled } = settingsOf(rules, "H10");
  if (!enabled) return [];
  const until = now - SETTLE_MS;
  const from = Math.max(coveredFrom, since);
  const inScope = time => time >= from && time <= until;
  const chained = new Set(chain.map(event => event.request_id).filter(Boolean));
  const seen = new Set(edge.map(event => event.request_id).filter(Boolean));

  const missing = edge.filter(event => event.decision === "allow" && CHAINED_WRITES.has(event.event_type) && event.request_id && inScope(event.event_time) && !chained.has(event.request_id));
  const unknown = chain.filter(event => inScope(Date.parse(event.event_time)) && (!event.request_id || !seen.has(event.request_id)));

  const found = [];
  const add = (kind, items, timeOf, describe) => {
    const byHour = new Map();
    for (const item of items) {
      const start = Math.floor(timeOf(item) / H10_WINDOW_MS) * H10_WINDOW_MS;
      byHour.set(start, [...(byHour.get(start) ?? []), item]);
    }
    for (const [start, group] of byHour) {
      found.push({
        rule_id: "H10",
        fingerprint: `H10|${kind}|${start}`,
        title: describe(group.length),
        confidence: kind === "unknown" ? 0.85 : 0.7,
        evidence: {
          kind,
          count: group.length,
          window_start: iso(start),
          compared_from: iso(from),
          compared_until: iso(until),
          event_types: distinct(group.map(item => item.event_type)),
          request_ids: distinct(group.map(item => item.request_id)),
          chain_event_ids: distinct(group.map(item => item.id)),
        },
      });
    }
  };
  add("missing", missing, event => event.event_time, count => `${count} gateway write${count === 1 ? "" : "s"} without a chained event`);
  add("unknown", unknown, event => Date.parse(event.event_time), count => `${count} chained admin event${count === 1 ? "" : "s"} the gateway never saw`);
  return found;
}

/**
 * @param {{ edge: object[] | null, coveredFrom?: number, chain?: object[], since?: string | number, rules?: object[], now?: number }} input
 * `edge` null means the edge log could not be read: edge rules and H10 are skipped, not passed.
 */
export function evaluate({ edge, coveredFrom = 0, chain = [], since = 0, rules = [], now = Date.now() }) {
  if (!edge) return [];
  const sinceMs = typeof since === "number" ? since : Date.parse(since) || 0;
  return [...edgeDetections(edge, rules), ...correlation({ edge, coveredFrom, chain, since: sinceMs, now, rules })];
}
