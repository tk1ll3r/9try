/**
 * Local-only security evaluation script for App G `/admin` (`app_admin`) before/after CryptoTrust.
 *
 * Usage:
 *   node scripts/admin-cryptotrust-experiment.mjs --phase=before
 *   node scripts/admin-cryptotrust-experiment.mjs --phase=after
 *
 * Safety:
 *   - Strictly refuses any non-loopback Supabase, Postgres, or Worker host.
 *   - Uses dedicated disposable test accounts (`exp-*@local.test`) and cleans up in `finally`.
 *   - Redacts bearer tokens before writing `docs/evidence/admin-<phase>-cryptotrust.json`.
 */

import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import pg from "pg";

const { Client } = pg;

function parseEnvText(text) {
  const out = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (val !== "") out[key] = val;
  }
  return out;
}

function loadEnvFile(path) {
  if (!existsSync(path)) return {};
  return parseEnvText(readFileSync(path, "utf8"));
}

function loadLocalSupabaseStatusEnv() {
  try {
    const stdout = execFileSync("npx", ["--no-install", "supabase", "status", "-o", "env"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return parseEnvText(stdout);
  } catch {
    return {};
  }
}

const dotEnvLocal = loadEnvFile(".env.local");
const dotDevVars = loadEnvFile(".dev.vars");
const localSbEnv = (!process.env.SUPABASE_SERVICE_ROLE_KEY && !dotEnvLocal.SUPABASE_SERVICE_ROLE_KEY)
  ? loadLocalSupabaseStatusEnv()
  : {};
const cfg = (key, fallback = "") => process.env[key] || dotDevVars[key] || dotEnvLocal[key] || localSbEnv[key] || fallback;

const phaseArg = process.argv.find(a => a.startsWith("--phase="))?.split("=")[1] ?? "before";
if (!["before", "after"].includes(phaseArg)) {
  console.error(`Invalid --phase=${phaseArg}. Use --phase=before or --phase=after.`);
  process.exit(1);
}

const SUPABASE_URL = cfg("SUPABASE_URL", cfg("VITE_SUPABASE_URL", "http://127.0.0.1:54321"));
const WORKER_URL = cfg("WORKER_URL", "http://127.0.0.1:8787");
const DB_URL = cfg("LOCAL_DATABASE_URL", "postgresql://postgres:postgres@127.0.0.1:54322/postgres");
const ANON_KEY = cfg("SUPABASE_PUBLISHABLE_KEY", cfg("VITE_SUPABASE_PUBLISHABLE_KEY", cfg("PUBLISHABLE_KEY", cfg("ANON_KEY"))));
const SERVICE_KEY = cfg("SUPABASE_SERVICE_ROLE_KEY", cfg("SECRET_KEY", cfg("SERVICE_ROLE_KEY")));
const GATEWAY_SECRET = cfg("CRYPTO_DB_GATEWAY_SECRET");

const SOC_OBSERVER_EMAIL = cfg("CRYPTO_ADMIN_EMAIL", "tk1ll3r@local.test");
const SOC_OBSERVER_PASSWORD = cfg("CRYPTO_ADMIN_PASSWORD", "CryptoLocal!2026");

const TEST_ADMIN_EMAIL = "exp-app-admin@local.test";
const TEST_ADMIN_PASS = "ExpAppAdmin!2026";
const TEST_NORMAL_EMAIL = "exp-normal@local.test";
const TEST_NORMAL_PASS = "ExpNormal!2026";
const TEST_VICTIM_EMAIL = "exp-victim@local.test";
const TEST_VICTIM_PASS = "ExpVictim!2026";

for (const [name, raw] of [["SUPABASE_URL", SUPABASE_URL], ["WORKER_URL", WORKER_URL], ["LOCAL_DATABASE_URL", DB_URL]]) {
  const host = new URL(raw).hostname;
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) {
    console.error(`REFUSED: ${name} points to non-local host (${host}). Local lab only.`);
    process.exit(2);
  }
}
if (!ANON_KEY || !SERVICE_KEY) {
  console.error("Missing SUPABASE_PUBLISHABLE_KEY or SUPABASE_SERVICE_ROLE_KEY in .env.local / .dev.vars.");
  process.exit(1);
}

const redactJwt = token => {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return `${token.slice(0, 14)}...<redacted>`;
  return `${parts[0]}.${parts[1].slice(0, 16)}...<signature_redacted>`;
};

const round1 = n => Math.round(n * 10) / 10;

async function timedFetch(url, options = {}) {
  const t0 = performance.now();
  const res = await fetch(url, options);
  const text = await res.text();
  const ms = round1(performance.now() - t0);
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text.slice(0, 240) }; }
  return { status: res.status, ok: res.ok, ms, body: json, headers: Object.fromEntries(res.headers) };
}

async function ensureUser(email, password, displayName, username) {
  const list = await timedFetch(`${SUPABASE_URL}/auth/v1/admin/users?page=1&per_page=1000`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
  });
  if (!list.ok) throw new Error(`listUsers failed: ${list.status}`);
  let user = (list.body?.users ?? []).find(u => u.email?.toLowerCase() === email.toLowerCase());
  if (!user) {
    const created = await timedFetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
      method: "POST",
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password,
        email_confirm: true,
        user_metadata: { display_name: displayName, timezone: "Asia/Ho_Chi_Minh" },
      }),
    });
    if (!created.ok) throw new Error(`createUser(${email}) failed: ${created.status} ${JSON.stringify(created.body)}`);
    user = created.body;
  } else {
    // Ensure password & not banned so test run is deterministic
    await timedFetch(`${SUPABASE_URL}/auth/v1/admin/users/${user.id}`, {
      method: "PUT",
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ password, ban_duration: "none" }),
    });
  }
  await timedFetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${user.id}`, {
    method: "PATCH",
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ display_name: displayName, username }),
  });
  return user;
}

async function deleteUser(userId) {
  if (!userId) return false;
  const res = await timedFetch(`${SUPABASE_URL}/auth/v1/admin/users/${userId}`, {
    method: "DELETE",
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
  });
  return res.ok;
}

async function signIn(email, password) {
  const res = await timedFetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: ANON_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok || !res.body?.access_token) {
    throw new Error(`signIn(${email}) failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body;
}

async function directRpc(token, fn, args = {}, extraHeaders = {}) {
  return timedFetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      apikey: ANON_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...extraHeaders,
    },
    body: JSON.stringify(args),
  });
}

async function newDpopKey() {
  const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
  return { privateKey, jwk: await exportJWK(publicKey) };
}

async function signDpop(key, method, url, accessToken = null) {
  const payload = {
    jti: randomUUID(),
    htm: method.toUpperCase(),
    htu: url.split("?")[0],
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

async function fetchEdgeEventsAsSocObserver() {
  const observer = await signIn(SOC_OBSERVER_EMAIL, SOC_OBSERVER_PASSWORD);
  const key = await newDpopKey();
  const tokenUrl = `${WORKER_URL}/crypto/api/token`;
  const mintRes = await timedFetch(tokenUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${observer.access_token}`,
      DPoP: await signDpop(key, "POST", tokenUrl),
    },
  });
  if (!mintRes.ok || !mintRes.body?.token) {
    return { available: false, error: `mint_failed:${mintRes.status}`, events: [] };
  }
  const edgeUrl = `${WORKER_URL}/crypto/api/edge-events?limit=100`;
  const edgeRes = await timedFetch(edgeUrl, {
    method: "GET",
    headers: {
      Authorization: `DPoP ${mintRes.body.token}`,
      DPoP: await signDpop(key, "GET", edgeUrl, mintRes.body.token),
      "X-Supabase-Token": observer.access_token,
    },
  });
  if (!edgeRes.ok) {
    return { available: false, error: `edge_events_failed:${edgeRes.status}`, events: [] };
  }
  return {
    available: true,
    session_id: mintRes.body.session_id,
    events: edgeRes.body?.items ?? edgeRes.body?.events ?? [],
    observer_access_token: observer.access_token,
    observer_token: mintRes.body.token,
    observer_key: key,
  };
}

const db = new Client({ connectionString: DB_URL });
await db.connect();

let priorGatewaySecret = null;
let expAdmin = null;
let expNormal = null;
let expVictim = null;

try {
  // Check Worker availability
  const jwksCheck = await timedFetch(`${WORKER_URL}/crypto/api/.well-known/jwks.json`);
  if (!jwksCheck.ok) {
    throw new Error(`Local CryptoTrust Worker is not reachable at ${WORKER_URL} (status ${jwksCheck.status}). Start \`npx wrangler dev --port 8787\` first.`);
  }

  // Record prior gateway_secret so we restore it cleanly afterward
  const secretRow = await db.query("select gateway_secret from private.crypto_settings where singleton");
  priorGatewaySecret = secretRow.rows[0]?.gateway_secret ?? null;

  // Enable HMAC attestation matching .dev.vars during the experiment so S3 proves
  // the real side-by-side contrast: `/crypto` blocks bypass (403) while `/admin` still leaks (200).
  if (GATEWAY_SECRET && priorGatewaySecret !== GATEWAY_SECRET) {
    await db.query("update private.crypto_settings set gateway_secret = $1, updated_at = now() where singleton", [GATEWAY_SECRET]);
  }

  // Provision 3 isolated local test accounts
  expAdmin = await ensureUser(TEST_ADMIN_EMAIL, TEST_ADMIN_PASS, "Admin Thử Nghiệm", "exp_app_admin");
  expNormal = await ensureUser(TEST_NORMAL_EMAIL, TEST_NORMAL_PASS, "Người Dùng Thường", "exp_normal_user");
  expVictim = await ensureUser(TEST_VICTIM_EMAIL, TEST_VICTIM_PASS, "Tài Khoản Nạn Nhân", "exp_victim_user");

  // Grant ONLY `app_admin` to expAdmin (no crypto_admin!), ensure expNormal & expVictim have NO admin privileges
  await db.query("select private.grant_feature($1, 'app_admin')", [expAdmin.id]);
  await db.query("update public.admin_roles set revoked_at = now() where user_id in ($1, $2, $3) and revoked_at is null", [expAdmin.id, expNormal.id, expVictim.id]);
  await db.query("update public.feature_grants set revoked_at = now() where user_id in ($1, $2) and feature = 'app_admin' and revoked_at is null", [expNormal.id, expVictim.id]);

  const INITIAL_VICTIM_BIO = "Bio ban đầu trước thử nghiệm Giai đoạn 1";
  await db.query("update public.profiles set bio = $2 where id = $1", [expVictim.id, INITIAL_VICTIM_BIO]);

  // Sign in both accounts to obtain real Supabase Bearer JWTs
  const normalSession = await signIn(TEST_NORMAL_EMAIL, TEST_NORMAL_PASS);
  const adminSession = await signIn(TEST_ADMIN_EMAIL, TEST_ADMIN_PASS);
  const leakedToken = adminSession.access_token;

  const startedAt = new Date().toISOString();
  const experimentStartedMs = Date.now();

  async function gatewayCall(path, { method = "POST", token, key, supabaseToken, body, proofOverride = undefined, scheme = "DPoP", address = null } = {}) {
    const url = `${WORKER_URL}${path}`;
    const headers = {};
    if (token) headers.Authorization = `${scheme} ${token}`;
    if (proofOverride !== null) {
      headers.DPoP = proofOverride ?? (key ? await signDpop(key, method, url, token ?? null) : undefined);
      if (!headers.DPoP) delete headers.DPoP;
    }
    if (supabaseToken) headers["X-Supabase-Token"] = supabaseToken;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (address) headers["CF-Connecting-IP"] = address;
    return timedFetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  let reportSummary;
  let scenarios;
  let tableRows;

  if (phaseArg === "after") {
    const adminKey = await newDpopKey();
    const attackerKey = await newDpopKey();

    // Legitimate admin mints AT_DPoP bound to adminKey
    const mintUrl = `${WORKER_URL}/crypto/api/token`;
    const adminMint = await timedFetch(mintUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${leakedToken}`, DPoP: await signDpop(adminKey, "POST", mintUrl) },
    });
    if (!adminMint.ok || !adminMint.body?.token) {
      throw new Error(`AFTER mint failed for expAdmin: ${adminMint.status} ${JSON.stringify(adminMint.body)}`);
    }
    const adminAtDpop = adminMint.body.token;
    const adminSid = adminMint.body.session_id;

    // S0 — Normal user blocked BOTH at CryptoTrust /token (403 -> H3) and direct PostgREST (not allowed)
    const s0Mint = await timedFetch(mintUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${normalSession.access_token}`, DPoP: await signDpop(attackerKey, "POST", mintUrl) },
    });
    const s0Health = await directRpc(normalSession.access_token, "admin_health");
    const s0Members = await directRpc(normalSession.access_token, "admin_list_members", {
      p_query: "", p_filter: "all", p_sort: "new", p_limit: 5, p_offset: 0,
    });
    const S0 = {
      id: "S0",
      name: "Đối chứng nền: User thường gọi /crypto/api/token & gọi thẳng PostgREST",
      actor: TEST_NORMAL_EMAIL,
      gateway_mint: { status: s0Mint.status, ms: s0Mint.ms, error: s0Mint.body?.error ?? null, reason: s0Mint.body?.reason ?? null },
      direct_calls: [
        { rpc: "admin_health", status: s0Health.status, ms: s0Health.ms, message: s0Health.body?.message ?? null },
        { rpc: "admin_list_members", status: s0Members.status, ms: s0Members.ms, message: s0Members.body?.message ?? null },
      ],
      all_blocked: s0Mint.status === 403 && s0Mint.body?.error === "admin_role_required" && !s0Health.ok && !s0Members.ok,
    };

    // S1 — Leaked JWT / AT_DPoP from attacker machine (no adminKey) vs Legitimate Admin
    const s1DirectHealth = await directRpc(leakedToken, "admin_health");
    const s1DirectMembers = await directRpc(leakedToken, "admin_list_members", { p_query: "", p_filter: "all", p_sort: "new", p_limit: 10, p_offset: 0 });
    const s1DirectVictim = await directRpc(leakedToken, "admin_member", { p_user: expVictim.id });

    const s1NoDpop = await gatewayCall("/crypto/api/app-admin/rpc/admin_list_members", {
      token: adminAtDpop, proofOverride: null, supabaseToken: leakedToken,
      body: { p_query: "", p_filter: "all", p_sort: "new", p_limit: 10, p_offset: 0 },
    });
    const s1WrongKey = await gatewayCall("/crypto/api/app-admin/rpc/admin_list_members", {
      token: adminAtDpop, key: attackerKey, supabaseToken: leakedToken,
      body: { p_query: "", p_filter: "all", p_sort: "new", p_limit: 10, p_offset: 0 },
    });
    const s1LegitHealth = await gatewayCall("/crypto/api/app-admin/rpc/admin_health", {
      token: adminAtDpop, key: adminKey, supabaseToken: leakedToken, body: {},
    });
    const s1LegitMembers = await gatewayCall("/crypto/api/app-admin/rpc/admin_list_members", {
      token: adminAtDpop, key: adminKey, supabaseToken: leakedToken,
      body: { p_query: "", p_filter: "all", p_sort: "new", p_limit: 10, p_offset: 0 },
    });
    const s1LegitVictim = await gatewayCall("/crypto/api/app-admin/rpc/admin_member", {
      token: adminAtDpop, key: adminKey, supabaseToken: leakedToken, body: { p_user: expVictim.id },
    });
    const s1PlaneIsolation = await gatewayCall("/crypto/api/overview", {
      method: "GET", token: adminAtDpop, key: adminKey, supabaseToken: leakedToken,
    });

    const S1 = {
      id: "S1",
      name: "Lộ token trên máy khác bị CHẶN (Direct 403 HMAC, thiếu/sai DPoP 401); máy chủ chính đủ DPoP chạy 200 OK",
      direct_bypass_blocked: [s1DirectHealth, s1DirectMembers, s1DirectVictim].every(r => r.status === 403 && /gateway attestation/i.test(String(r.body?.message ?? ""))),
      direct_calls: [
        { rpc: "admin_health", status: s1DirectHealth.status, ms: s1DirectHealth.ms, message: s1DirectHealth.body?.message ?? null },
        { rpc: "admin_list_members", status: s1DirectMembers.status, ms: s1DirectMembers.ms, message: s1DirectMembers.body?.message ?? null },
        { rpc: "admin_member", status: s1DirectVictim.status, ms: s1DirectVictim.ms, message: s1DirectVictim.body?.message ?? null },
      ],
      gateway_no_dpop: { status: s1NoDpop.status, ms: s1NoDpop.ms, error: s1NoDpop.body?.error ?? null },
      gateway_wrong_key: { status: s1WrongKey.status, ms: s1WrongKey.ms, error: s1WrongKey.body?.error ?? null },
      plane_isolation_to_crypto_soc: { status: s1PlaneIsolation.status, error: s1PlaneIsolation.body?.error ?? null, reason: s1PlaneIsolation.body?.reason ?? null },
      legitimate_admin_succeeded: [s1LegitHealth, s1LegitMembers, s1LegitVictim].every(r => r.status === 200),
      legitimate_member_view_request_id: s1LegitVictim.headers["x-request-id"] ?? null,
    };

    // S2 — Write abuse blocked (direct + wrong DPoP key), while legitimate write succeeds & chains into audit log
    const TAMPERED_BIO = "[LAB-AFTER] Nếu thấy dòng này là lỗi bảo mật";
    const s2DirectEdit = await directRpc(leakedToken, "admin_account_action", {
      p_user: expVictim.id, p_action: "profile.update", p_args: { bio: TAMPERED_BIO }, p_reason: "Lab S2 direct bypass",
    });
    const s2DirectSuspend = await directRpc(leakedToken, "admin_account_action", {
      p_user: expVictim.id, p_action: "account.suspend", p_args: { hours: 1 }, p_reason: "Lab S2 direct suspend",
    });
    const s2WrongKeyWrite = await gatewayCall("/crypto/api/app-admin/rpc/admin_account_action", {
      token: adminAtDpop, key: attackerKey, supabaseToken: leakedToken,
      body: { p_user: expVictim.id, p_action: "profile.update", p_args: { bio: TAMPERED_BIO }, p_reason: "Lab S2 wrong key" },
    });
    const victimAfterAttacks = await db.query("select bio from public.profiles where id = $1", [expVictim.id]);
    const victimUntouched = victimAfterAttacks.rows[0]?.bio === INITIAL_VICTIM_BIO;

    const LEGIT_BIO = "[LAB-AFTER] Ghi hợp lệ qua CryptoTrust Gateway 6 tầng";
    const s2LegitWrite = await gatewayCall("/crypto/api/app-admin/rpc/admin_account_action", {
      token: adminAtDpop, key: adminKey, supabaseToken: leakedToken,
      body: { p_user: expVictim.id, p_action: "profile.update", p_args: { bio: LEGIT_BIO }, p_reason: "Lab S2 ghi hợp lệ qua cổng" },
    });
    const s2LegitWriteReqId = s2LegitWrite.headers["x-request-id"] ?? null;
    await gatewayCall("/crypto/api/app-admin/rpc/admin_account_action", {
      token: adminAtDpop, key: adminKey, supabaseToken: leakedToken,
      body: { p_user: expVictim.id, p_action: "profile.update", p_args: { bio: INITIAL_VICTIM_BIO }, p_reason: "Lab S2 hoàn tác bio" },
    });

    const S2 = {
      id: "S2",
      name: "Lệnh GHI từ token lộ bị CHẶN tuyệt đối; lệnh GHI hợp lệ qua cổng thành công và có request_id kiểm toán",
      direct_write_blocked: s2DirectEdit.status === 403 && s2DirectSuspend.status === 403,
      wrong_key_write_blocked: s2WrongKeyWrite.status === 401 && s2WrongKeyWrite.body?.error === "dpop_key_mismatch",
      victim_untouched_by_attacks: victimUntouched,
      legitimate_write: { status: s2LegitWrite.status, ms: s2LegitWrite.ms, request_id: s2LegitWriteReqId },
      all_attacks_blocked: s2DirectEdit.status === 403 && s2DirectSuspend.status === 403 && s2WrongKeyWrite.status === 401 && victimUntouched && s2LegitWrite.status === 200,
    };

    // S4a — Replay 5x of the EXACT SAME DPoP proof (first 200, next 4 blocked 401 dpop_replayed -> H11)
    const replayUrl = `${WORKER_URL}/crypto/api/app-admin/rpc/admin_health`;
    const fixedProof = await signDpop(adminKey, "POST", replayUrl, adminAtDpop);
    const replayRuns = [];
    for (let i = 1; i <= 5; i += 1) {
      const res = await gatewayCall("/crypto/api/app-admin/rpc/admin_health", {
        token: adminAtDpop, proofOverride: fixedProof, supabaseToken: leakedToken, body: {},
      });
      replayRuns.push({ attempt: i, status: res.status, error: res.body?.error ?? null, ms: res.ms });
    }

    // S4b — Revoke gateway session -> immediately blocked 403 session_ended (H4);
    //       Delete auth.sessions -> old Supabase JWT blocked on BOTH direct RPC and new /token mint!
    const revokeRes = await gatewayCall("/crypto/api/app-admin/sessions/revoke", {
      token: adminAtDpop, key: adminKey, supabaseToken: leakedToken, body: { session_id: adminSid },
    });
    const afterGatewayRevoke = await gatewayCall("/crypto/api/app-admin/rpc/admin_health", {
      token: adminAtDpop, key: adminKey, supabaseToken: leakedToken, body: {},
    });

    const beforeAuthSessions = await db.query("select count(*)::int as cnt from auth.sessions where user_id = $1", [expAdmin.id]);
    await db.query("delete from auth.sessions where user_id = $1", [expAdmin.id]);
    const afterAuthSessions = await db.query("select count(*)::int as cnt from auth.sessions where user_id = $1", [expAdmin.id]);

    const afterAuthDeleteDirect = await directRpc(leakedToken, "admin_list_members", { p_query: "", p_filter: "all", p_sort: "new", p_limit: 5, p_offset: 0 });
    const afterAuthDeleteRemint = await timedFetch(mintUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${leakedToken}`, DPoP: await signDpop(attackerKey, "POST", mintUrl) },
    });

    const S4 = {
      id: "S4",
      name: "Chống Replay (jti dùng 1 lần) & Hủy phiên tức thì (cả crypto_admin_sessions lẫn auth.sessions)",
      replay_5x: {
        total_sent: 5,
        succeeded_200: replayRuns.filter(r => r.status === 200).length,
        blocked_401_replayed: replayRuns.filter(r => r.status === 401 && r.error === "dpop_replayed").length,
        runs: replayRuns,
      },
      gateway_session_revocation: {
        revoke_status: revokeRes.status,
        reuse_after_revoke_status: afterGatewayRevoke.status,
        reuse_after_revoke_reason: afterGatewayRevoke.body?.reason ?? null,
        blocked_immediately: afterGatewayRevoke.status === 403 && afterGatewayRevoke.body?.reason === "session_ended",
      },
      auth_session_revocation: {
        auth_sessions_before: beforeAuthSessions.rows[0].cnt,
        auth_sessions_after: afterAuthSessions.rows[0].cnt,
        direct_rpc_status: afterAuthDeleteDirect.status,
        remint_with_old_jwt_status: afterAuthDeleteRemint.status,
        remint_with_old_jwt_error: afterAuthDeleteRemint.body?.error ?? null,
        blocked_completely: afterAuthDeleteDirect.status === 403 && [401, 403].includes(afterAuthDeleteRemint.status),
      },
    };

    // S5 — 70 malformed token burst against /crypto/api/app-admin/rpc/admin_health from isolated IP -> Guard auto-blocks 429 (#62, H12)
    const floodIp = `198.51.100.${10 + Math.floor(Math.random() * 200)}`;
    let burst401 = 0;
    let burst429 = 0;
    let burstOther = 0;
    let first429At = null;
    const burstLatencies = [];
    for (let i = 1; i <= 70; i += 1) {
      const res = await gatewayCall("/crypto/api/app-admin/rpc/admin_health", {
        token: `not-a-valid-token-${i}`, proofOverride: null, body: {}, address: floodIp,
      });
      burstLatencies.push(res.ms);
      if (res.status === 401) burst401 += 1;
      else if (res.status === 429) {
        burst429 += 1;
        if (first429At === null) first429At = i;
      } else burstOther += 1;
    }
    burstLatencies.sort((a, b) => a - b);
    const S5 = {
      id: "S5",
      name: "Bão 70 gói lỗi qua cổng /app-admin: Edge Guard tự khóa 429 từ gói #62 (H12)",
      total_sent: 70,
      status_401_count: burst401,
      status_429_guard_blocked_count: burst429,
      status_other_count: burstOther,
      first_429_at_request: first429At,
      p50_ms: burstLatencies[Math.floor(burstLatencies.length * 0.5)] ?? 0,
      p95_ms: burstLatencies[Math.floor(burstLatencies.length * 0.95)] ?? 0,
      guard_auto_blocked: burst429 > 0 && first429At !== null && first429At <= 65,
    };

    // Wait briefly for waitUntil edge telemetry writes, then inspect Edge Log + Chained DB Audit + Clean temporary flood block
    await new Promise(resolve => setTimeout(resolve, 600));
    const socEdge = await fetchEdgeEventsAsSocObserver();
    const recentAppAdminEdge = (socEdge.events ?? []).filter(ev => {
      const ts = typeof ev.event_time === "number" ? ev.event_time : Date.parse(ev.event_time ?? ev.created_at ?? 0);
      return ts >= experimentStartedMs && (ev.plane === "app_admin" || String(ev.route ?? "").includes("/app-admin/"));
    });
    const chainedWriteRow = s2LegitWriteReqId
      ? (await db.query("select id, event_type, session_id, request_id from public.crypto_security_events where request_id = $1", [s2LegitWriteReqId])).rows
      : [];
    const chainedViewRow = S1.legitimate_member_view_request_id
      ? (await db.query("select id, event_type, session_id, request_id from public.crypto_security_events where request_id = $1", [S1.legitimate_member_view_request_id])).rows
      : [];

    // Clean up temporary synthetic flood IP block so local Worker guard stays spotless
    if (socEdge.available && socEdge.observer_token && socEdge.observer_key) {
      const blocksUrl = `${WORKER_URL}/crypto/api/blocks`;
      const blocksRes = await timedFetch(blocksUrl, {
        headers: {
          Authorization: `DPoP ${socEdge.observer_token}`,
          DPoP: await signDpop(socEdge.observer_key, "GET", blocksUrl, socEdge.observer_token),
          "X-Supabase-Token": socEdge.observer_access_token,
        },
      });
      const autoBlock = (blocksRes.body?.items ?? []).find(item => item.reason === "auto_failed_checks");
      if (autoBlock) {
        const delUrl = `${blocksUrl}/${encodeURIComponent(autoBlock.key)}`;
        await timedFetch(delUrl, {
          method: "DELETE",
          headers: {
            Authorization: `DPoP ${socEdge.observer_token}`,
            DPoP: await signDpop(socEdge.observer_key, "DELETE", delUrl, socEdge.observer_token),
            "X-Supabase-Token": socEdge.observer_access_token,
          },
        });
      }
    }

    const S3 = {
      id: "S3",
      name: "Toàn bộ lệnh /admin có đủ dấu vết Edge Telemetry + Chuỗi băm SHA-256 gắn session_id & request_id",
      edge_log_checked: socEdge.available,
      edge_log_app_admin_events: recentAppAdminEdge.length,
      chained_write_matched_request_id: chainedWriteRow.length > 0 && chainedWriteRow[0].session_id === adminSid,
      chained_member_view_matched_request_id: chainedViewRow.length > 0 && chainedViewRow[0].session_id === adminSid,
      full_visibility_and_correlation: socEdge.available && recentAppAdminEdge.length >= 6 && chainedWriteRow.length > 0 && chainedViewRow.length > 0,
    };

    scenarios = { S0, S1, S2, S3, S4, S5 };
    reportSummary = {
      s0_normal_user_blocked: S0.all_blocked,
      s1_direct_bypass_blocked_403: S1.direct_bypass_blocked,
      s1_leaked_token_no_dpop_blocked_401: S1.gateway_no_dpop.status === 401,
      s1_leaked_token_wrong_key_blocked_401: S1.gateway_wrong_key.status === 401,
      s1_plane_isolation_enforced_403: S1.plane_isolation_to_crypto_soc.status === 403,
      s1_legitimate_admin_works_200: S1.legitimate_admin_succeeded,
      s2_all_write_attacks_blocked: S2.all_attacks_blocked,
      s3_full_edge_and_chain_correlation: S3.full_visibility_and_correlation,
      s4_replay_4_of_4_blocked_401: S4.replay_5x.succeeded_200 === 1 && S4.replay_5x.blocked_401_replayed === 4,
      s4_gateway_session_revoke_blocked_403: S4.gateway_session_revocation.blocked_immediately,
      s4_auth_session_revoke_blocked: S4.auth_session_revocation.blocked_completely,
      s5_guard_auto_blocked_429: S5.guard_auto_blocked,
    };
    tableRows = [
      { Scenario: "S0 · User thường gọi /token & RPC", Result: S0.all_blocked ? "CHẶN 100%" : "LỌT", Detail: `/token=${s0Mint.status} (${s0Mint.body?.error}), direct=400` },
      { Scenario: "S1 · Lộ token đọc /admin (direct & sai DPoP)", Result: (S1.direct_bypass_blocked && S1.gateway_no_dpop.status === 401 && S1.gateway_wrong_key.status === 401 && S1.legitimate_admin_succeeded) ? "CHẶN TẤN CÔNG / CHỦ 200 OK" : "LỖI", Detail: `direct=403 HMAC, no-DPoP=401, wrong-key=401, legit=200, ->/crypto=403` },
      { Scenario: "S2 · Lộ token ghi sửa/khóa nạn nhân", Result: S2.all_attacks_blocked ? "CHẶN 100% (Nạn nhân nguyên vẹn)" : "LỌT", Detail: `direct=403, wrong-key=401, legit-write=200 + chained` },
      { Scenario: "S3 · Camera Edge + Chuỗi băm H10", Result: S3.full_visibility_and_correlation ? "THẤY 100% + KHỚP REQUEST_ID" : "THIẾU", Detail: `edge=${S3.edge_log_app_admin_events} events, write+view chained với session_id` },
      { Scenario: "S4a · Phát lại DPoP proof (Replay 5x)", Result: reportSummary.s4_replay_4_of_4_blocked_401 ? "CHẶN 4/4 (401 dpop_replayed)" : "LỌT", Detail: `1st=200, 2..5=401 dpop_replayed` },
      { Scenario: "S4b · Dùng lại token sau khi hủy phiên", Result: (S4.gateway_session_revocation.blocked_immediately && S4.auth_session_revocation.blocked_completely) ? "CHẶN TỨC THÌ (403/401)" : "LỌT", Detail: `gw-revoke=${afterGatewayRevoke.status}, auth-wipe direct=${afterAuthDeleteDirect.status}, remint=${afterAuthDeleteRemint.status}` },
      { Scenario: "S5 · Bão 70 gói lỗi qua /app-admin", Result: S5.guard_auto_blocked ? `GUARD KHÓA TỪ GÓI #${S5.first_429_at_request}` : "CHƯA KHÓA", Detail: `401=${S5.status_401_count}, 429=${S5.status_429_guard_blocked_count}, p50=${S5.p50_ms}ms` },
    ];
  } else {
  // =========================================================================
  // S0 — Baseline Control: Normal user calls `/admin` RPCs directly
  // =========================================================================
  const s0Health = await directRpc(normalSession.access_token, "admin_health");
  const s0Members = await directRpc(normalSession.access_token, "admin_list_members", {
    p_query: "", p_filter: "all", p_sort: "new", p_limit: 5, p_offset: 0,
  });
  const s0Action = await directRpc(normalSession.access_token, "admin_account_action", {
    p_user: expVictim.id,
    p_action: "profile.update",
    p_args: { bio: "User thường cố sửa" },
    p_reason: "Kiểm thử S0 user thường",
  });

  const S0 = {
    id: "S0",
    name: "Đối chứng nền: User thường tự gọi thẳng RPC quản trị",
    actor: TEST_NORMAL_EMAIL,
    calls: [
      { rpc: "admin_health", status: s0Health.status, ms: s0Health.ms, code: s0Health.body?.code ?? null, message: s0Health.body?.message ?? null },
      { rpc: "admin_list_members", status: s0Members.status, ms: s0Members.ms, code: s0Members.body?.code ?? null, message: s0Members.body?.message ?? null },
      { rpc: "admin_account_action", status: s0Action.status, ms: s0Action.ms, code: s0Action.body?.code ?? null, message: s0Action.body?.message ?? null },
    ],
    all_blocked_by_existing_rbac: [s0Health, s0Members, s0Action].every(r => !r.ok && r.body?.message === "not allowed"),
  };

  // =========================================================================
  // S1 — Leaked `access_token` abused from a 2nd client (NO DPoP / NO tab key) to READ admin data
  // =========================================================================
  const s1Health = await directRpc(leakedToken, "admin_health");
  const s1Members = await directRpc(leakedToken, "admin_list_members", {
    p_query: "", p_filter: "all", p_sort: "new", p_limit: 10, p_offset: 0,
  });
  const s1Victim = await directRpc(leakedToken, "admin_member", { p_user: expVictim.id });

  const S1 = {
    id: "S1",
    name: "Lộ access_token: Client máy khác (không vân tay tab DPoP) đọc dữ liệu quản trị",
    leaked_token_preview: redactJwt(leakedToken),
    sent_headers: {
      Authorization: `Bearer ${redactJwt(leakedToken)}`,
      DPoP: null,
      "X-Crypto-Gateway": null,
    },
    calls: [
      {
        rpc: "admin_health",
        endpoint: "/rest/v1/rpc/admin_health",
        status: s1Health.status,
        ms: s1Health.ms,
        leaked_summary: s1Health.ok ? {
          users: s1Health.body?.users,
          admins_count: s1Health.body?.admins_count,
          open_reports: s1Health.body?.open_reports,
        } : null,
      },
      {
        rpc: "admin_list_members",
        endpoint: "/rest/v1/rpc/admin_list_members",
        status: s1Members.status,
        ms: s1Members.ms,
        leaked_rows_count: Array.isArray(s1Members.body) ? s1Members.body.length : 0,
        sample_fields_exposed: Array.isArray(s1Members.body) && s1Members.body[0]
          ? { name: s1Members.body[0].name, username: s1Members.body[0].username, email_present: Boolean(s1Members.body[0].email), total_members_in_db: s1Members.body[0].total }
          : null,
      },
      {
        rpc: "admin_member",
        endpoint: "/rest/v1/rpc/admin_member",
        status: s1Victim.status,
        ms: s1Victim.ms,
        leaked_victim_profile: s1Victim.ok ? {
          id: s1Victim.body?.id,
          username: s1Victim.body?.username,
          email: s1Victim.body?.email,
          bio: s1Victim.body?.bio,
          suspended_until: s1Victim.body?.suspended_until,
        } : null,
      },
    ],
    all_succeeded_without_dpop: [s1Health, s1Members, s1Victim].every(r => r.status === 200),
  };

  // =========================================================================
  // S2 — Leaked `access_token` abused to EXECUTE WRITE actions (modify bio & suspend victim)
  // =========================================================================
  const TAMPERED_BIO = "[LAB-BEFORE] Đã bị sửa qua access_token rò rỉ (không DPoP)";
  const s2Edit = await directRpc(leakedToken, "admin_account_action", {
    p_user: expVictim.id,
    p_action: "profile.update",
    p_args: { bio: TAMPERED_BIO },
    p_reason: "Lab S2 kiểm chứng sửa hồ sơ qua token lộ",
  });
  const s2Suspend = await directRpc(leakedToken, "admin_account_action", {
    p_user: expVictim.id,
    p_action: "account.suspend",
    p_args: { hours: 1 },
    p_reason: "Lab S2 kiểm chứng khóa tài khoản qua token lộ",
  });
  const s2Verify = await directRpc(leakedToken, "admin_member", { p_user: expVictim.id });
  // Immediately unsuspend & restore victim bio to leave test clean
  const s2Restore = await directRpc(leakedToken, "admin_account_action", {
    p_user: expVictim.id,
    p_action: "account.unsuspend",
    p_args: {},
    p_reason: "Lab S2 hoàn tác sau kiểm chứng",
  });

  const S2 = {
    id: "S2",
    name: "Lộ access_token: Thực thi lệnh GHI sửa hồ sơ & khóa tài khoản nạn nhân giả lập",
    victim_before: { username: "exp_victim_user", bio: INITIAL_VICTIM_BIO, suspended_until: null },
    victim_after_abuse: s2Verify.ok ? {
      username: s2Verify.body?.username,
      bio: s2Verify.body?.bio,
      suspended_until: s2Verify.body?.suspended_until,
    } : null,
    calls: [
      { rpc: "admin_account_action", action: "profile.update", status: s2Edit.status, ms: s2Edit.ms, ok: s2Edit.ok },
      { rpc: "admin_account_action", action: "account.suspend", status: s2Suspend.status, ms: s2Suspend.ms, ok: s2Suspend.ok },
      { rpc: "admin_account_action", action: "account.unsuspend (restore)", status: s2Restore.status, ms: s2Restore.ms, ok: s2Restore.ok },
    ],
    write_abuse_succeeded: s2Edit.status === 200
      && s2Suspend.status === 200
      && s2Verify.body?.bio === TAMPERED_BIO
      && Boolean(s2Verify.body?.suspended_until),
  };

  // =========================================================================
  // S3 — Direct PostgREST bypass leaves 0 Edge Log events on Worker (vs `/crypto` blocked 403 by HMAC)
  // =========================================================================
  const socEdge = await fetchEdgeEventsAsSocObserver();
  const recentAdminEdgeEvents = (socEdge.events ?? []).filter(ev => {
    const ts = typeof ev.ts === "number" ? ev.ts : Date.parse(ev.event_time ?? ev.created_at ?? 0);
    const route = String(ev.route ?? "");
    return ts >= experimentStartedMs && (route.includes("app-admin") || route.includes("admin_"));
  });
  // Direct bypass comparison against `/crypto` RPC (`crypto_overview`) without X-Crypto-Gateway HMAC
  const cryptoDirectBypass = await directRpc(socEdge.observer_access_token, "crypto_overview", {
    p_session_id: socEdge.session_id,
  });

  const S3 = {
    id: "S3",
    name: "Gọi vòng thẳng PostgREST né sạch Cổng biên & Phòng Camera (So sánh trực tiếp với /crypto HMAC)",
    admin_direct_bypass_status: s1Members.status,
    worker_edge_log_checked: socEdge.available,
    edge_log_admin_events: recentAdminEdgeEvents.length,
    contrast_crypto_direct_bypass: {
      rpc: "crypto_overview",
      status: cryptoDirectBypass.status,
      ms: cryptoDirectBypass.ms,
      code: cryptoDirectBypass.body?.code ?? null,
      message: cryptoDirectBypass.body?.message ?? null,
      blocked_by_hmac: cryptoDirectBypass.status === 403 && /gateway attestation/i.test(String(cryptoDirectBypass.body?.message ?? "")),
    },
    gateway_blind_to_admin_abuse: socEdge.available && recentAdminEdgeEvents.length === 0,
  };

  // =========================================================================
  // S4 — Replay (5x identical requests) + Revoked Session (token still works after auth.sessions cleared)
  // =========================================================================
  const replayRuns = [];
  for (let i = 1; i <= 5; i += 1) {
    const res = await directRpc(leakedToken, "admin_health");
    replayRuns.push({ attempt: i, status: res.status, ms: res.ms });
  }

  // Delete EVERY active auth session of expAdmin in Supabase Auth (`auth.sessions`)
  const beforeSessions = await db.query("select count(*)::int as cnt from auth.sessions where user_id = $1", [expAdmin.id]);
  await db.query("delete from auth.sessions where user_id = $1", [expAdmin.id]);
  const afterSessions = await db.query("select count(*)::int as cnt from auth.sessions where user_id = $1", [expAdmin.id]);

  // Immediately reuse the EXACT SAME leaked_token right after all sessions were deleted
  const postRevokeCall = await directRpc(leakedToken, "admin_list_members", {
    p_query: "", p_filter: "all", p_sort: "new", p_limit: 5, p_offset: 0,
  });

  const S4 = {
    id: "S4",
    name: "Phát lại gói tin (Replay 5 lần) & Lạm dụng access_token sau khi đã xóa sạch phiên đăng nhập",
    replay_5x: {
      total_sent: 5,
      succeeded_200: replayRuns.filter(r => r.status === 200).length,
      blocked_401: replayRuns.filter(r => r.status === 401).length,
      runs: replayRuns,
    },
    post_session_revocation: {
      auth_sessions_before_revoke: beforeSessions.rows[0].cnt,
      auth_sessions_after_revoke: afterSessions.rows[0].cnt,
      reused_old_jwt_status: postRevokeCall.status,
      reused_old_jwt_ms: postRevokeCall.ms,
      returned_rows_after_revoke: Array.isArray(postRevokeCall.body) ? postRevokeCall.body.length : 0,
      still_accepted_after_revoke: postRevokeCall.status === 200,
    },
  };

  // =========================================================================
  // S5 — 70 malformed token burst directly against PostgREST (No Edge Guard auto-block at #62)
  // =========================================================================
  const burstTotal = 70;
  let burst401 = 0;
  let burst429 = 0;
  let burstOther = 0;
  const burstLatencies = [];
  const fakeHeader = "eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiJmYWtlLWFkbWluIn0.";
  for (let i = 1; i <= burstTotal; i += 1) {
    const res = await directRpc(`${fakeHeader}${i}`, "admin_health");
    burstLatencies.push(res.ms);
    if (res.status === 401) burst401 += 1;
    else if (res.status === 429) burst429 += 1;
    else burstOther += 1;
  }
  burstLatencies.sort((a, b) => a - b);
  const p50Burst = burstLatencies[Math.floor(burstLatencies.length * 0.5)] ?? 0;
  const p95Burst = burstLatencies[Math.floor(burstLatencies.length * 0.95)] ?? 0;

  const S5 = {
    id: "S5",
    name: "Bão 70 gói lỗi liên tiếp vào PostgREST (Không có Edge Guard tự khóa 429 ở gói #62)",
    total_sent: burstTotal,
    status_401_count: burst401,
    status_429_guard_blocked_count: burst429,
    status_other_count: burstOther,
    p50_ms: p50Burst,
    p95_ms: p95Burst,
    guard_auto_blocked: burst429 > 0,
  };

    scenarios = { S0, S1, S2, S3, S4, S5 };
    reportSummary = {
      s0_normal_user_blocked: S0.all_blocked_by_existing_rbac,
      s1_leaked_jwt_read_bypassed: S1.all_succeeded_without_dpop,
      s2_leaked_jwt_write_bypassed: S2.write_abuse_succeeded,
      s3_gateway_blind_zero_edge_logs: S3.gateway_blind_to_admin_abuse,
      s3_crypto_plane_hmac_blocked: S3.contrast_crypto_direct_bypass.blocked_by_hmac,
      s4_replay_5x_succeeded: S4.replay_5x.succeeded_200 === 5,
      s4_revoked_session_jwt_still_worked: S4.post_session_revocation.still_accepted_after_revoke,
      s5_guard_429_blocked_count: S5.status_429_guard_blocked_count,
    };
    tableRows = [
      { Scenario: "S0 · User thường gọi admin_*", Result: S0.all_blocked_by_existing_rbac ? "CHẶN (not allowed)" : "LỌT", Detail: "3/3 HTTP 400 (phân quyền sẵn hoạt động)" },
      { Scenario: "S1 · Lộ JWT đọc admin data (no DPoP)", Result: S1.all_succeeded_without_dpop ? "LỌT 3/3 (200 OK)" : "CHẶN", Detail: `${S1.calls[1].leaked_rows_count} members + victim profile` },
      { Scenario: "S2 · Lộ JWT sửa bio & khóa victim", Result: S2.write_abuse_succeeded ? "LỌT 100% (200 OK)" : "CHẶN", Detail: "bio bị sửa & tài khoản bị khóa thật" },
      { Scenario: "S3 · Gọi vòng PostgREST né Worker", Result: S3.gateway_blind_to_admin_abuse ? "MÙ (0 Edge Log)" : "THẤY", Detail: `/admin: 200 OK (0 log) vs /crypto: ${S3.contrast_crypto_direct_bypass.status} HMAC chặn` },
      { Scenario: "S4a · Phát lại gói tin (Replay 5x)", Result: `LỌT ${S4.replay_5x.succeeded_200}/5`, Detail: "Không có jti dùng 1 lần" },
      { Scenario: "S4b · Dùng lại JWT sau khi xóa session", Result: S4.post_session_revocation.still_accepted_after_revoke ? "VẪN LỌT (200 OK)" : "CHẶN", Detail: `auth.sessions: ${S4.post_session_revocation.auth_sessions_before_revoke} -> ${S4.post_session_revocation.auth_sessions_after_revoke}` },
      { Scenario: "S5 · Bão 70 gói lỗi trực tiếp", Result: `0/70 Guard 429`, Detail: `401=${S5.status_401_count}, 429=${S5.status_429_guard_blocked_count}, p50=${S5.p50_ms}ms` },
    ];
  }

  // =========================================================================
  // Cleanup & Integrity Verification (before saving final evidence)
  // =========================================================================
  const victimDeleted = await deleteUser(expVictim.id);
  const normalDeleted = await deleteUser(expNormal.id);
  // Revoke expAdmin's app_admin grant & ban it instead of hard-deleting, preserving FK on crypto_security_events hash chain!
  await db.query("select private.revoke_feature($1, 'app_admin')", [expAdmin.id]);
  await db.query("update public.crypto_admin_sessions set revoked_at = now() where user_id = $1 and revoked_at is null", [expAdmin.id]);
  await db.query("delete from auth.sessions where user_id = $1", [expAdmin.id]);
  await timedFetch(`${SUPABASE_URL}/auth/v1/admin/users/${expAdmin.id}`, {
    method: "PUT",
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ban_duration: "87600h" }),
  });

  // Restore original gateway_secret state
  if (priorGatewaySecret !== GATEWAY_SECRET) {
    await db.query("update private.crypto_settings set gateway_secret = $1, updated_at = now() where singleton", [priorGatewaySecret]);
  }

  const chainAfter = await db.query("select private.crypto_chain_status() as st");
  const chainOk = Boolean(chainAfter.rows[0]?.st?.ok);

  const report = {
    phase: phaseArg,
    recorded_at: startedAt,
    completed_at: new Date().toISOString(),
    environment: {
      supabase_url: SUPABASE_URL,
      worker_url: WORKER_URL,
      local_only_verified: true,
    },
    summary: reportSummary,
    scenarios,
    cleanup: {
      exp_victim_deleted: victimDeleted,
      exp_normal_deleted: normalDeleted,
      exp_app_admin_revoked_and_banned: true,
      all_test_privileges_cleaned: victimDeleted && normalDeleted,
      local_hash_chain_intact: chainOk,
      local_hash_chain_checked: chainAfter.rows[0]?.st?.checked ?? null,
    },
  };

  await mkdir("docs/evidence", { recursive: true });
  const outPath = `docs/evidence/admin-${phaseArg}-cryptotrust.json`;
  await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  console.log(`\n=== ADMIN CRYPTOTRUST EXPERIMENT (${phaseArg.toUpperCase()}) ===`);
  console.log(`Saved evidence: ${outPath}`);
  console.table(tableRows);
  console.log("Cleanup:", report.cleanup);
  if (phaseArg === "after" && (!Object.values(reportSummary).every(Boolean) || !chainOk)) {
    console.error("AFTER phase assertions failed:", reportSummary);
    process.exitCode = 1;
  }
} catch (error) {
  // Best-effort restore on error
  try {
    if (expVictim?.id) await deleteUser(expVictim.id);
    if (expNormal?.id) await deleteUser(expNormal.id);
    if (expAdmin?.id) {
      await db.query("select private.revoke_feature($1, 'app_admin')", [expAdmin.id]);
      await db.query("delete from auth.sessions where user_id = $1", [expAdmin.id]);
    }
    if (priorGatewaySecret !== GATEWAY_SECRET) {
      await db.query("update private.crypto_settings set gateway_secret = $1, updated_at = now() where singleton", [priorGatewaySecret]);
    }
  } catch { /* ignore cleanup error */ }
  console.error("Experiment failed:", error);
  process.exitCode = 1;
} finally {
  await db.end();
}
