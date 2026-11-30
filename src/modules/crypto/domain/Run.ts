// A run: one execution of one experiment, with its settings, raw samples and conclusions.
// The console and the lab scripts record the same shape, so their results read alike.

export type Sample = Record<string, string | number | boolean | null>;

export interface RunCheck {
  test_id: string;
  requirement_id: string | null;
  status: "pass" | "fail" | "skip";
  expected: string;
  observed: string;
  evidence?: Record<string, unknown>;
}

export interface RunBenchmark {
  algorithm: string;
  operation: string;
  params?: Record<string, unknown>;
  iterations: number;
  p50_ms: number | null;
  p95_ms: number | null;
  p99_ms: number | null;
  mean_ms: number | null;
  ops_per_sec: number | null;
  /** Hardware counters are only known to a harness that can read them; the browser cannot. */
  cycles?: number | null;
  instructions?: number | null;
}

/** What an experiment hands back, before it is stored. */
export interface RunDraft {
  experiment: string;
  title: string;
  environment: string;
  started_at: string;
  finished_at: string;
  notes?: string;
  /** Settings and a summary: enough to repeat the run and to read its result without the samples. */
  metadata: Record<string, unknown>;
  samples: Sample[];
  checks: RunCheck[];
  benchmarks: RunBenchmark[];
}

export interface RunSummary {
  id: string;
  experiment: string;
  title: string;
  environment: string;
  commit_sha: string | null;
  started_at: string;
  finished_at: string | null;
  passed: number;
  failed: number;
  total: number;
  notes: string | null;
  sample_count: number;
  settings: Record<string, unknown>;
}

export interface RunDetail extends Omit<RunSummary, "sample_count"> {
  samples: Sample[];
  checks: { test_id: string; requirement_id: string | null; status: string; evidence: Record<string, unknown> }[];
  benchmarks: RunBenchmark[];
}

export interface RunList { generated_at: string; items: RunSummary[] }

export interface Stats {
  count: number;
  mean: number | null;
  min: number | null;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  max: number | null;
}

/** Nearest-rank percentile of an ascending list: the smallest value with at least p of the data at or below it. */
export function percentile(sorted: readonly number[], p: number): number | null {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
}

export function stats(values: readonly number[]): Stats {
  const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return { count: 0, mean: null, min: null, p50: null, p95: null, p99: null, max: null };
  return {
    count: sorted.length,
    mean: sorted.reduce((sum, value) => sum + value, 0) / sorted.length,
    min: sorted[0],
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
    max: sorted[sorted.length - 1],
  };
}

export function benchmarkOf(algorithm: string, operation: string, millis: readonly number[], params: Record<string, unknown> = {}): RunBenchmark {
  const summary = stats(millis);
  return {
    algorithm,
    operation,
    params,
    iterations: summary.count,
    p50_ms: summary.p50,
    p95_ms: summary.p95,
    p99_ms: summary.p99,
    mean_ms: summary.mean,
    ops_per_sec: summary.mean ? 1000 / summary.mean : null,
    cycles: null,
    instructions: null,
  };
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const raw = typeof value === "object" ? JSON.stringify(value) : String(value);
  // A text a spreadsheet would run as a formula gets an apostrophe in front.
  const text = typeof value === "string" && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Rows as CSV. The columns are every key that appears, in order of first appearance. */
export function toCsv(rows: readonly Record<string, unknown>[]): string {
  const columns: string[] = [];
  for (const row of rows) for (const name of Object.keys(row)) if (!columns.includes(name)) columns.push(name);
  return [columns, ...rows.map(row => columns.map(name => row[name]))].map(line => line.map(cell).join(",")).join("\r\n") + "\r\n";
}

export const fileStem = (run: { experiment: string; started_at: string; id?: string }) =>
  `${run.experiment}-${run.started_at.replace(/[-:]/g, "").slice(0, 15)}${run.id ? `-${run.id.slice(0, 8)}` : ""}`;
