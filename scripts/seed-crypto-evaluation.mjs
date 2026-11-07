// Seeds representative local evaluation data for the CryptoTrust dashboard:
// the public half of the Worker signing key, a signed audit batch, a few
// detections with evidence, and an evidence index entry.
//
// This script is local-only and uses the local service role. It never touches a
// remote project.
import { createHash, randomUUID } from "node:crypto";
import { execSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { SignJWT, importJWK } from "jose";

const supabaseUrl = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!serviceKey) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required.");
if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(supabaseUrl).hostname)) {
  throw new Error("Refusing to seed a remote Supabase project. This script is local only.");
}

const vars = Object.fromEntries(
  (await readFile(".dev.vars", "utf8"))
    .split(/\r?\n/)
    .filter(line => line && !line.startsWith("#") && line.includes("="))
    .map(line => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
);
function unquote(value = "") {
  if ((value.startsWith("'") && value.endsWith("'")) || (value.startsWith("\"") && value.endsWith("\""))) return value.slice(1, -1);
  return value;
}
const privateJwk = JSON.parse(unquote(vars.CRYPTO_ADMIN_PRIVATE_JWK ?? ""));
const kid = unquote(vars.CRYPTO_ADMIN_KID) || privateJwk.kid || "crypto-admin-local";
const publicJwk = { kty: privateJwk.kty, crv: privateJwk.crv, x: privateJwk.x, y: privateJwk.y, alg: "ES256", use: "sig" };
const signingKey = await importJWK(privateJwk, "ES256");

function commit() {
  try { return execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim(); } catch { return null; }
}

async function postgrest(path, { method = "POST", body, headers = {} } = {}) {
  const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { text }; }
  if (!response.ok) throw new Error(`${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}

async function get(path) {
  return postgrest(path, { method: "GET" });
}

async function deleteSeeded(table) {
  const query = new URLSearchParams({ "evidence->>seed": "eq.local-demo" });
  const batchQuery = new URLSearchParams({ "metadata->>seed": "eq.local-demo" });
  const suffix = table === "crypto_audit_batches" ? batchQuery : query;
  await postgrest(`${table}?${suffix}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
}

const admin = (await get("profiles?username=eq.tk1ll3r&select=id,username&limit=1"))[0];
if (!admin) throw new Error("The local tk1ll3r profile does not exist. Run scripts/seed-local-crypto-admin.mjs first.");

await postgrest("crypto_keys?on_conflict=kid", {
  body: {
    kid,
    algorithm: "ES256",
    purpose: "admin-token-signing",
    public_jwk: publicJwk,
    status: "active",
    activated_at: new Date().toISOString(),
    metadata: { seed: "local-demo", source: ".dev.vars", commit: commit() },
  },
  headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
});

const events = await get("crypto_security_events?select=id,event_hash,event_type,decision,event_time&order=id.asc");
const fromEventId = events[0]?.id ?? 0;
const toEventId = events.at(-1)?.id ?? 0;
const rootHash = createHash("sha256").update(events.map(event => event.event_hash).join("")).digest("hex");
const createdAt = new Date().toISOString();
const signature = await new SignJWT({ root_hash: rootHash, from_event_id: fromEventId, to_event_id: toEventId, events: events.length })
  .setProtectedHeader({ alg: "ES256", kid, typ: "JWT" })
  .setIssuedAt()
  .setExpirationTime("30d")
  .sign(signingKey);

await deleteSeeded("crypto_audit_batches");
await postgrest("crypto_audit_batches", {
  body: {
    id: randomUUID(),
    from_event_id: fromEventId,
    to_event_id: toEventId,
    root_hash: rootHash,
    signature,
    kid,
    created_at: createdAt,
    verified_at: createdAt,
    metadata: { seed: "local-demo", events: events.length, commit: commit() },
  },
  headers: { Prefer: "return=minimal" },
});

await deleteSeeded("crypto_detections");
const revokedEvent = events.find(event => event.event_type === "session_revoked");
const detections = [
  {
    event_id: null,
    rule_id: "H1",
    title: "Admin token presented with a different DPoP key",
    severity: "critical",
    confidence: 0.99,
    status: "closed",
    evidence: { seed: "local-demo", test_id: "gateway.wrong_key", observed: "401 dpop_key_mismatch", run: "docs/evidence/crypto-gateway-check.json" },
  },
  {
    event_id: null,
    rule_id: "H2",
    title: "Protected request without a DPoP proof",
    severity: "high",
    confidence: 0.99,
    status: "open",
    evidence: { seed: "local-demo", test_id: "gateway.missing_proof", observed: "401 dpop_required", run: "docs/evidence/crypto-gateway-check.json" },
  },
  {
    event_id: null,
    rule_id: "H3",
    title: "Normal account asked for an admin token",
    severity: "medium",
    confidence: 0.97,
    status: "acknowledged",
    acknowledged_by: admin.id,
    acknowledged_at: new Date().toISOString(),
    evidence: { seed: "local-demo", test_id: "gateway.non_admin", observed: "403 admin_role_required", actor: "crypto-normal@local.test" },
  },
  {
    event_id: revokedEvent?.id ?? null,
    rule_id: "H4",
    title: "Revoked admin session was replayed",
    severity: "high",
    confidence: 0.99,
    status: "closed",
    evidence: { seed: "local-demo", test_id: "gateway.revoke", observed: "200 revoke, then 403", run: "docs/evidence/crypto-gateway-check.json" },
  },
  {
    event_id: null,
    rule_id: "H5",
    title: "Token endpoint exceeded its rate limit",
    severity: "medium",
    confidence: 0.95,
    status: "open",
    evidence: { seed: "local-demo", test_id: "gateway.rate_limit", observed: "429 after ten requests", run: "docs/evidence/crypto-gateway-check.json" },
  },
  {
    event_id: null,
    rule_id: "H8",
    title: "Unknown crypto route probed with a valid token",
    severity: "medium",
    confidence: 0.88,
    status: "open",
    evidence: { seed: "local-demo", test_id: "gateway.unknown_route", observed: "404 crypto_route_not_found", run: "docs/evidence/crypto-gateway-check.json" },
  },
];
for (const detection of detections) {
  await postgrest("crypto_detections", { body: detection, headers: { Prefer: "return=minimal" } });
}

const keyEvidence = {
  generated_at: createdAt,
  commit: commit(),
  kid,
  algorithm: "ES256",
  public_jwk: publicJwk,
  audit_batch: { from_event_id: fromEventId, to_event_id: toEventId, root_hash: rootHash, events: events.length, signature },
  detections: detections.map(detection => ({ rule_id: detection.rule_id, title: detection.title, severity: detection.severity, status: detection.status })),
};
await mkdir("docs/evidence", { recursive: true });
const keyEvidenceText = `${JSON.stringify(keyEvidence, null, 2)}\n`;
await writeFile("docs/evidence/crypto-key-and-detections.json", keyEvidenceText);
const checksum = createHash("sha256").update(keyEvidenceText).digest("hex");
await postgrest("crypto_evidence?on_conflict=path", {
  body: {
    kind: "detection",
    title: "CryptoTrust local key, audit batch, and detection evidence",
    path: "docs/evidence/crypto-key-and-detections.json",
    checksum: `sha256:${checksum}`,
    metadata: { seed: "local-demo", kid, events: events.length, detections: detections.length, commit: commit() },
  },
  headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
});

const documents = [
  ["architecture", "CryptoTrust architecture and trust boundaries", "docs/evidence/crypto-architecture.md"],
  ["mfa", "CryptoTrust MFA and Cloudflare Access deployment plan", "docs/evidence/crypto-mfa-cloudflare-access.md"],
  ["verification", "CryptoTrust verification report", "docs/evidence/crypto-verification.md"],
];
for (const [kind, title, path] of documents) {
  let text;
  try { text = await readFile(path, "utf8"); } catch { continue; }
  const documentChecksum = createHash("sha256").update(text).digest("hex");
  await postgrest("crypto_evidence?on_conflict=path", {
    body: {
      kind,
      title,
      path,
      checksum: `sha256:${documentChecksum}`,
      metadata: { seed: "local-demo", commit: commit() },
    },
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
  });
}

console.log(JSON.stringify({
  admin: admin.username,
  kid,
  audit_batch: { from_event_id: fromEventId, to_event_id: toEventId, events: events.length, root_hash: rootHash },
  detections: detections.length,
  evidence: "docs/evidence/crypto-key-and-detections.json",
}, null, 2));
