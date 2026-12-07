import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { execution, namespace } from "../../../worker/testing/durable.js";
import { CryptoGuard, CryptoKeyStore, CryptoTelemetry, handleCryptoRequest } from "../../../worker/crypto/gateway.js";
import { verifyMessage } from "../../../worker/crypto/httpsig.js";
import { clearSourceCache, INGEST_TAG } from "../../../worker/crypto/ingest.js";
import { contentDigest, generateEd25519Keypair, sanitizeForIngest, shouldKeepEvent, signIngestBatch } from "./signer.mjs";
import { createForwarder } from "./server.mjs";

const ORIGIN = "https://9try.gnouht.space";
const INGEST_URL = `${ORIGIN}/crypto/api/ingest/v1/events`;
const SOC_KEYS_URL = `${ORIGIN}/crypto/api/.well-known/soc-keys.json`;
const TEST_KEK = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const GW_KEYS = JSON.stringify({
  user: { keyid: "u-fwd-test", secret: "gw-user-fwd-test-secret-0123456789abcdef" },
  service: { keyid: "s-fwd-test", secret: "gw-service-fwd-test-secret-0123456789ab" },
});

let stateDir;

beforeEach(async () => {
  clearSourceCache();
  stateDir = await mkdtemp(join(tmpdir(), "topic09-fwd-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(stateDir, { recursive: true, force: true });
});

test("RFC 9421 + RFC 9530 forwarder signatures verify identically in worker/crypto/httpsig.js", async () => {
  const { privateKey, publicJwk } = await generateEd25519Keypair();
  const events = [{ event_time: "2026-12-07T09:00:00Z", source: "envoy", event_type: "http_request", decision: "allow" }];
  const signed = await signIngestBatch({
    url: INGEST_URL,
    keyid: "lab-envoy",
    privateKey,
    seq: 1,
    prevBatchDigest: "",
    events,
    now: 1796634000,
    nonce: "vector_nonce_0123456789",
  });

  expect(signed.headers["content-digest"]).toBe(contentDigest(signed.rawBody));
  expect(signed.headers["signature-input"]).toContain(`tag="${INGEST_TAG}"`);

  const req = new Request(INGEST_URL, { method: "POST", headers: signed.headers, body: signed.rawBody });
  const verified = await verifyMessage(req, {
    required: ["@method", "@target-uri", "content-digest", "content-type"],
    requiredParams: ["created", "expires", "nonce", "keyid", "alg", "tag"],
    tag: INGEST_TAG,
    now: 1796634000,
    body: signed.rawBody,
    lookupKey: async keyid => (keyid === "lab-envoy" ? { alg: "ed25519", key: publicJwk } : null),
  });
  expect(verified.ok).toBe(true);
  expect(verified.keyid).toBe("lab-envoy");
});

test("sanitizeForIngest strips ground-truth labels and redacts secrets; allow-sampling keeps 100% of deny & kms events", () => {
  const dirty = {
    event_time: "2026-12-07T09:00:00Z",
    source: "gateway",
    event_type: "gateway_authz",
    decision: "deny",
    decision_reason: "user alice@example.org from 10.0.0.5 leaked AKIAIOSFODNN7EXAMPLE",
    attack_label: "malicious",
    attack_id: "S3",
    scenario_id: "S3",
    extra_unknown: "drop-me",
  };
  const clean = sanitizeForIngest(dirty, "gateway");
  expect(clean.attack_label).toBeUndefined();
  expect(clean.attack_id).toBeUndefined();
  expect(clean.scenario_id).toBeUndefined();
  expect(clean.extra_unknown).toBeUndefined();
  expect(clean.decision_reason).not.toContain("alice@example.org");
  expect(clean.decision_reason).not.toContain("10.0.0.5");
  expect(clean.decision_reason).not.toContain("AKIAIOSFODNN7EXAMPLE");

  // Even with allowSampleRate=0, deny & kms_calls > 0 are ALWAYS kept while plain allow is sampled out
  expect(shouldKeepEvent({ decision: "deny", event_type: "http_request" }, { allowSampleRate: 0 })).toBe(true);
  expect(shouldKeepEvent({ decision: "allow", event_type: "workload_request", kms_calls: 1 }, { allowSampleRate: 0 })).toBe(true);
  expect(shouldKeepEvent({ decision: "allow", event_type: "http_request" }, { allowSampleRate: 0 })).toBe(false);
});

test("end-to-end forwarder -> CryptoTrust Worker: per-source Ed25519 keys, verified receipts, spool retry & 409 resync", async () => {
  const dbSources = new Map();
  let dbOutage = false;

  const exec = execution();
  const env = {
    SUPABASE_URL: "https://db.test",
    SUPABASE_PUBLISHABLE_KEY: "anon-key",
    CRYPTO_GW_KEYS: GW_KEYS,
    CRYPTO_KEK: TEST_KEK,
    CRYPTO_INGEST: "on",
    CRYPTO_GUARD: namespace(CryptoGuard),
    CRYPTO_TELEMETRY: namespace(CryptoTelemetry),
    CRYPTO_KEYSTORE: namespace(CryptoKeyStore, { CRYPTO_KEK: TEST_KEK }),
  };

  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    expect(String(url)).toBe("https://db.test/rest/v1/rpc/gw");
    const call = JSON.parse(init.body);
    if (call.fn === "soc_svc_lookup_source") {
      return new Response(JSON.stringify(dbSources.get(call.args.p_keyid) ?? { found: false }), { status: 200 });
    }
    if (call.fn === "soc_svc_ingest_batch") {
      if (dbOutage) return new Response(JSON.stringify({ message: "outage" }), { status: 500 });
      const src = dbSources.get(call.args.p_keyid);
      if (call.args.p_seq !== src.last_seq + 1) {
        return new Response(JSON.stringify({ code: "P0001", message: `seq_mismatch:${src.last_seq + 1}:${src.last_batch_digest}` }), { status: 400 });
      }
      if ((call.args.p_prev_batch_digest ?? "") !== src.last_batch_digest) {
        return new Response(JSON.stringify({ code: "P0001", message: `prev_digest_mismatch:${src.last_seq + 1}:${src.last_batch_digest}` }), { status: 400 });
      }
      src.last_seq = call.args.p_seq;
      src.last_batch_digest = call.args.p_batch_digest;
      return new Response(JSON.stringify({
        batch_id: `00000000-0000-4000-8000-${String(src.last_seq).padStart(12, "0")}`,
        org: "lab",
        keyid: src.keyid,
        seq: src.last_seq,
        next_seq: src.last_seq + 1,
        accepted: call.args.p_events.length,
        rejected_count: 0,
      }), { status: 200 });
    }
    if (call.fn === "soc_svc_attach_receipt") {
      return new Response(JSON.stringify({ batch_id: call.args.p_batch_id, attached: true }), { status: 200 });
    }
    return new Response("{}", { status: 500 });
  });

  // Wire forwarder directly into handleCryptoRequest with TLSv1.3
  const workerFetch = async (url, init = {}) => {
    const req = new Request(url, init);
    Object.defineProperty(req, "cf", { value: { tlsVersion: "TLSv1.3", tlsCipher: "AEAD-AES256-GCM-SHA384" }, configurable: true });
    return handleCryptoRequest(req, env, exec);
  };

  const fwd = createForwarder({
    stateDir,
    ingestUrl: INGEST_URL,
    socKeysUrl: SOC_KEYS_URL,
    allowSampleRate: 1,
    flushIntervalMs: 0,
    fetchImpl: workerFetch,
  });

  // Pre-create two independent lab sources ("envoy" and "opa") and register their public JWKs in mock DB
  const envoySrc = await fwd.store.ensureSource("envoy");
  const opaSrc = await fwd.store.ensureSource("opa");
  expect(envoySrc.publicJwk.x).not.toBe(opaSrc.publicJwk.x); // 1 distinct Ed25519 key per source

  for (const s of [envoySrc, opaSrc]) {
    dbSources.set(s.keyid, {
      found: true, id: `uuid-${s.keyid}`, org_id: "org-lab", org_slug: "lab", org_enabled: true,
      keyid: s.keyid, name: s.keyid, kind: "forwarder", public_jwk: s.publicJwk, alg: "ed25519",
      state: "active", last_seq: 0, last_batch_digest: "", daily_quota: 20000,
    });
  }

  // Enqueue 1 event per source and flush -> both succeed with verified receipts!
  await fwd.enqueueEvents([
    { event_time: "2026-12-07T09:00:00Z", source: "envoy", event_type: "http_request", decision: "allow", request_id: "r1" },
    { event_time: "2026-12-07T09:00:01Z", source: "opa", event_type: "opa_decision", decision: "deny", request_id: "r1" },
  ]);
  const res1 = await fwd.flushAll({ force: true });
  expect(res1["lab-envoy"]).toMatchObject({ ok: true, sent: 1 });
  expect(res1["lab-opa"]).toMatchObject({ ok: true, sent: 1 });

  // Receipts written to disk & verified against /.well-known/soc-keys.json
  const receipts = (await readFile(join(stateDir, "lab-envoy", "receipts.jsonl"), "utf8")).trim().split("\n").map(JSON.parse);
  expect(receipts).toHaveLength(1);
  expect(receipts[0]).toMatchObject({ keyid: "lab-envoy", seq: 1, receipt_verified: true });

  // Simulate DB outage -> batch is spooled to disk, then drained cleanly when DB recovers
  dbOutage = true;
  await fwd.enqueueEvents([{ event_time: "2026-12-07T09:00:02Z", source: "envoy", event_type: "http_request", decision: "deny", request_id: "r2" }]);
  const duringOutage = await fwd.flushAll({ force: true });
  expect(duringOutage["lab-envoy"].ok).toBe(false);
  expect(envoySrc.spool).toHaveLength(1);

  dbOutage = false;
  const recovered = await fwd.flushAll({ force: true });
  expect(recovered["lab-envoy"]).toMatchObject({ ok: true });
  expect(envoySrc.spool).toHaveLength(0);
  expect(envoySrc.state.seq).toBe(2);

  // Simulate state drift (local seq behind server) -> 409 triggers auto-resync and succeeds!
  envoySrc.state.seq = 0;
  envoySrc.state.prev_batch_digest = "";
  await fwd.enqueueEvents([{ event_time: "2026-12-07T09:00:03Z", source: "envoy", event_type: "http_request", decision: "allow", request_id: "r3" }]);
  const resynced = await fwd.flushAll({ force: true });
  expect(resynced["lab-envoy"]).toMatchObject({ ok: true, sent: 1 });
  expect(envoySrc.state.seq).toBe(3);
});
