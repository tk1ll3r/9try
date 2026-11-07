import { execSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { decodeJwt, exportJWK, generateKeyPair, SignJWT } from "jose";

const workerUrl = process.env.WORKER_URL ?? "http://127.0.0.1:8787";
const supabaseUrl = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const adminEmail = process.env.CRYPTO_ADMIN_EMAIL ?? "tk1ll3r@local.test";
const adminPassword = process.env.CRYPTO_ADMIN_PASSWORD ?? "CryptoLocal!2026";
const normalEmail = process.env.CRYPTO_NORMAL_EMAIL ?? "crypto-normal@local.test";
const normalPassword = process.env.CRYPTO_NORMAL_PASSWORD ?? "CryptoNormal!2026";

for (const [name, value] of [["WORKER_URL", workerUrl], ["SUPABASE_URL", supabaseUrl]]) {
  if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(value).hostname)) {
    console.error(`Refusing to run against a remote ${name}. This lab is local only.`);
    process.exit(2);
  }
}
if (!publishableKey || !serviceKey) {
  console.error("SUPABASE_PUBLISHABLE_KEY and SUPABASE_SERVICE_ROLE_KEY are required.");
  process.exit(1);
}

const baseHeaders = { apikey: publishableKey, "Content-Type": "application/json" };

async function ensureUser(email, password) {
  const list = await fetch(`${supabaseUrl}/auth/v1/admin/users?page=1&per_page=1000`, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  });
  if (!list.ok) throw new Error(`admin users: ${list.status} ${await list.text()}`);
  const users = (await list.json()).users ?? [];
  if (users.some(user => user.email?.toLowerCase() === email.toLowerCase())) return;
  const created = await fetch(`${supabaseUrl}/auth/v1/admin/users`, {
    method: "POST",
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  if (!created.ok) throw new Error(`create ${email}: ${created.status} ${await created.text()}`);
}

async function signIn(email, password) {
  const response = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: baseHeaders,
    body: JSON.stringify({ email, password }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(`sign in ${email}: ${response.status} ${JSON.stringify(body)}`);
  return body;
}

async function newDpopKey() {
  const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
  return { privateKey, jwk: await exportJWK(publicKey) };
}

async function dpopProof(key, method, url, accessToken = null) {
  const payload = {
    jti: randomUUID(),
    htm: method.toUpperCase(),
    htu: url,
    iat: Math.floor(Date.now() / 1000),
  };
  if (accessToken) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(accessToken));
    payload.ath = Buffer.from(digest).toString("base64url");
  }
  return new SignJWT(payload)
    .setProtectedHeader({ typ: "dpop+jwt", alg: "ES256", jwk: key.jwk })
    .sign(key.privateKey);
}

async function call(url, { method = "GET", headers = {}, body } = {}) {
  const response = await fetch(url, { method, headers, body });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { text }; }
  return { status: response.status, body: json };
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

await ensureUser(adminEmail, adminPassword);
await ensureUser(normalEmail, normalPassword);
const admin = await signIn(adminEmail, adminPassword);
const normal = await signIn(normalEmail, normalPassword);

const keyA = await newDpopKey();
const keyB = await newDpopKey();
const tokenUrl = `${workerUrl}/crypto/api/token`;
const overviewUrl = `${workerUrl}/crypto/api/overview`;
const verifyUrl = `${workerUrl}/crypto/api/verify`;
const unknownUrl = `${workerUrl}/crypto/api/not-a-route`;
const revokeUrl = `${workerUrl}/crypto/api/sessions/revoke`;

const tokenProof = await dpopProof(keyA, "POST", tokenUrl);
const tokenResponse = await call(tokenUrl, {
  method: "POST",
  headers: { Authorization: `Bearer ${admin.access_token}`, DPoP: tokenProof },
});
const adminToken = tokenResponse.body?.token;
if (!adminToken) throw new Error(`token endpoint: ${tokenResponse.status} ${JSON.stringify(tokenResponse.body)}`);
const claims = decodeJwt(adminToken);

const overviewProof = await dpopProof(keyA, "GET", overviewUrl, adminToken);
const overview = await call(overviewUrl, {
  headers: { Authorization: `DPoP ${adminToken}`, DPoP: overviewProof, "X-Supabase-Token": admin.access_token },
});

const replay = await call(overviewUrl, {
  headers: { Authorization: `DPoP ${adminToken}`, DPoP: overviewProof, "X-Supabase-Token": admin.access_token },
});

const wrongKeyProof = await dpopProof(keyB, "GET", overviewUrl, adminToken);
const wrongKey = await call(overviewUrl, {
  headers: { Authorization: `DPoP ${adminToken}`, DPoP: wrongKeyProof, "X-Supabase-Token": admin.access_token },
});

const noProof = await call(overviewUrl, {
  headers: { Authorization: `DPoP ${adminToken}`, "X-Supabase-Token": admin.access_token },
});

const verifyProof = await dpopProof(keyA, "GET", verifyUrl, adminToken);
const verify = await call(verifyUrl, {
  headers: { Authorization: `DPoP ${adminToken}`, DPoP: verifyProof, "X-Supabase-Token": admin.access_token },
});

const unknownProof = await dpopProof(keyA, "GET", unknownUrl, adminToken);
const unknown = await call(unknownUrl, {
  headers: { Authorization: `DPoP ${adminToken}`, DPoP: unknownProof, "X-Supabase-Token": admin.access_token },
});

const normalProof = await dpopProof(keyB, "POST", tokenUrl);
const normalToken = await call(tokenUrl, {
  method: "POST",
  headers: { Authorization: `Bearer ${normal.access_token}`, DPoP: normalProof },
});

const auditUrl = `${workerUrl}/crypto/api/audit`;
const auditProof = await dpopProof(keyA, "GET", auditUrl, adminToken);
const audit = await call(auditUrl, {
  headers: { Authorization: `DPoP ${adminToken}`, DPoP: auditProof, "X-Supabase-Token": admin.access_token },
});

const rateStatuses = [];
for (let index = 0; index < 12; index += 1) {
  const proof = await dpopProof(keyA, "POST", tokenUrl);
  const response = await call(tokenUrl, {
    method: "POST",
    headers: { Authorization: `Bearer ${admin.access_token}`, DPoP: proof },
  });
  rateStatuses.push(response.status);
}
const rateLimited = rateStatuses.includes(429);

const revokeProof = await dpopProof(keyA, "POST", revokeUrl, adminToken);
const revoked = await call(revokeUrl, {
  method: "POST",
  headers: {
    Authorization: `DPoP ${adminToken}`,
    DPoP: revokeProof,
    "X-Supabase-Token": admin.access_token,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ session_id: tokenResponse.body.session_id }),
});

const afterRevokeProof = await dpopProof(keyA, "GET", overviewUrl, adminToken);
const afterRevoke = await call(overviewUrl, {
  headers: { Authorization: `DPoP ${adminToken}`, DPoP: afterRevokeProof, "X-Supabase-Token": admin.access_token },
});

const tokenLifetime = claims.exp - claims.iat;
const checks = [
  { id: "gateway.admin_token", requirement: "SR-01", scenario: "An admin obtains a five-minute DPoP-bound token", expected: "200 with token", observed: `${tokenResponse.status} ${tokenResponse.body?.token_type ?? ""}`, passed: tokenResponse.status === 200 && tokenResponse.body?.token_type === "DPoP", evidence: { session_id: tokenResponse.body?.session_id } },
  { id: "gateway.short_lived", requirement: "SR-02", scenario: "The admin token lifetime is at most five minutes", expected: "<= 300 seconds", observed: `${tokenLifetime} seconds`, passed: tokenLifetime > 0 && tokenLifetime <= 300, evidence: { exp: claims.exp, iat: claims.iat, kid: claims.kid } },
  { id: "gateway.overview", requirement: "SR-01", scenario: "The admin reads the overview through the gateway", expected: "200 with chain state", observed: `${overview.status}`, passed: overview.status === 200 && Boolean(overview.body?.chain), evidence: { chain: overview.body?.chain } },
  { id: "gateway.replay", requirement: "SR-04", scenario: "The same DPoP proof is replayed", expected: "401 dpop_replayed", observed: `${replay.status} ${replay.body?.error}`, passed: replay.status === 401 && replay.body?.error === "dpop_replayed", evidence: replay.body },
  { id: "gateway.wrong_key", requirement: "SR-04", scenario: "A token is used with a different DPoP key", expected: "401 dpop_key_mismatch", observed: `${wrongKey.status} ${wrongKey.body?.error}`, passed: wrongKey.status === 401, evidence: wrongKey.body },
  { id: "gateway.missing_proof", requirement: "SR-04", scenario: "A protected request has no DPoP proof", expected: "401 dpop_required", observed: `${noProof.status} ${noProof.body?.error}`, passed: noProof.status === 401, evidence: noProof.body },
  { id: "gateway.non_admin", requirement: "SR-01", scenario: "A normal account asks for an admin token", expected: "403 admin_role_required", observed: `${normalToken.status} ${normalToken.body?.error}`, passed: normalToken.status === 403 && normalToken.body?.error === "admin_role_required", evidence: normalToken.body },
  { id: "gateway.rate_limit", requirement: "SR-08", scenario: "The token endpoint is burst beyond ten requests per minute", expected: "at least one 429", observed: rateStatuses.join(","), passed: rateLimited, evidence: { statuses: rateStatuses } },
  { id: "gateway.revoke", requirement: "SR-03", scenario: "The admin revokes the session and reuses the old token", expected: "200 revoke, then 403", observed: `${revoked.status} then ${afterRevoke.status}`, passed: revoked.status === 200 && afterRevoke.status === 403, evidence: { revoke: revoked.body, after: afterRevoke.body } },
  { id: "gateway.unknown_route", requirement: "SR-07", scenario: "An unknown crypto API route is called with a valid token", expected: "404", observed: `${unknown.status} ${unknown.body?.error}`, passed: unknown.status === 404, evidence: unknown.body },
  { id: "gateway.audit_chain", requirement: "SR-06", scenario: "The database hash chain verifies through the gateway", expected: "ok true", observed: `${verify.status} ok=${verify.body?.ok}`, passed: verify.status === 200 && verify.body?.ok === true, evidence: verify.body },
  { id: "gateway.audit_events", requirement: "SR-10", scenario: "The admin audit view contains recorded events", expected: "at least one event", observed: `${audit.status} events=${audit.body?.events?.length ?? 0}`, passed: audit.status === 200 && (audit.body?.events?.length ?? 0) > 0, evidence: { counts: audit.body?.counts } },
];

const passed = checks.filter(check => check.passed).length;
const failed = checks.length - passed;
const startedAt = new Date().toISOString();
const finishedAt = new Date().toISOString();
const commit = (() => { try { return execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim(); } catch { return null; } })();
const runId = randomUUID();
const evidence = {
  run_id: runId,
  suite: "crypto-gateway-check",
  commit,
  worker_url: workerUrl,
  supabase_url: supabaseUrl,
  started_at: startedAt,
  finished_at: finishedAt,
  summary: { passed, failed, total: checks.length },
  checks,
  rate_statuses: rateStatuses,
};

await postgrest("crypto_test_runs", {
  body: {
    id: runId,
    suite: "lab",
    commit_sha: commit,
    environment: "local-worker",
    started_at: startedAt,
    finished_at: finishedAt,
    passed,
    failed,
    total: checks.length,
    notes: "Local DPoP gateway integration checks; no production deployment.",
    metadata: { worker_url: workerUrl, supabase_url: supabaseUrl },
  },
  headers: { Prefer: "return=minimal" },
});

for (const check of checks) {
  await postgrest("crypto_scenarios", {
    body: {
      run_id: runId,
      scenario: check.scenario,
      expected: check.expected,
      observed: check.observed,
      passed: check.passed,
      evidence: { test_id: check.id, ...check.evidence },
    },
    headers: { Prefer: "return=minimal" },
  });
  await postgrest("crypto_test_results", {
    body: {
      run_id: runId,
      requirement_id: check.requirement,
      test_id: check.id,
      status: check.passed ? "pass" : "fail",
      evidence: check.evidence,
    },
    headers: { Prefer: "return=minimal" },
  });
  await postgrest(`crypto_requirements?id=eq.${encodeURIComponent(check.requirement)}`, {
    method: "PATCH",
    body: {
      status: check.passed ? "pass" : "fail",
      last_result: check.id,
      evidence: { run_id: runId, test_id: check.id, passed: check.passed },
      updated_at: finishedAt,
    },
    headers: { Prefer: "return=minimal" },
  });
}

await mkdir("docs/evidence", { recursive: true });
const evidenceText = `${JSON.stringify(evidence, null, 2)}\n`;
await writeFile("docs/evidence/crypto-gateway-check.json", evidenceText);
const checksum = createHash("sha256").update(evidenceText).digest("hex");
await postgrest("crypto_evidence?on_conflict=path", {
  body: {
    kind: "integration",
    title: "CryptoTrust gateway integration run",
    path: "docs/evidence/crypto-gateway-check.json",
    checksum: `sha256:${checksum}`,
    metadata: { run_id: runId, passed, failed, total: checks.length, commit },
  },
  headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
});

console.log(JSON.stringify({ run_id: runId, summary: { passed, failed, total: checks.length }, checks: checks.map(check => ({ id: check.id, passed: check.passed, observed: check.observed })), evidence: "docs/evidence/crypto-gateway-check.json" }, null, 2));
if (failed) process.exitCode = 1;
