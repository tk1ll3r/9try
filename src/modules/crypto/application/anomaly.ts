import { t } from "../../../kernel/i18n";
import type { HourlyBucket, SecurityEvent } from "../domain/CryptoGateway";

export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

export type AnomalyKind = "spike" | "deny_spike" | "drop";

export interface HourlyPoint {
  hour: number;
  total: number;
  allow: number;
  deny: number;
  unauthorized: number;
  limited: number;
  errors: number;
  median: number | null;
  sigma: number | null;
  bandLow: number | null;
  bandHigh: number | null;
  anomaly: AnomalyKind | null;
  ratio: number | null;
  score: number;
}

export interface DailyPoint {
  day: string;
  start: number;
  total: number;
  allow: number;
  deny: number;
}

export interface HourlyAnalysis {
  baselineStatus: "ready" | "insufficient";
  baselineDays: number;
  points: HourlyPoint[];
  days7: DailyPoint[];
  anomalies: HourlyPoint[];
  maxTotal: number;
}

export interface ChangeNote {
  hour: number;
  kind: AnomalyKind;
  text: string;
}

function medianOf(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function madOf(values: number[], med: number): number {
  if (!values.length) return 0;
  return medianOf(values.map(v => Math.abs(v - med)));
}

/**
 * Fallback hourly bucketing from the recent edge-events feed when the Worker does not yet return `by_hour`.
 * Covers only the last 24 hours (never builds a 7-day baseline).
 */
export function bucketFromEdgeEvents(events: readonly SecurityEvent[], now = Date.now()): HourlyBucket[] {
  const cutoff = Math.floor(now / HOUR_MS) * HOUR_MS - 23 * HOUR_MS;
  const map = new Map<number, HourlyBucket>();
  for (const event of events) {
    const raw = event.event_time as string | number;
    const ms = typeof raw === "number" ? raw : Date.parse(raw);
    if (!Number.isFinite(ms) || ms < cutoff) continue;
    const hour = Math.floor(ms / HOUR_MS) * HOUR_MS;
    let bucket = map.get(hour);
    if (!bucket) {
      bucket = { hour, total: 0, allow: 0, deny: 0, unauthorized: 0, limited: 0, errors: 0 };
      map.set(hour, bucket);
    }
    bucket.total += 1;
    if (event.decision === "allow") bucket.allow += 1;
    else if (event.decision === "deny") bucket.deny += 1;
    if (event.status === 401) bucket.unauthorized += 1;
    if (event.status === 429) bucket.limited += 1;
    if (typeof event.status === "number" && event.status >= 500) bucket.errors += 1;
  }
  return [...map.values()].sort((a, b) => a.hour - b.hour);
}

/**
 * Compares each of the last 24 hours against the same hour across the prior 1..6 days using
 * robust median + MAD statistics. Requires at least 3 prior days with telemetry to draw a baseline.
 */
export function analyzeHourly(
  byHour: readonly HourlyBucket[],
  now = Date.now(),
  options: { hasBaselineData?: boolean } = {},
): HourlyAnalysis {
  const currentHour = Math.floor(now / HOUR_MS) * HOUR_MS;
  const windowStart = currentHour - 23 * HOUR_MS;
  const map = new Map<number, HourlyBucket>();
  for (const bucket of byHour) {
    const aligned = Math.floor(bucket.hour / HOUR_MS) * HOUR_MS;
    const existing = map.get(aligned);
    if (!existing) {
      map.set(aligned, { ...bucket, hour: aligned });
    } else {
      existing.total += bucket.total;
      existing.allow += bucket.allow;
      existing.deny += bucket.deny;
      existing.unauthorized += bucket.unauthorized;
      existing.limited += bucket.limited;
      existing.errors += bucket.errors;
    }
  }

  // Count how many prior days (k = 1..6) contain any traffic.
  const activePriorDays: number[] = [];
  for (let k = 1; k <= 6; k += 1) {
    const dayStart = windowStart - k * DAY_MS;
    const dayEnd = currentHour - k * DAY_MS;
    let found = false;
    for (const h of map.keys()) {
      if (h >= dayStart && h <= dayEnd) {
        found = true;
        break;
      }
    }
    if (found) activePriorDays.push(k);
  }

  const baselineDays = options.hasBaselineData === false ? 0 : activePriorDays.length;
  const baselineStatus: "ready" | "insufficient" = baselineDays >= 3 ? "ready" : "insufficient";

  const points: HourlyPoint[] = [];
  let maxTotal = 0;

  for (let offset = 23; offset >= 0; offset -= 1) {
    const hour = currentHour - offset * HOUR_MS;
    const bucket = map.get(hour) ?? { hour, total: 0, allow: 0, deny: 0, unauthorized: 0, limited: 0, errors: 0 };

    let median: number | null = null;
    let sigma: number | null = null;
    let bandLow: number | null = null;
    let bandHigh: number | null = null;
    let anomaly: AnomalyKind | null = null;
    let ratio: number | null = null;
    let score = 0;

    if (baselineStatus === "ready") {
      const histTotals: number[] = [];
      const histDenies: number[] = [];
      const histDenyRates: number[] = [];
      for (const k of activePriorDays) {
        const past = map.get(hour - k * DAY_MS);
        const pTotal = past?.total ?? 0;
        const pDeny = past?.deny ?? 0;
        histTotals.push(pTotal);
        histDenies.push(pDeny);
        histDenyRates.push(pTotal > 0 ? pDeny / pTotal : 0);
      }

      median = medianOf(histTotals);
      const mad = madOf(histTotals, median);
      sigma = Math.max(2, 0.25 * median, 1.4826 * mad);
      bandLow = Math.max(0, median - 2 * sigma);
      bandHigh = median + 2 * sigma;

      const medDeny = medianOf(histDenies);
      const madDeny = madOf(histDenies, medDeny);
      const sigmaDeny = Math.max(2, 0.25 * medDeny, 1.4826 * madDeny);

      const medDenyRate = medianOf(histDenyRates);
      const madDenyRate = madOf(histDenyRates, medDenyRate);
      const sigmaDenyRate = Math.max(0.05, 1.4826 * madDenyRate);

      const denyRate = bucket.total > 0 ? bucket.deny / bucket.total : 0;
      const isDenySpike =
        bucket.deny >= 5 &&
        (denyRate > medDenyRate + 3 * sigmaDenyRate || bucket.deny > medDeny + 3 * sigmaDeny);
      const isTrafficSpike = bucket.total > median + 3 * sigma && bucket.total >= 10;
      const isDrop = median >= 20 && bucket.total < 0.2 * median;

      if (isDenySpike) {
        anomaly = "deny_spike";
        ratio = medDeny >= 1 ? bucket.deny / medDeny : bucket.deny;
        score = Math.max(
          (bucket.deny - medDeny) / sigmaDeny,
          (denyRate - medDenyRate) / sigmaDenyRate,
        ) + 1; // prioritize deny anomalies slightly over benign volume spikes
      } else if (isTrafficSpike) {
        anomaly = "spike";
        ratio = median >= 1 ? bucket.total / median : bucket.total;
        score = (bucket.total - median) / sigma;
      } else if (isDrop) {
        anomaly = "drop";
        ratio = median > 0 ? bucket.total / median : 0;
        score = (median - bucket.total) / sigma;
      }
    }

    maxTotal = Math.max(maxTotal, bucket.total, bandHigh ?? 0);
    points.push({
      ...bucket,
      median,
      sigma,
      bandLow,
      bandHigh,
      anomaly,
      ratio,
      score,
    });
  }

  // Build 7-day daily summary ending today (UTC day buckets aligned to rolling 24h windows)
  const days7: DailyPoint[] = [];
  for (let d = 6; d >= 0; d -= 1) {
    const start = windowStart - d * DAY_MS;
    const end = currentHour - d * DAY_MS;
    let total = 0;
    let allow = 0;
    let deny = 0;
    for (const [h, b] of map) {
      if (h >= start && h <= end) {
        total += b.total;
        allow += b.allow;
        deny += b.deny;
      }
    }
    days7.push({
      day: new Date(end).toISOString().slice(5, 10),
      start,
      total,
      allow,
      deny,
    });
  }

  const anomalies = points.filter(p => p.anomaly !== null).sort((a, b) => b.score - a.score);
  return { baselineStatus, baselineDays, points, days7, anomalies, maxTotal };
}

function defaultHourLabel(epochMs: number): string {
  return String(new Date(epochMs).getHours()).padStart(2, "0");
}

function formatRatio(ratio: number | null): string {
  if (!ratio || !Number.isFinite(ratio)) return "—";
  return ratio >= 10 ? String(Math.round(ratio)) : ratio.toFixed(1).replace(/\.0$/, "");
}

/** Up to 3 plain-language notes describing the largest hourly deviations. */
export function changes(
  analysis: HourlyAnalysis,
  formatHour: (epochMs: number) => string = defaultHourLabel,
): ChangeNote[] {
  if (analysis.baselineStatus !== "ready" || !analysis.anomalies.length) return [];
  return analysis.anomalies.slice(0, 3).map(point => {
    const h = formatHour(point.hour);
    const mult = formatRatio(point.ratio);
    if (point.anomaly === "deny_spike") {
      return {
        hour: point.hour,
        kind: "deny_spike",
        text: t("Từ chối tăng ×{0} so với thường lệ lúc {1}:00 ({2} lượt)", mult, h, point.deny),
      };
    }
    if (point.anomaly === "spike") {
      return {
        hour: point.hour,
        kind: "spike",
        text: t("Lưu lượng tăng ×{0} so với nền 7 ngày lúc {1}:00 ({2} lượt)", mult, h, point.total),
      };
    }
    return {
      hour: point.hour,
      kind: "drop",
      text: t("Lưu lượng tụt sâu lúc {0}:00 ({1} so với nền {2})", h, point.total, Math.round(point.median ?? 0)),
    };
  });
}
