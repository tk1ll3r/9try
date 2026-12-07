import { execSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { decodeJwt, exportJWK, generateKeyPair, SignJWT } from "jose";
import { gwRequest } from "../worker/crypto/gw.js";
import { leafHash, verifyInclusion, verifyTreeHead } from "../worker/crypto/transparency.js";
import { verifyAuditExport } from "./verify-audit-log.mjs";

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

async function dpopProof(key, method, url, accessToken = null, nonce = null) {
  const payload = {
    jti: randomUUID(),
    htm: method.toUpperCase(),
    htu: url,
    iat: Math.floor(Date.now() / 1000),
  };
  if (nonce) payload.nonce = nonce;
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
  return { status: response.status, body: json, headers: Object.fromEntries(response.headers) };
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

// Release order: the database holds the attestation keys before a v3 Worker calls it.
if (process.env.CRYPTO_GW_KEYS) {
  const keys = JSON.parse(process.env.CRYPTO_GW_KEYS);
  await postgrest("rpc/crypto_install_gw_key", { body: { p_keyid: keys.user.keyid, p_kind: "user", p_secret: keys.user.secret } });
  if (keys.service) await postgrest("rpc/crypto_install_gw_key", { body: { p_keyid: keys.service.keyid, p_kind: "service", p_secret: keys.service.secret } });
}
if (process.env.CRYPTO_PSEUDONYM_KEY) {
  await postgrest("rpc/crypto_install_pseudonym_key", { body: { p_secret: process.env.CRYPTO_PSEUDONYM_KEY } });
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

// The token endpoint may ask for a server nonce first (RFC 9449 §8): one retry with the nonce it gives.
let dpopNonce = null;
const nonceAsks = [];
async function mintCall(key, supabaseToken) {
  let response = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const proof = await dpopProof(key, "POST", tokenUrl, supabaseToken, dpopNonce);
    response = await call(tokenUrl, { method: "POST", headers: { Authorization: `Bearer ${supabaseToken}`, DPoP: proof } });
    if (response.headers["dpop-nonce"]) dpopNonce = response.headers["dpop-nonce"];
    if (!(response.status === 400 && response.body?.error === "use_dpop_nonce" && attempt === 0)) break;
    nonceAsks.push(response);
  }
  return response;
}
const tokenResponse = await mintCall(keyA, admin.access_token);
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

const normalToken = await mintCall(keyB, normal.access_token);

const auditUrl = `${workerUrl}/crypto/api/audit`;
const auditProof = await dpopProof(keyA, "GET", auditUrl, adminToken);
const audit = await call(auditUrl, {
  headers: { Authorization: `DPoP ${adminToken}`, DPoP: auditProof, "X-Supabase-Token": admin.access_token },
});


// ---- The enforcement steps, the sandbox, the guard and key rotation --------------------------------
const adminCall = async (url, method = "GET", body) => call(url, {
  method,
  headers: {
    Authorization: `DPoP ${adminToken}`,
    DPoP: await dpopProof(keyA, method, url.split("?")[0], adminToken),
    "X-Supabase-Token": admin.access_token,
    ...(body ? { "Content-Type": "application/json" } : {}),
  },
  body: body ? JSON.stringify(body) : undefined,
});
// The sandbox takes only its own tokens (another audience, two minutes), bound to the same key.
const mintSandbox = async () => {
  const issued = await adminCall(`${workerUrl}/crypto/api/sandbox/token`, "POST");
  if (!issued.body?.token) throw new Error(`sandbox token: ${issued.status} ${JSON.stringify(issued.body)}`);
  return issued.body.token;
};
const sandboxToken = await mintSandbox();
const jwks0 = await call(`${workerUrl}/crypto/api/.well-known/jwks.json`);
const sandboxClaims = decodeJwt(sandboxToken);
// Outside the sandbox a refused credential is told only "unauthorized"; the reason is in the edge log.
const sleepMs = ms => new Promise(resolve => setTimeout(resolve, ms));
async function loggedReason(response) {
  await sleepMs(1500);
  const events = await adminCall(`${workerUrl}/crypto/api/edge-events?limit=200`);
  return (events.body?.items ?? []).find(item => item.request_id === response.headers["x-request-id"])?.reason ?? null;
}
const replayReason = await loggedReason(replay);
const adminOnSandbox = await call(`${workerUrl}/crypto/api/sandbox/items/1?profile=p0`, { headers: { Authorization: `Bearer ${adminToken}` } });
const sandboxUrl = (query = "") => `${workerUrl}/crypto/api/sandbox/items/1${query}`;
const traceOf = response => { try { return JSON.parse(response.headers["x-decision-trace"] ?? "[]"); } catch { return []; } };
const answer = response => `${response.status}${response.body?.error ? ` ${response.body.error}${response.body.reason ? `:${response.body.reason}` : ""}` : ""}`;
const sandbox = async (query, { token = sandboxToken, scheme = "DPoP", key = keyA, proof = true, method = "GET", address } = {}) => call(sandboxUrl(query), {
  method,
  headers: {
    Authorization: `${scheme} ${token}`,
    ...(proof ? { DPoP: await dpopProof(key, method, sandboxUrl(), token) } : {}),
    ...(address ? { "CF-Connecting-IP": address } : {}),
  },
});
const reheader = (token, change) => {
  const [header, payload] = token.split(".");
  return `${Buffer.from(JSON.stringify(change(JSON.parse(Buffer.from(header, "base64url").toString())))).toString("base64url")}.${payload}.AAAA`;
};

const sandboxValid = await sandbox("?profile=p1");
const stolenP0 = await sandbox("?profile=p0", { scheme: "Bearer", proof: false });
const stolenP1 = await sandbox("?profile=p1", { scheme: "Bearer", proof: false });
const algConfusion = await sandbox("?profile=p1", { token: reheader(sandboxToken, header => ({ ...header, alg: "HS256" })) });
const algKeyMismatch = await sandbox("?profile=p1", { token: reheader(sandboxToken, header => ({ ...header, alg: header.alg === "ES256" ? "EdDSA" : "ES256" })) });
const unknownKid = await sandbox("?profile=p1", { token: reheader(sandboxToken, header => ({ ...header, kid: "attacker-key" })) });
const badSignature = await sandbox("?profile=p1", { token: `${sandboxToken.slice(0, -6)}AAAAAA` });
const bolaRbac = await sandbox("?as=mallory&mode=rbac");
const bolaRebac = await sandbox("?as=mallory&mode=rebac");
const zoneAbac = await sandbox("?as=bob&mode=abac");

// A flood of broken tokens from one invented address: refused, then blocked before any token is read.
const floodAddress = `198.51.100.${1 + Math.floor(Math.random() * 250)}`;
const floodStatuses = [];
let lastFlood = null;
for (let index = 0; index < 75; index += 1) {
  lastFlood = await sandbox("?profile=p1", { token: "not-a-token", proof: false, address: floodAddress });
  floodStatuses.push(lastFlood.status);
}
const firstBlocked = floodStatuses.indexOf(429);
const blocksUrl = `${workerUrl}/crypto/api/blocks`;
const blocks = await adminCall(blocksUrl);
const autoBlock = (blocks.body?.items ?? []).find(item => item.reason === "auto_failed_checks" && item.refused > 0);
const lifted = autoBlock ? await adminCall(`${blocksUrl}/${encodeURIComponent(autoBlock.key)}`, "DELETE") : { status: 0, body: null };
const afterLift = await sandbox("?profile=p1", { token: "not-a-token", proof: false, address: floodAddress });

// Rotation: a new key and algorithm sign; a token of the previous key still verifies.
const sandboxBefore = await mintSandbox();
const previousHeader = JSON.parse(Buffer.from(sandboxBefore.split(".")[0], "base64url").toString());
const newAlg = previousHeader.alg === "ES256" ? "EdDSA" : "ES256";
const rotated = await adminCall(`${workerUrl}/crypto/api/keys/rotate`, "POST", { alg: newAlg });
const oldTokenAfterRotation = await sandbox("?profile=p1", { token: sandboxBefore });
const jwks = await call(`${workerUrl}/crypto/api/.well-known/jwks.json`);
const publishedKids = (jwks.body?.keys ?? []).map(item => item.kid);

// Two more sessions for the response checks below (taken before the token-endpoint burst).
async function mintAs(key) {
  const response = await mintCall(key, admin.access_token);
  if (!response.body?.token) throw new Error(`token endpoint: ${response.status} ${JSON.stringify(response.body)}`);
  return { token: response.body.token, sessionId: response.body.session_id, key };
}
const second = await mintAs(keyA);
const third = await mintAs(keyB);
const callAs = async (who, url, method = "GET", body) => call(url, {
  method,
  headers: {
    Authorization: `DPoP ${who.token}`,
    DPoP: await dpopProof(who.key, method, url.split("?")[0], who.token),
    "X-Supabase-Token": admin.access_token,
    ...(body ? { "Content-Type": "application/json" } : {}),
  },
  body: body ? JSON.stringify(body) : undefined,
});

// The key store (P1c): which store signs, and that no published key carries private material.
const keysDescribed = await adminCall(`${workerUrl}/crypto/api/keys`);
const keyStoreMode = keysDescribed.body?.store ?? "unknown";

const extraChecks = [
  { id: "keys.store_signs", requirement: "SR-08", scenario: "Which store signs gateway tokens; the JWKS has no private part", expected: process.env.CRYPTO_EXPECT_KEYSTORE === "0" ? "legacy" : "keystore (the Worker holds no private key)", observed: `store=${keyStoreMode} active=${keysDescribed.body?.active_kid}`, passed: (process.env.CRYPTO_EXPECT_KEYSTORE === "0" ? keyStoreMode === "legacy" : keyStoreMode === "keystore") && (jwks0.body?.keys ?? []).every(item => !("d" in item)), evidence: { store: keyStoreMode } },
  { id: "dpop.server_nonce", requirement: "SR-04", scenario: "The token endpoint asks for a server nonce before it issues a token", expected: process.env.CRYPTO_EXPECT_NONCE === "0" ? "no nonce asked" : "400 use_dpop_nonce with a DPoP-Nonce header, then 200 on the retry", observed: `asked ${nonceAsks.length} time(s); first token ${tokenResponse.status}`, passed: (process.env.CRYPTO_EXPECT_NONCE === "0" ? nonceAsks.length === 0 : nonceAsks.length >= 1 && /^\d{10}\./.test(nonceAsks[0].headers["dpop-nonce"] ?? "")) && tokenResponse.status === 200, evidence: { asks: nonceAsks.map(item => item.body?.error) } },
  { id: "pep.trace", requirement: "SR-06", scenario: "A valid sandbox request reports every enforcement step", expected: "200, six steps", observed: `${answer(sandboxValid)} steps=${traceOf(sandboxValid).map(step => `${step.step}:${step.result}`).join(",")}`, passed: sandboxValid.status === 200 && traceOf(sandboxValid).length === 6 && traceOf(sandboxValid).every(step => step.result === "pass"), evidence: { trace: traceOf(sandboxValid) } },
  { id: "sender.bearer_profile_replay", requirement: "SR-04", scenario: "A stolen token is replayed as a bearer token under profile p0", expected: "200 (the weakness of the bearer profile)", observed: answer(stolenP0), passed: stolenP0.status === 200, evidence: stolenP0.body },
  { id: "sender.dpop_profile_replay", requirement: "SR-04", scenario: "The same stolen token is replayed under profile p1", expected: "401", observed: answer(stolenP1), passed: stolenP1.status === 401, evidence: stolenP1.body },
  { id: "token.algorithm_confusion", requirement: "SR-02", scenario: "The token header claims HS256", expected: "401 admin_token_invalid:algorithm_not_allowed", observed: answer(algConfusion), passed: algConfusion.status === 401 && algConfusion.body?.reason === "algorithm_not_allowed", evidence: algConfusion.body },
  { id: "token.algorithm_key_binding", requirement: "SR-02", scenario: "The header names a supported algorithm that is not the key's", expected: "401 admin_token_invalid:algorithm_key_mismatch", observed: answer(algKeyMismatch), passed: algKeyMismatch.body?.reason === "algorithm_key_mismatch", evidence: algKeyMismatch.body },
  { id: "token.unknown_kid", requirement: "SR-02", scenario: "The header names an unpublished key", expected: "401 admin_token_invalid:unknown_kid", observed: answer(unknownKid), passed: unknownKid.body?.reason === "unknown_kid", evidence: unknownKid.body },
  { id: "token.bad_signature", requirement: "SR-02", scenario: "The signature was changed", expected: "401 admin_token_invalid:bad_signature", observed: answer(badSignature), passed: badSignature.body?.reason === "bad_signature", evidence: badSignature.body },
  { id: "authz.rbac_gateway_allows_backend_denies", requirement: "SR-06", scenario: "Mallory asks for Alice's item under a role-only gateway policy", expected: "403 object_access_denied (gateway allowed, backend refused)", observed: answer(bolaRbac), passed: bolaRbac.status === 403 && bolaRbac.body?.error === "object_access_denied", evidence: { body: bolaRbac.body, trace: traceOf(bolaRbac) } },
  { id: "authz.rebac_gateway_denies", requirement: "SR-06", scenario: "The same request under the relationship policy", expected: "403 policy_denied:not_owner_or_shared", observed: answer(bolaRebac), passed: bolaRebac.body?.error === "policy_denied" && bolaRebac.body?.reason === "not_owner_or_shared", evidence: { body: bolaRebac.body, trace: traceOf(bolaRebac) } },
  { id: "authz.abac_zone", requirement: "SR-06", scenario: "Bob (zone b) asks for an item of zone a under the attribute policy", expected: "403 policy_denied:zone_mismatch", observed: answer(zoneAbac), passed: zoneAbac.body?.reason === "zone_mismatch", evidence: zoneAbac.body },
  { id: "guard.flood_blocked", requirement: "SR-11", scenario: "75 broken tokens from one address", expected: "401 until the limit, then 429 blocked at the guard step only", observed: `first 429 at request ${firstBlocked + 1}; last ${answer(lastFlood)}; steps=${traceOf(lastFlood).map(step => step.step).join(",")}`, passed: firstBlocked > 0 && lastFlood.body?.error === "blocked" && traceOf(lastFlood).length === 1 && Boolean(lastFlood.headers["retry-after"]), evidence: { statuses: floodStatuses.join(","), retry_after: lastFlood.headers["retry-after"] } },
  { id: "guard.block_listed_and_lifted", requirement: "SR-12", scenario: "The admin sees the automatic block and lifts it", expected: "block listed; lift ok; the caller is refused on its token again (401)", observed: `listed=${Boolean(autoBlock)} lift=${lifted.status} ok=${lifted.body?.ok} then ${answer(afterLift)}`, passed: Boolean(autoBlock) && lifted.body?.ok === true && afterLift.status === 401, evidence: { block: autoBlock ?? null } },
  { id: "keys.rotation_overlap", requirement: "SR-08", scenario: `The signing key is rotated to ${newAlg}`, expected: "200; the old token still verifies; both keys are published without private parts", observed: `${rotated.status} kid=${rotated.body?.kid}; old token ${answer(oldTokenAfterRotation)}; published=${publishedKids.join(",")}`, passed: rotated.status === 200 && oldTokenAfterRotation.status === 200 && publishedKids.includes(previousHeader.kid) && publishedKids.includes(rotated.body?.kid) && (jwks.body?.keys ?? []).every(item => !("d" in item)), evidence: { rotated: rotated.body, published: publishedKids } },
];

const rateStatuses = [];
for (let index = 0; index < 12; index += 1) {
  const response = await mintCall(keyA, admin.access_token);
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

// ---- Detection, sealing, retirement, sessions and attestation (migration 0090) ---------------------
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const rpcAsAdmin = (name, args, headers = {}) => call(`${supabaseUrl}/rest/v1/rpc/${name}`, {
  method: "POST",
  headers: { ...baseHeaders, Authorization: `Bearer ${admin.access_token}`, ...headers },
  body: JSON.stringify(args),
});
const serviceRpc = (name, args) => postgrest(`rpc/${name}`, { body: args });

// The console's own address must never be blockable from the console.
const ownKey = (await callAs(second, `${workerUrl}/crypto/api/me`)).body?.guard_key;
const blockSelf = await callAs(second, blocksUrl, "POST", { key: ownKey, seconds: 60, reason: "self test" });

// The gateway writes its log after it answers.
await sleep(2000);
const sweepUrl = `${workerUrl}/crypto/api/detections/sweep`;
const sweep1 = await callAs(second, sweepUrl, "POST", { seal: false });
const sweep2 = await callAs(second, sweepUrl, "POST", { seal: false });
const expectedRules = ["H1", "H3", "H4", "H5", "H11", "H12", "H13"];
const matched = sweep1.body?.matched ?? [];

// Seal, verify, check append-only trigger refuses direct edits, and test batch root mismatch detection.
const seal = await callAs(second, `${workerUrl}/crypto/api/audit/seal`, "POST", {});
const batch = seal.body?.batches?.at(-1);
const verifyBatchUrl = id => `${workerUrl}/crypto/api/audit/batches/${id}/verify`;
const batchOk = batch ? await callAs(second, verifyBatchUrl(batch.id), "POST", {}) : { status: 0, body: null };
let appendOnlyRefused = { status: 0, body: null };
let batchTampered = { status: 0, body: null };
let batchRestored = { status: 0, body: null };
if (batch) {
  const target = batch.from_event_id;
  appendOnlyRefused = await call(`${supabaseUrl}/rest/v1/crypto_security_events?id=eq.${target}`, {
    method: "PATCH",
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ event_hash: "f".repeat(64) }),
  });
  await postgrest(`crypto_audit_batches?id=eq.${batch.id}`, { method: "PATCH", body: { root_hash: "f".repeat(64) }, headers: { Prefer: "return=minimal" } });
  try {
    batchTampered = await callAs(second, verifyBatchUrl(batch.id), "POST", {});
  } finally {
    await postgrest(`crypto_audit_batches?id=eq.${batch.id}`, { method: "PATCH", body: { root_hash: batch.root_hash }, headers: { Prefer: "return=minimal" } });
  }
  batchRestored = await callAs(second, verifyBatchUrl(batch.id), "POST", {});
}

// Public transparency (P1d): sign STH, verify signature with /.well-known/soc-keys.json, check inclusion proof & offline verifier.
const sthSigned = await callAs(second, `${workerUrl}/crypto/api/audit/sth`, "POST", {});
const publicSth = await call(`${workerUrl}/crypto/api/audit/ct/v1/get-sth`);
const socKeysDoc = await call(`${workerUrl}/crypto/api/.well-known/soc-keys.json`);
const sthKey = (socKeysDoc.body?.keys ?? []).find(item => item.kid === publicSth.body?.kid);
const sthSigOk = Boolean(sthKey && publicSth.status === 200) && await verifyTreeHead({
  timestamp: publicSth.body.timestamp,
  treeSize: publicSth.body.tree_size,
  rootHash: publicSth.body.sha256_root_hash,
  signature: publicSth.body.tree_head_signature,
}, sthKey).catch(() => false);
const auditExport = await callAs(second, `${workerUrl}/crypto/api/audit/export?from=0&limit=5000`);
const offlineReport = auditExport.status === 200
  ? await verifyAuditExport(auditExport.body, { keys: socKeysDoc.body?.keys ?? [] })
  : { ok: false, errors: [{ kind: "export_failed" }] };
const sampleEvent = (auditExport.body?.events ?? []).find(event => event.leaf_index < (publicSth.body?.tree_size ?? 0));
const inclusionRes = sampleEvent && publicSth.body?.tree_size
  ? await call(`${workerUrl}/crypto/api/audit/ct/v1/get-proof-by-hash?hash=${sampleEvent.event_hash}&tree_size=${publicSth.body.tree_size}`)
  : { status: 0, body: null };
const inclusionOk = Boolean(sampleEvent && inclusionRes.status === 200) && await verifyInclusion({
  index: inclusionRes.body.leaf_index,
  size: publicSth.body.tree_size,
  leaf: await leafHash(sampleEvent.event_hash),
  path: inclusionRes.body.audit_path ?? [],
  root: publicSth.body.sha256_root_hash,
}).catch(() => false);

// The chained event of a gateway write carries the gateway's request id.
const auditAfter = await callAs(second, `${workerUrl}/crypto/api/audit`);
const sealedEvent = (auditAfter.body?.events ?? []).find(event => event.event_type === "audit_batch_sealed" && event.metadata?.batch_id === batch?.id);

// A report's checksum goes into the chain, under the gateway's request id.
const reportText = JSON.stringify({ sweep: sweep1.body, batch: batchOk.body });
const reportSha = createHash("sha256").update(reportText).digest("hex");
const recorded = await callAs(second, `${workerUrl}/crypto/api/evidence`, "POST", { kind: "report", title: "Gateway check: sweep and batch", path: `report:gateway-check:${reportSha.slice(0, 12)}`, checksum: reportSha, metadata: { bytes: reportText.length } });
const badChecksum = await callAs(second, `${workerUrl}/crypto/api/evidence`, "POST", { kind: "report", title: "bad", path: "report:bad", checksum: "not-a-digest" });

// Retire the previous token key at once: its token (the first one) is refused from now on.
const retired = await callAs(second, `${workerUrl}/crypto/api/keys/${encodeURIComponent(previousHeader.kid)}/retire`, "POST", {});
const retiredToken = await sandbox("?profile=p1", { token: sandboxBefore });
const retireActive = await callAs(second, `${workerUrl}/crypto/api/keys/${encodeURIComponent(rotated.body?.kid ?? "none")}/retire`, "POST", {});

// End every other session: the third token's session ends, the second keeps working.
const revokeOthers = await callAs(second, `${workerUrl}/crypto/api/sessions/revoke-others`, "POST", {});
const thirdAfter = await callAs(third, overviewUrl);
const secondAfter = await callAs(second, overviewUrl);

// Attestation: on, a direct call with a live session is refused and the gateway still passes.
const gatewaySecret = process.env.CRYPTO_DB_GATEWAY_SECRET;
let attestation = null;
if (gatewaySecret) {
  await serviceRpc("crypto_set_gateway_secret", { p_secret: gatewaySecret });
  try {
    const direct = await rpcAsAdmin("crypto_overview", { p_session_id: second.sessionId });
    const forgedHeader = await rpcAsAdmin("crypto_overview", { p_session_id: second.sessionId }, { "X-Crypto-Gateway": `v1.${Math.floor(Date.now() / 1000)}.${"0".repeat(64)}` });
    const through = await callAs(second, overviewUrl);
    attestation = { direct, forgedHeader, through };
  } finally {
    await serviceRpc("crypto_set_gateway_secret", { p_secret: null });
  }
}

// Attestation v3 (migration 0130): with the gw keys installed and v3 required, only the signed door
// opens; a replayed or altered signed call is refused by the database itself.
const gwKeysJson = process.env.CRYPTO_GW_KEYS;
let attestationV3 = null;
if (gwKeysJson) {
  await serviceRpc("crypto_set_attestation_mode", { p_mode: "v3" });
  try {
    const gwEnv = { SUPABASE_URL: supabaseUrl, CRYPTO_GW_KEYS: gwKeysJson };
    const subject = decodeJwt(admin.access_token).sub;
    const sign = () => gwRequest(gwEnv, { fn: "crypto_overview", args: { p_session_id: second.sessionId }, subject, sessionId: second.sessionId });
    const sendGw = (body, headers) => call(`${supabaseUrl}/rest/v1/rpc/gw`, { method: "POST", headers: { ...headers, apikey: publishableKey, Authorization: `Bearer ${admin.access_token}` }, body });
    const direct = await rpcAsAdmin("crypto_overview", { p_session_id: second.sessionId });
    const through = await callAs(second, overviewUrl);
    const signed = await sign();
    const first = await sendGw(signed.body, signed.headers);
    const replayed = await sendGw(signed.body, signed.headers);
    const other = await sign();
    const tampered = await sendGw(other.body.replace(second.sessionId, third.sessionId), other.headers);
    attestationV3 = { direct, through, first, replayed, tampered };
  } finally {
    await serviceRpc("crypto_set_attestation_mode", { p_mode: "dual" });
  }
}

const opsChecks = [
  { id: "guard.block_self_refused", requirement: "SR-12", scenario: "The admin tries to block the address the console calls from", expected: "409 block_self", observed: answer(blockSelf), passed: blockSelf.status === 409 && blockSelf.body?.error === "block_self", evidence: blockSelf.body },
  { id: "detect.sweep_raises", requirement: "CR-07", scenario: "One sweep over the gateway log after this run's misuse", expected: `rules ${expectedRules.join(", ")} match`, observed: `${sweep1.status} matched=${matched.join(",")} inserted=${sweep1.body?.inserted} edge=${sweep1.body?.scanned?.edge_events}`, passed: sweep1.status === 200 && expectedRules.every(rule => matched.includes(rule)), evidence: { sweep: sweep1.body } },
  { id: "detect.recorded_once", requirement: "CR-07", scenario: "A second sweep right after the first", expected: "none of these rules recorded again", observed: `${sweep2.status} rules=${(sweep2.body?.rules ?? []).join(",") || "none"}`, passed: sweep2.status === 200 && !expectedRules.some(rule => (sweep2.body?.rules ?? []).includes(rule)), evidence: { sweep: sweep2.body } },
  { id: "audit.seal_verify", requirement: "CR-05", scenario: "Seal the pending events and verify the batch", expected: "sealed; signature, range, root and head pass", observed: `${seal.status} sealed=${seal.body?.sealed}; verify ok=${batchOk.body?.ok}`, passed: Boolean(batch) && batchOk.body?.ok === true, evidence: { batch, check: batchOk.body } },
  { id: "audit.append_only", requirement: "CR-02", scenario: "A direct service-role PATCH on crypto_security_events is blocked by the append-only trigger", expected: "403 / 42501 append-only", observed: `${appendOnlyRefused.status} ${appendOnlyRefused.body?.message ?? ""}`, passed: appendOnlyRefused.status === 403 && /append-only/i.test(appendOnlyRefused.body?.message ?? ""), evidence: appendOnlyRefused.body },
  { id: "audit.changed_hash_detected", requirement: "CR-05", scenario: "A batch root is altered, then restored", expected: "verify fails on the Merkle root and raises H6; passes again once restored", observed: `tampered ok=${batchTampered.body?.ok} root=${batchTampered.body?.checks?.root} detection=${batchTampered.body?.detection_id}; restored ok=${batchRestored.body?.ok}`, passed: batchTampered.body?.ok === false && batchTampered.body?.checks?.root === false && Boolean(batchTampered.body?.detection_id) && batchRestored.body?.ok === true, evidence: { tampered: batchTampered.body, restored: batchRestored.body } },
  { id: "audit.sth_public_transparency", requirement: "SR-09", scenario: "Sign an RFC 6962 STH, verify its public signature, inclusion proof and full offline export", expected: "STH signature, inclusion proof and offline verifyAuditExport all pass", observed: `sth=${publicSth.status} size=${publicSth.body?.tree_size} sig=${sthSigOk} inclusion=${inclusionOk} offline=${offlineReport.ok} events=${offlineReport.checked_events ?? 0}`, passed: sthSigned.status === 200 && publicSth.status === 200 && sthSigOk && inclusionOk && offlineReport.ok === true, evidence: { sth: publicSth.body, inclusion: inclusionRes.body, offline: { ok: offlineReport.ok, checked_events: offlineReport.checked_events, redacted_metadata: offlineReport.redacted_metadata, errors: offlineReport.errors } } },
  { id: "correlation.request_id", requirement: "CR-06", scenario: "The chained event written by the seal carries the gateway's request id", expected: "audit_batch_sealed.request_id = X-Request-Id of the seal", observed: `header=${seal.headers["x-request-id"]} chained=${sealedEvent?.request_id ?? "none"}`, passed: Boolean(sealedEvent) && sealedEvent.request_id === seal.headers["x-request-id"], evidence: { event_id: sealedEvent?.id ?? null } },
  { id: "evidence.recorded", requirement: "CR-05", scenario: "A report's SHA-256 is recorded through the gateway; a malformed digest is refused", expected: "200 with a chained event id; 400 evidence_checksum_invalid", observed: `${recorded.status} event=${recorded.body?.event_id}; ${answer(badChecksum)}`, passed: recorded.status === 200 && Number.isInteger(recorded.body?.event_id) && badChecksum.body?.error === "evidence_checksum_invalid", evidence: { recorded: recorded.body, sha256: reportSha } },
  { id: "keys.retire_now", requirement: "SR-08", scenario: "The previous key is retired before its overlap ends; the signing key cannot be", expected: "200; a token of the retired key 401 unknown_kid; retiring the signing key 409", observed: `${answer(retired)}; old token ${answer(retiredToken)}; signing key ${answer(retireActive)}`, passed: retired.status === 200 && retiredToken.body?.reason === "unknown_kid" && retireActive.status === 409, evidence: { retired: retired.body } },
  { id: "sessions.revoke_others", requirement: "SR-03", scenario: "End every other admin session from one console", expected: "the other session is refused (session_ended); this one still works", observed: `revoked=${revokeOthers.body?.revoked}; other ${answer(thirdAfter)}; this ${secondAfter.status}`, passed: revokeOthers.status === 200 && thirdAfter.status === 403 && thirdAfter.body?.reason === "session_ended" && secondAfter.status === 200, evidence: revokeOthers.body },
  attestation
    ? { id: "attestation.no_bypass", requirement: "CR-06", scenario: "With attestation on, the evidence functions are called directly with a live admin session", expected: "direct 403 (no header and a forged header); through the gateway 200, attestation enforced", observed: `direct ${attestation.direct.status} ${attestation.direct.body?.message ?? ""}; forged ${attestation.forgedHeader.status}; gateway ${attestation.through.status} ${attestation.through.body?.attestation ?? ""}`, passed: attestation.direct.status === 403 && /gateway attestation/.test(attestation.direct.body?.message ?? "") && attestation.forgedHeader.status === 403 && attestation.through.status === 200 && attestation.through.body?.attestation === "enforced", evidence: { direct: attestation.direct.body, forged: attestation.forgedHeader.body } }
    : { id: "attestation.no_bypass", requirement: "CR-06", scenario: "Attestation check", expected: "CRYPTO_DB_GATEWAY_SECRET set for the Worker and this script", observed: "not run: no secret given", passed: false, evidence: {} },
  attestationV3
    ? { id: "attestation.v3_required", requirement: "SR-07", scenario: "v3 required: a direct call, the gateway, one signed call sent twice, and a signed call whose body was changed", expected: "direct 403; gateway 200 enforced; first 200; replay 403 replayed; changed body 403 digest_mismatch", observed: `direct ${attestationV3.direct.status}; gateway ${attestationV3.through.status} ${attestationV3.through.body?.attestation ?? ""}; first ${attestationV3.first.status}; replay ${attestationV3.replayed.status} ${attestationV3.replayed.body?.message ?? ""}; changed ${attestationV3.tampered.status} ${attestationV3.tampered.body?.message ?? ""}`, passed: attestationV3.direct.status === 403 && attestationV3.through.status === 200 && attestationV3.through.body?.attestation === "enforced" && attestationV3.first.status === 200 && attestationV3.replayed.status === 403 && /replayed/.test(attestationV3.replayed.body?.message ?? "") && attestationV3.tampered.status === 403 && /digest_mismatch/.test(attestationV3.tampered.body?.message ?? ""), evidence: { direct: attestationV3.direct.body, replayed: attestationV3.replayed.body, tampered: attestationV3.tampered.body } }
    : { id: "attestation.v3_required", requirement: "SR-07", scenario: "Attestation v3 check", expected: "CRYPTO_GW_KEYS set for the Worker and this script", observed: "not run: no keys given", passed: false, evidence: {} },
];

const tokenLifetime = claims.exp - claims.iat;
const checks = [
  { id: "gateway.admin_token", requirement: "GW-01", scenario: "An admin obtains a five-minute DPoP-bound token", expected: "200 with token", observed: `${tokenResponse.status} ${tokenResponse.body?.token_type ?? ""}`, passed: tokenResponse.status === 200 && tokenResponse.body?.token_type === "DPoP", evidence: { session_id: tokenResponse.body?.session_id } },
  { id: "gateway.short_lived", requirement: "GW-02", scenario: "The admin token lifetime is at most five minutes", expected: "<= 300 seconds", observed: `${tokenLifetime} seconds`, passed: tokenLifetime > 0 && tokenLifetime <= 300, evidence: { exp: claims.exp, iat: claims.iat, kid: claims.kid } },
  { id: "gateway.overview", requirement: "GW-01", scenario: "The admin reads the overview through the gateway", expected: "200 with chain state", observed: `${overview.status}`, passed: overview.status === 200 && Boolean(overview.body?.chain), evidence: { chain: overview.body?.chain } },
  { id: "gateway.replay", requirement: "GW-04", scenario: "The same DPoP proof is replayed", expected: "401 unauthorized to the caller; dpop_replayed in the edge log", observed: `${replay.status} ${replay.body?.error}; logged ${replayReason}`, passed: replay.status === 401 && replay.body?.error === "unauthorized" && replayReason === "dpop_replayed" && !replay.headers["x-decision-trace"], evidence: replay.body },
  { id: "token.sandbox_audience", requirement: "SR-02", scenario: "The admin token is sent to the sandbox as a bearer token; the sandbox token's own audience and lifetime", expected: "401 admin_token_invalid:wrong_audience; sandbox token aud …/crypto/api/sandbox, 120 s", observed: `${answer(adminOnSandbox)}; aud=${sandboxClaims.aud} ttl=${sandboxClaims.exp - sandboxClaims.iat}`, passed: adminOnSandbox.status === 401 && adminOnSandbox.body?.reason === "wrong_audience" && /\/crypto\/api\/sandbox$/.test(sandboxClaims.aud) && sandboxClaims.exp - sandboxClaims.iat === 120, evidence: { aud: sandboxClaims.aud } },
  { id: "gateway.wrong_key", requirement: "GW-04", scenario: "A token is used with a different DPoP key", expected: "401 dpop_key_mismatch", observed: `${wrongKey.status} ${wrongKey.body?.error}`, passed: wrongKey.status === 401, evidence: wrongKey.body },
  { id: "gateway.missing_proof", requirement: "GW-04", scenario: "A protected request has no DPoP proof", expected: "401 dpop_required", observed: `${noProof.status} ${noProof.body?.error}`, passed: noProof.status === 401, evidence: noProof.body },
  { id: "gateway.non_admin", requirement: "GW-01", scenario: "A normal account asks for an admin token", expected: "403 admin_role_required", observed: `${normalToken.status} ${normalToken.body?.error}`, passed: normalToken.status === 403 && normalToken.body?.error === "admin_role_required", evidence: normalToken.body },
  { id: "gateway.rate_limit", requirement: "GW-08", scenario: "The token endpoint is burst beyond ten requests per minute", expected: "at least one 429", observed: rateStatuses.join(","), passed: rateLimited, evidence: { statuses: rateStatuses } },
  { id: "gateway.revoke", requirement: "GW-03", scenario: "The admin revokes the session and reuses the old token", expected: "200 revoke, then 403", observed: `${revoked.status} then ${afterRevoke.status}`, passed: revoked.status === 200 && afterRevoke.status === 403, evidence: { revoke: revoked.body, after: afterRevoke.body } },
  { id: "gateway.unknown_route", requirement: "GW-07", scenario: "An unknown crypto API route is called with a valid token", expected: "404", observed: `${unknown.status} ${unknown.body?.error}`, passed: unknown.status === 404, evidence: unknown.body },
  { id: "gateway.audit_chain", requirement: "GW-06", scenario: "The database hash chain verifies through the gateway", expected: "ok true", observed: `${verify.status} ok=${verify.body?.ok}`, passed: verify.status === 200 && verify.body?.ok === true, evidence: verify.body },
  { id: "gateway.audit_events", requirement: "GW-10", scenario: "The admin audit view contains recorded events", expected: "at least one event", observed: `${audit.status} events=${audit.body?.events?.length ?? 0}`, passed: audit.status === 200 && (audit.body?.events?.length ?? 0) > 0, evidence: { counts: audit.body?.counts } },
  ...extraChecks,
  ...opsChecks,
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
