import { afterEach, expect, test, vi } from "vitest";
import { decodeProtectedHeader, importJWK, jwtVerify } from "jose";
import { namespace } from "../testing/durable.js";
import { CryptoGuard, listBlocks } from "./guard.js";
import { MAX_EVENTS_PER_TICK, MAX_SUBREQUESTS_PER_TICK, runSocCronTick } from "./jobs.js";
import { CryptoKeyStore } from "./keystore.js";
import { CryptoTelemetry } from "./telemetry.js";
import { ISSUER } from "./tokens.js";

const TEST_KEK = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"; // 32 zero bytes in base64url
const GW_KEYS = JSON.stringify({
  user: { keyid: "u-cron-test", secret: "gw-user-cron-test-secret-0123456789abcdef" },
  service: { keyid: "s-cron-test", secret: "gw-service-cron-test-secret-0123456789ab" },
});

function makeEnv(overrides = {}) {
  const kekEnv = { CRYPTO_KEK: TEST_KEK };
  return {
    SUPABASE_URL: "https://db.test",
    SUPABASE_PUBLISHABLE_KEY: "anon-key",
    CRYPTO_GW_KEYS: GW_KEYS,
    CRYPTO_KEK: TEST_KEK,
    CRYPTO_SOC_CRON: "on",
    CRYPTO_TELEMETRY: namespace(CryptoTelemetry),
    CRYPTO_KEYSTORE: namespace(CryptoKeyStore, kekEnv),
    CRYPTO_GUARD: namespace(CryptoGuard),
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

test("runSocCronTick is disabled by default unless CRYPTO_SOC_CRON=on", async () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  const env = makeEnv({ CRYPTO_SOC_CRON: "off" });
  const res = await runSocCronTick(env);
  expect(res).toEqual({ skipped: true, reason: "disabled", subrequests: 0 });
  expect(fetchSpy).not.toHaveBeenCalled();
});

test("runSocCronTick enforces <= 500 events and <= 15 subrequests, signs edge batch with CryptoKeyStore, signs STH, runs platform action, and sends heartbeat", async () => {
  const env = makeEnv();
  const telemetryStub = env.CRYPTO_TELEMETRY.get(env.CRYPTO_TELEMETRY.idFromName("all"));

  // Queue 520 edge events (> 500 cap)
  const base = Date.UTC(2026, 11, 7, 15, 0, 0);
  for (let i = 1; i <= 520; i += 1) {
    await telemetryStub.fetch("https://crypto-telemetry/event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event_time: base + i * 10, event_type: "crypto_api_request", decision: "allow", status: 200, request_id: `ev-${i}` }),
    });
  }

  const rpcCalls = [];
  const root1 = "a".repeat(64);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    expect(String(url)).toBe("https://db.test/rest/v1/rpc/gw");
    expect(init.headers["x-crypto-subject"]).toBe("svc:cron");
    const parsed = JSON.parse(init.body);
    rpcCalls.push(parsed);
    if (parsed.fn === "soc_svc_edge_ingest") {
      return new Response(JSON.stringify({ accepted: parsed.args.p_events.length, duplicate: 0, gap_detected: false, batch_id: "b-1" }), { status: 200 });
    }
    if (parsed.fn === "soc_svc_merkle_head") {
      return new Response(JSON.stringify({ tree_size: 4, root_hash: root1, last_event_id: 4, consistency: [] }), { status: 200 });
    }
    if (parsed.fn === "soc_svc_record_sth") {
      return new Response(JSON.stringify({ id: 1, tree_size: parsed.args.p_tree_size }), { status: 200 });
    }
    if (parsed.fn === "soc_svc_pending_platform_actions") {
      // Return more actions than budget allows to prove hard subrequest capping
      return new Response(JSON.stringify({
        items: [
          { id: "act-1", action: "guard_block", target: "api:0123456789abcdef", params: { seconds: 300, reason: "test-block" } },
          { id: "act-2", action: "guard_block", target: "api:fedcba9876543210", params: { seconds: 300, reason: "test-block-2" } },
          { id: "act-3", action: "guard_block", target: "api:1111222233334444", params: { seconds: 300, reason: "test-block-3" } },
          { id: "act-4", action: "guard_block", target: "api:5555666677778888", params: { seconds: 300, reason: "test-block-4" } },
        ],
      }), { status: 200 });
    }
    if (parsed.fn === "soc_svc_action_result") {
      return new Response(JSON.stringify({ id: parsed.args.p_action_id, status: "done" }), { status: 200 });
    }
    if (parsed.fn === "soc_svc_heartbeat") {
      return new Response(JSON.stringify({ job: "worker-cron", ok: true }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: `unexpected fn ${parsed.fn}` }), { status: 500 });
  });

  const tick1 = await runSocCronTick(env, { now: base + 60_000 });
  expect(tick1.ok).toBe(true);
  expect(tick1.flushed).toBe(MAX_EVENTS_PER_TICK);
  expect(tick1.acked_upto).toBe(500);
  expect(tick1.sth_signed).toBe(true);
  expect(tick1.actions_done).toBeGreaterThanOrEqual(1);
  expect(tick1.subrequests).toBeLessThanOrEqual(MAX_SUBREQUESTS_PER_TICK);

  // Verify the edge batch JWS signed by CryptoKeyStore (`edge-batch` purpose)
  const ingestCall = rpcCalls.find(c => c.fn === "soc_svc_edge_ingest");
  expect(ingestCall.args.p_events).toHaveLength(500);
  expect(ingestCall.args.p_signature).toBeTruthy();
  const header = decodeProtectedHeader(ingestCall.args.p_signature);
  expect(header.typ).toBe("edge-batch+jwt");
  expect(header.kid).toBe(ingestCall.args.p_kid);

  const ksStub = env.CRYPTO_KEYSTORE.get(env.CRYPTO_KEYSTORE.idFromName("keys-v2"));
  const { items: edgeKeys } = await (await ksStub.fetch("https://crypto-keystore/keys", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ purpose: "edge-batch" }),
  })).json();
  const pubKey = edgeKeys.find(k => k.kid === header.kid);
  const verified = await jwtVerify(ingestCall.args.p_signature, await importJWK(pubKey.public_jwk, pubKey.alg), {
    issuer: ISSUER,
    subject: "edge-batch",
    typ: "edge-batch+jwt",
  });
  expect(verified.payload).toMatchObject({ from_seq: 1, to_seq: 500, count: 500, digest: ingestCall.args.p_batch_digest });

  // Verify the block action actually took effect in CryptoGuard
  const blocks = await listBlocks(env);
  expect(blocks.some(b => b.key === "api:0123456789abcdef")).toBe(true);

  // Second tick flushes the remaining 20 events and skips unchanged STH
  rpcCalls.length = 0;
  const tick2 = await runSocCronTick(env, { now: base + 120_000 });
  expect(tick2.ok).toBe(true);
  expect(tick2.flushed).toBe(20);
  expect(tick2.acked_upto).toBe(520);
  expect(tick2.sth_signed).toBe(false);
  expect(tick2.subrequests).toBeLessThanOrEqual(MAX_SUBREQUESTS_PER_TICK);
});

test("runSocCronTick reports STH consistency conflict (409 tree_shrunk) in heartbeat metadata so DB raises H6", async () => {
  const env = makeEnv();
  const ksStub = env.CRYPTO_KEYSTORE.get(env.CRYPTO_KEYSTORE.idFromName("keys-v2"));
  // Seed keystore with a prior STH at tree_size = 10
  await ksStub.fetch("https://crypto-keystore/sign-sth", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tree_size: 10, root_hash: "b".repeat(64), timestamp_ms: 1795000000000, consistency: [] }),
  });

  let heartbeatArgs = null;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
    const parsed = JSON.parse(init.body);
    if (parsed.fn === "soc_svc_merkle_head") {
      // Simulate a shrunk DB history (tree_size 5 < 10)
      return new Response(JSON.stringify({ tree_size: 5, root_hash: "c".repeat(64), last_event_id: 5, consistency: [] }), { status: 200 });
    }
    if (parsed.fn === "soc_svc_pending_platform_actions") {
      return new Response(JSON.stringify({ items: [] }), { status: 200 });
    }
    if (parsed.fn === "soc_svc_heartbeat") {
      heartbeatArgs = parsed.args;
      return new Response(JSON.stringify({ job: "worker-cron", ok: false }), { status: 200 });
    }
    throw new Error(`unexpected rpc ${parsed.fn}`);
  });

  const tick = await runSocCronTick(env);
  expect(tick.ok).toBe(false);
  expect(tick.sth_signed).toBe(false);
  expect(tick.sth_conflict).toMatchObject({ reason: "tree_shrunk", last_tree_size: 10, observed_tree_size: 5 });
  expect(heartbeatArgs.p_ok).toBe(false);
  expect(heartbeatArgs.p_meta.sth_conflict).toMatchObject({ reason: "tree_shrunk", last_tree_size: 10, observed_tree_size: 5 });
  expect(tick.subrequests).toBeLessThanOrEqual(MAX_SUBREQUESTS_PER_TICK);
});
