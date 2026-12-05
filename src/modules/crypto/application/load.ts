import { sandboxPath, type Exchange, type RawRequest, type RequestPort, type SandboxTarget } from "../domain/Exchange";
import { stats, type RunDraft, type Stats } from "../domain/Run";

// A bounded load test against the gateway's own sandbox, from this browser.
//
// It can only aim at the sandbox of the origin the console was loaded from: there is no address to
// type. The bounds below are the most one run may send, and the gateway's guard applies its own
// limits on top, which is what the test is there to show.

export const LOAD_BOUNDS = { total: 2000, concurrency: 50, ratePerSecond: 500, seconds: 60 } as const;

export const scenarios = {
  valid: {
    label: "Valid requests",
    does: "Correct token, a fresh proof each time. Shows the per-principal budget (quota step).",
    scenario: "S11",
  },
  bad_signature: {
    label: "Invalid signatures",
    does: "Tokens with a broken signature. Each costs one verification until the guard blocks the caller (guard step).",
    scenario: "S11 · H10",
  },
  replay: {
    label: "Replayed proof",
    does: "One captured request sent again and again. Only the first is accepted (proof step), then the caller is blocked.",
    scenario: "S3 · S4",
  },
} as const;

export type ScenarioId = keyof typeof scenarios;

export interface LoadPlan {
  scenario: ScenarioId;
  total: number;
  concurrency: number;
  /** Requests started per second at most; 0 sends as fast as the connections allow. */
  ratePerSecond: number;
}

export const defaultPlan: LoadPlan = { scenario: "bad_signature", total: 300, concurrency: 10, ratePerSecond: 50 };

export function clampPlan(plan: LoadPlan): LoadPlan {
  const within = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(Number.isFinite(value) ? value : min)));
  return {
    scenario: plan.scenario in scenarios ? plan.scenario : "valid",
    total: within(plan.total, 1, LOAD_BOUNDS.total),
    concurrency: within(plan.concurrency, 1, LOAD_BOUNDS.concurrency),
    ratePerSecond: within(plan.ratePerSecond, 0, LOAD_BOUNDS.ratePerSecond),
  };
}

export type Outcome = "accepted" | "rate_limited" | "blocked" | "refused" | "error";

export const OUTCOMES: Record<Outcome, { label: string; color: string }> = {
  accepted: { label: "Accepted (200)", color: "var(--q-series)" },
  refused: { label: "Refused credential (401)", color: "var(--q-ink)" },
  rate_limited: { label: "Over budget (429)", color: "var(--q-muted)" },
  blocked: { label: "Blocked (429)", color: "var(--q-sig)" },
  error: { label: "Other", color: "var(--q-sig-ink)" },
};

export function outcomeOfLoad(exchange: Pick<Exchange, "status" | "code">): Outcome {
  if (exchange.status === 200) return "accepted";
  if (exchange.status === 429) return exchange.code === "blocked" ? "blocked" : "rate_limited";
  if (exchange.status === 401 || exchange.status === 403) return "refused";
  return "error";
}

export interface LoadSample {
  n: number;
  /** Milliseconds from the start of the run to the moment the request was sent. */
  at_ms: number;
  status: number;
  code: string | null;
  outcome: Outcome;
  refused_at: string | null;
  round_trip_ms: number;
}

export interface LoadTick { second: number; counts: Record<Outcome, number> }

export interface LoadProgress {
  plan: LoadPlan;
  sent: number;
  elapsedMs: number;
  totals: Record<Outcome, number>;
  ticks: LoadTick[];
  latency: Stats;
  /** When the guard first answered 429, for either reason. */
  firstRefusalMs: number | null;
  firstBlockMs: number | null;
  retryAfter: number | null;
  done: boolean;
  stopped: boolean;
}

const emptyCounts = (): Record<Outcome, number> => ({ accepted: 0, refused: 0, rate_limited: 0, blocked: 0, error: 0 });

function summarize(plan: LoadPlan, samples: readonly LoadSample[], elapsedMs: number, retryAfter: number | null, done: boolean, stopped: boolean): LoadProgress {
  const totals = emptyCounts();
  const ticks: LoadTick[] = [];
  for (const sample of samples) {
    totals[sample.outcome] += 1;
    const second = Math.floor(sample.at_ms / 1000);
    while (ticks.length <= second) ticks.push({ second: ticks.length, counts: emptyCounts() });
    ticks[second].counts[sample.outcome] += 1;
  }
  const first = (test: (sample: LoadSample) => boolean) => samples.filter(test).reduce<number | null>((min, sample) => (min === null || sample.at_ms < min ? sample.at_ms : min), null);
  return {
    plan,
    sent: samples.length,
    elapsedMs,
    totals,
    ticks,
    latency: stats(samples.map(sample => sample.round_trip_ms)),
    firstRefusalMs: first(sample => sample.status === 429),
    firstBlockMs: first(sample => sample.outcome === "blocked"),
    retryAfter,
    done,
    stopped,
  };
}

export async function runLoad(port: RequestPort, requested: LoadPlan, target: SandboxTarget, onProgress: (progress: LoadProgress) => void, signal: AbortSignal): Promise<{ progress: LoadProgress; run: RunDraft }> {
  const plan = clampPlan(requested);
  const path = sandboxPath({ ...target, profile: "p1" });
  const { token } = await port.sandboxCredentials(LOAD_BOUNDS.seconds + 30);
  const broken = `${token.slice(0, -6)}AAAAAA`;
  const captured: RawRequest = { method: "GET", path, authorization: `DPoP ${token}`, proof: await port.dpop.proof("GET", path, token) };

  const build = async (): Promise<RawRequest> => {
    if (plan.scenario === "replay") return captured;
    if (plan.scenario === "bad_signature") return { method: "GET", path, authorization: `DPoP ${broken}` };
    return { method: "GET", path, authorization: `DPoP ${token}`, proof: await port.dpop.proof("GET", path, token) };
  };

  const samples: LoadSample[] = [];
  const startedAt = new Date();
  const started = performance.now();
  const deadline = started + LOAD_BOUNDS.seconds * 1000;
  let next = 0;
  let retryAfter: number | null = null;
  let lastReport = 0;
  const report = (done = false) => {
    lastReport = performance.now();
    onProgress(summarize(plan, samples, lastReport - started, retryAfter, done, signal.aborted));
  };

  const worker = async () => {
    for (;;) {
      const n = next;
      next += 1;
      if (n >= plan.total || signal.aborted) return;
      // Request n may not start before its slot, which is what holds the run to the chosen rate.
      const slot = plan.ratePerSecond ? started + (n * 1000) / plan.ratePerSecond : started;
      const wait = slot - performance.now();
      if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
      if (signal.aborted || performance.now() > deadline) return;
      const at = performance.now() - started;
      try {
        const exchange = await port.exchange(await build(), signal);
        if (exchange.retryAfter !== null) retryAfter = exchange.retryAfter;
        samples.push({
          n,
          at_ms: Math.round(at),
          status: exchange.status,
          code: exchange.code,
          outcome: outcomeOfLoad(exchange),
          refused_at: exchange.trace.find(step => step.result === "fail")?.step ?? null,
          round_trip_ms: Math.round(exchange.ms * 100) / 100,
        });
      } catch {
        if (signal.aborted) return;
        samples.push({ n, at_ms: Math.round(at), status: 0, code: "network_error", outcome: "error", refused_at: null, round_trip_ms: Math.round((performance.now() - started - at) * 100) / 100 });
      }
      if (performance.now() - lastReport > 200) report();
    }
  };

  await Promise.all(Array.from({ length: plan.concurrency }, worker));
  samples.sort((a, b) => a.n - b.n);
  report(true);
  const progress = summarize(plan, samples, performance.now() - started, retryAfter, true, signal.aborted);
  return { progress, run: loadRun(progress, samples, startedAt) };
}

export function loadRun(progress: LoadProgress, samples: readonly LoadSample[], startedAt: Date): RunDraft {
  const { plan, totals } = progress;
  const stopped = totals.rate_limited + totals.blocked;
  const mustStop = plan.total > 150;
  const latencyOf = (outcomes: Outcome[]) => stats(samples.filter(sample => outcomes.includes(sample.outcome)).map(sample => sample.round_trip_ms));
  const checks: RunDraft["checks"] = [{
    test_id: `load.${plan.scenario}.guard_engages`,
    requirement_id: "T9-SR-11",
    status: !mustStop ? "skip" : stopped > 0 ? "pass" : "fail",
    expected: "the guard answers 429 before the run ends",
    observed: `${stopped} of ${progress.sent} answered 429; first after ${progress.firstRefusalMs ?? "—"} ms`,
  }];
  if (plan.scenario !== "valid") {
    checks.push({
      test_id: `load.${plan.scenario}.none_accepted`,
      requirement_id: plan.scenario === "replay" ? "T9-SR-04" : "T9-SR-02",
      status: totals.accepted <= (plan.scenario === "replay" ? 1 : 0) ? "pass" : "fail",
      expected: plan.scenario === "replay" ? "at most the first request is accepted" : "no request is accepted",
      observed: `${totals.accepted} accepted`,
    });
  }
  return {
    experiment: "load",
    title: `Load: ${scenarios[plan.scenario].label.toLowerCase()}, ${plan.total} requests`,
    environment: window.location.hostname,
    started_at: startedAt.toISOString(),
    finished_at: new Date().toISOString(),
    notes: progress.stopped ? "Stopped by the operator before the planned total." : undefined,
    metadata: {
      plan,
      bounds: LOAD_BOUNDS,
      origin: window.location.origin,
      sent: progress.sent,
      elapsed_ms: Math.round(progress.elapsedMs),
      achieved_rate_per_second: progress.elapsedMs ? Math.round((progress.sent * 1000) / progress.elapsedMs * 10) / 10 : null,
      totals,
      first_429_ms: progress.firstRefusalMs,
      first_block_ms: progress.firstBlockMs,
      retry_after_seconds: progress.retryAfter,
      latency_all: progress.latency,
      latency_accepted: latencyOf(["accepted"]),
      latency_refused_by_guard: latencyOf(["rate_limited", "blocked"]),
      latency_refused_credential: latencyOf(["refused"]),
      user_agent: navigator.userAgent,
    },
    samples: samples.map(sample => ({ ...sample })),
    checks,
    benchmarks: [],
  };
}
