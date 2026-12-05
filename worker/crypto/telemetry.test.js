import { expect, test } from "vitest";
import { namespace } from "../testing/durable.js";
import { CryptoTelemetry } from "./telemetry.js";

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
    const res = await stub.fetch("https://crypto-telemetry/event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(event),
    });
    expect(res.status).toBe(204);
  }

  const statsRes = await stub.fetch("https://crypto-telemetry/stats", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ from: h1 - 3_600_000, to: h2 + 3_600_000 }),
  });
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
