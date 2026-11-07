import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:https";
import { join } from "node:path";

const service = process.env.SERVICE_NAME ?? "service-unknown";
const port = Number(process.env.PORT ?? 8443);
const certDir = process.env.CERT_DIR ?? "/certs";
const vectorUrl = process.env.VECTOR_URL;
const vectorToken = process.env.VECTOR_TOKEN;
const profile = process.env.RUN_PROFILE ?? "P1-local-integration";
const expectedIdentity = "URI:spiffe://topic09.local/ns/research/sa/envoy-gateway";
const [key, cert, ca] = await Promise.all([
  readFile(join(certDir, "service-key.pem")),
  readFile(join(certDir, "service.pem")),
  readFile(join(certDir, "lab-ca.pem")),
]);

function hash(value) { return createHash("sha256").update(value).digest("hex"); }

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

const server = createServer({ key, cert, ca, requestCert: true, rejectUnauthorized: true }, async (request, response) => {
  const started = performance.now();
  const peer = request.socket.getPeerCertificate();
  const peerIdentity = peer.subjectaltname ?? "";
  const requestId = typeof request.headers["x-request-id"] === "string" && request.headers["x-request-id"].length <= 128
    ? request.headers["x-request-id"] : randomUUID();
  const pathMatch = /^\/(?:service-[ab])\/items\/([0-9]{1,6})$/.exec(new URL(request.url ?? "/", "https://workload.local").pathname);
  const authorizedPeer = request.socket.authorized && peerIdentity.split(", ").includes(expectedIdentity);
  const status = authorizedPeer && pathMatch ? 200 : 403;
  const event = {
    event_id: randomUUID(),
    event_time: new Date().toISOString(),
    request_id: requestId,
    source: service,
    event_type: authorizedPeer ? "workload_request" : "mtls_peer_rejected",
    workload_id: service,
    workload_identity: authorizedPeer ? expectedIdentity.slice(4) : "unknown",
    tls_peer_fingerprint: peer?.raw ? hash(peer.raw) : null,
    token_type: "bearer",
    proof_status: "gateway_policy_checked",
    decision: status === 200 ? "allow" : "deny",
    decision_reason: status === 200 ? "mtls_peer_verified" : "mtls_peer_invalid",
    route_template: pathMatch ? `/${service}/items/{id}` : "unmatched",
    status_code: status,
    principal_hash: request.headers["x-crypto-principal-hash"] ?? null,
    policy_id: request.headers["x-crypto-policy-id"] ?? null,
    profile,
    run_id: `live-${new Date().toISOString().slice(0, 10)}`,
    scenario_id: "gateway-to-workload-mtls",
    latency_ms: Number((performance.now() - started).toFixed(3)),
  };
  await emit(event);

  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(status === 200
    ? { service, item_id: pathMatch[1], principal_hash: event.principal_hash, workload_identity: event.workload_identity, mtls: "verified", request_id: requestId }
    : { error: "workload_identity_rejected", request_id: requestId }));
});

server.listen(port, "0.0.0.0", () => process.stdout.write(`${service} mTLS fixture listening on ${port}\n`));
