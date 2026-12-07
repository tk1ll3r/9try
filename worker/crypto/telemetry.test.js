import { expect, test } from "vitest";
import { namespace } from "../testing/durable.js";
import { computeRowHash, CryptoTelemetry } from "./telemetry.js";

async function post(stub, path, body) {
  return stub.fetch(`https://crypto-telemetry${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("CryptoTelemetry /stats aggregates hourly buckets sorted ascending with status counters", async () => {
  const ns = namespace(CryptoTelemetry);
  const stub = ns.get(ns.idFromName("all"));
  const h1 = Date.UTC(2026, 11, 3, 10, 0, 0);
  const h2 = Date.UTC(2026, 11, 3, 11, 0, 0);

  const events = [
    { event_time: h2 + 12_000, decision: "allow", status: 200, route: "/crypto/api/overview" },
    { event_time: h1 + 5_000, decision: "allow", status: 200, route: "/crypto/api/overview" },
    { event_time: h1 + 10_000, decision: "deny", status: 401, route: "/crypto/api/sandbox/items" },
    { event_time: h1 + 20_000, decision: "deny", status: 429, route: "/crypto/api/sandbox/items" },
    { event_time: h1 + 30_000, decision: "deny", status: 502, route: "/crypto/api/overview" },
    { event_time: h2 + 45_000, decision: "deny", status: 403, route: "/crypto/api/sandbox/items" },
  ];

  for (const event of events) {
    const res = await post(stub, "/event", event);
    expect(res.status).toBe(204);
  }

  const statsRes = await post(stub, "/stats", { from: h1 - 3_600_000, to: h2 + 3_600_000 });
  expect(statsRes.status).toBe(200);
  const stats = await statsRes.json();

  expect(stats.by_hour).toEqual([
    { hour: h1, total: 4, allow: 1, deny: 3, unauthorized: 1, limited: 1, errors: 1 },
    { hour: h2, total: 2, allow: 1, deny: 1, unauthorized: 0, limited: 0, errors: 0 },
  ]);
  expect(stats.summary.total).toBe(6);
  expect(stats.summary.allow).toBe(2);
  expect(stats.summary.deny).toBe(4);
});

test("CryptoTelemetry links every row in a contiguous SHA-256 hash chain even under concurrent writes", async () => {
  const ns = namespace(CryptoTelemetry);
  const stub = ns.get(ns.idFromName("all"));
  const base = Date.UTC(2026, 11, 7, 12, 0, 0);

  await Promise.all(
    Array.from({ length: 12 }, (_, i) => post(stub, "/event", {
      event_time: base + i * 1000,
      event_type: "crypto_api_request",
      decision: i % 2 === 0 ? "allow" : "deny",
      route: "/crypto/api/overview",
      status: i % 2 === 0 ? 200 : 401,
      reason: i % 2 === 0 ? null : "dpop_replayed",
      request_id: `req-${i}`,
      actor_hash: `actor-${i}`,
      ip_hash: "0123456789abcdef",
    })),
  );

  const flushed = await (await post(stub, "/flush", { limit: 100 })).json();
  expect(flushed.items).toHaveLength(12);
  expect(flushed.from_seq).toBe(1);
  expect(flushed.to_seq).toBe(12);
  expect(flushed.acked_seq).toBe(0);
  expect(flushed.remaining).toBe(0);

  let expectedPrev = "";
  for (let i = 0; i < flushed.items.length; i += 1) {
    const row = flushed.items[i];
    expect(row.seq).toBe(i + 1);
    expect(row.prev_hash).toBe(expectedPrev);
    expect(row.row_hash).toBe(await computeRowHash(expectedPrev, row.seq, row));
    expectedPrev = row.row_hash;
  }
});

test("CryptoTelemetry /flush and /ack are idempotent and advance cleanly", async () => {
  const ns = namespace(CryptoTelemetry);
  const stub = ns.get(ns.idFromName("all"));
  const base = Date.UTC(2026, 11, 7, 13, 0, 0);

  for (let i = 1; i <= 5; i += 1) {
    await post(stub, "/event", { event_time: base + i * 1000, event_type: "probe", decision: "allow", request_id: `r-${i}` });
  }

  // First flush of 3 rows; repeating before /ack returns the exact same 3 rows.
  const first = await (await post(stub, "/flush", { limit: 3 })).json();
  const repeat = await (await post(stub, "/flush", { limit: 3 })).json();
  expect(first.items.map(r => r.seq)).toEqual([1, 2, 3]);
  expect(first.remaining).toBe(2);
  expect(repeat.items.map(r => r.seq)).toEqual([1, 2, 3]);

  // Ack up to 3 twice (idempotent) + older ack (no-op).
  const ack1 = await (await post(stub, "/ack", { upto_seq: 3 })).json();
  const ack2 = await (await post(stub, "/ack", { upto_seq: 3 })).json();
  const ackOld = await (await post(stub, "/ack", { upto_seq: 1 })).json();
  expect(ack1).toEqual({ ok: true, acked_seq: 3, last_seq: 5 });
  expect(ack2).toEqual({ ok: true, acked_seq: 3, last_seq: 5 });
  expect(ackOld).toEqual({ ok: true, acked_seq: 3, last_seq: 5 });

  // Next flush returns only seq 4 and 5.
  const next = await (await post(stub, "/flush", { limit: 10 })).json();
  expect(next.items.map(r => r.seq)).toEqual([4, 5]);
  expect(next.remaining).toBe(0);

  await post(stub, "/ack", { upto_seq: 5 });
  const empty = await (await post(stub, "/flush", { limit: 10 })).json();
  expect(empty.items).toEqual([]);
  expect(empty.from_seq).toBeNull();
});

test("CryptoTelemetry writes a chained telemetry_overflow summary row when unacked cap is exceeded", async () => {
  const ns = namespace(CryptoTelemetry, { CRYPTO_TELEMETRY_MAX_UNACKED: "6" });
  const stub = ns.get(ns.idFromName("all"));
  const base = Date.UTC(2026, 11, 7, 14, 0, 0);

  // Write 9 unacked events with cap = 6 (forces overflow trim + chained overflow marker).
  for (let i = 1; i <= 9; i += 1) {
    await post(stub, "/event", { event_time: base + i * 1000, event_type: "flood", decision: "deny", status: 429, request_id: `f-${i}` });
  }

  const flushed = await (await post(stub, "/flush", { limit: 100 })).json();
  expect(flushed.dropped_unacked).toBeGreaterThan(0);
  expect(flushed.items.length).toBeLessThanOrEqual(6);

  const overflow = flushed.items.find(row => row.event_type === "telemetry_overflow");
  expect(overflow).toBeTruthy();
  expect(overflow.reason).toBe("unacked_cap_exceeded");
  expect(overflow.route).toMatch(/^dropped:\d+:seq:\d+-\d+$/);
  expect(overflow.row_hash).toBe(await computeRowHash(overflow.prev_hash, overflow.seq, overflow));
});
