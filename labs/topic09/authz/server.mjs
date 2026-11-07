import { createHash, createPublicKey, randomUUID, verify } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";

const port = Number(process.env.PORT ?? 8080);
const issuer = process.env.KEYCLOAK_ISSUER;
const jwksUrl = process.env.KEYCLOAK_JWKS_URL;
const audience = process.env.TOKEN_AUDIENCE ?? "topic09-api";
const clientIds = new Set((process.env.TOKEN_CLIENT_IDS ?? process.env.TOKEN_CLIENT_ID ?? "topic09-lab")
  .split(",").map(value => value.trim()).filter(Boolean));
const opaUrl = process.env.OPA_URL;
const vectorUrl = process.env.VECTOR_URL;
const vectorToken = process.env.VECTOR_TOKEN;
const profile = process.env.RUN_PROFILE ?? "P1-local-integration";
const hashSalt = "topic09-only-local-pseudonym-salt";
const localData = JSON.parse(await readFile("/app/data.json", "utf8"));

let jwksCache = { expiresAt: 0, keys: new Map() };

function json(response, status, value, headers = {}) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
  response.end(JSON.stringify(value));
}

function decodePart(value) {
  return JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
}

function hash(value) {
  return createHash("sha256").update(`${hashSalt}:${value}`).digest("hex");
}

function safeRequestId(value) {
  return typeof value === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(value) ? value : randomUUID();
}

async function publicKeyFor(kid) {
  if (Date.now() >= jwksCache.expiresAt || !jwksCache.keys.has(kid)) {
    const response = await fetch(jwksUrl, { signal: AbortSignal.timeout(1500), headers: { accept: "application/json" } });
    if (!response.ok) throw new Error("jwks_unavailable");
    const body = await response.json();
    if (!Array.isArray(body.keys) || body.keys.length > 64) throw new Error("jwks_invalid");
    jwksCache = {
      expiresAt: Date.now() + 5 * 60_000,
      keys: new Map(body.keys.filter(key => key.kid && key.kty === "RSA" && (!key.use || key.use === "sig")).map(key => [key.kid, key])),
    };
  }
  const jwk = jwksCache.keys.get(kid);
  if (!jwk) throw new Error("unknown_kid");
  return createPublicKey({ key: jwk, format: "jwk" });
}

async function verifyAccessToken(headerValue) {
  if (typeof headerValue !== "string" || !headerValue.startsWith("Bearer ")) throw new Error("bearer_required");
  const token = headerValue.slice(7).trim();
  if (token.length > 16_384) throw new Error("token_too_large");
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some(part => !part)) throw new Error("token_invalid");
  const header = decodePart(parts[0]);
  const claims = decodePart(parts[1]);
  if (header.alg !== "RS256" || typeof header.kid !== "string" || header.kid.length > 128) throw new Error("algorithm_rejected");
  const key = await publicKeyFor(header.kid);
  const signature = Buffer.from(parts[2], "base64url");
  if (!verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), key, signature)) throw new Error("signature_invalid");

  const now = Math.floor(Date.now() / 1000);
  const tokenAudiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== issuer || !tokenAudiences.includes(audience) || !clientIds.has(claims.azp)) throw new Error("claims_rejected");
  if (typeof claims.exp !== "number" || claims.exp <= now || (typeof claims.nbf === "number" && claims.nbf > now + 5)) throw new Error("token_expired_or_not_yet_valid");
  if (typeof claims.iat !== "number" || claims.iat > now + 30 || claims.exp - claims.iat > 600) throw new Error("token_lifetime_rejected");
  if (typeof claims.sub !== "string" || typeof claims.preferred_username !== "string") throw new Error("subject_missing");
  const roles = claims.realm_access?.roles;
  if (!Array.isArray(roles) || roles.length > 64 || roles.some(role => typeof role !== "string")) throw new Error("roles_invalid");
  const zone = typeof claims.zone === "string" ? claims.zone : "";
  return { header, claims, roles, zone };
}

function resourceFor(pathname) {
  const match = /^\/service-([ab])\/items\/([0-9]{1,6})$/.exec(pathname);
  if (!match) return null;
  const service = `service-${match[1]}`;
  const id = match[2];
  const ref = `${service}:${id}`;
  return { service, id, ref, owner: localData.owners[ref] ?? "unknown", zone: localData.zones[service] ?? "unknown" };
}

async function askOpa(input) {
  const response = await fetch(opaUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ input }),
    signal: AbortSignal.timeout(1000),
  });
  if (!response.ok) throw new Error("opa_unavailable");
  const result = await response.json();
  if (typeof result.result !== "boolean") throw new Error("opa_response_invalid");
  return result.result;
}

async function emit(event) {
  try {
    const response = await fetch(vectorUrl, {
      method: "POST",
      headers: { authorization: `Bearer ${vectorToken}`, "content-type": "application/json" },
      body: JSON.stringify(event),
      signal: AbortSignal.timeout(1200),
    });
    if (!response.ok) throw new Error(`http_${response.status}`);
  } catch (error) {
    // Keep authorization fail-closed and report ingestion failures without exposing payloads.
    const status = /^http_\d{3}$/.test(error?.message ?? "") ? error.message : "unavailable";
    process.stderr.write(`telemetry_ingest_failed request_id=${event.request_id} status=${status}\n`);
  }
}

function safeJwtFailureReason(error) {
  const known = new Set([
    "bearer_required", "token_too_large", "token_invalid", "algorithm_rejected", "jwks_unavailable",
    "jwks_invalid", "unknown_kid", "signature_invalid", "claims_rejected", "token_expired_or_not_yet_valid",
    "token_lifetime_rejected", "subject_missing", "roles_invalid",
  ]);
  return known.has(error?.message) ? error.message : "jwt_validation_failed";
}

const server = createServer(async (request, response) => {
  const started = performance.now();
  const requestId = safeRequestId(request.headers["x-request-id"]);
  const method = (request.headers["x-lab-original-method"] ?? request.method ?? "").toUpperCase();
  const pathname = new URL(request.url ?? "/", "http://authz.local").pathname;
  const originalPath = pathname.startsWith("/authorize") ? pathname.slice("/authorize".length) : "";
  const resource = resourceFor(originalPath);
  const baseEvent = {
    event_id: randomUUID(),
    event_time: new Date().toISOString(),
    request_id: requestId,
    source: "gateway",
    event_type: "gateway_authz",
    workload_id: "topic09-envoy-gateway",
    authn_method: "keycloak-jwt",
    token_type: "bearer",
    proof_status: "not-present",
    profile,
    policy_id: "topic09-rbac-abac-rebac",
    policy_version: "v1",
    route_template: resource ? `/${resource.service}/items/{id}` : "unmatched",
  };

  let identity = null;
  let event = { ...baseEvent, decision: "deny", decision_reason: "authentication_failed", status_code: 401 };
  let status = 401;
  let policyEvalUs = null;
  try {
    if (!originalPath || !resource || !["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(method)) {
      status = 404;
      event = { ...baseEvent, event_type: "gateway_route_rejected", decision: "deny", decision_reason: "route_or_method_not_allowed", status_code: status };
      json(response, status, { error: "route_or_method_not_allowed", request_id: requestId });
    } else {
      try {
        identity = await verifyAccessToken(request.headers.authorization);
      } catch (error) {
        const reason = safeJwtFailureReason(error);
        const statusCode = ["jwks_unavailable", "jwks_invalid"].includes(reason) ? 503 : 401;
        event = {
          ...baseEvent,
          event_type: "gateway_token_rejected",
          alg: error?.message === "algorithm_rejected" ? "rejected" : undefined,
          decision_reason: reason,
          status_code: statusCode,
          signature_status: error?.message === "signature_invalid" ? "invalid" : "unknown",
        };
        throw Object.assign(new Error(statusCode === 503 ? "identity_provider_unavailable" : "invalid_token"), {
          statusCode,
          publicCode: statusCode === 503 ? "identity_provider_unavailable" : "invalid_token",
        });
      }

      const roles = identity.roles.filter(role => ["reader", "operator", "platform-admin"].includes(role));
      const action = ["GET", "HEAD"].includes(method) ? "read" : "write";
      const input = {
        subject: { username: identity.claims.preferred_username, roles, zone: identity.zone },
        action,
        resource: { service: resource.service, id: resource.id, ref: resource.ref, owner: resource.owner },
      };
      const policyStarted = performance.now();
      let allowed;
      try { allowed = await askOpa(input); } catch {
        event = {
          ...baseEvent,
          event_type: "policy_evaluation_failed",
          principal_hash: hash(identity.claims.sub),
          client_id: identity.claims.azp,
          alg: identity.header.alg,
          kid: identity.header.kid,
          decision: "deny",
          decision_reason: "policy_engine_unavailable",
          status_code: 503,
          signature_status: "valid",
        };
        throw Object.assign(new Error("policy_engine_unavailable"), { statusCode: 503 });
      }
      policyEvalUs = Math.round((performance.now() - policyStarted) * 1000);
      status = allowed ? 200 : 403;
      event = {
        ...baseEvent,
        principal_hash: hash(identity.claims.sub),
        client_id: identity.claims.azp,
        alg: identity.header.alg,
        kid: identity.header.kid,
        iss: identity.claims.iss,
        aud_hash: hash(JSON.stringify(identity.claims.aud)),
        scope_set: roles,
        decision: allowed ? "allow" : "deny",
        decision_reason: allowed ? "policy_allow" : "policy_deny",
        backend_object_authz: allowed ? (resource.owner === identity.claims.preferred_username ? "owner_match" : "role_or_relationship") : "denied",
        status_code: status,
        signature_status: "valid",
      };
      if (allowed) {
        json(response, status, { service: resource.service, item_id: resource.id, authorized: true, request_id: requestId }, {
          "x-crypto-principal-hash": event.principal_hash,
          "x-crypto-policy-id": event.policy_id,
        });
      } else {
        json(response, status, { error: "policy_denied", request_id: requestId });
      }
    }
  } catch (error) {
    if (!response.headersSent) {
      status = error?.statusCode ?? 401;
      event.status_code = status;
      const code = error?.publicCode ?? (status === 503 ? "policy_engine_unavailable" : "invalid_token");
      json(response, status, { error: code, request_id: requestId });
    }
  } finally {
    event.policy_eval_us = policyEvalUs;
    event.latency_ms = Number((performance.now() - started).toFixed(3));
    event.run_id = `live-${new Date().toISOString().slice(0, 10)}`;
    event.scenario_id = "live-request";
    await emit(event);
  }
});

server.listen(port, "0.0.0.0", () => process.stdout.write(`Topic 09 authz bridge listening on ${port}\n`));
