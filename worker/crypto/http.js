// Shared HTTP helpers of the CryptoTrust gateway: errors, JSON answers, CORS and hashing.

import { gwEnabled, gwKeys, gwRequest } from "./gw.js";

// Production only; development origins come from CRYPTO_ALLOWED_ORIGINS in .dev.vars.
export const DEFAULT_ORIGINS = ["https://9try.gnouht.space"];

export class HttpError extends Error {
  constructor(status, code, message = code, detail = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extra,
    },
  });
}

export function base64url(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function sha256Base64url(value) {
  return base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

export async function sha256Base64(value) {
  const digest = await crypto.subtle.digest("SHA-256", typeof value === "string" ? new TextEncoder().encode(value) : value);
  let binary = "";
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function allowedOrigins(env) {
  return new Set([...DEFAULT_ORIGINS, ...(env.CRYPTO_ALLOWED_ORIGINS ?? "").split(",").map(item => item.trim()).filter(Boolean)]);
}

export function cors(request, env) {
  const origin = request.headers.get("origin");
  if (!origin || !allowedOrigins(env).has(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, dpop, x-supabase-token, content-type, content-digest, signature, signature-input",
    "Access-Control-Expose-Headers": "server-timing, x-request-id, x-decision-trace, retry-after, ratelimit-limit, ratelimit-remaining, ratelimit-reset, dpop-nonce",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

export function preflight(request, env) {
  const headers = cors(request, env);
  if (!headers["Access-Control-Allow-Origin"]) return json({ error: "origin_not_allowed" }, 403);
  return new Response(null, { status: 204, headers: { ...headers, "Cache-Control": "no-store" } });
}

export function checkOrigin(request, env) {
  const origin = request.headers.get("origin");
  if (origin && !allowedOrigins(env).has(origin)) throw new HttpError(403, "origin_not_allowed");
}

export async function readRawBody(request, maxBytes = 64 * 1024) {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > maxBytes) throw new HttpError(413, "body_too_large");
  const buffer = await request.arrayBuffer();
  if (buffer.byteLength > maxBytes) throw new HttpError(413, "body_too_large");
  return { raw: new TextDecoder().decode(buffer), bytes: buffer.byteLength };
}

export async function readBody(request, maxBytes = 64 * 1024) {
  const { raw } = await readRawBody(request, maxBytes);
  if (!raw) return { body: {}, raw: "" };
  try {
    return { body: JSON.parse(raw), raw };
  } catch {
    throw new HttpError(400, "invalid_json");
  }
}

const encoder = new TextEncoder();
let macKey = null;
let pseudonymKey = null;

function hex(buffer) {
  return [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Keyed HMAC-SHA-256 pseudonym matching Postgres private.crypto_pseudonym(kind, value), so actor_ref
 * and ip_hash cannot be brute-forced offline and match across the edge log and the database chain.
 * Falls back to the legacy unkeyed hash only when CRYPTO_PSEUDONYM_KEY is not configured.
 */
export async function pseudonym(env, kind, value) {
  const secret = env?.CRYPTO_PSEUDONYM_KEY;
  if (typeof secret === "string" && secret.length >= 32) {
    if (pseudonymKey?.secret !== secret) {
      pseudonymKey = { secret, key: await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]) };
    }
    return hex(await crypto.subtle.sign("HMAC", pseudonymKey.key, encoder.encode(`${kind}:${value}`)));
  }
  return sha256Hex(kind === "ip" ? `crypto-guard:${value}` : String(value));
}

/** The account a Supabase access token names. Read without checking: the database checks the token. */
function subjectOf(token) {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(part + "=".repeat((4 - (part.length % 4)) % 4))).sub ?? "-";
  } catch {
    return "-";
  }
}

/**
 * Legacy proof for the database that this call comes through the gateway (migrations 0090 & 0127),
 * used only while v3 (gw.js) is not configured or is switched off with CRYPTO_ATTESTATION=v2:
 *   - v2 (when sessionId is present): HMAC over time, account, function and session id (good for 60 s).
 *   - v1 (pre-session mint calls): HMAC over time, account and function (good for 60 s).
 * Without the secret, nothing is sent.
 */
export async function attestation(env, token, name, seconds = Math.floor(Date.now() / 1000), { sessionId = null, subject = null } = {}) {
  const secret = env.CRYPTO_DB_GATEWAY_SECRET;
  if (!secret) return null;
  if (macKey?.secret !== secret) {
    macKey = { secret, key: await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]) };
  }
  const sub = subject ?? subjectOf(token);
  if (sessionId) {
    const sid = String(sessionId).toLowerCase();
    const mac = await crypto.subtle.sign("HMAC", macKey.key, encoder.encode(`v2.${seconds}.${sub}.${name}.${sid}`));
    return `v2.${seconds}.${sid}.${hex(mac)}`;
  }
  const mac = await crypto.subtle.sign("HMAC", macKey.key, encoder.encode(`v1.${seconds}.${sub}.${name}`));
  return `v1.${seconds}.${hex(mac)}`;
}

/** Why the database refused, as a stable reason code. */
function refusalReason(message) {
  if (/gateway attestation/i.test(message)) return "gateway_attestation";
  if (/session (expired|revoked)/i.test(message)) return "session_ended";
  if (/not authenticated/i.test(message)) return "not_authenticated";
  if (/permission denied/i.test(message)) return "permission_denied";
  return "role_missing";
}

const DOMAIN_PG_CODES = new Set(["P0001", "P0002", "22023", "23505", "23514"]);

/**
 * A Supabase RPC called as the signed-in person, so row-level security stays the authority. The
 * gateway's request id travels along, and every chained event the call writes carries it.
 */
export async function rpc(env, token, name, args, { requestId = null, sessionId = null, subject = null } = {}) {
  let url;
  let init;
  if (gwEnabled(env)) {
    // Attestation v3 (migration 0130): one signed door, the call's bytes covered by the signature.
    const signed = await gwRequest(env, { fn: name, args, subject: subject ?? subjectOf(token), sessionId, requestId });
    url = signed.url;
    init = {
      method: "POST",
      headers: { ...signed.headers, apikey: env.SUPABASE_PUBLISHABLE_KEY ?? "", Authorization: `Bearer ${token}`, Accept: "application/json" },
      body: signed.body,
    };
  } else {
    const headers = {
      apikey: env.SUPABASE_PUBLISHABLE_KEY ?? "",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    if (requestId) headers["X-Crypto-Request-Id"] = requestId;
    const attested = await attestation(env, token, name, undefined, { sessionId, subject });
    if (attested) headers["X-Crypto-Gateway"] = attested;
    url = `${env.SUPABASE_URL}/rest/v1/rpc/${name}`;
    init = { method: "POST", headers, body: JSON.stringify(args) };
  }

  let response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new HttpError(502, "database_unavailable");
  }

  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { message: text.slice(0, 300) }; }
  if (!response.ok) {
    const message = String(data?.message ?? data?.error_description ?? "database request failed");
    if (response.status === 401) throw new HttpError(401, "supabase_token_invalid");
    if (/approval_required/i.test(message)) throw new HttpError(403, "approval_required", message);
    if (/approval_self/i.test(message)) throw new HttpError(403, "approval_self", message);
    if (/approval_wait/i.test(message)) throw new HttpError(409, "approval_wait", message);
    if (/approval_expired/i.test(message)) throw new HttpError(409, "approval_expired", message);
    if (/stepup_fresh_required/i.test(message)) throw new HttpError(403, "stepup_fresh_required", message);
    if (/passkey_bootstrap_closed/i.test(message)) throw new HttpError(403, "passkey_bootstrap_closed", message);
    if (/passkey_sign_count_rollback/i.test(message)) throw new HttpError(401, "passkey_sign_count_rollback", message);
    if (response.status === 403 || /not authorized|not allowed|session expired|not authenticated|permission denied/i.test(message)) {
      throw new HttpError(403, "not_authorized", message, { reason: refusalReason(message) });
    }
    const pgCode = String(data?.code ?? "");
    if ([400, 404, 409].includes(response.status) && DOMAIN_PG_CODES.has(pgCode)) {
      throw new HttpError(response.status, "database_rejected", message, { rpc: name, pg_code: pgCode });
    }
    throw new HttpError(502, "database_error", "The database rejected the request.", { rpc: name, status: response.status, message });
  }
  return data;
}

/** A database call made by a route handler: the caller's token, session and request id. */
export function callDb(call, name, args = {}) {
  return rpc(call.env, call.supabaseToken, name, { p_session_id: call.sessionId, ...args }, {
    requestId: call.event.request_id,
    sessionId: call.sessionId,
    subject: call.subject,
  });
}

/**
 * A database call made by the gateway itself as a named service principal (e.g. svc:public, svc:cron),
 * authenticated through public.gw(text) with the service HMAC key rather than a user JWT or service-role key.
 */
export async function serviceRpc(env, principal, name, args = {}, { requestId = null } = {}) {
  const keys = gwKeys(env);
  if (!keys?.service) throw new HttpError(503, "service_key_unconfigured");
  const signed = await gwRequest(env, { fn: name, args, subject: principal, kind: "service", requestId });
  const key = env.SUPABASE_PUBLISHABLE_KEY ?? "";
  let response;
  try {
    response = await fetch(signed.url, {
      method: "POST",
      headers: { ...signed.headers, apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" },
      body: signed.body,
    });
  } catch {
    throw new HttpError(502, "database_unavailable");
  }

  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { message: text.slice(0, 300) }; }
  if (!response.ok) {
    const message = String(data?.message ?? data?.error_description ?? "database request failed");
    const pgCode = String(data?.code ?? "");
    if (pgCode === "P0002") throw new HttpError(404, "not_found", message);
    if (pgCode === "22023") throw new HttpError(400, "invalid_request", message);
    if (pgCode === "P0001") throw new HttpError(409, "domain_conflict", message, { pg_code: pgCode, message });
    if (response.status === 403 || /not authorized|permission denied|source_not_active|org_disabled|unknown_source/i.test(message)) {
      throw new HttpError(403, "not_authorized", message);
    }
    throw new HttpError(502, "database_error", "The database rejected the request.", { rpc: name, status: response.status, message });
  }
  return data;
}
