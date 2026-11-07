import { createHash } from "node:crypto";
import { Agent as HttpsAgent, request as httpsRequest } from "node:https";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const labDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const samples = Number(process.env.TOPIC09_BENCH_SAMPLES ?? 60);
if (!Number.isInteger(samples) || samples < 30 || samples > 5000) throw new Error("TOPIC09_BENCH_SAMPLES must be between 30 and 5000.");
const workloadIdentityProfile = process.env.TOPIC09_WORKLOAD_IDENTITY_PROFILE === "spire" ? "spire-svid-sds" : "static-client-certificate";
const researchProfile = workloadIdentityProfile === "spire-svid-sds" ? "P2-dynamic-workload-identity" : "P1-local-integration";
const gatewayMode = workloadIdentityProfile === "spire-svid-sds"
  ? "envoy-opa-abac-mtls-spire-svid"
  : "envoy-opa-abac-mtls-static-certificate";

const keycloakUrl = new URL(process.env.TOPIC09_KEYCLOAK_URL ?? "http://127.0.0.1:8081");
const gatewayUrl = new URL(process.env.TOPIC09_GATEWAY_URL ?? "http://127.0.0.1:10000");
const directUrl = new URL(process.env.TOPIC09_DIRECT_URL ?? "https://127.0.0.1:18443");
const openSearchUrl = new URL(process.env.TOPIC09_OPENSEARCH_URL ?? "http://127.0.0.1:9200");
const dockerNetwork = process.env.TOPIC09_DOCKER_NETWORK === "1";
const loopbackHosts = ["127.0.0.1", "localhost", "[::1]"];
const validEndpoint = (url, protocol, dockerHost, dockerPort) => url.protocol === protocol
  && !url.username && !url.password && !url.search && !url.hash && url.pathname === "/"
  && (loopbackHosts.includes(url.hostname) || (dockerNetwork && url.hostname === dockerHost && url.port === dockerPort));
if (!validEndpoint(keycloakUrl, "http:", "keycloak", "8080")
    || !validEndpoint(gatewayUrl, "http:", "envoy", "10000")
    || !validEndpoint(openSearchUrl, "http:", "opensearch", "9200")) {
  throw new Error("HTTP benchmark endpoints must be loopback or the explicitly enabled local Compose services.");
}
if (!validEndpoint(directUrl, "https:", "service-a", "8443")) {
  throw new Error("The mTLS baseline must use HTTPS on loopback or the explicitly enabled local service-a fixture.");
}

const certDir = resolve(labDir, ".lab-data/certs");
const [clientKey, clientCert, ca] = await Promise.all([
  readFile(resolve(certDir, "gateway-client-key.pem")),
  readFile(resolve(certDir, "gateway-client.pem")),
  readFile(resolve(certDir, "lab-ca.pem")),
]);
const agent = new HttpsAgent({ key: clientKey, cert: clientCert, ca, keepAlive: true, maxSockets: 1, rejectUnauthorized: true });

async function bearerToken() {
  const form = new URLSearchParams({
    grant_type: "password",
    client_id: "topic09-lab",
    username: "alice",
    password: "topic09-alice-local",
    scope: "openid topic09-api-audience",
  });
  const response = await fetch(`${keycloakUrl.origin}/realms/topic09/protocol/openid-connect/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form,
    signal: AbortSignal.timeout(5000),
  });
  const body = await response.json();
  if (!response.ok || typeof body.access_token !== "string") throw new Error(`Keycloak token request failed (${response.status}).`);
  return body.access_token;
}

function requestDirect() {
  return new Promise((resolveRequest, rejectRequest) => {
    const request = httpsRequest({
      hostname: directUrl.hostname.replace(/^\[|\]$/g, ""),
      port: directUrl.port,
      path: "/service-a/items/17",
      method: "GET",
      servername: "service-a",
      agent,
      timeout: 5000,
    }, response => {
      response.resume();
      response.on("end", () => response.statusCode === 200 ? resolveRequest() : rejectRequest(new Error(`Direct mTLS baseline returned ${response.statusCode}.`)));
    });
    request.on("timeout", () => request.destroy(new Error("Direct mTLS baseline timed out.")));
    request.on("error", rejectRequest);
    request.end();
  });
}

async function requestGateway(token) {
  const response = await fetch(`${gatewayUrl.origin}/service-a/items/17`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(5000),
  });
  await response.arrayBuffer();
  if (response.status !== 200) throw new Error(`Envoy + OPA + mTLS profile returned ${response.status}.`);
}

function percentile(values, fraction) {
  const ordered = [...values].sort((left, right) => left - right);
  const position = (ordered.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return lower === upper ? ordered[lower] : ordered[lower] + (ordered[upper] - ordered[lower]) * (position - lower);
}

async function measure(name, operation) {
  for (let index = 0; index < 10; index += 1) await operation();
  const usageBefore = process.resourceUsage();
  const durations = [];
  for (let index = 0; index < samples; index += 1) {
    const start = performance.now();
    await operation();
    durations.push(performance.now() - start);
  }
  const usageAfter = process.resourceUsage();
  const p50 = percentile(durations, 0.5);
  return {
    profile: researchProfile,
    workload_identity_profile: workloadIdentityProfile,
    mode: name,
    operation: "GET /service-a/items/17",
    algorithm: name === "direct-mtls-baseline"
      ? "Static fixture X.509 mTLS; no OAuth access token"
      : `Keycloak RS256 access token; ${workloadIdentityProfile} Envoy-to-workload mTLS`,
    sample_count: samples,
    warmup_requests: 10,
    p50_ms: Number(p50.toFixed(4)),
    p95_ms: Number(percentile(durations, 0.95).toFixed(4)),
    p99_ms: Number(percentile(durations, 0.99).toFixed(4)),
    mean_ms: Number((durations.reduce((sum, value) => sum + value, 0) / durations.length).toFixed(4)),
    ops_per_sec: p50 > 0 ? Number((1000 / p50).toFixed(2)) : null,
    cpu_user_ms: Number(((usageAfter.userCPUTime - usageBefore.userCPUTime) / 1000).toFixed(3)),
    cpu_system_ms: Number(((usageAfter.systemCPUTime - usageBefore.systemCPUTime) / 1000).toFixed(3)),
    hardware_cycles: null,
    hardware_instructions: null,
    samples_ms: durations.map(value => Number(value.toFixed(4))),
  };
}

const token = await bearerToken();
const startedAt = new Date().toISOString();
const direct = await measure("direct-mtls-baseline", requestDirect);
const guarded = await measure(gatewayMode, () => requestGateway(token));
const finishedAt = new Date().toISOString();
const runId = `bench-${createHash("sha256").update(`${startedAt}:${samples}`).digest("hex").slice(0, 16)}`;
const results = [direct, guarded].map(result => ({ ...result, run_id: runId, created_at: finishedAt }));
const artifact = {
  run_id: runId,
  profile: researchProfile,
  started_at: startedAt,
  finished_at: finishedAt,
  runtime: `node ${process.version}`,
  platform: process.platform,
  architecture: process.arch,
  workload_identity_profile: workloadIdentityProfile,
  measurement_note: "The direct mTLS baseline always uses the static fixture client certificate. The guarded gateway uses the selected static or SPIRE-issued Envoy client identity. Latency includes request/response and local Vector ingestion. This is an end-to-end profile comparison, not an isolated certificate-operation benchmark. Hardware cycles and instructions are null; collect them separately with perf stat on a permitted host.",
  comparison: {
    direct_mtls_p50_ms: direct.p50_ms,
    guarded_p50_ms: guarded.p50_ms,
    overhead_ratio_p50: direct.p50_ms > 0 ? Number((guarded.p50_ms / direct.p50_ms).toFixed(3)) : null,
  },
  results,
};

const indexUrl = `${openSearchUrl.origin}/crypto-lab-benchmarks-v1/_doc`;
for (const result of results) {
  const id = createHash("sha256").update(`${runId}:${result.mode}`).digest("hex").slice(0, 32);
  const response = await fetch(`${indexUrl}/${id}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...result, benchmark_id: id, runtime: artifact.runtime }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`Could not publish ${result.mode} benchmark to the local SIEM (${response.status}).`);
}

const outputDir = resolve(labDir, ".lab-data/results");
await mkdir(outputDir, { recursive: true });
const outputPath = resolve(outputDir, `${runId}.json`);
await writeFile(outputPath, `${JSON.stringify(artifact, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ ...artifact, evidence_file: outputPath }, null, 2)}\n`);
