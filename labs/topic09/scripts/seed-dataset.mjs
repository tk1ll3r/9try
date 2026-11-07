import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const labDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const vectorUrl = process.env.TOPIC09_VECTOR_URL ?? "http://127.0.0.1:9000/events";
const vectorToken = process.env.TOPIC09_VECTOR_TOKEN ?? "topic09-local-ingest-token";
const target = new URL(vectorUrl);
const loopbackTarget = target.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(target.hostname);
const dockerTarget = process.env.TOPIC09_DOCKER_NETWORK === "1" && target.protocol === "http:" && target.hostname === "vector" && target.port === "9000";
if (!loopbackTarget && !dockerTarget) {
  throw new Error("Refusing to seed a non-loopback SIEM endpoint.");
}

const runArg = process.argv.find(value => value.startsWith("--run-id="))?.slice("--run-id=".length);
const runId = runArg ?? `topic09-${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}`;
if (!/^[A-Za-z0-9._:-]{1,120}$/.test(runId)) throw new Error("Invalid --run-id.");
const runProfile = "P0-synthetic-v1";
const now = Date.now();
const events = [];
const digest = value => createHash("sha256").update(`topic09-synthetic:${value}`).digest("hex");

function add(event) {
  const ordinal = events.length;
  const eventId = digest(`${runId}:${ordinal}`).slice(0, 32);
  const eventTime = new Date(now - (events.length + 1) * 1200).toISOString();
  events.push({
    event_id: eventId,
    event_time: eventTime,
    ingested_at: new Date().toISOString(),
    run_id: runId,
    profile: runProfile,
    scenario_id: event.scenario_id ?? "benign-baseline",
    request_id: `req-${runId}-${String(ordinal + 1).padStart(4, "0")}`,
    source: event.source ?? "gateway",
    event_type: event.event_type ?? "gateway_authz",
    principal_hash: digest(event.principal ?? "alice").slice(0, 64),
    client_id: "topic09-lab",
    workload_id: event.workload_id ?? "topic09-envoy-gateway",
    authn_method: "keycloak-jwt",
    token_type: event.token_type ?? "bearer",
    alg: "RS256",
    kid: "synthetic-key-01",
    iss: "http://localhost:8081/realms/topic09",
    aud_hash: digest("topic09-api").slice(0, 64),
    scope_set: event.scope_set ?? ["reader"],
    proof_status: "not-present",
    policy_id: "topic09-rbac-abac-rebac",
    policy_version: "v1",
    decision: "allow",
    decision_reason: "policy_allow",
    route_template: "/service-a/items/{id}",
    backend_object_authz: "owner_match",
    status_code: 200,
    policy_eval_us: 180 + (ordinal % 31),
    kms_calls: 0,
    latency_ms: Number((4.2 + (ordinal % 17) * 0.37).toFixed(3)),
    event_integrity: "ok",
    signature_status: "valid",
    token_binding: "none",
    attack_label: "benign",
    attack_id: null,
    ...event,
    event_id: eventId,
    event_time: eventTime,
    ingested_at: new Date().toISOString(),
    request_id: `req-${runId}-${String(ordinal + 1).padStart(4, "0")}`,
    run_id: runId,
    profile: runProfile,
  });
}

// Background load keeps the corpus useful for rates and percentiles. Its shape is seeded and stable.
for (let index = 0; index < 100; index += 1) {
  const username = index % 3 === 0 ? "bob" : "alice";
  add({
    principal: username,
    scenario_id: "benign-baseline",
    source: index % 5 === 0 ? "service-a" : "gateway",
    event_type: index % 5 === 0 ? "workload_request" : "gateway_authz",
    token_type: index % 2 === 0 ? "bearer" : "dpop",
    scope_set: username === "bob" ? ["operator"] : ["reader"],
    decision: index % 13 === 0 ? "deny" : "allow",
    status_code: index % 13 === 0 ? 403 : 200,
    decision_reason: index % 13 === 0 ? "policy_deny" : "policy_allow",
    latency_ms: Number((3.6 + ((index * 19) % 71) / 10).toFixed(3)),
    object_ref_hash: digest(`service-a:${17 + (index % 3)}`).slice(0, 64),
  });
}

const attackCases = [
  { scenario_id: "scenario-01-proof-replay", attack_id: "LAB-ATT-01", attack_label: "proof-jti-replay", event_type: "dpop_replay", token_type: "dpop", proof_status: "replayed", decision: "deny", status_code: 401, decision_reason: "proof_replay" },
  { scenario_id: "scenario-02-token-binding", attack_id: "LAB-ATT-02", attack_label: "token-binding-mismatch", event_type: "token_binding_rejected", token_binding: "mismatch", decision: "deny", status_code: 401, decision_reason: "certificate_or_key_binding_mismatch" },
  { scenario_id: "scenario-03-signature-policy", attack_id: "LAB-ATT-03", attack_label: "invalid-signature-or-algorithm", event_type: "token_signature_rejected", alg: "none", kid: "unknown", signature_status: "invalid", decision: "deny", status_code: 401, decision_reason: "signature_policy_rejected" },
  { scenario_id: "scenario-04-role-escalation", attack_id: "LAB-ATT-04", attack_label: "unapproved-role-change", event_type: "admin_role_changed", credential_change: "role_escalation", decision: "deny", status_code: 403, decision_reason: "change_not_approved" },
  { scenario_id: "scenario-05-object-enumeration", attack_id: "LAB-ATT-05", attack_label: "object-enumeration", event_type: "object_authorization", decision: "deny", status_code: 403, decision_reason: "owner_mismatch", principal: "mallory", backend_object_authz: "denied" },
  { scenario_id: "scenario-06-workload-identity", attack_id: "LAB-ATT-06", attack_label: "untrusted-workload-certificate", event_type: "mtls_peer_rejected", source: "service-a", workload_id: "service-a", workload_identity: "unknown", proof_status: "peer_invalid", decision: "deny", status_code: 403, decision_reason: "peer_identity_rejected", tls_peer_fingerprint: null },
  { scenario_id: "scenario-07-kms-policy", attack_id: "LAB-ATT-07", attack_label: "kms-policy-denied", event_type: "kms_policy_denied", kms_calls: 1, decision: "deny", status_code: 403, decision_reason: "transit_policy_denied" },
  { scenario_id: "scenario-08-cloud-role", attack_id: "LAB-ATT-08", attack_label: "unexpected-cloud-role", event_type: "cloud_credential_changed", credential_change: "cloud_role_assumption", decision: "deny", status_code: 403, decision_reason: "role_outside_allowlist" },
  { scenario_id: "scenario-09-integrity-gap", attack_id: "LAB-ATT-09", attack_label: "telemetry-integrity-gap", event_type: "log_chain_gap", event_integrity: "broken", decision: "deny", status_code: 409, decision_reason: "sequence_gap" },
];

for (const attack of attackCases) add(attack);
for (let index = 0; index < 4; index += 1) {
  add({
    scenario_id: "scenario-05-object-enumeration",
    attack_id: "LAB-ATT-05",
    attack_label: "object-enumeration",
    event_type: "object_authorization",
    decision: "deny",
    status_code: 403,
    decision_reason: "owner_mismatch",
    principal: "mallory",
    backend_object_authz: "denied",
    object_ref_hash: digest(`service-a:${90 + index}`).slice(0, 64),
  });
}
for (let index = 0; index < 7; index += 1) {
  add({
    scenario_id: "scenario-10-signature-burst",
    attack_id: "LAB-ATT-10",
    attack_label: "signature-failure-burst",
    event_type: "token_signature_rejected",
    signature_status: "invalid",
    decision: "deny",
    status_code: 401,
    decision_reason: "signature_invalid",
    principal: "unknown",
  });
}

for (let offset = 0; offset < events.length; offset += 10) {
  const batch = events.slice(offset, offset + 10);
  const responses = await Promise.all(batch.map(event => fetch(target, {
    method: "POST",
    headers: { authorization: `Bearer ${vectorToken}`, "content-type": "application/json" },
    body: JSON.stringify(event),
    signal: AbortSignal.timeout(5000),
  })));
  for (const [index, response] of responses.entries()) {
    if (!response.ok) throw new Error(`Vector rejected event ${batch[index].event_id}: HTTP ${response.status}`);
  }
}

const latestRun = { run_id: runId, profile: runProfile, events: events.length, generated_at: new Date().toISOString() };
const pointerPath = resolve(labDir, ".lab-data/latest-run.json");
await mkdir(dirname(pointerPath), { recursive: true });
await writeFile(pointerPath, `${JSON.stringify(latestRun, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(latestRun, null, 2)}\n`);
