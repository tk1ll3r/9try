import { createHash, createPublicKey, randomUUID, verify } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { parseXfcc, sha256Base64url, verifyCertBinding, verifyDpopProof } from "./dpop.mjs";
import { SoarController } from "./soar.mjs";

const port = Number(process.env.PORT ?? 8080);
const issuer = process.env.KEYCLOAK_ISSUER;
const jwksUrl = process.env.KEYCLOAK_JWKS_URL;
const audience = process.env.TOKEN_AUDIENCE ?? "topic09-api";
const clientIds = new Set(
  (process.env.TOKEN_CLIENT_IDS ?? process.env.TOKEN_CLIENT_ID ?? "topic09-lab,topic09-pkce,topic09-dpop,topic09-m2m")
    .split(",")
    .map(value => value.trim())
    .filter(Boolean),
);
const opaUrl = process.env.OPA_URL ?? "http://opa:8181/v1/data/topic09/authz/decision";
const vectorUrl = process.env.VECTOR_URL;
const vectorToken = process.env.VECTOR_TOKEN;
const profile = process.env.RUN_PROFILE ?? "P1-local-integration";
const hashSalt = "topic09-only-local-pseudonym-salt";
const localData = JSON.parse(await readFile("/app/data.json", "utf8"));
const allowedAlgs = new Set((process.env.TOKEN_ALLOWED_ALGS ?? "ES256,RS256").split(",").map(s => s.trim()).filter(Boolean));
const allowedTyps = new Set(["JWT", "at+jwt", "application/at+jwt"]);

const dpopJtiCache = new Map();
let jwksCache = { expiresAt: 0, keys: new Map() };

// Spec §D SOAR containment controller (checked BEFORE OPA).
const soarEnabled = Boolean(process.env.SOAR_ACTION_KEY_THUMBPRINT);
const soarController = soarEnabled
  ? new SoarController({
      bridgeKeyid: process.env.SOAR_BRIDGE_KEYID ?? "lab-authz-1",
      pinnedThumbprint: process.env.SOAR_ACTION_KEY_THUMBPRINT,
      expectedIssuer: process.env.SOAR_EXPECTED_ISSUER || null,
      publicJwk: process.env.SOAR_ACTION_PUBLIC_JWK ? JSON.parse(process.env.SOAR_ACTION_PUBLIC_JWK) : null,
    })
  : null;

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
      keys: new Map(
        body.keys
          .filter(key => key.kid && (key.kty === "EC" || key.kty === "RSA") && (!key.use || key.use === "sig"))
          .map(key => [key.kid, key]),
      ),
    };
  }
  const jwk = jwksCache.keys.get(kid);
  if (!jwk) throw new Error("unknown_kid");
  return { jwk, keyObj: createPublicKey({ key: jwk, format: "jwk" }) };
}

function parseAuthHeader(headerValue) {
  if (typeof headerValue !== "string") throw new Error("token_required");
  if (headerValue.startsWith("DPoP ")) return { scheme: "DPoP", token: headerValue.slice(5).trim() };
  if (headerValue.startsWith("Bearer ")) return { scheme: "Bearer", token: headerValue.slice(7).trim() };
  throw new Error("bearer_required");
}

async function verifyAccessToken(headerValue) {
  const { scheme, token } = parseAuthHeader(headerValue);
  if (token.length > 16_384) throw new Error("token_too_large");
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some(part => !part)) throw new Error("token_invalid");
  const header = decodePart(parts[0]);
  const claims = decodePart(parts[1]);

  if (!allowedAlgs.has(header.alg) || typeof header.kid !== "string" || header.kid.length > 128) {
    throw new Error("algorithm_rejected");
  }
  if (header.typ && !allowedTyps.has(header.typ)) {
    throw new Error("typ_rejected");
  }

  const { jwk, keyObj } = await publicKeyFor(header.kid);
  const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`);
  const signature = Buffer.from(parts[2], "base64url");
  let sigOk = false;
  if (header.alg === "ES256" && jwk.kty === "EC" && jwk.crv === "P-256") {
    sigOk = verify("sha256", signingInput, { key: keyObj, dsaEncoding: "ieee-p1363" }, signature);
  } else if (header.alg === "RS256" && jwk.kty === "RSA") {
    sigOk = verify("RSA-SHA256", signingInput, keyObj, signature);
  } else {
    throw new Error("algorithm_key_mismatch");
  }
  if (!sigOk) throw new Error("signature_invalid");

  const now = Math.floor(Date.now() / 1000);
  const tokenAudiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== issuer || !tokenAudiences.includes(audience) || !clientIds.has(claims.azp)) {
    throw new Error("claims_rejected");
  }
  if (typeof claims.exp !== "number" || claims.exp <= now || (typeof claims.nbf === "number" && claims.nbf > now + 5)) {
    throw new Error("token_expired_or_not_yet_valid");
  }
  if (typeof claims.iat !== "number" || claims.iat > now + 30 || claims.exp - claims.iat > 600) {
    throw new Error("token_lifetime_rejected");
  }
  if (typeof claims.sub !== "string") throw new Error("subject_missing");
  const username = typeof claims.preferred_username === "string"
    ? claims.preferred_username
    : (typeof claims.client_id === "string" ? `svc:${claims.client_id}` : null);
  if (!username) throw new Error("subject_missing");

  const roles = claims.realm_access?.roles ?? [];
  if (!Array.isArray(roles) || roles.length > 64 || roles.some(role => typeof role !== "string")) {
    throw new Error("roles_invalid");
  }
  const zone = typeof claims.zone === "string" ? claims.zone : "";
  return { scheme, token, header, claims, username, roles, zone };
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
  const body = await response.json();
  if (typeof body.result === "boolean") {
    return { allow: body.result, reason: body.result ? "policy_allow" : "policy_deny", policy_version: "v1" };
  }
  if (body.result && typeof body.result === "object" && typeof body.result.allow === "boolean") {
    return {
      allow: body.result.allow,
      reason: String(body.result.reason ?? (body.result.allow ? "policy_allow" : "policy_deny")),
      policy_version: String(body.result.policy_version ?? "v1"),
    };
  }
  throw new Error("opa_response_invalid");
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
    const status = /^http_\d{3}$/.test(error?.message ?? "") ? error.message : "unavailable";
    process.stderr.write(`telemetry_ingest_failed request_id=${event.request_id} status=${status}\n`);
  }
}

function safeJwtFailureReason(error) {
  const known = new Set([
    "token_required", "bearer_required", "token_too_large", "token_invalid", "algorithm_rejected",
    "algorithm_key_mismatch", "typ_rejected", "jwks_unavailable", "jwks_invalid", "unknown_kid",
    "signature_invalid", "claims_rejected", "token_expired_or_not_yet_valid", "token_lifetime_rejected",
    "subject_missing", "roles_invalid",
  ]);
  return known.has(error?.message) ? error.message : "jwt_validation_failed";
}

function acceptedHtusFor(request, originalPath) {
  const proto = request.headers["x-forwarded-proto"] === "https" ? "https" : "http";
  const host = request.headers["x-forwarded-host"] ?? request.headers.host ?? "127.0.0.1:10443";
  return [
    `${proto}://${host}${originalPath}`,
    `https://127.0.0.1:10443${originalPath}`,
    `https://localhost:10443${originalPath}`,
    `http://127.0.0.1:10000${originalPath}`,
    `http://localhost:10000${originalPath}`,
  ];
}

const server = createServer(async (request, response) => {
  const started = performance.now();
  const requestId = safeRequestId(request.headers["x-request-id"]);
  const pathname = new URL(request.url ?? "/", "http://authz.local").pathname;

  // Health & internal SOAR apply endpoint (control network only)
  if (request.method === "GET" && pathname === "/health") {
    return json(response, 200, { ok: true, soar_enabled: Boolean(soarController), soar_last_seq: soarController?.lastSeq ?? 0 });
  }
  if (request.method === "POST" && pathname === "/soar/apply" && soarController) {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    try {
      const { jws, public_jwk: pubJwk } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const result = await soarController.applyAction(jws, pubJwk ? { publicJwk: pubJwk } : {});
      await emit({
        event_id: randomUUID(),
        event_time: new Date().toISOString(),
        request_id: requestId,
        source: "gateway",
        event_type: result.ok ? "soar_action_applied" : "soar_action_rejected",
        decision: result.ok ? "allow" : "deny",
        decision_reason: result.ok ? `soar_${result.act.type}` : result.reason,
        profile,
      });
      return json(response, result.ok ? 200 : 400, result);
    } catch {
      return json(response, 400, { ok: false, reason: "invalid_json" });
    }
  }

  const method = (request.headers["x-lab-original-method"] ?? request.method ?? "").toUpperCase();
  const originalPath = pathname.startsWith("/authorize") ? pathname.slice("/authorize".length) : "";
  const resource = resourceFor(originalPath);
  const xfccHeader = request.headers["x-forwarded-client-cert"] ?? "";
  const xfcc = parseXfcc(xfccHeader);
  const tlsProto = request.headers["x-forwarded-proto"] === "https" ? "TLSv1.3" : null;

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
    token_binding: "none",
    tls_version: tlsProto,
    tls_peer_fingerprint: xfcc?.hashHex ?? null,
    profile,
    policy_id: "topic09-rbac-abac-rebac",
    policy_version: "v1",
    method,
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

      const principalHash = hash(identity.claims.sub);
      let tokenType = identity.scheme === "DPoP" ? "dpop" : "bearer";
      let proofStatus = "not-present";
      let proofJtiHash = null;
      let tokenBinding = "none";

      // 1. DPoP binding verification (RFC 9449) whenever scheme is DPoP or token carries cnf.jkt
      const expectedJkt = identity.claims.cnf?.jkt ?? null;
      if (identity.scheme === "DPoP" || expectedJkt) {
        if (identity.scheme !== "DPoP") {
          event = { ...baseEvent, event_type: "gateway_token_rejected", principal_hash: principalHash, client_id: identity.claims.azp, token_type: "dpop", proof_status: "missing_scheme", decision_reason: "dpop_scheme_required", status_code: 401 };
          throw Object.assign(new Error("dpop_scheme_required"), { statusCode: 401, publicCode: "invalid_dpop_proof" });
        }
        const dpopCheck = verifyDpopProof({
          headerValue: request.headers.dpop,
          method,
          acceptedHtus: acceptedHtusFor(request, originalPath),
          accessToken: identity.token,
          expectedJkt,
          jtiCache: dpopJtiCache,
        });
        if (!dpopCheck.ok) {
          event = { ...baseEvent, event_type: "gateway_token_rejected", principal_hash: principalHash, client_id: identity.claims.azp, alg: identity.header.alg, kid: identity.header.kid, token_type: "dpop", proof_status: dpopCheck.reason, decision_reason: dpopCheck.reason, status_code: 401, signature_status: "valid" };
          throw Object.assign(new Error(dpopCheck.reason), { statusCode: 401, publicCode: "invalid_dpop_proof" });
        }
        tokenType = "dpop";
        proofStatus = "valid";
        proofJtiHash = dpopCheck.jtiHash;
        tokenBinding = "dpop-jkt";
      }

      // 2. Certificate-bound access token check (RFC 8705 cnf.x5t#S256 vs Envoy XFCC Hash)
      const certCheck = verifyCertBinding(identity.claims, xfccHeader);
      if (!certCheck.ok) {
        event = { ...baseEvent, event_type: "gateway_token_rejected", principal_hash: principalHash, client_id: identity.claims.azp, alg: identity.header.alg, kid: identity.header.kid, token_type: tokenType, proof_status: certCheck.reason, token_binding: "mtls-x5t-s256", decision_reason: certCheck.reason, status_code: 401, signature_status: "valid" };
        throw Object.assign(new Error(certCheck.reason), { statusCode: 401, publicCode: "mtls_cert_binding_failed" });
      }
      if (certCheck.bound) {
        tokenBinding = tokenBinding === "dpop-jkt" ? "dpop+mtls" : "mtls-x5t-s256";
        if (proofStatus === "not-present") proofStatus = "mtls_bound_valid";
      }

      // 3. SOAR containment enforcement BEFORE consulting OPA (Spec §D)
      if (soarController) {
        const soarCheck = soarController.checkRequest({
          principalHash,
          clientId: identity.claims.azp,
          sessionId: identity.claims.sid ?? null,
          hasStepup: identity.claims.acr === "aal2-passkey",
        });
        if (soarCheck.blocked) {
          status = 403;
          event = {
            ...baseEvent,
            event_type: "soar_action_enforced",
            principal_hash: principalHash,
            client_id: identity.claims.azp,
            alg: identity.header.alg,
            kid: identity.header.kid,
            token_type: tokenType,
            proof_status: proofStatus,
            proof_jti_hash: proofJtiHash,
            token_binding: tokenBinding,
            decision: "deny",
            decision_reason: soarCheck.reason,
            status_code: 403,
            signature_status: "valid",
          };
          json(response, 403, { error: soarCheck.reason, request_id: requestId });
          return;
        }
      }

      // 4. Policy evaluation via OPA
      const roles = identity.roles.filter(role => ["reader", "operator", "platform-admin"].includes(role));
      const action = ["GET", "HEAD"].includes(method) ? "read" : "write";
      const input = {
        subject: { username: identity.username, roles, zone: identity.zone },
        action,
        resource: { service: resource.service, id: resource.id, ref: resource.ref, owner: resource.owner },
      };

      const policyStarted = performance.now();
      let opaDecision;
      try {
        opaDecision = await askOpa(input);
      } catch {
        event = {
          ...baseEvent,
          event_type: "policy_evaluation_failed",
          principal_hash: principalHash,
          client_id: identity.claims.azp,
          alg: identity.header.alg,
          kid: identity.header.kid,
          token_type: tokenType,
          proof_status: proofStatus,
          proof_jti_hash: proofJtiHash,
          token_binding: tokenBinding,
          decision: "deny",
          decision_reason: "policy_engine_unavailable",
          status_code: 503,
          signature_status: "valid",
        };
        throw Object.assign(new Error("policy_engine_unavailable"), { statusCode: 503 });
      }
      policyEvalUs = Math.round((performance.now() - policyStarted) * 1000);

      const allowed = opaDecision.allow;
      status = allowed ? 200 : 403;
      event = {
        ...baseEvent,
        principal_hash: principalHash,
        client_id: identity.claims.azp,
        alg: identity.header.alg,
        kid: identity.header.kid,
        iss: identity.claims.iss,
        aud_hash: hash(JSON.stringify(identity.claims.aud)),
        scope_set: roles,
        token_type: tokenType,
        proof_status: proofStatus,
        proof_jti_hash: proofJtiHash,
        token_binding: tokenBinding,
        policy_version: opaDecision.policy_version,
        decision: allowed ? "allow" : "deny",
        decision_reason: opaDecision.reason,
        object_ref_hash: sha256Base64url(resource.ref),
        status_code: status,
        signature_status: "valid",
      };
      if (allowed) {
        json(response, status, { service: resource.service, item_id: resource.id, authorized: true, policy_version: opaDecision.policy_version, request_id: requestId }, {
          "x-crypto-principal": identity.username,
          "x-crypto-principal-hash": principalHash,
          "x-crypto-roles": roles.join(","),
          "x-crypto-zone": identity.zone,
          "x-crypto-policy-id": event.policy_id,
          "x-crypto-policy-version": opaDecision.policy_version,
        });
      } else {
        json(response, status, { error: "policy_denied", reason: opaDecision.reason, request_id: requestId });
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
    await emit(event);
  }
});

server.listen(port, "0.0.0.0", () => process.stdout.write(`Topic 09 authz bridge listening on ${port}\n`));
