import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { join } from "node:path";
import { checkBackendObjectAuthz } from "./backendAuthz.mjs";

const service = process.env.SERVICE_NAME ?? "service-unknown";
const port = Number(process.env.PORT ?? 8443);
const certDir = process.env.CERT_DIR ?? "/certs";
const vectorUrl = process.env.VECTOR_URL;
const vectorToken = process.env.VECTOR_TOKEN;
const profile = process.env.RUN_PROFILE ?? "P1-local-integration";
const sidecarMode = process.env.SIDECAR_XFCC_MODE === "true";
const vaultAddr = process.env.VAULT_ADDR || "";
const vaultToken = process.env.VAULT_TOKEN || "";
const vaultKey = process.env.VAULT_TRANSIT_KEY ?? "topic09-demo";
const vaultRequired = process.env.VAULT_REQUIRED === "true";

const allowedPeers = new Set(
  (process.env.ALLOWED_PEER_SPIFFE_IDS ?? "spiffe://topic09.local/ns/research/sa/envoy-gateway,spiffe://zone-a.topic09.local/ns/research/sa/envoy-gateway")
    .split(",")
    .map(s => s.trim())
    .filter(Boolean),
);

let localData = { owners: {}, zones: {}, relationships: {} };
try {
  localData = JSON.parse(await readFile(process.env.DATA_FILE ?? "/app/data.json", "utf8"));
} catch { /* fallback if not mounted */ }

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

function parseXfccPeer(headerValue) {
  if (typeof headerValue !== "string" || !headerValue.trim()) return { uri: null, hashHex: null };
  const first = headerValue.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)[0] ?? "";
  let uri = null;
  let hashHex = null;
  for (const part of first.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim().toLowerCase();
    let v = part.slice(eq + 1).trim();
    if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
    if (k === "uri") uri = v;
    if (k === "hash" && /^[0-9a-f]{64}$/i.test(v)) hashHex = v.toLowerCase();
  }
  return { uri, hashHex };
}

async function vaultTransitRoundtrip(plaintext, requestId) {
  if (!vaultAddr || !vaultToken) return { kmsCalls: 0, ok: true, ciphertextPrefix: null };
  const headers = { "x-vault-token": vaultToken, "content-type": "application/json", "x-request-id": requestId };
  const b64 = Buffer.from(plaintext, "utf8").toString("base64");
  const encRes = await fetch(`${vaultAddr}/v1/transit/encrypt/${encodeURIComponent(vaultKey)}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ plaintext: b64 }),
    signal: AbortSignal.timeout(1500),
  });
  if (!encRes.ok) throw new Error(`vault_encrypt_http_${encRes.status}`);
  const encBody = await encRes.json();
  const ciphertext = encBody?.data?.ciphertext;
  if (typeof ciphertext !== "string") throw new Error("vault_encrypt_invalid");

  const decRes = await fetch(`${vaultAddr}/v1/transit/decrypt/${encodeURIComponent(vaultKey)}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ ciphertext }),
    signal: AbortSignal.timeout(1500),
  });
  if (!decRes.ok) throw new Error(`vault_decrypt_http_${decRes.status}`);
  const decBody = await decRes.json();
  if (decBody?.data?.plaintext !== b64) throw new Error("vault_decrypt_mismatch");

  return { kmsCalls: 2, ok: true, ciphertextPrefix: ciphertext.slice(0, 20) };
}

async function emit(event) {
  try {
    await fetch(vectorUrl, {
      method: "POST",
      headers: { authorization: `Bearer ${vectorToken}`, "content-type": "application/json" },
      body: JSON.stringify(event),
      signal: AbortSignal.timeout(1200),
    });
  } catch {
    process.stderr.write(`telemetry_ingest_failed request_id=${event.request_id}\n`);
  }
}

async function handleRequest(request, response) {
  const started = performance.now();
  const requestId = typeof request.headers["x-request-id"] === "string" && request.headers["x-request-id"].length <= 128
    ? request.headers["x-request-id"]
    : randomUUID();
  const method = (request.method ?? "GET").toUpperCase();
  const url = new URL(request.url ?? "/", "https://workload.local");

  if (method === "GET" && url.pathname === "/health") {
    response.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    response.end(JSON.stringify({ ok: true, service, sidecar_mode: sidecarMode, vault_enabled: Boolean(vaultAddr && vaultToken) }));
    return;
  }

  // 1. Peer workload identity verification (either Envoy XFCC in sidecar federation mode or direct mTLS)
  let peerUri = null;
  let peerFingerprint = null;
  let authorizedPeer = false;

  if (sidecarMode) {
    const xfcc = parseXfccPeer(request.headers["x-forwarded-client-cert"]);
    peerUri = xfcc.uri;
    peerFingerprint = xfcc.hashHex;
    authorizedPeer = Boolean(peerUri && allowedPeers.has(peerUri));
  } else {
    const peer = request.socket.getPeerCertificate();
    const sans = (peer?.subjectaltname ?? "").split(", ");
    const uriSan = sans.find(s => s.startsWith("URI:"));
    peerUri = uriSan ? uriSan.slice(4) : null;
    peerFingerprint = peer?.raw ? hash(peer.raw) : null;
    authorizedPeer = Boolean(request.socket.authorized && peerUri && allowedPeers.has(peerUri));
  }

  const pathMatch = /^\/(?:service-[ab])\/items\/([0-9]{1,6})$/.exec(url.pathname);
  const itemId = pathMatch?.[1] ?? null;

  let status = 200;
  let decision = "allow";
  let decisionReason = "mtls_peer_verified";
  let eventType = "workload_request";
  let backendAuthzCode = "mtls_only";
  let kmsCalls = 0;
  let body;

  if (!authorizedPeer || !itemId) {
    status = 403;
    decision = "deny";
    decisionReason = !authorizedPeer ? "mtls_peer_invalid" : "unknown_route";
    eventType = "mtls_peer_rejected";
    backendAuthzCode = "peer_rejected";
    body = { error: "workload_identity_rejected", request_id: requestId };
  } else {
    // 2. Independent backend object/function/attribute authz (BOLA / BFLA / ABAC)
    const principal = typeof request.headers["x-crypto-principal"] === "string" ? request.headers["x-crypto-principal"] : "";
    const rolesHeader = typeof request.headers["x-crypto-roles"] === "string" ? request.headers["x-crypto-roles"] : "";
    const zoneHeader = typeof request.headers["x-crypto-zone"] === "string" ? request.headers["x-crypto-zone"] : "";

    if (principal || rolesHeader) {
      const roles = rolesHeader.split(",").map(r => r.trim()).filter(Boolean);
      const check = checkBackendObjectAuthz({ service, itemId, method, principal, roles, zone: zoneHeader, data: localData });
      backendAuthzCode = check.code;
      if (!check.allow) {
        status = 403;
        decision = "deny";
        decisionReason = check.reason;
        body = { error: "object_access_denied", reason: check.reason, backend_object_authz: check.code, request_id: requestId };
      }
    }

    // 3. Vault Transit cryptographic envelope in-path (on service-b)
    if (status === 200 && vaultAddr && vaultToken) {
      try {
        const kms = await vaultTransitRoundtrip(`${service}:${itemId}:${requestId}`, requestId);
        kmsCalls = kms.kmsCalls;
      } catch (err) {
        if (vaultRequired) {
          status = 503;
          decision = "deny";
          decisionReason = "vault_transit_unavailable";
          body = { error: "kms_unavailable", detail: err?.message ?? "vault_error", request_id: requestId };
        }
      }
    }

    if (status === 200) {
      body = {
        service,
        item_id: itemId,
        principal_hash: request.headers["x-crypto-principal-hash"] ?? null,
        workload_identity: peerUri,
        backend_object_authz: backendAuthzCode,
        kms_calls: kmsCalls,
        mtls: sidecarMode ? "xfcc-federated" : "verified",
        request_id: requestId,
      };
    }
  }

  const event = {
    event_id: randomUUID(),
    event_time: new Date().toISOString(),
    request_id: requestId,
    source: service,
    event_type: eventType,
    workload_id: service,
    workload_identity: authorizedPeer ? peerUri : "unknown",
    tls_peer_fingerprint: peerFingerprint,
    token_type: "mtls",
    proof_status: authorizedPeer ? "gateway_policy_checked" : "mtls_failed",
    decision,
    decision_reason: decisionReason,
    backend_object_authz: backendAuthzCode,
    kms_calls: kmsCalls,
    method,
    route_template: itemId ? `/${service}/items/{id}` : "unmatched",
    status_code: status,
    principal_hash: request.headers["x-crypto-principal-hash"] ?? null,
    policy_id: request.headers["x-crypto-policy-id"] ?? null,
    policy_version: request.headers["x-crypto-policy-version"] ?? null,
    profile,
    latency_ms: Number((performance.now() - started).toFixed(3)),
  };
  await emit(event);

  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

if (sidecarMode) {
  createHttpServer(handleRequest).listen(port, "0.0.0.0", () => {
    process.stdout.write(`${service} XFCC sidecar fixture listening on ${port}\n`);
  });
} else {
  const [key, cert, ca] = await Promise.all([
    readFile(join(certDir, "service-key.pem")),
    readFile(join(certDir, "service.pem")),
    readFile(join(certDir, "lab-ca.pem")),
  ]);
  createHttpsServer({ key, cert, ca, requestCert: true, rejectUnauthorized: true }, handleRequest).listen(port, "0.0.0.0", () => {
    process.stdout.write(`${service} mTLS fixture listening on ${port}\n`);
  });
}
