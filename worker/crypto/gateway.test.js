import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { SignJWT, calculateJwkThumbprint, decodeProtectedHeader, exportJWK, generateKeyPair } from "jose";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { execution, namespace } from "../testing/durable.js";
import { CryptoGuard, CryptoKeyStore, CryptoTelemetry, handleCryptoRequest } from "./gateway.js";
import { p1363ToDer, sha256, verifyTreeHead } from "./transparency.js";

// The whole gateway, with the real guard and log classes over in-memory SQLite and a stand-in for
// Supabase. Each test starts with empty counters and a fresh signing key.

const ORIGIN = "https://gateway.test";
const SUPABASE = "https://supabase.test";
const ADMIN = { id: "11111111-1111-4111-8111-111111111111", token: "" };
const NORMAL = { id: "22222222-2222-4222-8222-222222222222", token: "" };
const APP_ADMIN = { id: "33333333-3333-4333-8333-333333333333", token: "" };
let supabaseKeys;

// Sign-in tokens as the Supabase Auth server issues them (ES256, published in its JWKS).
async function supabaseToken(sub, { alg = "ES256", claims = {}, key = supabaseKeys.privateKey, kid = "supabase-test" } = {}) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ role: "authenticated", session_id: crypto.randomUUID(), ...claims })
    .setProtectedHeader({ alg, typ: "JWT", kid })
    .setIssuer(`${SUPABASE}/auth/v1`).setAudience("authenticated").setSubject(sub)
    .setIssuedAt(now).setExpirationTime(now + 3600)
    .sign(key);
}

beforeAll(async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  supabaseKeys = { privateKey: pair.privateKey, jwks: { keys: [{ ...(await exportJWK(pair.publicKey)), kid: "supabase-test", alg: "ES256", use: "sig" }] } };
  for (const account of [ADMIN, NORMAL, APP_ADMIN]) account.token = await supabaseToken(account.id);
});

let env;
let exec;
let logged;
let rpcCalls;
let dbCalls;
let fnCalls;
let gwCalls;
let store;

async function newKey() {
  const pair = await generateKeyPair("ES256", { extractable: true });
  return { privateKey: pair.privateKey, jwk: await exportJWK(pair.publicKey) };
}

async function proofFor(key, method, url, accessToken, overrides = {}) {
  const payload = { jti: crypto.randomUUID(), htm: method, htu: url.split("?")[0], iat: Math.floor(Date.now() / 1000), ...overrides };
  if (accessToken) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(accessToken));
    payload.ath = Buffer.from(digest).toString("base64url");
  }
  return new SignJWT(payload).setProtectedHeader({ typ: "dpop+jwt", alg: "ES256", jwk: key.jwk }).sign(key.privateKey);
}

async function send(path, { method = "GET", headers = {}, body, address = "203.0.113.7" } = {}) {
  const response = await handleCryptoRequest(new Request(`${ORIGIN}${path}`, { method, headers: { "cf-connecting-ip": address, ...headers }, body }), env, exec);
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers, trace: JSON.parse(response.headers.get("x-decision-trace") ?? "[]") };
}

async function mint(key, account = ADMIN) {
  const url = `${ORIGIN}/crypto/api/token`;
  return send("/crypto/api/token", { method: "POST", headers: { Authorization: `Bearer ${account.token}`, DPoP: await proofFor(key, "POST", url, account.token) } });
}

/** A sandbox token (its own audience) for the holder of an admin token and its key. */
async function sandboxToken(key, token) {
  const issued = await asAdmin(key, token, "/crypto/api/sandbox/token", { method: "POST" });
  expect(issued.status).toBe(200);
  return issued.body.token;
}

/** The reason the edge log recorded for a refused request (the caller itself is told only "unauthorized"). */
async function loggedReason(key, token, answer) {
  await exec.settle();
  const events = await asAdmin(key, token, "/crypto/api/edge-events?limit=500");
  return events.body.items.find(item => item.request_id === answer.headers.get("x-request-id"))?.reason ?? null;
}

async function asAdmin(key, token, path, { method = "GET", body, proof, scheme = "DPoP", address, account = ADMIN } = {}) {
  return send(path, {
    method,
    body,
    address,
    headers: {
      Authorization: `${scheme} ${token}`,
      ...(proof === null ? {} : { DPoP: proof ?? await proofFor(key, method, `${ORIGIN}${path}`, token) }),
      "X-Supabase-Token": account.token,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
  });
}

beforeEach(async () => {
  const signing = await generateKeyPair("ES256", { extractable: true });
  env = {
    SUPABASE_URL: SUPABASE,
    SUPABASE_PUBLISHABLE_KEY: "publishable",
    CRYPTO_ADMIN_PRIVATE_JWK: JSON.stringify(await exportJWK(signing.privateKey)),
    CRYPTO_ADMIN_KID: `test-${crypto.randomUUID().slice(0, 8)}`,
  };
  env.CRYPTO_GUARD = namespace(CryptoGuard, env);
  env.CRYPTO_TELEMETRY = namespace(CryptoTelemetry, env);
  exec = execution();
  logged = [];
  rpcCalls = [];
  dbCalls = [];
  fnCalls = [];
  gwCalls = [];
  // A small stand-in for the evidence store: detections by fingerprint, chained events and batches.
  store = { detections: new Map(), events: [], sealedUntil: 0, batches: new Map(), marks: [], registered: [], sessionEnded: false };
  const hashOf = text => createHash("sha256").update(text).digest("hex");
  store.addEvents = count => {
    for (let index = 0; index < count; index += 1) store.events.push({ id: store.events.length + 1, hash: hashOf(`event-${store.events.length + 1}`) });
  };
  const handlers = {
    crypto_sweep_input: () => ({ since: "1970-01-01T00:00:00Z", rules: [], events: [] }),
    crypto_record_detections: ({ p_items: items }) => {
      const fresh = items.filter(item => !store.detections.has(item.fingerprint));
      for (const item of fresh) store.detections.set(item.fingerprint, item);
      return { inserted: fresh.length, skipped: items.length - fresh.length, ids: fresh.map((_, index) => index + 1), rules: [...new Set(fresh.map(item => item.rule_id))], chain: { ok: true, checked: store.events.length, first_bad_event_id: null } };
    },
    crypto_audit_pending: ({ p_limit: limit }) => {
      const pending = store.events.filter(event => event.id > store.sealedUntil);
      const taken = pending.slice(0, limit);
      return {
        sealed_until: store.sealedUntil, from_event_id: taken[0]?.id ?? null, to_event_id: taken.at(-1)?.id ?? null, count: taken.length,
        hashes: taken.map(event => event.hash), head_hash: taken.at(-1)?.hash ?? null, pending_total: pending.length,
        oldest_pending_at: pending.length ? new Date(Date.now() - 7_200_000).toISOString() : null,
      };
    },
    crypto_record_batch: args => {
      const id = crypto.randomUUID();
      store.batches.set(id, { ...args, id });
      store.sealedUntil = args.p_to;
      return { id, from_event_id: args.p_from, to_event_id: args.p_to, count: args.p_count, root_hash: args.p_root, kid: args.p_kid };
    },
    crypto_audit_batch: ({ p_batch_id: id }) => {
      const batch = store.batches.get(id);
      const range = store.events.filter(event => event.id >= batch.p_from && event.id <= batch.p_to);
      return { id, from_event_id: batch.p_from, to_event_id: batch.p_to, root_hash: batch.p_root, signature: batch.p_signature, kid: batch.p_kid, hashes: range.map(event => event.hash), head_hash: range.at(-1)?.hash };
    },
    crypto_mark_batch: args => { store.marks.push(args); return { ok: args.p_ok, detection_id: args.p_ok ? null : 99 }; },
    crypto_register_keys: args => { store.registered.push(args.p_keys); return { changed: [] }; },
    crypto_merkle_head: args => store.merkleHead?.(args) ?? { tree_size: 0, root_hash: null, since: args.p_since ?? null, consistency: null },
    crypto_record_sth: args => {
      store.sths = store.sths ?? [];
      const row = { id: store.sths.length + 1, tree_size: args.p_tree_size, timestamp: args.p_timestamp_ms, sha256_root_hash: args.p_root_hash, tree_head_signature: args.p_signature, kid: args.p_kid, alg: args.p_alg };
      store.sths.push(row);
      return { id: row.id, tree_size: row.tree_size, root_hash: row.sha256_root_hash };
    },
    crypto_redact_event: args => ({ event_id: args.p_event_id, redacted: true, reason: args.p_reason }),
    crypto_audit_export: args => ({ schema: "crypto-audit-export/v2", head: { event_id: 1, hash: "a".repeat(64), leaf_index: 0 }, events: [], sths: store.sths ?? [], from: args.p_from, limit: args.p_limit }),
    crypto_public_sth: () => store.sths?.at(-1) ?? {},
    crypto_public_consistency: args => ({ consistency: store.publicConsistency?.(args) ?? [] }),
    crypto_public_inclusion: args => store.publicInclusion?.(args) ?? { leaf_index: 0, audit_path: [] },
    crypto_find_soc_session: args => store.findSocSession?.(args) ?? { passkey_required: false, has_passkeys: false, bootstrap_open: false, session: null },
    crypto_list_passkeys: () => store.listPasskeys?.() ?? { passkey_required: false, bootstrap_open: false, bootstrap_until: null, items: [] },
    crypto_register_passkey: args => store.registerPasskey?.(args) ?? { id: crypto.randomUUID(), credential_id: args.p_credential_id, alg: args.p_alg, label: args.p_label, created_at: new Date().toISOString() },
    crypto_use_passkey: args => store.usePasskey?.(args) ?? { id: "pk-1", credential_id: args.p_credential_id, sign_count: args.p_new_sign_count },
    crypto_open_soc_session: args => store.openSocSession?.(args) ?? { session_id: args.p_session_id, acr: "aal2-passkey", stepup_at: new Date().toISOString(), expires_at: new Date(Date.now() + 8 * 3600_000).toISOString(), idle_expires_at: new Date(Date.now() + 1800_000).toISOString() },
    crypto_reauth_soc_session: args => ({ session_id: args.p_session_id, acr: "aal2-passkey", stepup_at: new Date().toISOString() }),
    crypto_revoke_passkey: args => ({ id: args.p_passkey_id, revoked: true }),
    soc_my_orgs: () => ({ items: [{ id: "org-1", slug: "9try", name: "9try Platform", kind: "platform", enabled: true, role: "owner" }] }),
    soc_org_members: args => ({ org: { slug: args.p_org }, my_role: "owner", items: [{ user_id: ADMIN.id, role: "owner" }] }),
    soc_set_member: args => ({ org: args.p_org, user_id: args.p_user_id, role: args.p_role, revoked_at: args.p_revoke ? new Date().toISOString() : null }),
    soc_jobs: args => ({ org: args.p_org, items: [{ name: "soc-tick", kind: "pg_cron", stalled: false }], edge_streams: [] }),
    soc_run_hunts_now: args => ({ org: args.p_org, swept_at: new Date().toISOString(), inserted: 0, updated: 0, skipped: 0, rules: [], ids: [], matched: [], scanned: { edge_events: 0, chain_events: 0, window_seconds: args.p_window_seconds }, chain: { ok: true, checked: 0, first_bad_event_id: null }, sealed: 0 }),
  };

  vi.stubGlobal("fetch", vi.fn(async (input, init = {}) => {
    let url = new URL(typeof input === "string" ? input : input.url);
    // Attestation v3: the stand-in database checks the signature like private.gw_verify, then
    // serves the inner call as if it had been made directly.
    if (url.pathname === "/rest/v1/rpc/gw") {
      const headers = new Headers(init.headers);
      const keys = JSON.parse(env.CRYPTO_GW_KEYS);
      const input = headers.get("signature-input");
      const params = input.slice("gw=".length);
      const keyid = /keyid="([^"]+)"/.exec(input)[1];
      const secret = Object.values(keys).find(item => item?.keyid === keyid).secret;
      const base = [
        '"@method": POST',
        `"content-digest": ${headers.get("content-digest")}`,
        `"x-crypto-request-id": ${headers.get("x-crypto-request-id")}`,
        `"x-crypto-session": ${headers.get("x-crypto-session")}`,
        `"x-crypto-subject": ${headers.get("x-crypto-subject")}`,
        `"@signature-params": ${params}`,
      ].join("\n");
      const digestOk = headers.get("content-digest") === `sha-256=:${createHash("sha256").update(init.body).digest("base64")}:`;
      const macOk = headers.get("signature") === `gw=:${createHmac("sha256", secret).update(base).digest("base64")}:`;
      const call = JSON.parse(init.body);
      gwCalls.push({ fn: call.fn, args: call.args, headers, digestOk, macOk });
      if (!digestOk || !macOk) return new Response(JSON.stringify({ code: "42501", message: "not authorized: gateway attestation bad_signature" }), { status: 403 });
      url = new URL(`${url.origin}/rest/v1/rpc/${call.fn}`);
      init = { ...init, body: JSON.stringify(call.args) };
    }
    const token = new Headers(init.headers).get("authorization")?.replace("Bearer ", "");
    const account = [ADMIN, NORMAL, APP_ADMIN].find(item => item.token === token);
    const answer = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
    if (url.pathname === "/auth/v1/.well-known/jwks.json") return store.jwksDown ? answer({}, 503) : answer(supabaseKeys.jwks);
    if (url.pathname === "/auth/v1/user") { store.authUserCalls = (store.authUserCalls ?? 0) + 1; return account ? answer({ id: account.id, role: "authenticated" }) : answer({}, 401); }
    if (url.pathname === "/functions/v1/admin-delete-account") {
      fnCalls.push({ path: url.pathname, body: init.body ? JSON.parse(init.body) : {}, headers: new Headers(init.headers) });
      if (store.deleteError) return answer({ error: store.deleteError }, 403);
      return answer({ ok: true });
    }
    if (url.pathname.startsWith("/rest/v1/rpc/")) dbCalls.push({ name: url.pathname.split("/").at(-1), args: init.body ? JSON.parse(init.body) : {}, headers: new Headers(init.headers) });
    if (url.pathname === "/rest/v1/rpc/my_admin_roles") return answer(account === ADMIN ? [{ role: "crypto_admin", scope: "*" }] : []);
    if (url.pathname === "/rest/v1/rpc/my_gateway_roles") {
      if (account === ADMIN) return answer([{ role: "crypto_admin", scope: "*" }]);
      if (account === APP_ADMIN) return answer([{ role: "app_admin", scope: "app_admin" }]);
      return answer([]);
    }
    if (url.pathname === "/rest/v1/rpc/admin_health") return answer({ users: 42, admins_count: 1 });
    if (url.pathname === "/rest/v1/rpc/admin_account_action") {
      const body = JSON.parse(init.body ?? "{}");
      if (body.p_args?.username === "taken") return answer({ code: "23505", message: "username already taken" }, 409);
      return answer({ ok: true, action: body.p_action });
    }
    if (url.pathname === "/rest/v1/rpc/crypto_log_event") {
      logged.push(JSON.parse(init.body));
      return answer(logged.length);
    }
    if (url.pathname === "/rest/v1/rpc/crypto_overview") return store.sessionEnded ? answer({ code: "42501", message: "session expired" }, 403) : answer({ chain: { head_event_id: 1 } });
    if (url.pathname === "/rest/v1/rpc/crypto_take_key_retire_approval") {
      if (store.retireApprovalError) return answer({ code: "42501", message: store.retireApprovalError }, 403);
      return answer({ approval_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", kid: JSON.parse(init.body ?? "{}").p_kid });
    }
    if (url.pathname === "/rest/v1/rpc/crypto_decide_approval") {
      if (store.decideError) {
        const status = store.decideError === "approval_self" ? 403 : 400;
        return answer({ code: status === 403 ? "42501" : "P0001", message: store.decideError }, status);
      }
      const body = JSON.parse(init.body ?? "{}");
      return answer({ id: body.p_id, status: body.p_decision === "approve" ? "approved" : "rejected" });
    }
    const handler = handlers[url.pathname.split("/").at(-1)];
    if (url.pathname.startsWith("/rest/v1/rpc/") && handler) return answer(handler(JSON.parse(init.body ?? "{}")));
    if (url.pathname.startsWith("/rest/v1/rpc/crypto_account")) {
      rpcCalls.push({ name: url.pathname.split("/").at(-1), args: JSON.parse(init.body) });
      return answer({ ok: true });
    }
    if (url.pathname.startsWith("/rest/v1/rpc/")) return answer(null);
    return answer({}, 404);
  }));
});

afterEach(() => vi.unstubAllGlobals());

test("an admin gets a five-minute token bound to the proof key, and a normal account does not", async () => {
  const key = await newKey();
  const issued = await mint(key);
  expect(issued.status).toBe(200);
  expect(issued.body).toMatchObject({ token_type: "DPoP", expires_in: 300, scope: "soc:read soc:operate soc:approve soc:audit" });
  const header = decodeProtectedHeader(issued.body.token);
  expect(header).toMatchObject({ alg: "ES256", typ: "at+jwt", kid: env.CRYPTO_ADMIN_KID });
  expect(JSON.parse(atob(issued.body.token.split(".")[1])).cnf.jkt).toBe(await calculateJwkThumbprint(key.jwk));

  const refused = await mint(await newKey(), NORMAL);
  expect(refused.status).toBe(403);
  expect(refused.body.error).toBe("admin_role_required");
});

test("a protected read walks every step, and each misuse of the proof is refused at the proof step", async () => {
  const key = await newKey();
  const { token } = (await mint(key)).body;
  const path = "/crypto/api/overview";

  const proof = await proofFor(key, "GET", `${ORIGIN}${path}`, token);
  const first = await asAdmin(key, token, path, { proof });
  expect(first.status).toBe(200);
  expect(first.trace.map(item => `${item.step}:${item.result}`)).toEqual(["guard:pass", "token:pass", "proof:pass", "quota:pass", "policy:pass", "backend:pass"]);
  expect(first.headers.get("server-timing")).toContain("guard;dur=");

  // On the admin plane a refused proof tells the caller nothing but "unauthorized" and the request
  // id: no reason, no decision trace. The edge log keeps the reason for the console.
  const replayed = await asAdmin(key, token, path, { proof });
  expect([replayed.status, replayed.body]).toEqual([401, { error: "unauthorized", reason: null, message: "Authentication failed.", request_id: replayed.headers.get("x-request-id") }]);
  expect(replayed.headers.get("x-decision-trace")).toBeNull();
  expect(await loggedReason(key, token, replayed)).toBe("dpop_replayed");

  // The sandbox shows each reason, for the console's request studio.
  const sandbox = await sandboxToken(key, token);
  const item = "/crypto/api/sandbox/items/1";
  const cases = {
    dpop_key_mismatch: await proofFor(await newKey(), "GET", `${ORIGIN}${item}`, sandbox),
    "dpop_invalid:method_mismatch": await proofFor(key, "POST", `${ORIGIN}${item}`, sandbox),
    "dpop_invalid:address_mismatch": await proofFor(key, "GET", `${ORIGIN}/crypto/api/audit`, sandbox),
    "dpop_invalid:stale": await proofFor(key, "GET", `${ORIGIN}${item}`, sandbox, { iat: Math.floor(Date.now() / 1000) - 600 }),
    "dpop_invalid:token_hash_mismatch": await proofFor(key, "GET", `${ORIGIN}${item}`, `${sandbox}x`),
  };
  for (const [expected, badProof] of Object.entries(cases)) {
    const answer = await asAdmin(key, sandbox, item, { proof: badProof });
    expect([answer.status, answer.trace.at(-1).reason]).toEqual([401, expected]);
  }
  expect((await asAdmin(key, sandbox, item, { proof: null })).body.error).toBe("dpop_required");
});

test("each plane has its own audience: an admin token opens no sandbox item, a sandbox token no console", async () => {
  const key = await newKey();
  const { token } = (await mint(key)).body;
  const sandbox = await sandboxToken(key, token);
  const claims = JSON.parse(Buffer.from(sandbox.split(".")[1], "base64url").toString());
  expect(claims.aud).toBe("https://9try.gnouht.space/crypto/api/sandbox");
  expect(claims.exp - claims.iat).toBe(120);
  expect(claims.cnf.jkt).toBe(await calculateJwkThumbprint(key.jwk));

  const adminOnSandbox = await asAdmin(key, token, "/crypto/api/sandbox/items/1");
  expect([adminOnSandbox.status, adminOnSandbox.trace.at(-1).reason]).toEqual([401, "admin_token_invalid:wrong_audience"]);
  const adminAsBearer = await send("/crypto/api/sandbox/items/1?profile=p0", { headers: { Authorization: `Bearer ${token}` } });
  expect([adminAsBearer.status, adminAsBearer.trace.at(-1).reason]).toEqual([401, "admin_token_invalid:wrong_audience"]);
  const sandboxOnConsole = await asAdmin(key, sandbox, "/crypto/api/overview");
  expect([sandboxOnConsole.status, sandboxOnConsole.body.error]).toEqual([401, "unauthorized"]);
  expect(await loggedReason(key, token, sandboxOnConsole)).toBe("admin_token_invalid:wrong_audience");
});

test("sign-in tokens are checked against the published keys only: no Auth-server fallback, no HS256, outage is 503", async () => {
  const key = await newKey();
  const url = `${ORIGIN}/crypto/api/token`;
  const tryMint = async supabase => send("/crypto/api/token", { method: "POST", headers: { Authorization: `Bearer ${supabase}`, DPoP: await proofFor(key, "POST", url, supabase) } });

  const hs256 = await new SignJWT({ role: "authenticated", session_id: crypto.randomUUID() }).setProtectedHeader({ alg: "HS256" })
    .setIssuer(`${SUPABASE}/auth/v1`).setAudience("authenticated").setSubject(ADMIN.id).setIssuedAt().setExpirationTime("1h")
    .sign(new TextEncoder().encode("super-secret-jwt-token-with-at-least-32-characters-long"));
  const other = await generateKeyPair("ES256");
  const cases = {
    algorithm_not_allowed: hs256,
    unknown_kid: await supabaseToken(ADMIN.id, { key: other.privateKey, kid: "not-published" }),
    missing_claims: await supabaseToken(ADMIN.id, { claims: { session_id: undefined } }),
    malformed: "opaque-token",
  };
  for (const [reason, supabase] of Object.entries(cases)) {
    const answer = await tryMint(supabase);
    expect([answer.status, answer.body.error]).toEqual([401, "unauthorized"]);
  }
  expect(store.authUserCalls ?? 0).toBe(0);

  // The local-development exception: HS256 checked by the Auth server only on a loopback project.
  env.CRYPTO_AUTH_DEV_FALLBACK = "1";
  expect((await tryMint(hs256)).status).toBe(401);
  expect(store.authUserCalls ?? 0).toBe(0);
  delete env.CRYPTO_AUTH_DEV_FALLBACK;
});

test("a token whose header names another algorithm, type or key is refused before its signature is checked", async () => {
  const key = await newKey();
  const { token } = (await mint(key)).body;
  const [, payload] = token.split(".");
  const forge = header => `${Buffer.from(JSON.stringify(header)).toString("base64url")}.${payload}.AAAA`;
  const expected = {
    "admin_token_invalid:algorithm_not_allowed": forge({ alg: "HS256", typ: "at+jwt", kid: env.CRYPTO_ADMIN_KID }),
    "admin_token_invalid:wrong_type": forge({ alg: "ES256", typ: "JWT", kid: env.CRYPTO_ADMIN_KID }),
    "admin_token_invalid:unknown_kid": forge({ alg: "ES256", typ: "at+jwt", kid: "someone-else" }),
    "admin_token_invalid:algorithm_key_mismatch": forge({ alg: "EdDSA", typ: "at+jwt", kid: env.CRYPTO_ADMIN_KID }),
    "admin_token_invalid:bad_signature": `${token.slice(0, -6)}AAAAAA`,
  };
  for (const [reason, forged] of Object.entries(expected)) {
    const answer = await asAdmin(key, forged, "/crypto/api/sandbox/items/1");
    expect([answer.status, answer.trace.at(-1).reason]).toEqual([401, reason]);
  }
});

test("an unknown address is refused without any credential check", async () => {
  const answer = await send("/crypto/api/not-a-route");
  expect(answer.status).toBe(404);
  expect(answer.trace.map(item => item.step)).toEqual(["guard"]);
});

test("a stolen token replays as a bearer token under profile p0 and is useless under p1", async () => {
  const key = await newKey();
  const token = await sandboxToken(key, (await mint(key)).body.token);
  const stolen = { Authorization: `Bearer ${token}` };

  const p0 = await send("/crypto/api/sandbox/items/1?profile=p0", { headers: stolen });
  expect(p0.status).toBe(200);
  expect(p0.trace.find(item => item.step === "proof")).toMatchObject({ result: "skip", reason: "bearer_profile" });

  const p1 = await send("/crypto/api/sandbox/items/1?profile=p1", { headers: stolen });
  expect([p1.status, p1.body.error]).toEqual([401, "admin_token_required"]);
  const p1WithScheme = await send("/crypto/api/sandbox/items/1?profile=p1", { headers: { Authorization: `DPoP ${token}` } });
  expect([p1WithScheme.status, p1WithScheme.body.error]).toEqual([401, "dpop_required"]);
});

test("the three policy modes differ on another person's object, and the backend refuses it in every mode", async () => {
  const key = await newKey();
  const token = await sandboxToken(key, (await mint(key)).body.token);
  const ask = (mode, persona, id, method = "GET") => asAdmin(key, token, `/crypto/api/sandbox/items/${id}?as=${persona}&mode=${mode}`, { method });

  // Item 1 is alice's, in zone a. Mallory is a reader in the same zone; bob works in zone b.
  expect((await ask("rebac", "alice", 1)).status).toBe(200);
  const rbac = await ask("rbac", "mallory", 1);
  expect([rbac.status, rbac.body.error]).toEqual([403, "object_access_denied"]);
  expect(rbac.trace.find(item => item.step === "policy").result).toBe("pass");
  const abacSameZone = await ask("abac", "mallory", 1);
  expect(abacSameZone.body.error).toBe("object_access_denied");
  const abacOtherZone = await ask("abac", "bob", 1);
  expect([abacOtherZone.body.error, abacOtherZone.body.reason]).toEqual(["policy_denied", "zone_mismatch"]);
  const rebac = await ask("rebac", "mallory", 1);
  expect([rebac.body.error, rebac.body.reason]).toEqual(["policy_denied", "not_owner_or_shared"]);
  expect(rebac.trace.at(-1)).toMatchObject({ step: "backend", result: "skip" });

  // Item 5 is shared with mallory; a reader may read it and may not change it.
  expect((await ask("rebac", "mallory", 5)).status).toBe(200);
  expect((await ask("rebac", "mallory", 5, "POST")).body.reason).toBe("role_not_granted");
});

test("a flood of bad tokens is blocked at the guard, logged once, and an admin lifts the block", async () => {
  env.CRYPTO_LIMITS = JSON.stringify({ strike: { limit: 20 } });
  const key = await newKey();
  const { token } = (await mint(key)).body;
  const attacker = "198.51.100.9";
  const junk = { Authorization: "DPoP not-a-token" };

  const statuses = [];
  for (let index = 0; index < 30; index += 1) {
    statuses.push((await send("/crypto/api/sandbox/items/1", { headers: junk, address: attacker })).status);
    await exec.settle();
  }
  expect(statuses.slice(0, 21).every(status => status === 401)).toBe(true);
  expect(statuses.slice(21).every(status => status === 429)).toBe(true);

  const blocked = await send("/crypto/api/sandbox/items/1", { headers: junk, address: attacker });
  expect(blocked.body.error).toBe("blocked");
  expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
  // Refused at the first step: the token was never looked at.
  expect(blocked.trace.map(item => item.step)).toEqual(["guard"]);

  // Another address, and the same address on the admin plane, are not affected.
  expect((await asAdmin(key, await sandboxToken(key, token), "/crypto/api/sandbox/items/1")).status).toBe(200);

  const list = await asAdmin(key, token, "/crypto/api/blocks");
  expect(list.body.items).toHaveLength(1);
  expect(list.body.items[0]).toMatchObject({ reason: "auto_failed_checks", level: 1 });
  const { key: blockKey } = list.body.items[0];
  expect(blockKey).toMatch(/^sandbox:[0-9a-f]{16}$/);

  await exec.settle();
  const events = await asAdmin(key, token, "/crypto/api/edge-events?limit=500");
  const refusals = events.body.items.filter(item => item.status === 429);
  expect(refusals.map(item => item.event_type).sort()).toEqual(["auto_block_created", "sandbox_request"]);

  const lifted = await asAdmin(key, token, `/crypto/api/blocks/${encodeURIComponent(blockKey)}`, { method: "DELETE" });
  expect(lifted.body.ok).toBe(true);
  expect(logged.some(entry => entry.p_event_type === "block_removed" && entry.p_scope === "operate")).toBe(true);
  expect((await send("/crypto/api/sandbox/items/1", { headers: junk, address: attacker })).status).toBe(401);
});

test("valid requests beyond the budget get 429 with the time to wait", async () => {
  env.CRYPTO_LIMITS = JSON.stringify({ sandbox: { limit: 5, windowSeconds: 3600 } });
  const key = await newKey();
  const token = await sandboxToken(key, (await mint(key)).body.token);
  const statuses = [];
  let last;
  for (let index = 0; index < 8; index += 1) {
    last = await asAdmin(key, token, "/crypto/api/sandbox/items/1");
    statuses.push(last.status);
  }
  expect(statuses).toEqual([200, 200, 200, 200, 200, 429, 429, 429]);
  expect(last.body.error).toBe("rate_limited");
  expect(last.headers.get("ratelimit-limit")).toBe("5");
  expect(Number(last.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(last.trace.at(-1)).toMatchObject({ step: "quota", result: "fail" });
});

test("rotation signs with a new key and algorithm while the previous key still verifies", async () => {
  const key = await newKey();
  const before = (await mint(key)).body.token;
  const sandboxBefore = await sandboxToken(key, before);

  const rotated = await asAdmin(key, before, "/crypto/api/keys/rotate", { method: "POST", body: JSON.stringify({ alg: "EdDSA" }) });
  expect(rotated.status).toBe(200);
  expect(rotated.body.kid).toMatch(/^gw-eddsa-/);
  expect(logged.map(entry => entry.p_event_type)).toContain("key_rotation_requested");

  const after = (await mint(await newKey())).body.token;
  expect(decodeProtectedHeader(after)).toMatchObject({ alg: "EdDSA", kid: rotated.body.kid });
  // A token signed before the rotation is still accepted during the overlap.
  expect((await asAdmin(key, sandboxBefore, "/crypto/api/sandbox/items/1")).status).toBe(200);
  expect((await asAdmin(key, before, "/crypto/api/overview")).status).toBe(200);

  const published = await send("/crypto/api/.well-known/jwks.json");
  expect(published.body.keys.map(item => item.alg).sort()).toEqual(["ES256", "EdDSA"]);
  expect(published.body.keys.every(item => !("d" in item))).toBe(true);

  const described = await asAdmin(key, before, "/crypto/api/keys");
  expect(described.body.active_kid).toBe(rotated.body.kid);
  expect(described.body.items.find(item => item.kid === env.CRYPTO_ADMIN_KID).status).toBe("verify");
});

test("a sweep turns replayed proofs and forged tokens into detections once, and seals the log when due", async () => {
  const key = await newKey();
  const { token } = (await mint(key)).body;
  const sandbox = await sandboxToken(key, token);
  const path = "/crypto/api/sandbox/items/1";
  const proof = await proofFor(key, "GET", `${ORIGIN}${path}`, sandbox);
  expect((await asAdmin(key, sandbox, path, { proof })).status).toBe(200);
  expect((await asAdmin(key, sandbox, path, { proof })).body.error).toBe("dpop_replayed");
  const [, payload] = sandbox.split(".");
  const forged = `${Buffer.from(JSON.stringify({ alg: "HS256", typ: "at+jwt", kid: env.CRYPTO_ADMIN_KID })).toString("base64url")}.${payload}.AAAA`;
  for (let index = 0; index < 3; index += 1) await asAdmin(key, forged, path);
  await exec.settle();
  store.addEvents(250);

  const sweep = () => asAdmin(key, token, "/crypto/api/detections/sweep", { method: "POST", body: "{}" });
  const first = await sweep();
  expect(first.status).toBe(200);
  expect(first.body.rules.sort()).toEqual(["H11", "H13"]);
  expect(first.body).toMatchObject({ edge_available: true, sealed: 1 });
  const replay = [...store.detections.values()].find(item => item.rule_id === "H11");
  expect(replay.evidence.guard_key).toMatch(/^sandbox:[0-9a-f]{16}$/);
  expect(replay.evidence.reasons).toEqual(["dpop_replayed"]);

  await exec.settle();
  const second = await sweep();
  expect(second.body).toMatchObject({ inserted: 0, sealed: 0 });
  expect(second.body.skipped).toBe(first.body.found);
});

test("a sealed batch verifies, and fails once a stored event changes", async () => {
  const key = await newKey();
  const { token } = (await mint(key)).body;
  store.addEvents(12);

  const sealed = await asAdmin(key, token, "/crypto/api/audit/seal", { method: "POST", body: "{}" });
  expect(sealed.body.sealed).toBe(1);
  const batchId = sealed.body.batches[0].id;
  const stored = store.batches.get(batchId);
  expect(decodeProtectedHeader(stored.p_signature)).toMatchObject({ typ: "crypto-audit-batch+jwt", kid: stored.p_kid });
  expect(stored.p_public_jwk.d).toBeUndefined();

  const verify = () => asAdmin(key, token, `/crypto/api/audit/batches/${batchId}/verify`, { method: "POST", body: "{}" });
  expect((await verify()).body).toMatchObject({ ok: true, checks: { signature: true, range: true, root: true, head: true } });
  store.events[3].hash = "f".repeat(64);
  const broken = await verify();
  expect(broken.body).toMatchObject({ ok: false, checks: { signature: true, root: false }, detection_id: 99 });
  expect(store.marks.at(-1).p_ok).toBe(false);

  const published = await send("/crypto/api/.well-known/audit-keys.json");
  expect(published.body.keys).toHaveLength(1);
  expect(published.body.keys[0]).toMatchObject({ kid: stored.p_kid, alg: "ES256", status: "active" });
  expect("d" in published.body.keys[0]).toBe(false);
});

test("a key in its overlap can be retired at once, the signing key cannot", async () => {
  const key = await newKey();
  const before = (await mint(key)).body.token;
  const rotated = (await asAdmin(key, before, "/crypto/api/keys/rotate", { method: "POST", body: JSON.stringify({ alg: "EdDSA" }) })).body;
  const after = (await mint(key)).body.token;

  const retired = await asAdmin(key, after, `/crypto/api/keys/${env.CRYPTO_ADMIN_KID}/retire`, { method: "POST", body: "{}" });
  expect([retired.status, retired.body.ok]).toEqual([200, true]);
  expect(logged.map(entry => entry.p_event_type)).toContain("key_retired");
  const refused = await asAdmin(key, before, "/crypto/api/sandbox/items/1");
  expect([refused.status, refused.trace.at(-1).reason]).toEqual([401, "admin_token_invalid:unknown_kid"]);

  const signing = await asAdmin(key, after, `/crypto/api/keys/${rotated.kid}/retire`, { method: "POST", body: "{}" });
  expect([signing.status, signing.body.error]).toEqual([409, "key_still_signing"]);
  await exec.settle();
  expect(store.registered.at(-1).find(item => item.kid === env.CRYPTO_ADMIN_KID).state).toBe("retired");

  await exec.settle();
  const events = await asAdmin(key, after, "/crypto/api/edge-events?limit=50");
  expect(events.body.items.find(item => item.event_type === "key_retired").route).toBe("/crypto/api/keys/{kid}/retire");
});

test("with a gateway secret, every database call carries a fresh v2 session-bound attestation and the gateway's request id", async () => {
  env.CRYPTO_DB_GATEWAY_SECRET = "gateway-secret-for-tests-0123456789abcdef";
  const key = await newKey();
  const minted = (await mint(key)).body;
  const { token, session_id: sessionId } = minted;
  const answer = await asAdmin(key, token, "/crypto/api/overview");
  expect(answer.status).toBe(200);

  // Pre-session mint call carries v1 attestation bound to verified ADMIN.id.
  const reg = dbCalls.find(item => item.name === "crypto_register_session");
  expect(reg.headers.get("x-crypto-gateway")).toMatch(/^v1\.\d+\.[0-9a-f]{64}$/);

  // Authenticated session call carries v2 attestation bound to verified ADMIN.id, function and sessionId.
  const call = dbCalls.find(item => item.name === "crypto_overview");
  const header = call.headers.get("x-crypto-gateway");
  expect(header).toMatch(/^v2\.\d+\.[0-9a-f-]{36}\.[0-9a-f]{64}$/);
  const [, seconds, sid, mac] = header.split(".");
  expect(sid).toBe(sessionId);
  expect(Math.abs(Number(seconds) - Date.now() / 1000)).toBeLessThan(5);
  expect(mac).toBe(createHmac("sha256", env.CRYPTO_DB_GATEWAY_SECRET).update(`v2.${seconds}.${ADMIN.id}.crypto_overview.${sessionId}`).digest("hex"));
  expect(call.headers.get("x-crypto-request-id")).toBe(answer.headers.get("x-request-id"));

  delete env.CRYPTO_DB_GATEWAY_SECRET;
  await asAdmin(key, token, "/crypto/api/overview");
  expect(dbCalls.filter(item => item.name === "crypto_overview").at(-1).headers.has("x-crypto-gateway")).toBe(false);
});

test("with v3 keys, every database call goes through gw signed over its exact bytes, session and request id", async () => {
  env.CRYPTO_GW_KEYS = JSON.stringify({ user: { keyid: "u-test", secret: "gw-user-key-for-tests-0123456789abcdef" } });
  env.CRYPTO_DB_GATEWAY_SECRET = "gateway-secret-for-tests-0123456789abcdef";
  const key = await newKey();
  const { token, session_id: sessionId } = (await mint(key)).body;
  const answer = await asAdmin(key, token, "/crypto/api/overview");
  expect(answer.status).toBe(200);

  expect(gwCalls.length).toBeGreaterThan(0);
  expect(gwCalls.every(call => call.digestOk && call.macOk)).toBe(true);
  // No legacy header travels once v3 is on.
  expect(gwCalls.some(call => call.headers.has("x-crypto-gateway"))).toBe(false);
  const roles = gwCalls.find(call => call.fn === "my_gateway_roles");
  expect(roles.headers.get("x-crypto-session")).toBe("-");
  expect(roles.headers.get("x-crypto-subject")).toBe(ADMIN.id);
  const overview = gwCalls.find(call => call.fn === "crypto_overview");
  expect(overview.headers.get("x-crypto-session")).toBe(sessionId);
  expect(overview.headers.get("x-crypto-request-id")).toBe(answer.headers.get("x-request-id"));
  expect(overview.args).toEqual({ p_session_id: sessionId });
  expect(overview.headers.get("signature-input")).toMatch(/^gw=\("@method" "content-digest" "x-crypto-request-id" "x-crypto-session" "x-crypto-subject"\);created=\d{10};nonce="[A-Za-z0-9_-]{22}";keyid="u-test";alg="hmac-sha256";tag="9try-gw-db-v3"$/);

  // The deletion function receives the database call already signed: who is deleted is inside the signed bytes.
  const appKey = await newKey();
  const appToken = (await mint(appKey, APP_ADMIN)).body.token;
  const del = await asAdmin(appKey, appToken, "/crypto/api/app-admin/delete-account", {
    method: "POST",
    body: JSON.stringify({ user: NORMAL.id, confirm: "normal_user", reason: "audit test deletion" }),
    account: APP_ADMIN,
  });
  expect(del.status).toBe(200);
  const handed = fnCalls.at(-1).body.gw;
  expect(JSON.parse(handed.body)).toEqual({ fn: "admin_prepare_account_deletion", args: { p_user: NORMAL.id, p_confirm: "normal_user", p_reason: "audit test deletion" } });
  expect(handed.headers["content-digest"]).toBe(`sha-256=:${createHash("sha256").update(handed.body).digest("base64")}:`);
  expect(handed.headers["x-crypto-subject"]).toBe(APP_ADMIN.id);
  expect(fnCalls.at(-1).body.user).toBeUndefined();

  // CRYPTO_ATTESTATION=v2 switches back to the legacy header without a redeploy of the database.
  env.CRYPTO_ATTESTATION = "v2";
  const before = gwCalls.length;
  await asAdmin(key, token, "/crypto/api/overview");
  expect(gwCalls.length).toBe(before);
  expect(dbCalls.at(-1).headers.get("x-crypto-gateway")).toMatch(/^v2\./);
  delete env.CRYPTO_ATTESTATION;
  delete env.CRYPTO_GW_KEYS;
  delete env.CRYPTO_DB_GATEWAY_SECRET;
});

test("a database refusal for an ended session carries the reason session_ended", async () => {
  const key = await newKey();
  const { token } = (await mint(key)).body;
  store.sessionEnded = true;
  const refused = await asAdmin(key, token, "/crypto/api/overview");
  expect([refused.status, refused.body.error, refused.body.reason]).toEqual([403, "not_authorized", "session_ended"]);
  expect(refused.trace.at(-1)).toMatchObject({ step: "backend", result: "fail", reason: "not_authorized:session_ended" });
});

test("app_admin plane: full 6-stage PEP, v2 HMAC attestation, strict plane isolation, allow-list, domain errors, and delete-account proxy", async () => {
  env.CRYPTO_DB_GATEWAY_SECRET = "gateway-secret-for-tests-0123456789abcdef";
  const appKey = await newKey();
  const cryptoKey = await newKey();

  // 1. app_admin-only principal mints a scoped DPoP token
  const minted = await mint(appKey, APP_ADMIN);
  expect(minted.status).toBe(200);
  expect(minted.body).toMatchObject({ token_type: "DPoP", scope: "admin:app", roles: ["app_admin"] });
  const { token: appToken, session_id: appSid } = minted.body;

  // 2. Allowed /admin read walks all 6 PEP stages and carries v2 attestation
  const health = await asAdmin(appKey, appToken, "/crypto/api/app-admin/rpc/admin_health", { method: "POST", body: "{}", account: APP_ADMIN });
  expect(health.status).toBe(200);
  expect(health.body).toEqual({ users: 42, admins_count: 1 });
  expect(health.trace.map(s => `${s.step}:${s.result}`)).toEqual(["guard:pass", "token:pass", "proof:pass", "quota:pass", "policy:pass", "backend:pass"]);
  const healthDb = dbCalls.find(item => item.name === "admin_health");
  const [, sec, sid, mac] = healthDb.headers.get("x-crypto-gateway").split(".");
  expect(sid).toBe(appSid);
  expect(mac).toBe(createHmac("sha256", env.CRYPTO_DB_GATEWAY_SECRET).update(`v2.${sec}.${APP_ADMIN.id}.admin_health.${appSid}`).digest("hex"));

  // 3. Strict plane isolation: app_admin CANNOT read /crypto SOC; crypto_admin-only CANNOT call /app-admin
  const appToCrypto = await asAdmin(appKey, appToken, "/crypto/api/overview", { account: APP_ADMIN });
  expect([appToCrypto.status, appToCrypto.body.error]).toEqual([403, "policy_denied"]);

  const cryptoMinted = (await mint(cryptoKey, ADMIN)).body;
  const cryptoToApp = await asAdmin(cryptoKey, cryptoMinted.token, "/crypto/api/app-admin/rpc/admin_health", { method: "POST", body: "{}", account: ADMIN });
  expect([cryptoToApp.status, cryptoToApp.body.error, cryptoToApp.body.reason]).toEqual([403, "policy_denied", "scope_not_granted"]);

  // 4. Unknown RPC is refused at 404 before token/proof; unknown parameter key is refused at 400
  const unknownRpc = await asAdmin(appKey, appToken, "/crypto/api/app-admin/rpc/drop_everything", { method: "POST", body: "{}", account: APP_ADMIN });
  expect([unknownRpc.status, unknownRpc.body.error]).toEqual([404, "crypto_route_not_found"]);
  const badArg = await asAdmin(appKey, appToken, "/crypto/api/app-admin/rpc/admin_health", { method: "POST", body: JSON.stringify({ injected: 1 }), account: APP_ADMIN });
  expect([badArg.status, badArg.body.error]).toEqual([400, "rpc_arg_unknown"]);

  // 5. Domain validation errors from Postgres pass through with clean message (not 502)
  const conflict = await asAdmin(appKey, appToken, "/crypto/api/app-admin/rpc/admin_account_action", {
    method: "POST",
    body: JSON.stringify({ p_user: NORMAL.id, p_action: "profile.update", p_args: { username: "taken" }, p_reason: "test conflict" }),
    account: APP_ADMIN,
  });
  expect([conflict.status, conflict.body.error, conflict.body.message]).toEqual([409, "database_rejected", "username already taken"]);

  // 6. delete-account proxy forwards v2 attestation signed for admin_prepare_account_deletion
  const del = await asAdmin(appKey, appToken, "/crypto/api/app-admin/delete-account", {
    method: "POST",
    body: JSON.stringify({ user: NORMAL.id, confirm: "normal_user", reason: "audit test deletion" }),
    account: APP_ADMIN,
  });
  expect([del.status, del.body.ok]).toEqual([200, true]);
  expect(fnCalls).toHaveLength(1);
  const delHeader = fnCalls[0].headers.get("x-crypto-gateway");
  const [, dSec, dSid, dMac] = delHeader.split(".");
  expect(dSid).toBe(appSid);
  expect(dMac).toBe(createHmac("sha256", env.CRYPTO_DB_GATEWAY_SECRET).update(`v2.${dSec}.${APP_ADMIN.id}.admin_prepare_account_deletion.${appSid}`).digest("hex"));
  expect(fnCalls[0].headers.get("x-crypto-request-id")).toBe(del.headers.get("x-request-id"));

  // 7. A-07 audit hardening: invalid event_type and NaN telemetry query bounds are rejected
  const badLog = await asAdmin(cryptoKey, cryptoMinted.token, "/crypto/api/log", { method: "POST", body: JSON.stringify({ event_type: "BAD EVENT!!" }), account: ADMIN });
  expect([badLog.status, badLog.body.error]).toEqual([400, "event_type_invalid"]);
  const badQuery = await asAdmin(cryptoKey, cryptoMinted.token, "/crypto/api/edge-telemetry?from=NaN", { account: ADMIN });
  expect([badQuery.status, badQuery.body.error]).toEqual([400, "invalid_query_parameter"]);

  // 8. Migration 0128: tournament admin RPCs flow through app-admin gateway with v2 attestation; legacy/consumer side channels stay 404
  const tCoins = await asAdmin(appKey, appToken, "/crypto/api/app-admin/rpc/admin_adjust_tournament_coins", {
    method: "POST",
    body: JSON.stringify({ p_user: NORMAL.id, p_delta: 50, p_note: "reward" }),
    account: APP_ADMIN,
  });
  expect(tCoins.status).toBe(200);
  const tCoinsDb = dbCalls.find(item => item.name === "admin_adjust_tournament_coins");
  expect(tCoinsDb?.headers.get("x-crypto-gateway")).toMatch(/^v2\./);
  for (const forbidden of ["list_admin_feedback", "mark_admin_feedback_read", "void_meditation_session", "delete_feed_post", "pin_feed_post"]) {
    const refused = await asAdmin(appKey, appToken, `/crypto/api/app-admin/rpc/${forbidden}`, { method: "POST", body: "{}", account: APP_ADMIN });
    expect([refused.status, refused.body.error]).toEqual([404, "crypto_route_not_found"]);
  }
});

test("review routes, early key retire dual-control gate, and app_admin approval RPCs", async () => {
  const key = await newKey();
  const appKey = await newKey();
  const { token } = (await mint(key)).body;
  const { token: appToken } = (await mint(appKey, APP_ADMIN)).body;
  const approvalId = "11111111-1111-4111-8111-111111111111";

  // 1. Review admin-trail GET & POST validation + forwarding
  const trail = await asAdmin(key, token, "/crypto/api/review/admin-trail?status=unreviewed&limit=25");
  expect(trail.status).toBe(200);
  expect(dbCalls.at(-1)).toMatchObject({ name: "crypto_admin_trail", args: { p_status: "unreviewed", p_limit: 25, p_before: null } });

  const badVerdict = await asAdmin(key, token, "/crypto/api/review/admin-trail", {
    method: "POST",
    body: JSON.stringify({ ids: [1], verdict: "suspicious", note: "no" }),
  });
  expect([badVerdict.status, badVerdict.body.error]).toEqual([400, "note_required"]);

  const okReview = await asAdmin(key, token, "/crypto/api/review/admin-trail", {
    method: "POST",
    body: JSON.stringify({ ids: [1, 2], verdict: "ok" }),
  });
  expect(okReview.status).toBe(200);
  expect(dbCalls.at(-1)).toMatchObject({ name: "crypto_review_admin_events", args: { p_ids: [1, 2], p_verdict: "ok", p_note: null } });

  // 2. Approvals list, decide (including approval_self / approval_wait / approval_expired error mapping), cancel
  expect((await asAdmin(key, token, "/crypto/api/approvals?status=pending")).status).toBe(200);
  expect(dbCalls.at(-1)).toMatchObject({ name: "crypto_list_approvals", args: { p_status: "pending" } });

  store.decideError = "approval_self";
  const selfErr = await asAdmin(key, token, `/crypto/api/approvals/${approvalId}/decide`, {
    method: "POST",
    body: JSON.stringify({ decision: "approve", note: "trying self" }),
  });
  expect([selfErr.status, selfErr.body.error]).toEqual([403, "approval_self"]);

  store.decideError = "approval_wait";
  const waitErr = await asAdmin(key, token, `/crypto/api/approvals/${approvalId}/decide`, {
    method: "POST",
    body: JSON.stringify({ decision: "approve", note: "too early" }),
  });
  expect([waitErr.status, waitErr.body.error]).toEqual([409, "approval_wait"]);

  store.decideError = "approval_expired";
  const expErr = await asAdmin(key, token, `/crypto/api/approvals/${approvalId}/decide`, {
    method: "POST",
    body: JSON.stringify({ decision: "approve", note: "too late" }),
  });
  expect([expErr.status, expErr.body.error]).toEqual([409, "approval_expired"]);

  delete store.decideError;
  const approved = await asAdmin(key, token, `/crypto/api/approvals/${approvalId}/decide`, {
    method: "POST",
    body: JSON.stringify({ decision: "approve", note: "verified ticket" }),
  });
  expect([approved.status, approved.body.status]).toEqual([200, "approved"]);

  expect((await asAdmin(key, token, `/crypto/api/approvals/${approvalId}/cancel`, { method: "POST", body: "{}" })).status).toBe(200);
  expect(dbCalls.at(-1).name).toBe("crypto_cancel_approval");

  // 3. Early key retire requires approval while verify_until > now
  await asAdmin(key, token, "/crypto/api/keys/rotate", { method: "POST", body: JSON.stringify({ alg: "EdDSA" }) });
  const afterToken = (await mint(key)).body.token;

  const reqRetire = await asAdmin(key, afterToken, `/crypto/api/keys/${env.CRYPTO_ADMIN_KID}/retire/request`, {
    method: "POST",
    body: JSON.stringify({ reason: "suspected exposure" }),
  });
  expect(reqRetire.status).toBe(200);
  expect(dbCalls.at(-1)).toMatchObject({ name: "crypto_request_key_retire_approval", args: { p_kid: env.CRYPTO_ADMIN_KID, p_reason: "suspected exposure" } });

  store.retireApprovalError = "approval_required";
  const blockedRetire = await asAdmin(key, afterToken, `/crypto/api/keys/${env.CRYPTO_ADMIN_KID}/retire`, { method: "POST", body: "{}" });
  expect([blockedRetire.status, blockedRetire.body.error]).toEqual([403, "approval_required"]);

  delete store.retireApprovalError;
  const doneRetire = await asAdmin(key, afterToken, `/crypto/api/keys/${env.CRYPTO_ADMIN_KID}/retire`, { method: "POST", body: "{}" });
  expect([doneRetire.status, doneRetire.body.ok]).toEqual([200, true]);

  // 4. app_admin approval RPCs and delete-account approval_required propagation (mint fresh token after key rotation/retirement)
  const freshAppToken = (await mint(appKey, APP_ADMIN)).body.token;
  const appReq = await asAdmin(appKey, freshAppToken, "/crypto/api/app-admin/rpc/admin_request_approval", {
    method: "POST",
    body: JSON.stringify({ p_kind: "role_grant", p_target: NORMAL.id, p_args: { role: "app_admin" }, p_reason: "onboard admin" }),
    account: APP_ADMIN,
  });
  expect(appReq.status).toBe(200);
  expect((await asAdmin(appKey, freshAppToken, "/crypto/api/app-admin/rpc/admin_my_approvals", { method: "POST", body: JSON.stringify({ p_target: NORMAL.id }), account: APP_ADMIN })).status).toBe(200);
  expect((await asAdmin(appKey, freshAppToken, "/crypto/api/app-admin/rpc/admin_cancel_approval", { method: "POST", body: JSON.stringify({ p_id: approvalId }), account: APP_ADMIN })).status).toBe(200);

  store.deleteError = "approval_required";
  const delRefused = await asAdmin(appKey, freshAppToken, "/crypto/api/app-admin/delete-account", {
    method: "POST",
    body: JSON.stringify({ user: NORMAL.id, confirm: "normal_user", reason: "needs approval" }),
    account: APP_ADMIN,
  });
  expect([delRefused.status, delRefused.body.error]).toEqual([403, "approval_required"]);
});

test("with the key store the Worker holds no private key, and a revoked signing key ends its tokens at once", async () => {
  delete env.CRYPTO_ADMIN_PRIVATE_JWK;
  env.CRYPTO_KEK = Buffer.alloc(32, 3).toString("base64url");
  env.CRYPTO_KEYSTORE = namespace(CryptoKeyStore, env);
  const key = await newKey();
  const issued = await mint(key);
  expect(issued.status).toBe(200);
  expect(decodeProtectedHeader(issued.body.token)).toMatchObject({ alg: "ES256", typ: "at+jwt" });
  expect(decodeProtectedHeader(issued.body.token).kid).toMatch(/^gw-es256-/);
  expect((await asAdmin(key, issued.body.token, "/crypto/api/overview")).status).toBe(200);
  const described = await asAdmin(key, issued.body.token, "/crypto/api/keys");
  expect(described.body).toMatchObject({ store: "keystore", active_kid: decodeProtectedHeader(issued.body.token).kid });

  const refused = await asAdmin(key, issued.body.token, "/crypto/api/keys/revoke-active", { method: "POST", body: JSON.stringify({ reason: "x" }) });
  expect([refused.status, refused.body.error]).toEqual([400, "reason_required"]);
  const revoked = await asAdmin(key, issued.body.token, "/crypto/api/keys/revoke-active", { method: "POST", body: JSON.stringify({ reason: "suspected exposure" }) });
  expect(revoked.status).toBe(200);
  expect(revoked.body.revoked).toEqual([decodeProtectedHeader(issued.body.token).kid]);
  expect(logged.some(entry => entry.p_event_type === "key_revoked" && entry.p_metadata.reason === "suspected exposure")).toBe(true);

  const after = await asAdmin(key, issued.body.token, "/crypto/api/overview");
  expect([after.status, after.body.error]).toEqual([401, "unauthorized"]);
  const fresh = (await mint(key)).body.token;
  expect(decodeProtectedHeader(fresh).kid).toBe(revoked.body.kid);
  expect(await loggedReason(key, fresh, after)).toBe("admin_token_invalid:unknown_kid");
  expect((await send("/crypto/api/.well-known/jwks.json")).body.keys.map(item => item.kid)).toEqual([revoked.body.kid]);
});

test("a key store that stops answering is ridden out for a minute on the last key set, then refused", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    delete env.CRYPTO_ADMIN_PRIVATE_JWK;
    env.CRYPTO_KEK = Buffer.alloc(32, 4).toString("base64url");
    const real = namespace(CryptoKeyStore, env);
    let down = false;
    env.CRYPTO_KEYSTORE = { idFromName: name => name, get: id => ({ fetch: (url, init) => (down ? Promise.reject(new Error("down")) : real.get(id).fetch(url, init)) }) };
    const key = await newKey();
    const { token } = (await mint(key)).body;
    expect((await asAdmin(key, token, "/crypto/api/overview")).status).toBe(200);
    down = true;
    vi.setSystemTime(Date.now() + 40_000);
    expect((await asAdmin(key, token, "/crypto/api/overview")).status).toBe(200);
    vi.setSystemTime(Date.now() + 40_000);
    const refused = await asAdmin(key, token, "/crypto/api/overview");
    expect(refused.status).toBe(503);
    expect((await mint(await newKey())).status).toBe(503);
  } finally {
    vi.useRealTimers();
  }
});

test("without the key store, a key list that cannot be read is no longer a reason to sign with the env key", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const realGuard = env.CRYPTO_GUARD;
    let keysDown = false;
    env.CRYPTO_GUARD = { idFromName: name => name, get: id => ({ fetch: (url, init) => (keysDown && url.endsWith("/keys/list") ? Promise.reject(new Error("down")) : realGuard.get(id).fetch(url, init)) }) };
    const key = await newKey();
    const { token } = (await mint(key)).body;
    keysDown = true;
    vi.setSystemTime(Date.now() + 120_000);
    const refused = await asAdmin(key, token, "/crypto/api/overview");
    expect(refused.status).toBe(503);
  } finally {
    vi.useRealTimers();
  }
});

test("with nonces on, the token endpoint asks for one and takes the retry that carries it", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    env.CRYPTO_DPOP_NONCE_KEY = "n".repeat(40);
    const key = await newKey();
    const url = `${ORIGIN}/crypto/api/token`;
    const ask = async overrides => send("/crypto/api/token", { method: "POST", headers: { Authorization: `Bearer ${ADMIN.token}`, DPoP: await proofFor(key, "POST", url, ADMIN.token, overrides) } });
    const first = await ask({});
    expect([first.status, first.body.error]).toEqual([400, "use_dpop_nonce"]);
    const nonce = first.headers.get("dpop-nonce");
    expect(nonce).toMatch(/^\d{10}\.[A-Za-z0-9_-]{43}$/);
    const second = await ask({ nonce });
    expect(second.status).toBe(200);
    expect(second.headers.get("dpop-nonce")).toMatch(/^\d{10}\./);
    expect((await ask({ nonce: `${Math.floor(Date.now() / 1000)}.${"A".repeat(43)}` })).body.error).toBe("use_dpop_nonce");
    vi.setSystemTime(Date.now() + 6 * 60_000);
    expect((await ask({ nonce })).body.error).toBe("use_dpop_nonce");
  } finally {
    vi.useRealTimers();
    delete env.CRYPTO_DPOP_NONCE_KEY;
  }
});

test("transparency: STH signing enforces consistency (raises H6 on fork), public CT routes use svc:public, redact/export and HMAC pseudonyms work", async () => {
  const merkle = JSON.parse(readFileSync(new URL("./vectors/merkle-v1.json", import.meta.url), "utf8"));
  delete env.CRYPTO_ADMIN_PRIVATE_JWK;
  env.CRYPTO_KEK = Buffer.alloc(32, 11).toString("base64url");
  env.CRYPTO_KEYSTORE = namespace(CryptoKeyStore, env);
  env.CRYPTO_GW_KEYS = JSON.stringify({
    user: { keyid: "u-test", secret: "user-secret-0123456789abcdefghijklmnopqrstuvwxyz" },
    service: { keyid: "s-test", secret: "svc-secret-0123456789abcdefghijklmnopqrstuvwxyz" },
  });
  env.CRYPTO_PSEUDONYM_KEY = "p".repeat(40);

  let currentTree = 3;
  let corruptConsistency = false;
  store.merkleHead = ({ p_since }) => ({
    tree_size: currentTree,
    root_hash: merkle.roots[String(currentTree)],
    since: p_since ?? null,
    consistency: p_since
      ? (corruptConsistency ? ["f".repeat(64)] : merkle.consistency.find(c => c.first === p_since && c.second === currentTree)?.proof ?? [])
      : null,
  });
  store.publicConsistency = ({ p_first, p_second }) => merkle.consistency.find(c => c.first === p_first && c.second === p_second)?.proof ?? [];
  store.publicInclusion = () => ({ leaf_index: 2, audit_path: merkle.inclusion.find(i => i.index === 2 && i.size === 7).path });

  const key = await newKey();
  const { token } = (await mint(key)).body;

  // Sign first STH at size 3.
  const sth1 = await asAdmin(key, token, "/crypto/api/audit/sth", { method: "POST", body: "{}" });
  expect([sth1.status, sth1.body.signed, sth1.body.sth.tree_size]).toEqual([200, true, 3]);

  // Public transparency endpoints work without user auth, signing DB calls as svc:public.
  const pubSth = await send("/crypto/api/audit/ct/v1/get-sth");
  expect([pubSth.status, pubSth.body.tree_size, pubSth.body.sha256_root_hash]).toEqual([200, 3, merkle.roots["3"]]);
  expect(gwCalls.at(-1).headers.get("x-crypto-subject")).toBe("svc:public");
  expect(gwCalls.at(-1)).toMatchObject({ fn: "crypto_public_sth", digestOk: true, macOk: true });

  const socKeys = await send("/crypto/api/.well-known/soc-keys.json");
  expect(socKeys.status).toBe(200);
  const auditKey = socKeys.body.keys.find(item => item.kid === pubSth.body.kid);
  expect(auditKey?.purpose).toBe("audit");
  expect(await verifyTreeHead({
    timestamp: pubSth.body.timestamp,
    treeSize: pubSth.body.tree_size,
    rootHash: pubSth.body.sha256_root_hash,
    signature: pubSth.body.tree_head_signature,
  }, auditKey)).toBe(true);

  // A corrupted consistency proof on tree growth is refused (409) and raises H6.
  currentTree = 7;
  corruptConsistency = true;
  const forked = await asAdmin(key, token, "/crypto/api/audit/sth", { method: "POST", body: "{}" });
  expect([forked.status, forked.body.error]).toEqual([409, "consistency_failed"]);
  expect([...store.detections.values()].some(d => d.rule_id === "H6" && d.evidence.reason === "consistency_failed")).toBe(true);

  // With the real consistency proof, STH advances to size 7.
  corruptConsistency = false;
  const sth2 = await asAdmin(key, token, "/crypto/api/audit/sth", { method: "POST", body: "{}" });
  expect([sth2.status, sth2.body.signed, sth2.body.sth.tree_size]).toEqual([200, true, 7]);

  const cons = await send("/crypto/api/audit/ct/v1/get-sth-consistency?first=3&second=7");
  expect(cons.status).toBe(200);
  expect(cons.body.consistency).toEqual(merkle.consistency.find(c => c.first === 3 && c.second === 7).proof);
  expect((await send("/crypto/api/audit/ct/v1/get-sth-consistency?first=7&second=3")).status).toBe(400);

  const incl = await send(`/crypto/api/audit/ct/v1/get-proof-by-hash?hash=${merkle.event_hashes[2]}&tree_size=7`);
  expect([incl.status, incl.body.leaf_index]).toEqual([200, 2]);
  expect((await send("/crypto/api/audit/ct/v1/get-proof-by-hash?hash=bad&tree_size=7")).status).toBe(400);

  // Redact + audit export routes.
  const redactBad = await asAdmin(key, token, "/crypto/api/audit/events/42/redact", { method: "POST", body: JSON.stringify({ reason: "x" }) });
  expect([redactBad.status, redactBad.body.error]).toEqual([400, "reason_required"]);
  const redactOk = await asAdmin(key, token, "/crypto/api/audit/events/42/redact", { method: "POST", body: JSON.stringify({ reason: "GDPR user request" }) });
  expect([redactOk.status, redactOk.body.redacted]).toEqual([200, true]);
  const exported = await asAdmin(key, token, "/crypto/api/audit/export?from=0&limit=500");
  expect([exported.status, exported.body.schema]).toEqual([200, "crypto-audit-export/v2"]);

  // Keyed HMAC pseudonyms match HMAC-SHA256(CRYPTO_PSEUDONYM_KEY, "ip:..." / "actor:...").
  await exec.settle();
  const recent = await asAdmin(key, token, "/crypto/api/edge-events?limit=50");
  const expectedIp = createHmac("sha256", env.CRYPTO_PSEUDONYM_KEY).update("ip:203.0.113.7").digest("hex").slice(0, 16);
  const expectedActor = createHmac("sha256", env.CRYPTO_PSEUDONYM_KEY).update(`actor:${ADMIN.id}`).digest("hex");
  const adminEvent = recent.body.items.find(item => item.route === "/crypto/api/audit/sth");
  expect(adminEvent).toMatchObject({ ip_hash: expectedIp, actor_hash: expectedActor });
});

test("passkey step-up opens an 8h SOC session bound to jkt, blocks stolen-token jkt mismatch, and renews 5m tokens without re-prompting", async () => {
  env.CRYPTO_STEPUP_KEY = "w".repeat(40);
  const pkPair = await generateKeyPair("ES256", { extractable: true });
  const pkJwk = await exportJWK(pkPair.publicKey);
  const credId = "cred-gateway-passkey-test-0123456789";
  const passkeyRow = { id: "44444444-4444-4444-8444-444444444444", credential_id: credId, public_jwk: pkJwk, alg: "ES256", sign_count: 1, transports: ["internal"], label: "Laptop" };
  let activeSession = null;

  store.listPasskeys = () => ({ passkey_required: true, bootstrap_open: true, bootstrap_until: new Date(Date.now() + 1800_000).toISOString(), items: [passkeyRow] });
  store.findSocSession = ({ p_jkt }) => ({
    passkey_required: true,
    has_passkeys: true,
    bootstrap_open: true,
    session: activeSession && activeSession.jkt === p_jkt ? activeSession : null,
  });
  store.openSocSession = args => {
    activeSession = { id: args.p_session_id, jkt: args.p_jkt, acr: "aal2-passkey", stepup_at: new Date().toISOString(), expires_at: new Date(Date.now() + 8 * 3600_000).toISOString(), idle_expires_at: new Date(Date.now() + 1800_000).toISOString() };
    return activeSession;
  };
  store.usePasskey = ({ p_new_sign_count }) => { passkeyRow.sign_count = p_new_sign_count; return { id: passkeyRow.id, credential_id: credId, sign_count: p_new_sign_count }; };

  const keyA = await newKey();
  const keyB = await newKey();

  // 1. Plain /token refuses with 403 stepup_required while no SOC session is open for keyA.
  const blocked = await mint(keyA);
  expect([blocked.status, blocked.body.error]).toEqual([403, "stepup_required"]);

  // 2. Request a step-up challenge bound to keyA.
  const chUrl = `${ORIGIN}/crypto/api/session/challenge`;
  const chRes = await send("/crypto/api/session/challenge", {
    method: "POST",
    headers: { Authorization: `Bearer ${ADMIN.token}`, DPoP: await proofFor(keyA, "POST", chUrl, ADMIN.token), "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "authenticate" }),
  });
  expect([chRes.status, chRes.body.rpId]).toEqual([200, "gateway.test"]);

  // Build real WebAuthn assertion for the challenge.
  const encoder = new TextEncoder();
  const rpHash = await sha256(encoder.encode("gateway.test"));
  const authData = new Uint8Array(37);
  authData.set(rpHash, 0);
  authData[32] = 0x05; // UP + UV
  new DataView(authData.buffer).setUint32(33, 2);
  const clientDataRaw = encoder.encode(JSON.stringify({ type: "webauthn.get", challenge: chRes.body.challenge, origin: ORIGIN }));
  const signedData = new Uint8Array(authData.length + 32);
  signedData.set(authData, 0);
  signedData.set(await sha256(clientDataRaw), authData.length);
  const rawSig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pkPair.privateKey, signedData));
  const derSig = p1363ToDer(rawSig);
  const toB64u = bytes => Buffer.from(bytes).toString("base64url");
  const assertionBody = JSON.stringify({
    challenge: chRes.body.challenge,
    credential_id: credId,
    client_data_json: toB64u(clientDataRaw),
    authenticator_data: toB64u(authData),
    signature: toB64u(derSig),
  });

  // 3. Stolen bearer token with attacker's keyB cannot submit keyA's challenge.
  const sessUrl = `${ORIGIN}/crypto/api/session`;
  const wrongKey = await send("/crypto/api/session", {
    method: "POST",
    headers: { Authorization: `Bearer ${ADMIN.token}`, DPoP: await proofFor(keyB, "POST", sessUrl, ADMIN.token), "Content-Type": "application/json" },
    body: assertionBody,
  });
  expect(wrongKey.status).toBe(401);

  // 4. Legitimate keyA completes step-up -> opens 8h SOC session + mints aal2-passkey token.
  const opened = await send("/crypto/api/session", {
    method: "POST",
    headers: { Authorization: `Bearer ${ADMIN.token}`, DPoP: await proofFor(keyA, "POST", sessUrl, ADMIN.token), "Content-Type": "application/json" },
    body: assertionBody,
  });
  expect([opened.status, opened.body.acr, opened.body.session_id]).toEqual([200, "aal2-passkey", activeSession.id]);

  // 5. Replaying the same challenge/assertion fails (one-time nonce consumed).
  const replayed = await send("/crypto/api/session", {
    method: "POST",
    headers: { Authorization: `Bearer ${ADMIN.token}`, DPoP: await proofFor(keyA, "POST", sessUrl, ADMIN.token), "Content-Type": "application/json" },
    body: assertionBody,
  });
  expect(replayed.status).toBe(401);

  // 6. Renewing a 5-minute token on keyA reuses the 8h SOC session without another passkey prompt; keyB is still refused.
  const renewed = await mint(keyA);
  expect([renewed.status, renewed.body.acr, renewed.body.session_id]).toEqual([200, "aal2-passkey", activeSession.id]);
  expect((await mint(keyB)).status).toBe(403);

  // 7. Passkey management endpoints list (without public_jwk/private material) and revoke.
  const listed = await asAdmin(keyA, renewed.body.token, "/crypto/api/passkeys");
  expect([listed.status, listed.body.items.length]).toEqual([200, 1]);
  expect(listed.body.items[0].public_jwk).toBeUndefined();
  const revoked = await asAdmin(keyA, renewed.body.token, `/crypto/api/passkeys/${passkeyRow.id}`, { method: "DELETE" });
  expect([revoked.status, revoked.body.revoked]).toEqual([200, true]);
});

test("multi-org SOC routes validate inputs and forward org, members, jobs, and manual hunts to DB RPCs", async () => {
  const key = await newKey();
  const { token } = (await mint(key)).body;

  const orgs = await asAdmin(key, token, "/crypto/api/soc/orgs");
  expect([orgs.status, orgs.body.items[0].slug]).toEqual([200, "9try"]);

  const members = await asAdmin(key, token, "/crypto/api/soc/orgs/9try/members");
  expect([members.status, members.body.org.slug]).toEqual([200, "9try"]);

  const badMember = await asAdmin(key, token, "/crypto/api/soc/orgs/9try/members", {
    method: "POST",
    body: JSON.stringify({ user_id: "not-a-uuid", role: "analyst" }),
  });
  expect([badMember.status, badMember.body.error]).toEqual([400, "user_id_invalid"]);

  const badRole = await asAdmin(key, token, "/crypto/api/soc/orgs/9try/members", {
    method: "POST",
    body: JSON.stringify({ user_id: NORMAL.id, role: "superroot" }),
  });
  expect([badRole.status, badRole.body.error]).toEqual([400, "role_invalid"]);

  const granted = await asAdmin(key, token, "/crypto/api/soc/orgs/9try/members", {
    method: "POST",
    body: JSON.stringify({ user_id: NORMAL.id, role: "analyst" }),
  });
  expect([granted.status, granted.body.role]).toEqual([200, "analyst"]);

  const jobs = await asAdmin(key, token, "/crypto/api/soc/jobs?org=9try");
  expect([jobs.status, jobs.body.org, jobs.body.items[0].name]).toEqual([200, "9try", "soc-tick"]);

  const run = await asAdmin(key, token, "/crypto/api/soc/hunts/run", {
    method: "POST",
    body: JSON.stringify({ org: "9try", window_seconds: 3600 }),
  });
  expect([run.status, run.body.org, run.body.chain.ok]).toEqual([200, "9try", true]);
});
