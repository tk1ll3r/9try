import { DurableObject } from "cloudflare:workers";
import {
  SignJWT,
  calculateJwkThumbprint,
  createRemoteJWKSet,
  generateKeyPair,
  importJWK,
  jwtVerify,
} from "jose";
import { handleGanRequest, handleSiemRequest, isGanRoute, isSiemRoute, SiemError } from "./siem.js";

const TOKEN_TTL_SECONDS = 300;
const PROOF_MAX_AGE_SECONDS = 60;
const POLICY_VERSION = "crypto-gateway-v1";
const DEFAULT_ORIGINS = ["https://9try.gnouht.space", "http://127.0.0.1:5173", "http://localhost:5173", "http://127.0.0.1:5180"];
const READ_RPCS = new Map([
  ["/crypto/api/overview", "crypto_overview"],
  ["/crypto/api/access", "crypto_access"],
  ["/crypto/api/lab", "crypto_lab"],
  ["/crypto/api/benchmarks", "crypto_benchmarks"],
  ["/crypto/api/traceability", "crypto_traceability"],
  ["/crypto/api/audit", "crypto_audit"],
  ["/crypto/api/evidence", "crypto_evidence"],
  ["/crypto/api/verify", "crypto_verify_chain"],
  ["/crypto/api/sessions", "crypto_list_sessions"],
]);

let ephemeralKeys;
let remoteJwks;
let remoteJwksUrl;

class HttpError extends Error {
  constructor(status, code, message = code, detail = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Crypto-Policy-Version": POLICY_VERSION,
      ...extra,
    },
  });
}

function base64url(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256Base64url(value) {
  return base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

function normalizeHtu(value) {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch {
    return "";
  }
}

function allowedOrigins(env) {
  return new Set([...DEFAULT_ORIGINS, ...(env.CRYPTO_ALLOWED_ORIGINS ?? "").split(",").map(item => item.trim()).filter(Boolean)]);
}

function cors(request, env) {
  const origin = request.headers.get("origin");
  if (!origin) return {};
  if (!allowedOrigins(env).has(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, dpop, x-supabase-token, content-type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

function preflight(request, env) {
  const headers = cors(request, env);
  if (!headers["Access-Control-Allow-Origin"]) return json({ error: "origin_not_allowed" }, 403);
  return new Response(null, { status: 204, headers: { ...headers, "Cache-Control": "no-store" } });
}

function checkOrigin(request, env) {
  const origin = request.headers.get("origin");
  if (origin && !allowedOrigins(env).has(origin)) throw new HttpError(403, "origin_not_allowed");
}

async function adminKeys(env) {
  if (env.CRYPTO_ADMIN_PRIVATE_JWK) {
    let jwk;
    try {
      jwk = JSON.parse(env.CRYPTO_ADMIN_PRIVATE_JWK);
    } catch {
      throw new HttpError(500, "admin_key_invalid");
    }
    if (jwk.kty !== "EC" || jwk.crv !== "P-256" || !jwk.d) throw new HttpError(500, "admin_key_invalid");
    const privateKey = await importJWK(jwk, "ES256");
    const publicKey = await importJWK({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, alg: "ES256", use: "sig" }, "ES256");
    return { privateKey, publicKey, kid: env.CRYPTO_ADMIN_KID ?? jwk.kid ?? "crypto-admin" };
  }
  if (!ephemeralKeys) ephemeralKeys = await generateKeyPair("ES256", { extractable: true });
  return { privateKey: ephemeralKeys.privateKey, publicKey: ephemeralKeys.publicKey, kid: "crypto-admin-ephemeral" };
}

async function signAdminToken(env, { sub, sid, jkt, roles }) {
  const { privateKey, kid } = await adminKeys(env);
  return new SignJWT({ sid, scope: "crypto", cnf: { jkt }, roles })
    .setProtectedHeader({ alg: "ES256", typ: "JWT", kid })
    .setIssuer("crypto-gateway")
    .setAudience("crypto-admin")
    .setSubject(sub)
    .setIssuedAt()
    .setExpirationTime(`${TOKEN_TTL_SECONDS}s`)
    .setJti(crypto.randomUUID())
    .sign(privateKey);
}

async function verifyAdminToken(token, env) {
  const { publicKey } = await adminKeys(env);
  try {
    const { payload } = await jwtVerify(token, publicKey, {
      issuer: "crypto-gateway",
      audience: "crypto-admin",
      algorithms: ["ES256"],
      clockTolerance: 5,
    });
    if (!payload.sub || !payload.sid || !payload.cnf?.jkt) throw new Error("missing claims");
    return payload;
  } catch {
    throw new HttpError(401, "admin_token_invalid");
  }
}

async function supabaseUser(env, token) {
  if (!env.SUPABASE_URL) throw new HttpError(500, "supabase_not_configured");
  try {
    const jwksUrl = env.SUPABASE_JWKS_URL ?? `${env.SUPABASE_URL}/auth/v1/.well-known/jwks.json`;
    if (!remoteJwks || remoteJwksUrl !== jwksUrl) {
      remoteJwks = createRemoteJWKSet(new URL(jwksUrl));
      remoteJwksUrl = jwksUrl;
    }
    const { payload } = await jwtVerify(token, remoteJwks, {
      issuer: `${env.SUPABASE_URL}/auth/v1`,
      audience: "authenticated",
      algorithms: ["ES256", "RS256"],
      clockTolerance: 5,
    });
    if (!payload.sub) throw new Error("missing sub");
    return { sub: payload.sub, email: payload.email ?? "", role: payload.role ?? "authenticated" };
  } catch {
    // Older local projects sign access tokens with the legacy HS256 secret. The Auth server
    // remains the authority for those tokens, so ask it rather than trusting an unverified JWT.
    let response;
    try {
      response = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
        headers: {
          apikey: env.SUPABASE_PUBLISHABLE_KEY ?? "",
          Authorization: `Bearer ${token}`,
        },
      });
    } catch {
      throw new HttpError(502, "auth_unavailable");
    }
    if (!response.ok) throw new HttpError(401, "supabase_token_invalid");
    const user = await response.json();
    if (!user?.id) throw new HttpError(401, "supabase_token_invalid");
    return { sub: user.id, email: user.email ?? "", role: user.role ?? "authenticated" };
  }
}

async function verifyDpop({ request, env, proof, token, expectedJkt = null, requireAth }) {
  if (!proof) throw new HttpError(401, "dpop_required");
  let verified;
  try {
    verified = await jwtVerify(
      proof,
      async header => {
        if (header.alg !== "ES256" || header.jwk?.kty !== "EC" || header.jwk?.crv !== "P-256") {
          throw new Error("unsupported proof key");
        }
        return importJWK(header.jwk, "ES256");
      },
      { algorithms: ["ES256"], clockTolerance: 5, maxTokenAge: `${PROOF_MAX_AGE_SECONDS}s` },
    );
  } catch {
    throw new HttpError(401, "dpop_invalid");
  }

  const { payload, protectedHeader } = verified;
  if (protectedHeader.typ !== "dpop+jwt" || !protectedHeader.jwk) throw new HttpError(401, "dpop_invalid");
  if (!payload.jti || typeof payload.iat !== "number") throw new HttpError(401, "dpop_invalid");
  if (payload.iat > Math.floor(Date.now() / 1000) + 30) throw new HttpError(401, "dpop_invalid");
  if (String(payload.htm).toUpperCase() !== request.method.toUpperCase()) throw new HttpError(401, "dpop_invalid");
  const htuCandidates = new Set([normalizeHtu(request.url)]);
  const origin = request.headers.get("origin");
  if (origin) htuCandidates.add(`${origin}${new URL(request.url).pathname}`);
  const host = request.headers.get("host");
  if (host) htuCandidates.add(`${new URL(request.url).protocol}//${host}${new URL(request.url).pathname}`);
  for (const value of (env.CRYPTO_HTU_ORIGIN ?? "").split(",")) {
    const candidate = value.trim();
    if (candidate) htuCandidates.add(`${candidate}${new URL(request.url).pathname}`);
  }
  if (!htuCandidates.has(normalizeHtu(payload.htu))) throw new HttpError(401, "dpop_invalid");
  if (requireAth) {
    const expected = await sha256Base64url(token);
    if (payload.ath !== expected) throw new HttpError(401, "dpop_invalid");
  }

  const jkt = await calculateJwkThumbprint(protectedHeader.jwk);
  if (expectedJkt && jkt !== expectedJkt) throw new HttpError(401, "dpop_key_mismatch");

  const guard = env.CRYPTO_GUARD;
  if (!guard) throw new HttpError(503, "guard_unavailable");
  const stub = guard.get(guard.idFromName("global"));
  let result;
  try {
    const response = await stub.fetch("https://crypto-guard/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jti: payload.jti, exp: payload.iat + TOKEN_TTL_SECONDS }),
    });
    result = await response.json();
  } catch {
    throw new HttpError(503, "guard_unavailable");
  }
  if (!result.ok) throw new HttpError(401, "dpop_replayed");

  return { jkt, jti: payload.jti, iat: payload.iat };
}

async function guardRate(env, key, limit, windowSeconds) {
  const guard = env.CRYPTO_GUARD;
  if (!guard) throw new HttpError(503, "guard_unavailable");
  const stub = guard.get(guard.idFromName("global"));
  let result;
  try {
    const response = await stub.fetch("https://crypto-guard/rate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, limit, windowSeconds }),
    });
    result = await response.json();
  } catch {
    throw new HttpError(503, "guard_unavailable");
  }
  if (!result.ok) {
    throw new HttpError(429, "rate_limited", "Too many requests. Try again shortly.", { retry_after: result.reset });
  }
  return result;
}

async function rpc(env, token, name, args) {
  let response;
  try {
    response = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_PUBLISHABLE_KEY ?? "",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(args),
    });
  } catch {
    throw new HttpError(502, "database_unavailable");
  }

  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { message: text.slice(0, 300) }; }
  if (!response.ok) {
    const message = String(data?.message ?? data?.error_description ?? "database request failed");
    if (response.status === 401) throw new HttpError(401, "supabase_token_invalid");
    if (response.status === 403 || /not authorized|session expired|not authenticated|permission denied/i.test(message)) {
      throw new HttpError(403, "not_authorized", message);
    }
    throw new HttpError(502, "database_error", "The database rejected the request.", { rpc: name, status: response.status, message });
  }
  return data;
}

function telemetry(env, ctx, event) {
  if (!env.CRYPTO_TELEMETRY || env.CRYPTO_TELEMETRY_ENABLED === "false") return;
  const stub = env.CRYPTO_TELEMETRY.get(env.CRYPTO_TELEMETRY.idFromName("all"));
  ctx.waitUntil(stub.fetch("https://crypto-telemetry/event", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      event_time: Date.now(),
      source: "edge",
      event_type: "crypto_api_request",
      decision: "info",
      policy_version: POLICY_VERSION,
      ...event,
    }),
  }).catch(() => undefined));
}

function requestContext(request, env) {
  const cf = request.cf ?? {};
  return {
    request_id: request.headers.get("cf-ray") ?? crypto.randomUUID(),
    actor_hash: null,
    method: request.method,
    route: new URL(request.url).pathname,
    token_alg: "ES256",
    token_kid: env.CRYPTO_ADMIN_KID ?? "crypto-admin-local",
    dpop_status: "none",
    tls_version: cf.tlsVersion ?? null,
    tls_cipher: cf.tlsCipher ?? null,
    country: cf.country ?? null,
    asn: cf.asn ?? null,
    body_hash: null,
  };
}

async function handleToken(request, env, ctx, base) {
  const auth = request.headers.get("authorization") ?? "";
  if (!auth.startsWith("Bearer ")) throw new HttpError(401, "supabase_token_required");
  const supabaseToken = auth.slice("Bearer ".length).trim();
  if (!supabaseToken) throw new HttpError(401, "supabase_token_required");

  const user = await supabaseUser(env, supabaseToken);
  base.actor_hash = await sha256Hex(user.sub);
  const dpop = await verifyDpop({ request, env, proof: request.headers.get("dpop"), token: supabaseToken, requireAth: false });
  base.dpop_status = "valid";
  await guardRate(env, `token:${user.sub}`, 10, 60);

  const roles = await rpc(env, supabaseToken, "my_admin_roles", {});
  const allowed = Array.isArray(roles) && roles.some(role => role.role === "crypto_admin");
  if (!allowed) {
    telemetry(env, ctx, { ...base, decision: "deny", reason: "non_admin_token_request" });
    throw new HttpError(403, "admin_role_required", "This account is not a CryptoTrust admin.");
  }

  const sessionId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + TOKEN_TTL_SECONDS * 1000).toISOString();
  await rpc(env, supabaseToken, "crypto_register_session", {
    p_session_id: sessionId,
    p_jkt: dpop.jkt,
    p_expires_at: expiresAt,
  });

  const token = await signAdminToken(env, {
    sub: user.sub,
    sid: sessionId,
    jkt: dpop.jkt,
    roles: roles.map(role => role.role),
  });

  ctx.waitUntil(rpc(env, supabaseToken, "crypto_log_event", {
    p_session_id: sessionId,
    p_event_type: "token_issued",
    p_metadata: { jkt: dpop.jkt, roles: roles.map(role => role.role), kid: base.token_kid },
    p_scope: "read",
  }).catch(() => undefined));

  telemetry(env, ctx, {
    ...base,
    decision: "allow",
    reason: "admin_token_issued",
    event_type: "token_issued",
    session_id: sessionId,
    status: 200,
  });

  return {
    token,
    token_type: "DPoP",
    expires_in: TOKEN_TTL_SECONDS,
    session_id: sessionId,
    scope: "crypto",
    roles: roles.map(role => role.role),
  };
}

async function readBody(request, maxBytes = 64 * 1024) {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > maxBytes) throw new HttpError(413, "body_too_large");
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, "body_too_large");
  if (!text) return { body: {}, raw: "" };
  try {
    return { body: JSON.parse(text), raw: text };
  } catch {
    throw new HttpError(400, "invalid_json");
  }
}

async function handleProtected(request, env, ctx, url, base) {
  const auth = request.headers.get("authorization") ?? "";
  if (!auth.startsWith("DPoP ")) throw new HttpError(401, "admin_token_required");
  const adminToken = auth.slice("DPoP ".length).trim();
  const supabaseToken = request.headers.get("x-supabase-token") ?? "";
  if (!supabaseToken) throw new HttpError(401, "supabase_token_required");

  const user = await supabaseUser(env, supabaseToken);
  const claims = await verifyAdminToken(adminToken, env);
  if (claims.sub !== user.sub) throw new HttpError(403, "token_subject_mismatch");
  base.actor_hash = await sha256Hex(user.sub);
  const dpop = await verifyDpop({
    request,
    env,
    proof: request.headers.get("dpop"),
    token: adminToken,
    expectedJkt: claims.cnf.jkt,
    requireAth: true,
  });
  base.dpop_status = "valid";
  await guardRate(env, `api:${claims.sub}`, 120, 60);

  const sessionId = claims.sid;
  await rpc(env, supabaseToken, "crypto_touch_session", { p_session_id: sessionId });
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (method === "GET" && isSiemRoute(path)) {
    try {
      base.event_type = "crypto_siem_read";
      return json(await handleSiemRequest(url, env));
    } catch (error) {
      if (error instanceof SiemError) throw new HttpError(error.status, error.code);
      throw error;
    }
  }

  if (isGanRoute(method, path)) {
    try {
      base.event_type = method === "POST" ? "crypto_gan_generation_requested" : "crypto_gan_job_status_read";
      const result = await handleGanRequest(request, url, env);
      base.decision = "allow";
      base.reason = "admin_gan_job";
      return json(result);
    } catch (error) {
      if (error instanceof SiemError) throw new HttpError(error.status, error.code);
      throw error;
    }
  }

  if (method === "GET" && path === "/crypto/api/me") {
    const roles = await rpc(env, supabaseToken, "my_admin_roles", {});
    return json({ roles, session_id: sessionId, expires_at: claims.exp, scope: claims.scope, jkt: dpop.jkt });
  }

  if (method === "GET" && path === "/crypto/api/edge-telemetry") {
    const stub = env.CRYPTO_TELEMETRY?.get(env.CRYPTO_TELEMETRY.idFromName("all"));
    if (!stub) throw new HttpError(503, "telemetry_unavailable");
    const from = Number(url.searchParams.get("from") ?? Date.now() - 7 * 86400_000);
    const to = Number(url.searchParams.get("to") ?? Date.now());
    const response = await stub.fetch("https://crypto-telemetry/stats", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ from, to }),
    });
    return json(await response.json());
  }

  if (method === "GET" && path === "/crypto/api/edge-events") {
    const stub = env.CRYPTO_TELEMETRY?.get(env.CRYPTO_TELEMETRY.idFromName("all"));
    if (!stub) throw new HttpError(503, "telemetry_unavailable");
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 100), 1), 500);
    const response = await stub.fetch("https://crypto-telemetry/recent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ limit }),
    });
    return json(await response.json());
  }

  if (method === "GET" && path === "/crypto/api/telemetry") {
    const args = { p_session_id: sessionId };
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    if (from) args.p_from = from;
    if (to) args.p_to = to;
    return json(await rpc(env, supabaseToken, "crypto_telemetry", args));
  }

  if (method === "GET" && path === "/crypto/api/detections") {
    const args = { p_session_id: sessionId };
    const status = url.searchParams.get("status");
    const limit = url.searchParams.get("limit");
    if (status) args.p_status = status;
    if (limit) args.p_limit = Number(limit);
    return json(await rpc(env, supabaseToken, "crypto_detections", args));
  }

  if (method === "GET" && READ_RPCS.has(path)) {
    const name = READ_RPCS.get(path);
    return json(await rpc(env, supabaseToken, name, { p_session_id: sessionId }));
  }

  if (method === "POST" && path === "/crypto/api/sessions/revoke") {
    const { body, raw } = await readBody(request);
    base.body_hash = await sha256Hex(raw);
    if (!body.session_id) throw new HttpError(400, "session_id_required");
    const result = await rpc(env, supabaseToken, "crypto_revoke_session", {
      p_session_id: body.session_id,
      p_actor_session_id: sessionId,
    });
    return json({ ok: true, session_id: body.session_id, result });
  }

  if (method === "POST" && path === "/crypto/api/detections/ack") {
    const { body, raw } = await readBody(request);
    base.body_hash = await sha256Hex(raw);
    if (body.detection_id === undefined || body.detection_id === null) throw new HttpError(400, "detection_id_required");
    return json(await rpc(env, supabaseToken, "crypto_ack_detection", {
      p_session_id: sessionId,
      p_detection_id: body.detection_id,
    }));
  }

  if (method === "POST" && path === "/crypto/api/log") {
    const { body, raw } = await readBody(request);
    base.body_hash = await sha256Hex(raw);
    if (!body.event_type || typeof body.event_type !== "string") throw new HttpError(400, "event_type_required");
    const scope = body.scope === "operate" || body.scope === "audit" ? body.scope : "read";
    const result = await rpc(env, supabaseToken, "crypto_log_event", {
      p_session_id: sessionId,
      p_event_type: body.event_type.slice(0, 100),
      p_metadata: body.metadata ?? {},
      p_scope: scope,
    });
    return json({ ok: true, event_id: result });
  }

  throw new HttpError(404, "crypto_route_not_found");
}

export async function handleCryptoRequest(request, env, ctx) {
  const url = new URL(request.url);
  const base = requestContext(request, env);
  const started = Date.now();

  if (request.method === "OPTIONS") return preflight(request, env);
  try {
    checkOrigin(request, env);
    let payload;
    if (request.method === "POST" && url.pathname === "/crypto/api/token") {
      payload = await handleToken(request, env, ctx, base);
    } else if (request.method === "POST" && url.pathname === "/crypto/api/token/") {
      payload = await handleToken(request, env, ctx, base);
    } else {
      payload = await handleProtected(request, env, ctx, url, base);
    }

    telemetry(env, ctx, {
      ...base,
      status: 200,
      decision: "allow",
      reason: null,
      latency_ms: Date.now() - started,
      event_type: base.event_type ?? "crypto_api_request",
    });
    if (payload instanceof Response) {
      const response = new Response(payload.body, { status: payload.status, headers: payload.headers });
      for (const [key, value] of Object.entries(cors(request, env))) response.headers.set(key, value);
      response.headers.set("X-Request-Id", base.request_id);
      return response;
    }
    return json(payload, 200, { ...cors(request, env), "X-Request-Id": base.request_id });
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    const code = error instanceof HttpError ? error.code : "gateway_error";
    const message = status >= 500 ? "The CryptoTrust gateway could not complete the request." : error.message;
    base.status = status;
    base.decision = "deny";
    base.reason = code;
    base.latency_ms = Date.now() - started;
    telemetry(env, ctx, base);
    return json(
      { error: code, message, request_id: base.request_id },
      status,
      { ...cors(request, env), "X-Request-Id": base.request_id },
    );
  }
}

export class CryptoGuard extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS dpop_seen (
        jti TEXT PRIMARY KEY,
        exp INTEGER NOT NULL
      )
    `);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS rate_window (
        key TEXT NOT NULL,
        window_start INTEGER NOT NULL,
        count INTEGER NOT NULL,
        PRIMARY KEY (key, window_start)
      )
    `);
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method !== "POST") return json({ error: "Not found" }, 404);

    if (url.pathname === "/check") {
      const { jti, exp } = await request.json();
      if (typeof jti !== "string" || typeof exp !== "number") return json({ ok: false }, 400);
      const now = Math.floor(Date.now() / 1000);
      this.ctx.storage.sql.exec("DELETE FROM dpop_seen WHERE exp < ?", now - 10);
      const row = this.ctx.storage.sql.exec(
        "INSERT OR IGNORE INTO dpop_seen (jti, exp) VALUES (?, ?) RETURNING jti",
        jti,
        exp,
      ).toArray()[0];
      return json({ ok: Boolean(row) });
    }

    if (url.pathname === "/rate") {
      const { key, limit, windowSeconds } = await request.json();
      if (typeof key !== "string" || typeof limit !== "number" || typeof windowSeconds !== "number") {
        return json({ ok: false }, 400);
      }
      const now = Math.floor(Date.now() / 1000);
      const windowStart = Math.floor(now / windowSeconds) * windowSeconds;
      this.ctx.storage.sql.exec("DELETE FROM rate_window WHERE window_start < ?", windowStart - windowSeconds * 2);
      const row = this.ctx.storage.sql.exec(
        `INSERT INTO rate_window (key, window_start, count) VALUES (?, ?, 1)
         ON CONFLICT(key, window_start) DO UPDATE SET count = count + 1
         RETURNING count`,
        key,
        windowStart,
      ).toArray()[0];
      return json({ ok: row.count <= limit, count: row.count, limit, reset: windowStart + windowSeconds });
    }

    return json({ error: "Not found" }, 404);
  }
}

export class CryptoTelemetry extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_time INTEGER NOT NULL,
        source TEXT,
        event_type TEXT,
        route TEXT,
        method TEXT,
        status INTEGER,
        decision TEXT,
        reason TEXT,
        latency_ms REAL,
        actor_hash TEXT,
        session_id TEXT,
        request_id TEXT,
        dpop_status TEXT,
        token_alg TEXT,
        token_kid TEXT,
        tls_version TEXT,
        tls_cipher TEXT,
        country TEXT,
        asn INTEGER,
        body_hash TEXT
      )
    `);
    ctx.storage.sql.exec("CREATE INDEX IF NOT EXISTS events_time_idx ON events(event_time)");
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method !== "POST") return json({ error: "Not found" }, 404);

    if (url.pathname === "/event") {
      const event = await request.json();
      this.ctx.storage.sql.exec(
        `INSERT INTO events (
          event_time, source, event_type, route, method, status, decision, reason,
          latency_ms, actor_hash, session_id, request_id, dpop_status, token_alg,
          token_kid, tls_version, tls_cipher, country, asn, body_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        Number(event.event_time ?? Date.now()),
        event.source ?? "edge",
        event.event_type ?? "crypto_api_request",
        event.route ?? null,
        event.method ?? null,
        event.status ?? null,
        event.decision ?? "info",
        event.reason ?? null,
        event.latency_ms ?? null,
        event.actor_hash ?? null,
        event.session_id ?? null,
        event.request_id ?? null,
        event.dpop_status ?? null,
        event.token_alg ?? null,
        event.token_kid ?? null,
        event.tls_version ?? null,
        event.tls_cipher ?? null,
        event.country ?? null,
        event.asn ?? null,
        event.body_hash ?? null,
      );
      this.ctx.storage.sql.exec("DELETE FROM events WHERE event_time < ?", Date.now() - 7 * 86400_000);
      this.ctx.storage.sql.exec("DELETE FROM events WHERE id NOT IN (SELECT id FROM events ORDER BY id DESC LIMIT 5000)");
      return new Response(null, { status: 204 });
    }

    if (url.pathname === "/stats") {
      const { from, to } = await request.json();
      const rows = this.ctx.storage.sql.exec(
        "SELECT * FROM events WHERE event_time >= ? AND event_time <= ? ORDER BY id DESC",
        Number(from),
        Number(to),
      ).toArray();
      const latencies = rows.map(row => row.latency_ms).filter(value => typeof value === "number").sort((a, b) => a - b);
      const percentile = p => latencies.length ? latencies[Math.min(latencies.length - 1, Math.floor((latencies.length - 1) * p))] : null;
      const byRoute = new Map();
      const byStatus = new Map();
      const byDay = new Map();
      for (const row of rows) {
        const route = row.route ?? "(none)";
        const status = row.status ?? 0;
        const day = new Date(row.event_time).toISOString().slice(0, 10);
        byRoute.set(route, (byRoute.get(route) ?? 0) + 1);
        byStatus.set(status, (byStatus.get(status) ?? 0) + 1);
        byDay.set(day, (byDay.get(day) ?? 0) + 1);
      }
      return json({
        generated_at: new Date().toISOString(),
        from,
        to,
        summary: {
          total: rows.length,
          allow: rows.filter(row => row.decision === "allow").length,
          deny: rows.filter(row => row.decision === "deny").length,
          info: rows.filter(row => row.decision === "info").length,
          p50_ms: percentile(0.5),
          p95_ms: percentile(0.95),
          p99_ms: percentile(0.99),
        },
        by_route: [...byRoute].map(([route, total]) => ({ route, total })).sort((a, b) => b.total - a.total).slice(0, 10),
        by_status: [...byStatus].map(([status, total]) => ({ status, total })).sort((a, b) => b.total - a.total),
        by_day: [...byDay].map(([day, total]) => ({ day, total })).sort((a, b) => a.day.localeCompare(b.day)),
        recent: rows.slice(0, 50),
      });
    }

    if (url.pathname === "/recent") {
      const { limit } = await request.json();
      const rows = this.ctx.storage.sql.exec(
        "SELECT * FROM events ORDER BY id DESC LIMIT ?",
        Math.min(Math.max(Number(limit) || 100, 1), 500),
      ).toArray();
      return json({ items: rows });
    }

    return json({ error: "Not found" }, 404);
  }
}
