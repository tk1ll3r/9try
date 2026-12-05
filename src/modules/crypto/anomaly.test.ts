import { describe, expect, test } from "vitest";
import { analyzeHourly, bucketFromEdgeEvents, changes, DAY_MS, HOUR_MS } from "./application/anomaly";
import type { HourlyBucket, SecurityEvent } from "./domain/CryptoGateway";

const NOW = Date.UTC(2026, 11, 3, 15, 30, 0);
const CURRENT_HOUR = Math.floor(NOW / HOUR_MS) * HOUR_MS;

function makeBaseline(days: number, baseTotal = 40, baseDeny = 2): HourlyBucket[] {
  const rows: HourlyBucket[] = [];
  for (let d = 1; d <= days; d += 1) {
    for (let offset = 0; offset < 24; offset += 1) {
      const hour = CURRENT_HOUR - offset * HOUR_MS - d * DAY_MS;
      rows.push({
        hour,
        total: baseTotal + (d % 2),
        allow: baseTotal - baseDeny + (d % 2),
        deny: baseDeny,
        unauthorized: 1,
        limited: 0,
        errors: 0,
      });
    }
  }
  return rows;
}

describe("hourly anomaly detection", () => {
  test("reports insufficient baseline when fewer than 3 prior days have telemetry", () => {
    const byHour = [
      ...makeBaseline(2, 30, 1),
      { hour: CURRENT_HOUR, total: 200, allow: 100, deny: 100, unauthorized: 80, limited: 20, errors: 0 },
    ];
    const analysis = analyzeHourly(byHour, NOW);
    expect(analysis.baselineStatus).toBe("insufficient");
    expect(analysis.baselineDays).toBe(2);
    expect(analysis.points).toHaveLength(24);
    expect(analysis.anomalies).toEqual([]);
    expect(changes(analysis)).toEqual([]);
  });

  test("flags deny spikes, traffic spikes, and deep drops against 3+ days baseline and caps changes at 3", () => {
    const byHour: HourlyBucket[] = [
      ...makeBaseline(5, 40, 2),
      // Current 24h normal hours
      ...Array.from({ length: 24 }, (_, offset) => ({
        hour: CURRENT_HOUR - offset * HOUR_MS,
        total: 40,
        allow: 38,
        deny: 2,
        unauthorized: 1,
        limited: 0,
        errors: 0,
      })),
    ];

    // Inject 4 anomalies into the current 24h
    const replace = (offset: number, patch: Partial<HourlyBucket>) => {
      const target = CURRENT_HOUR - offset * HOUR_MS;
      const idx = byHour.findIndex(b => b.hour === target);
      byHour[idx] = { ...byHour[idx], ...patch };
    };
    replace(1, { total: 65, allow: 30, deny: 35, unauthorized: 30 }); // deny_spike
    replace(3, { total: 140, allow: 138, deny: 2 }); // spike
    replace(5, { total: 3, allow: 3, deny: 0 }); // drop
    replace(7, { total: 120, allow: 118, deny: 2 }); // second smaller spike

    const analysis = analyzeHourly(byHour, NOW);
    expect(analysis.baselineStatus).toBe("ready");
    expect(analysis.baselineDays).toBe(5);
    expect(analysis.anomalies).toHaveLength(4);

    const byOffset = (offset: number) => analysis.points.find(p => p.hour === CURRENT_HOUR - offset * HOUR_MS)!;
    expect(byOffset(1).anomaly).toBe("deny_spike");
    expect(byOffset(3).anomaly).toBe("spike");
    expect(byOffset(5).anomaly).toBe("drop");
    expect(byOffset(0).anomaly).toBeNull();
    expect(byOffset(0).bandHigh).toBeGreaterThan(40);

    const notes = changes(analysis, ms => String(new Date(ms).getUTCHours()).padStart(2, "0"));
    expect(notes).toHaveLength(3);
    expect(notes[0].kind).toBe("deny_spike");
    expect(notes[0].text).toContain("14:00");
    expect(analysis.days7).toHaveLength(7);
  });

  test("bucketFromEdgeEvents falls back cleanly to 24h buckets without baseline", () => {
    const events: SecurityEvent[] = [
      { id: 1, event_time: new Date(CURRENT_HOUR + 5_000).toISOString(), event_type: "req", decision: "allow", status: 200 },
      { id: 2, event_time: new Date(CURRENT_HOUR + 15_000).toISOString(), event_type: "req", decision: "deny", status: 401 },
      { id: 3, event_time: new Date(CURRENT_HOUR - 30 * HOUR_MS).toISOString(), event_type: "req", decision: "allow", status: 200 },
    ];
    const buckets = bucketFromEdgeEvents(events, NOW);
    expect(buckets).toHaveLength(1);
    expect(buckets[0]).toEqual({
      hour: CURRENT_HOUR,
      total: 2,
      allow: 1,
      deny: 1,
      unauthorized: 1,
      limited: 0,
      errors: 0,
    });
    const analysis = analyzeHourly(buckets, NOW, { hasBaselineData: false });
    expect(analysis.baselineStatus).toBe("insufficient");
    expect(analysis.points.at(-1)?.total).toBe(2);
  });
});
