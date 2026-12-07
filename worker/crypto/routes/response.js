import { seal, sealDue, signTreeHead, verifyBatch } from "../audit.js";
import { evaluate } from "../detect.js";
import { signingAlgs } from "../algorithms.js";
import { auditKeys, keystoreEnabled, rotateAuditKey } from "../keystore.js";
import { HttpError, callDb, readBody, sha256Hex } from "../http.js";
import { query } from "../telemetry.js";
import { describeKeys, publicKeys, retire, revokeActive } from "../tokens.js";
import { route } from "./route.js";

// Detection and response (flow F6): sweep the logs for the H rules, close what was handled, switch
// a rule off; seal the security log under a signed batch and check a batch again; retire a key now;
// end every other session; record an evidence bundle's checksum. Every write is in the chain.

const read = { plane: "admin", action: "admin.read" };
const operate = { plane: "admin", action: "admin.operate" };
const audit = { plane: "admin", action: "admin.audit" };
const SWEEP_WINDOW_SECONDS = 86_400;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function body(call, maxBytes = 16 * 1024) {
  const { body: parsed, raw } = await readBody(call.request, maxBytes);
  call.event.body_hash = await sha256Hex(raw);
  return parsed;
}

const logAction = (call, eventType, metadata) => callDb(call, "crypto_log_event", { p_event_type: eventType, p_metadata: metadata, p_scope: "operate" });

/** One detection sweep: read both logs, evaluate the rules, record what is new, seal when due. */
async function sweep(call) {
  const options = await body(call);
  const now = Date.now();
  const windowSeconds = Math.min(Math.max(Number(options.window_seconds) || SWEEP_WINDOW_SECONDS, 300), 7 * 86_400);
  const from = now - windowSeconds * 1000;
  const [edge, input] = await Promise.all([
    query(call.env, "/window", { from, to: now }).catch(() => null),
    callDb(call, "crypto_sweep_input", { p_from: new Date(from).toISOString(), p_to: new Date(now).toISOString() }),
  ]);
  const items = evaluate({ edge: edge?.items ?? null, coveredFrom: edge?.covered_from ?? now, chain: input.events, since: input.since, rules: input.rules, now });
  const scan = { edge_events: edge?.items?.length ?? null, edge_truncated: edge?.truncated ?? null, chain_events: input.events.length, window_seconds: windowSeconds };
  const recorded = await callDb(call, "crypto_record_detections", { p_items: items, p_scan: scan });

  let sealed = [];
  if (options.seal !== false) {
    const pending = await callDb(call, "crypto_audit_pending", { p_limit: 1 });
    if (sealDue(pending, now)) sealed = await seal(call);
  }
  return {
    swept_at: new Date(now).toISOString(),
    edge_available: Boolean(edge),
    scanned: scan,
    found: items.length,
    // Rules that matched in this sweep, whether their detection is new or was recorded before.
    matched: [...new Set(items.map(item => item.rule_id))],
    inserted: recorded.inserted,
    updated: recorded.updated ?? 0,
    skipped: recorded.skipped,
    rules: recorded.rules,
    ids: recorded.ids,
    chain: recorded.chain,
    sealed: sealed.length,
  };
}

export const responseRoutes = [
  // ---- detection ----
  route("POST", "/crypto/api/detections/sweep", { ...operate, event: "detections_swept", handler: sweep }),

  route("POST", "/crypto/api/detections/close", {
    ...operate,
    event: "detections_closed",
    handler: async call => {
      const { ids, resolution } = await body(call);
      if (!Array.isArray(ids) || !ids.length || ids.length > 500 || !ids.every(Number.isInteger)) throw new HttpError(400, "detection_ids_invalid");
      if (typeof resolution !== "string" || resolution.trim().length < 3 || resolution.trim().length > 300) throw new HttpError(400, "resolution_required", "Write why, in 3 to 300 characters.");
      return callDb(call, "crypto_close_detections", { p_ids: ids, p_resolution: resolution.trim() });
    },
  }),

  route("POST", /^\/crypto\/api\/detections\/rules\/(H\d{1,2})$/, {
    ...operate,
    event: "detection_rule_changed",
    handler: async call => {
      const { enabled } = await body(call);
      if (typeof enabled !== "boolean") throw new HttpError(400, "enabled_required");
      return callDb(call, "crypto_set_detection_rule", { p_rule_id: call.params[0], p_enabled: enabled });
    },
  }),

  // ---- signed audit batches ----
  route("GET", "/crypto/api/audit/pending", {
    ...read,
    handler: async call => {
      const { hashes: _hashes, ...pending } = await callDb(call, "crypto_audit_pending", { p_limit: 1 });
      return { ...pending, due: sealDue(pending) };
    },
  }),

  route("POST", "/crypto/api/audit/seal", {
    ...operate,
    event: "audit_sealed",
    handler: async call => {
      const batches = await seal(call);
      const sth = keystoreEnabled(call.env) ? (await signTreeHead(call)).sth : null;
      return { sealed: batches.length, batches, ...(sth ? { sth } : {}) };
    },
  }),

  route("POST", "/crypto/api/audit/sth", {
    ...operate,
    event: "sth_signed",
    handler: call => signTreeHead(call),
  }),

  route("POST", /^\/crypto\/api\/audit\/events\/(\d+)\/redact$/, {
    ...audit,
    event: "event_redacted",
    handler: async call => {
      const eventId = Number(call.params[0]);
      if (!Number.isSafeInteger(eventId) || eventId < 1) throw new HttpError(400, "event_id_invalid");
      const { reason } = await body(call);
      const trimmed = typeof reason === "string" ? reason.trim() : "";
      if (trimmed.length < 3 || trimmed.length > 300) throw new HttpError(400, "reason_required", "Write a reason of 3 to 300 characters.");
      return callDb(call, "crypto_redact_event", { p_event_id: eventId, p_reason: trimmed });
    },
  }),

  route("GET", "/crypto/api/audit/export", {
    ...audit,
    event: "audit_exported",
    handler: call => {
      const rawFrom = call.url.searchParams.get("from");
      const rawLimit = call.url.searchParams.get("limit");
      const from = rawFrom === null || rawFrom === "" ? 0 : Number(rawFrom);
      const limit = rawLimit === null || rawLimit === "" ? 1000 : Number(rawLimit);
      if (!Number.isSafeInteger(from) || from < 0) throw new HttpError(400, "from_invalid");
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 5000) throw new HttpError(400, "limit_invalid");
      return callDb(call, "crypto_audit_export", { p_from: from, p_limit: limit });
    },
  }),

  route("POST", /^\/crypto\/api\/audit\/batches\/([0-9a-f-]{36})\/verify$/, {
    ...operate,
    event: "audit_batch_verified",
    handler: call => {
      if (!UUID.test(call.params[0])) throw new HttpError(400, "batch_id_invalid");
      return verifyBatch(call, call.params[0]);
    },
  }),

  route("POST", "/crypto/api/audit/keys/rotate", {
    ...operate,
    event: "audit_key_rotated",
    handler: async call => {
      const { alg = "ES256" } = await body(call);
      if (!signingAlgs("audit").includes(alg)) throw new HttpError(400, "algorithm_not_supported");
      await logAction(call, "audit_key_rotation_requested", { alg });
      const result = await rotateAuditKey(call.env, alg);
      if (!result.ok) throw new HttpError(502, "key_store_unavailable");
      return result;
    },
  }),

  // ---- keys ----
  route("POST", /^\/crypto\/api\/keys\/([A-Za-z0-9._-]{1,120})\/retire$/, {
    ...operate,
    event: "key_retired",
    handler: async call => {
      const kid = call.params[0];
      // Early retirement while a key is still in its verify overlap window requires two-person approval (0129).
      const keys = await describeKeys(call.env);
      const target = (keys.items ?? []).find(item => item.kid === kid);
      if (target && target.status === "verify" && target.verify_until && target.verify_until * 1000 > Date.now()) {
        await callDb(call, "crypto_take_key_retire_approval", { p_kid: kid });
      }
      // The intent is in the chain before the key store changes (SR-12).
      await logAction(call, "key_retired", { kid });
      const result = await retire(call.env, kid);
      call.exec.waitUntil(publicKeys(call.env).then(keys => callDb(call, "crypto_register_keys", { p_keys: keys })).catch(() => undefined));
      return result;
    },
  }),

  // Emergency: the signing key is suspect. Tightening, so one operator (0132 tier key_revoke_active);
  // the intent is chained first, then the store revokes it and signs with a new key.
  route("POST", "/crypto/api/keys/revoke-active", {
    ...operate,
    event: "key_revoked",
    handler: async call => {
      const { alg, reason } = await body(call);
      const trimmed = typeof reason === "string" ? reason.trim() : "";
      if (trimmed.length < 3 || trimmed.length > 300) throw new HttpError(400, "reason_required", "Write a reason of 3 to 300 characters.");
      const before = await describeKeys(call.env);
      await logAction(call, "key_revoked", { kid: before.active_kid, reason: trimmed, tier: "single" });
      const result = await revokeActive(call.env, alg);
      call.exec.waitUntil(publicKeys(call.env).then(keys => callDb(call, "crypto_register_keys", { p_keys: keys })).catch(() => undefined));
      return result;
    },
  }),

  // ---- sessions ----
  route("POST", "/crypto/api/sessions/revoke-others", {
    ...operate,
    event: "sessions_revoked",
    handler: call => callDb(call, "crypto_revoke_other_sessions"),
  }),

  // ---- evidence ----
  route("POST", "/crypto/api/evidence", {
    ...operate,
    event: "evidence_recorded",
    handler: async call => {
      const item = await body(call, 32 * 1024);
      if (!["bundle", "export", "report"].includes(item.kind)) throw new HttpError(400, "evidence_kind_invalid");
      if (typeof item.checksum !== "string" || !/^[0-9a-f]{64}$/.test(item.checksum)) throw new HttpError(400, "evidence_checksum_invalid");
      if (typeof item.path !== "string" || !item.path || item.path.length > 300) throw new HttpError(400, "evidence_path_invalid");
      return callDb(call, "crypto_record_evidence", {
        p_kind: item.kind,
        p_title: String(item.title ?? item.path).slice(0, 200),
        p_path: item.path,
        p_checksum: item.checksum,
        p_metadata: item.metadata && typeof item.metadata === "object" && !Array.isArray(item.metadata) ? item.metadata : {},
      });
    },
  }),
];

/** Public: the keys that signed audit batches, so anyone holding a bundle can check a batch offline. */
export const auditKeysRoute = route("GET", "/crypto/api/.well-known/audit-keys.json", {
  plane: "public",
  action: "public.jwks",
  event: "audit_keys_read",
  handler: async call => {
    const { items = [] } = await auditKeys(call.env);
    return { keys: items.map(key => ({ ...key.public_jwk, kid: key.kid, alg: key.alg, use: "sig", status: key.status })) };
  },
});

