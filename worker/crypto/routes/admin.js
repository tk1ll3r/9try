import { HttpError, callDb, readBody, rpc, sha256Hex } from "../http.js";
import { block, limitsOf, listBlocks, unblock } from "../guard.js";
import { handleGanRequest, handleSiemRequest, isGanRoute, isSiemRoute, SiemError } from "../siem.js";
import { query } from "../telemetry.js";
import { describeKeys, publicKeys, rotate, signToken, SANDBOX_TTL_SECONDS, TOKEN_TTL_SECONDS, activeKid } from "../tokens.js";
import { route } from "./route.js";
import { scopeFor } from "../policy.js";

// The admin plane: the CryptoTrust console. Every handler runs after the guard, the token, the
// proof, the quota and the policy, and the database checks the role and session once more.

const read = { plane: "admin", action: "admin.read" };
const operate = { plane: "admin", action: "admin.operate" };

/** Reads that are one database function with the session as its only argument. */
const READ_RPCS = {
  "/crypto/api/overview": "crypto_overview",
  "/crypto/api/access": "crypto_access",
  "/crypto/api/lab": "crypto_lab",
  "/crypto/api/benchmarks": "crypto_benchmarks",
  "/crypto/api/traceability": "crypto_traceability",
  "/crypto/api/audit": "crypto_audit",
  "/crypto/api/evidence": "crypto_evidence",
  "/crypto/api/verify": "crypto_verify_chain",
  "/crypto/api/sessions": "crypto_list_sessions",
  "/crypto/api/runs": "crypto_runs",
};

const db = callDb;

async function jsonBody(call) {
  const { body, raw } = await readBody(call.request);
  call.event.body_hash = await sha256Hex(raw);
  return body;
}

/** A response action is written to the hash-chained log before it takes effect (SR-12). */
const logAction = (call, eventType, metadata) => db(call, "crypto_log_event", { p_event_type: eventType, p_metadata: metadata, p_scope: "operate" });

async function siem(run) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof SiemError) throw new HttpError(error.status, error.code);
    throw error;
  }
}

function telemetryOrFail(result) {
  if (!result) throw new HttpError(503, "telemetry_unavailable");
  return result;
}

const CLIENT_EVENT_RE = /^client\.[a-z0-9][a-z0-9._-]{0,60}$/;

function finiteParam(value, fallback, { min = -Infinity, max = Infinity } = {}) {
  if (value === null || value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new HttpError(400, "invalid_query_parameter");
  return Math.min(Math.max(parsed, min), max);
}

async function mintAdminToken(call) {
  const { env, exec, supabaseToken, subject, proof, event } = call;
  const requestId = event.request_id;
  const roles = await rpc(env, supabaseToken, "my_gateway_roles", {}, { requestId, subject });
  const names = Array.isArray(roles) ? [...new Set(roles.map(item => item?.role).filter(Boolean))] : [];
  // The token carries capabilities, not role names to compare with "*" (policy.js ROLE_CAPABILITIES).
  const scope = scopeFor(names);
  if (!scope) {
    throw new HttpError(403, "admin_role_required", "This account is not an authorized gateway admin.", { reason: "non_admin_token_request" });
  }
  const socState = await rpc(env, supabaseToken, "crypto_find_soc_session", { p_jkt: proof.jkt }, { requestId, subject });
  let sessionId;
  let acr = "aal1";
  if (socState?.session?.id) {
    // Reuse the active 8-hour passkey SOC session bound to this DPoP key without re-prompting.
    sessionId = socState.session.id;
    acr = socState.session.acr ?? "aal2-passkey";
    await rpc(env, supabaseToken, "crypto_touch_session", { p_session_id: sessionId }, { requestId, sessionId, subject });
  } else if (socState?.passkey_required || socState?.has_passkeys) {
    throw new HttpError(
      403,
      socState.has_passkeys ? "stepup_required" : "passkey_registration_required",
      socState.has_passkeys ? "Passkey verification is required to open a SOC session." : "Register a passkey before opening a SOC session.",
      { bootstrap_open: Boolean(socState.bootstrap_open) },
    );
  } else {
    sessionId = crypto.randomUUID();
    await rpc(env, supabaseToken, "crypto_register_session", {
      p_session_id: sessionId,
      p_jkt: proof.jkt,
      p_expires_at: new Date(Date.now() + TOKEN_TTL_SECONDS * 1000).toISOString(),
    }, { requestId, subject });
  }
  const token = await signToken(env, "admin", { sub: subject, sid: sessionId, jkt: proof.jkt, roles: names, scope, acr });
  event.session_id = sessionId;
  event.token_kid = await activeKid(env);
  exec.waitUntil(rpc(env, supabaseToken, "crypto_log_event", {
    p_session_id: sessionId,
    p_event_type: "token_issued",
    p_metadata: { jkt: proof.jkt, roles: names, kid: event.token_kid, acr },
    p_scope: "read",
  }, { requestId, sessionId, subject }).catch(() => undefined));
  return { token, token_type: "DPoP", expires_in: TOKEN_TTL_SECONDS, session_id: sessionId, acr, scope, roles: names };
}

export const adminRoutes = [
  route("POST", "/crypto/api/token", { plane: "mint", action: "admin.token", event: "token_issued", handler: mintAdminToken }),

  // A short token for the sandbox only (its own audience), bound to the same key as the admin token.
  route("POST", "/crypto/api/sandbox/token", {
    plane: "admin",
    action: "admin.read",
    event: "sandbox_token_issued",
    handler: async call => ({
      token: await signToken(call.env, "sandbox", { sub: call.subject, sid: call.sessionId, jkt: call.proof.jkt, roles: call.claims.roles ?? [], scope: call.claims.scope }),
      token_type: "DPoP",
      expires_in: SANDBOX_TTL_SECONDS,
    }),
  }),

  ...Object.entries(READ_RPCS).map(([path, name]) => route("GET", path, { ...read, handler: call => db(call, name) })),

  route("GET", "/crypto/api/me", {
    ...read,
    handler: async call => ({
      roles: await rpc(call.env, call.supabaseToken, "my_admin_roles", {}, {
        requestId: call.event.request_id,
        sessionId: call.sessionId,
        subject: call.subject,
      }),
      session_id: call.sessionId,
      expires_at: call.claims.exp,
      scope: call.claims.scope,
      jkt: call.proof.jkt,
      kid: call.claims.kid,
      alg: call.claims.alg,
      acr: call.claims.acr ?? "aal1",
      // The guard's key for the address this console calls from (a hash), so it is never blocked from here.
      guard_key: call.guardKey,
    }),
  }),

  route("GET", "/crypto/api/telemetry", {
    ...read,
    handler: call => {
      const from = call.url.searchParams.get("from");
      const to = call.url.searchParams.get("to");
      return db(call, "crypto_telemetry", { ...(from ? { p_from: from } : {}), ...(to ? { p_to: to } : {}) });
    },
  }),

  route("GET", "/crypto/api/detections", {
    ...read,
    handler: call => {
      const status = call.url.searchParams.get("status");
      const limit = call.url.searchParams.get("limit");
      return db(call, "crypto_detections", { ...(status ? { p_status: status } : {}), ...(limit ? { p_limit: finiteParam(limit, 100, { min: 1, max: 500 }) } : {}) });
    },
  }),

  route("GET", "/crypto/api/edge-telemetry", {
    ...read,
    handler: async call => {
      const now = Date.now();
      const from = finiteParam(call.url.searchParams.get("from"), now - 7 * 86400_000, { min: 0 });
      const to = finiteParam(call.url.searchParams.get("to"), now, { min: 0 });
      if (to < from) throw new HttpError(400, "invalid_time_window");
      return telemetryOrFail(await query(call.env, "/stats", { from, to }));
    },
  }),

  route("GET", "/crypto/api/edge-events", {
    ...read,
    handler: async call => telemetryOrFail(await query(call.env, "/recent", {
      limit: finiteParam(call.url.searchParams.get("limit"), 100, { min: 1, max: 500 }),
      request_id: call.url.searchParams.get("request_id"),
      plane: call.url.searchParams.get("plane"),
      decision: call.url.searchParams.get("decision"),
    })),
  }),

  route("GET", (method, path) => method === "GET" && isSiemRoute(path), {
    ...read,
    event: "crypto_siem_read",
    handler: call => siem(() => handleSiemRequest(call.url, call.env)),
  }),

  route("POST", (method, path) => isGanRoute(method, path), {
    ...operate,
    event: "crypto_gan_job",
    handler: call => siem(() => handleGanRequest(call.request, call.url, call.env)),
  }),

  route("POST", "/crypto/api/sessions/revoke", {
    ...operate,
    event: "session_revoked",
    handler: async call => {
      const body = await jsonBody(call);
      if (!body.session_id) throw new HttpError(400, "session_id_required");
      const result = await rpc(call.env, call.supabaseToken, "crypto_revoke_session", { p_session_id: body.session_id, p_actor_session_id: call.sessionId }, {
        requestId: call.event.request_id,
        sessionId: call.sessionId,
        subject: call.subject,
      });
      return { ok: true, session_id: body.session_id, result };
    },
  }),

  route("POST", "/crypto/api/detections/ack", {
    ...operate,
    event: "detection_acknowledged",
    handler: async call => {
      const body = await jsonBody(call);
      if (body.detection_id === undefined || body.detection_id === null) throw new HttpError(400, "detection_id_required");
      return db(call, "crypto_ack_detection", { p_detection_id: body.detection_id });
    },
  }),

  route("POST", "/crypto/api/log", {
    ...operate,
    handler: async call => {
      const body = await jsonBody(call);
      // The console writes client.* only; the gateway's own event names cannot be forged from here.
      if (!body.event_type || typeof body.event_type !== "string" || !CLIENT_EVENT_RE.test(body.event_type)) {
        throw new HttpError(400, "event_type_invalid", "event_type must match ^client\\.[a-z0-9][a-z0-9._-]{0,60}$.");
      }
      const scope = body.scope === "operate" || body.scope === "audit" ? body.scope : "read";
      const result = await db(call, "crypto_log_event", { p_event_type: body.event_type, p_metadata: body.metadata ?? {}, p_scope: scope });
      return { ok: true, event_id: result };
    },
  }),

  // Abuse guard: what is blocked now, and the two response actions.
  route("GET", "/crypto/api/blocks", {
    ...read,
    handler: async call => ({ generated_at: new Date().toISOString(), limits: limitsOf(call.env), items: await listBlocks(call.env) }),
  }),

  route("POST", "/crypto/api/blocks", {
    ...operate,
    event: "block_created",
    handler: async call => {
      const body = await jsonBody(call);
      const seconds = Number(body.seconds ?? 300);
      if (typeof body.key !== "string" || !/^(api|sandbox):[0-9a-f]{16}$/.test(body.key)) throw new HttpError(400, "block_key_invalid");
      if (!Number.isInteger(seconds) || seconds < 10 || seconds > 86400) throw new HttpError(400, "block_seconds_invalid");
      // Blocking the address this console calls from would lock the admin out of the console itself.
      if (body.key === call.guardKey) throw new HttpError(409, "block_self", "This is the address this console uses; blocking it would lock you out.");
      await logAction(call, "block_created", { key: body.key, seconds, reason: String(body.reason ?? "manual").slice(0, 80) });
      return block(call.env, body.key, seconds, body.reason ?? "manual", call.event.actor_hash);
    },
  }),

  route("DELETE", /^\/crypto\/api\/blocks\/((?:api|sandbox):[0-9a-f]{16})$/, {
    ...operate,
    event: "block_removed",
    handler: async call => {
      await logAction(call, "block_removed", { key: call.params[0] });
      return unblock(call.env, call.params[0]);
    },
  }),

  // Signing keys: what verifies now, and rotation with an overlap.
  route("GET", "/crypto/api/keys", { ...read, handler: call => describeKeys(call.env) }),

  route("POST", "/crypto/api/keys/rotate", {
    ...operate,
    event: "key_rotated",
    handler: async call => {
      const body = await jsonBody(call);
      const alg = String(body.alg ?? "ES256");
      await logAction(call, "key_rotation_requested", { alg, previous_kid: call.claims.kid });
      const result = await rotate(call.env, alg);
      call.exec.waitUntil(Promise.all([
        logAction(call, "key_rotated", { kid: result.kid, alg: result.alg, verify_until: result.verify_until }),
        // The public halves and states go to the key registry, so the history outlives the key store.
        publicKeys(call.env).then(keys => db(call, "crypto_register_keys", { p_keys: keys })),
      ]).catch(() => undefined));
      return result;
    },
  }),

  // Experiment runs recorded from the console (the report's raw data).
  route("POST", "/crypto/api/runs", {
    ...operate,
    event: "run_recorded",
    handler: async call => {
      const { body, raw } = await readBody(call.request, 512 * 1024);
      call.event.body_hash = await sha256Hex(raw);
      if (!body.run || typeof body.run !== "object") throw new HttpError(400, "run_required");
      return db(call, "crypto_record_run", { p_run: body.run });
    },
  }),

  route("GET", /^\/crypto\/api\/runs\/([0-9a-f-]{36})$/, { ...read, handler: call => db(call, "crypto_run", { p_run_id: call.params[0] }) }),
];
