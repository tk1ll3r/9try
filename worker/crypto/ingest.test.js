import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { decodeProtectedHeader, importJWK, jwtVerify } from "jose";
import { execution, namespace } from "../testing/durable.js";
import { CryptoGuard, CryptoKeyStore, CryptoTelemetry, handleCryptoRequest } from "./gateway.js";
import { contentDigest, signMessage } from "./httpsig.js";
import { clearSourceCache, INGEST_TAG, scanEventForLeaks } from "./ingest.js";
import { ISSUER } from "./tokens.js";

const ORIGIN = "https://9try.gnouht.space";
const ENDPOINT = `${ORIGIN}/crypto/api/ingest/v1/events`;
const TEST_KEK = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const GW_KEYS = JSON.stringify({
  user: { keyid: "u-ing-test", secret: "gw-user-ing-test-secret-0123456789abcdef" },
  service: { keyid: "s-ing-test", secret: "gw-service-ing-test-secret-0123456789ab" },
});

let env;
let exec;
let sourcePair;
let sourcePubJwk;
let dbState;

function randomNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Buffer.from(bytes).toString("base64url");
}

async function signedIngestRequest(payloadObj, {
  key = sourcePair.privateKey,
  alg = "ed25519",
  keyid = "lab-fwd-1",
  declaredAlg = "ed25519",
  created = Math.floor(Date.now() / 1000),
  expires = Math.floor(Date.now() / 1000) + 120,
  nonce = randomNonce(),
  tag = INGEST_TAG,
  tlsVersion = "TLSv1.3",
  rawOverride = null,
  tamperBodyAfterSign = null,
  tamperSig = false,
  ip = "203.0.113.10",
} = {}) {
  const raw = rawOverride ?? JSON.stringify(payloadObj);
  const digest = await contentDigest(raw);
  const headers = new Headers({
    "content-type": "application/json",
    "content-digest": digest,
    "cf-connecting-ip": ip,
  });
  const signed = await signMessage({ method: "POST", url: ENDPOINT, headers }, {
    label: "sig1",
    components: ["@method", "@target-uri", "content-digest", "content-type"],
    params: [
      ["created", created],
      ["expires", expires],
      ["nonce", nonce],
      ["keyid", keyid],
      ["alg", declaredAlg],
      ["tag", tag],
    ],
    alg,
    key,
  });
  headers.set("signature-input", signed["signature-input"]);
  headers.set("signature", tamperSig ? signed.signature.replace(/^sig1=:([A-Za-z0-9+/])/, (_, ch) => `sig1=:${ch === "A" ? "B" : "A"}`) : signed.signature);
  const req = new Request(ENDPOINT, { method: "POST", headers, body: tamperBodyAfterSign ?? raw });
  Object.defineProperty(req, "cf", { value: tlsVersion ? { tlsVersion, tlsCipher: "AEAD-AES256-GCM-SHA384" } : {}, configurable: true });
  return req;
}

function validBatch(seq = 1, prevDigest = "", events = [{ event_time: "2026-12-07T08:00:00Z", source: "envoy", event_type: "http_request", decision: "allow", request_id: "req-lab-1", principal_hash: "a".repeat(64), route_template: "/api/items/{id}", status_code: 200, latency_ms: 8.4 }]) {
  return { v: 1, source_seq: seq, prev_batch_digest: prevDigest, sent_at: "2026-12-07T08:00:00Z", events };
}

beforeEach(async () => {
  clearSourceCache();
  sourcePair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const exported = await crypto.subtle.exportKey("jwk", sourcePair.publicKey);
  sourcePubJwk = { kty: exported.kty, crv: exported.crv, x: exported.x };

  dbState = {
    down: false,
    ingestDown: false,
    dailyQuotaExceeded: false,
    sources: new Map([
      ["lab-fwd-1", {
        found: true,
        id: "src-uuid-1",
        org_id: "org-lab",
        org_slug: "lab",
        org_enabled: true,
        keyid: "lab-fwd-1",
        name: "Lab Forwarder",
        kind: "forwarder",
        public_jwk: sourcePubJwk,
        alg: "ed25519",
        state: "active",
        last_seq: 0,
        last_batch_digest: "",
        daily_quota: 20000,
      }],
    ]),
    batches: [],
    receipts: [],
  };

  exec = execution();
  const kekEnv = { CRYPTO_KEK: TEST_KEK };
  env = {
    SUPABASE_URL: "https://db.test",
    SUPABASE_PUBLISHABLE_KEY: "anon-key",
    CRYPTO_GW_KEYS: GW_KEYS,
    CRYPTO_KEK: TEST_KEK,
    CRYPTO_INGEST: "on",
    CRYPTO_GUARD: namespace(CryptoGuard),
    CRYPTO_TELEMETRY: namespace(CryptoTelemetry),
    CRYPTO_KEYSTORE: namespace(CryptoKeyStore, kekEnv),
  };

  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    expect(String(url)).toBe("https://db.test/rest/v1/rpc/gw");
    if (dbState.down) throw new Error("network down");
    const call = JSON.parse(init.body);
    if (call.fn === "soc_svc_lookup_source") {
      const src = dbState.sources.get(call.args.p_keyid);
      return new Response(JSON.stringify(src ?? { found: false }), { status: 200 });
    }
    if (call.fn === "soc_svc_ingest_batch") {
      if (dbState.ingestDown) return new Response(JSON.stringify({ message: "db outage" }), { status: 500 });
      const src = dbState.sources.get(call.args.p_keyid);
      if (!src || src.state !== "active") return new Response(JSON.stringify({ code: "42501", message: "source_not_active" }), { status: 403 });
      if (!src.org_enabled) return new Response(JSON.stringify({ code: "42501", message: "org_disabled" }), { status: 403 });
      if (call.args.p_seq !== src.last_seq + 1) {
        return new Response(JSON.stringify({ code: "P0001", message: `seq_mismatch:${src.last_seq + 1}:${src.last_batch_digest}` }), { status: 400 });
      }
      if ((call.args.p_prev_batch_digest ?? "") !== src.last_batch_digest) {
        return new Response(JSON.stringify({ code: "P0001", message: `prev_digest_mismatch:${src.last_seq + 1}:${src.last_batch_digest}` }), { status: 400 });
      }
      if (dbState.dailyQuotaExceeded) {
        return new Response(JSON.stringify({ code: "P0001", message: "daily_quota_exceeded" }), { status: 400 });
      }
      src.last_seq = call.args.p_seq;
      src.last_batch_digest = call.args.p_batch_digest;
      const batchId = `00000000-0000-4000-8000-${String(dbState.batches.length + 1).padStart(12, "0")}`;
      dbState.batches.push({ id: batchId, ...call.args });
      return new Response(JSON.stringify({
        batch_id: batchId,
        org: src.org_slug,
        keyid: src.keyid,
        seq: call.args.p_seq,
        next_seq: call.args.p_seq + 1,
        accepted: call.args.p_events.length,
        rejected_count: call.args.p_rejected.length,
      }), { status: 200 });
    }
    if (call.fn === "soc_svc_attach_receipt") {
      dbState.receipts.push(call.args);
      return new Response(JSON.stringify({ batch_id: call.args.p_batch_id, attached: true }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: `unexpected fn ${call.fn}` }), { status: 500 });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("happy path: valid signed batch returns 202 and receipt verifies against public /.well-known/soc-keys.json", async () => {
  const req = await signedIngestRequest(validBatch(1, ""));
  const res = await handleCryptoRequest(req, env, exec);
  expect(res.status).toBe(202);
  const body = await res.json();
  expect(body).toMatchObject({ accepted: 1, rejected: [], next_seq: 2 });
  expect(typeof body.receipt).toBe("string");

  // Verify the receipt JWS using the public SOC keys endpoint (no secrets needed)
  const keysRes = await handleCryptoRequest(new Request(`${ORIGIN}/crypto/api/.well-known/soc-keys.json`), env, exec);
  expect(keysRes.status).toBe(200);
  const { keys } = await keysRes.json();
  const header = decodeProtectedHeader(body.receipt);
  expect(header.typ).toBe("soc-receipt+jwt");
  const pub = keys.find(k => k.kid === header.kid && k.purpose === "receipt");
  expect(pub).toBeTruthy();
  expect(pub.d).toBeUndefined();

  const { payload } = await jwtVerify(body.receipt, await importJWK(pub, pub.alg), {
    issuer: ISSUER,
    subject: "lab-fwd-1",
    typ: "soc-receipt+jwt",
  });
  expect(payload).toMatchObject({ org: "lab", seq: 1, accepted: 1, next_seq: 2, batch_digest: body.batch_digest });

  await exec.settle();
  expect(dbState.receipts).toHaveLength(1);
});

test("refuses bad signature, unknown keyid, algorithm mismatch, clock skew/expired, nonce replay, and digest mismatch", async () => {
  // 1. Bad signature
  const badSig = await handleCryptoRequest(await signedIngestRequest(validBatch(), { tamperSig: true }), env, exec);
  expect(badSig.status).toBe(401);

  // 2. Unknown keyid
  const unknownKid = await handleCryptoRequest(await signedIngestRequest(validBatch(), { keyid: "no-such-source" }), env, exec);
  expect(unknownKid.status).toBe(401);

  // 3. Algorithm mismatch (declares ecdsa-p256-sha256 for an ed25519 source key)
  const badAlg = await handleCryptoRequest(await signedIngestRequest(validBatch(), { declaredAlg: "ecdsa-p256-sha256" }), env, exec);
  expect(badAlg.status).toBe(401);

  // 4a. Clock skew (created > 60s old)
  const stale = await handleCryptoRequest(await signedIngestRequest(validBatch(), { created: Math.floor(Date.now() / 1000) - 180, expires: Math.floor(Date.now() / 1000) + 60 }), env, exec);
  expect(stale.status).toBe(401);

  // 4b. Expired signature
  const expired = await handleCryptoRequest(await signedIngestRequest(validBatch(), { created: Math.floor(Date.now() / 1000) - 30, expires: Math.floor(Date.now() / 1000) - 5 }), env, exec);
  expect(expired.status).toBe(401);

  // 4c. Window > 300s
  const tooLong = await handleCryptoRequest(await signedIngestRequest(validBatch(), { expires: Math.floor(Date.now() / 1000) + 600 }), env, exec);
  expect(tooLong.status).toBe(401);

  // 5. Digest mismatch (body changed after signing)
  const badDigest = await handleCryptoRequest(await signedIngestRequest(validBatch(), { tamperBodyAfterSign: JSON.stringify(validBatch(1, "", [{ event_time: "2026-12-07T08:00:00Z", source: "tampered", event_type: "x" }])) }), env, exec);
  expect(badDigest.status).toBe(401);

  // 6. Nonce replay
  const fixedNonce = randomNonce();
  const first = await handleCryptoRequest(await signedIngestRequest(validBatch(1, ""), { nonce: fixedNonce }), env, exec);
  expect(first.status).toBe(202);
  const replayed = await handleCryptoRequest(await signedIngestRequest(validBatch(2, ""), { nonce: fixedNonce }), env, exec);
  expect(replayed.status).toBe(401);
});

test("enforces seq and prev_batch_digest with 409 + expected_seq, TLS 1.2 -> 403, >64 KiB -> 413, >200 events -> 422", async () => {
  // TLS 1.2 -> 403 tls_1_3_required
  const tls12 = await handleCryptoRequest(await signedIngestRequest(validBatch(), { tlsVersion: "TLSv1.2" }), env, exec);
  expect(tls12.status).toBe(403);
  expect((await tls12.json()).error).toBe("tls_1_3_required");

  // > 64 KiB -> 413 body_too_large
  const hugeRaw = JSON.stringify(validBatch(1, "", [{ event_time: "2026-12-07T08:00:00Z", source: "envoy", event_type: "x", route_template: "/" + "a".repeat(70_000) }]));
  const tooLarge = await handleCryptoRequest(await signedIngestRequest(null, { rawOverride: hugeRaw }), env, exec);
  expect(tooLarge.status).toBe(413);
  expect((await tooLarge.json()).error).toBe("body_too_large");

  // > 200 events -> 422 too_many_events
  const many = Array.from({ length: 201 }, (_, i) => ({ event_time: "2026-12-07T08:00:00Z", source: "envoy", event_type: "ok", request_id: `r-${i}` }));
  const tooMany = await handleCryptoRequest(await signedIngestRequest(validBatch(1, "", many)), env, exec);
  expect(tooMany.status).toBe(422);
  expect((await tooMany.json()).error).toBe("too_many_events");

  // Accept seq 1, then send seq 5 -> 409 with expected_seq = 2
  const ok1 = await handleCryptoRequest(await signedIngestRequest(validBatch(1, "")), env, exec);
  expect(ok1.status).toBe(202);
  const { batch_digest: digest1 } = await ok1.json();

  const wrongSeq = await handleCryptoRequest(await signedIngestRequest(validBatch(5, digest1)), env, exec);
  expect(wrongSeq.status).toBe(409);
  expect(await wrongSeq.json()).toMatchObject({ error: "seq_mismatch", expected_seq: 2, expected_prev_digest: digest1 });

  // Wrong prev_batch_digest -> 409 with expected_prev_digest
  const wrongPrev = await handleCryptoRequest(await signedIngestRequest(validBatch(2, "f".repeat(64))), env, exec);
  expect(wrongPrev.status).toBe(409);
  expect(await wrongPrev.json()).toMatchObject({ error: "prev_digest_mismatch", expected_seq: 2, expected_prev_digest: digest1 });
});

test("leak scanner catches every Spec §B detector and forbidden ground-truth labels without ever echoing secrets", async () => {
  const cases = [
    ["ground_truth_label", { event_time: "2026-12-07T08:00:00Z", source: "envoy", event_type: "http", attack_label: "benign" }],
    ["ground_truth_label", { event_time: "2026-12-07T08:00:00Z", source: "envoy", event_type: "http", attack_id: "S3" }],
    ["ground_truth_label", { event_time: "2026-12-07T08:00:00Z", source: "envoy", event_type: "http", scenario_id: "S3" }],
    ["jwt_or_jws", { event_time: "2026-12-07T08:00:00Z", source: "envoy", event_type: "http", decision_reason: "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ1MSJ9.abcdef0123456789" }],
    ["pem_block", { event_time: "2026-12-07T08:00:00Z", source: "envoy", event_type: "http", decision_reason: "-----BEGIN PRIVATE KEY-----MIIE" }],
    ["auth_scheme_header", { event_time: "2026-12-07T08:00:00Z", source: "envoy", event_type: "http", decision_reason: "Bearer secret_token_value_12345" }],
    ["auth_scheme_header", { event_time: "2026-12-07T08:00:00Z", source: "envoy", event_type: "http", decision_reason: "DPoP proof_token_value_12345" }],
    ["auth_scheme_header", { event_time: "2026-12-07T08:00:00Z", source: "envoy", event_type: "http", decision_reason: "Basic dXNlcjpwYXNzd29yZA==" }],
    ["aws_access_key", { event_time: "2026-12-07T08:00:00Z", source: "envoy", event_type: "http", decision_reason: "AKIAIOSFODNN7EXAMPLE" }],
    ["supabase_secret", { event_time: "2026-12-07T08:00:00Z", source: "envoy", event_type: "http", decision_reason: "sb_secret_abcdefghijklmnop" }],
    ["github_token", { event_time: "2026-12-07T08:00:00Z", source: "envoy", event_type: "http", decision_reason: "ghp_1234567890abcdef1234567890" }],
    ["slack_token", { event_time: "2026-12-07T08:00:00Z", source: "envoy", event_type: "http", decision_reason: "xoxb-1234567890-abcdefghij" }],
    ["email", { event_time: "2026-12-07T08:00:00Z", source: "envoy", event_type: "http", decision_reason: "alice.admin@example.org" }],
    ["raw_ip", { event_time: "2026-12-07T08:00:00Z", source: "envoy", event_type: "http", decision_reason: "from 192.168.1.42 denied" }],
    ["raw_ip", { event_time: "2026-12-07T08:00:00Z", source: "envoy", event_type: "http", decision_reason: "from 2001:db8:85a3::8a2e:370:7334" }],
    ["high_entropy_secret", { event_time: "2026-12-07T08:00:00Z", source: "envoy", event_type: "http", decision_reason: "aB3dE5fG7hI9jK1lM3nO5pQ7rS9tU1vW3xY5zA7b" }],
  ];

  for (const [expectedDetector, ev] of cases) {
    const hit = scanEventForLeaks(ev);
    expect(hit, `expected ${expectedDetector}`).toBeTruthy();
    expect(hit.detector).toBe(expectedDetector);
    expect(Object.keys(hit).sort()).toEqual(["detector", "field"]);
  }

  // Send a mixed batch (1 clean + all 16 leaky/labeled events): only the 1 clean event is accepted!
  const clean = { event_time: "2026-12-07T08:00:00Z", source: "envoy", event_type: "http_request", decision: "allow", principal_hash: "aB3dE5fG7hI9jK1lM3nO5pQ7rS9tU1vW3xY5zA7b", request_id: "req-clean-1", unknown_extra_field: "stripped" };
  const res = await handleCryptoRequest(await signedIngestRequest(validBatch(1, "", [clean, ...cases.map(c => c[1])])), env, exec);
  expect(res.status).toBe(202);
  const body = await res.json();
  expect(body.accepted).toBe(1);
  expect(body.rejected).toHaveLength(cases.length);
  // Ensure NO leaked value appears anywhere in the HTTP response body
  const text = JSON.stringify(body);
  for (const secret of ["AKIAIOSFODNN7EXAMPLE", "sb_secret_", "alice.admin@example.org", "192.168.1.42", "BEGIN PRIVATE KEY", "eyJhbGciOiJFUzI1NiJ9"]) {
    expect(text).not.toContain(secret);
  }
  // Ensure unknown_extra_field was stripped by allow-list before DB insert
  expect(dbState.batches[0].p_events[0].unknown_extra_field).toBeUndefined();
});

test("enforces 429 rate limit & daily quota, DO down -> 503, DB down -> 503 with zero receipt minted, and CRYPTO_INGEST=off -> 503", async () => {
  // Feature switch off -> 503
  const disabled = await handleCryptoRequest(await signedIngestRequest(validBatch()), { ...env, CRYPTO_INGEST: "off" }, exec);
  expect(disabled.status).toBe(503);
  expect((await disabled.json()).error).toBe("ingest_disabled");

  // DB down on ingest -> 503 and ZERO receipt signed in CryptoKeyStore
  dbState.ingestDown = true;
  const dbDown = await handleCryptoRequest(await signedIngestRequest(validBatch(1, "")), env, exec);
  expect(dbDown.status).toBe(503);
  const dbDownBody = await dbDown.json();
  expect(dbDownBody.receipt).toBeUndefined();
  const ksStub = env.CRYPTO_KEYSTORE.get(env.CRYPTO_KEYSTORE.idFromName("keys-v2"));
  const ksStats = await (await ksStub.fetch("https://crypto-keystore/stats", { method: "POST", body: "{}" })).json();
  expect(ksStats.items.find(i => i.purpose === "receipt")).toBeUndefined();
  dbState.ingestDown = false;

  // DO down (CryptoGuard throws) -> 503
  const brokenGuard = { idFromName: n => n, get: () => ({ fetch: () => Promise.reject(new Error("DO down")) }) };
  const doDown = await handleCryptoRequest(await signedIngestRequest(validBatch(1, "")), { ...env, CRYPTO_GUARD: brokenGuard }, exec);
  expect(doDown.status).toBe(503);
  expect((await doDown.json()).error).toBe("guard_unavailable");

  // Daily quota exceeded -> 429
  dbState.dailyQuotaExceeded = true;
  const quotaRes = await handleCryptoRequest(await signedIngestRequest(validBatch(1, "")), env, exec);
  expect(quotaRes.status).toBe(429);
  expect((await quotaRes.json()).error).toBe("daily_quota_exceeded");
  dbState.dailyQuotaExceeded = false;

  // Per-source per-minute rate limit -> 429 (use fresh CryptoGuard namespace so earlier calls don't count)
  const tightEnv = { ...env, CRYPTO_GUARD: namespace(CryptoGuard), CRYPTO_LIMITS: JSON.stringify({ ingest: { limit: 2, windowSeconds: 60 } }) };
  const r1 = await handleCryptoRequest(await signedIngestRequest(validBatch(1, "")), tightEnv, exec);
  expect(r1.status).toBe(202);
  const { batch_digest: d1 } = await r1.json();
  const r2 = await handleCryptoRequest(await signedIngestRequest(validBatch(2, d1)), tightEnv, exec);
  expect(r2.status).toBe(202);
  const { batch_digest: d2 } = await r2.json();
  const r3 = await handleCryptoRequest(await signedIngestRequest(validBatch(3, d2)), tightEnv, exec);
  expect(r3.status).toBe(429);
  expect((await r3.json()).error).toBe("rate_limited");
});
