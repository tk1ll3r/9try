import type { CryptoConsoleApi } from "../../domain/CryptoGateway";
import type { RunCheck, RunBenchmark, RunDraft, Sample } from "../../domain/Run";

// An experiment of the Topic 09 brief (its section 14) as the console knows it.
//
// To add one: write a file that exports an `Experiment`, and list it in index.ts. An experiment that
// runs in the browser supplies `run`; one that needs the local lab supplies `command`, and its
// results appear here once the script has recorded them.

export interface Experiment {
  /** The id runs are recorded under: "E1" … "E12", or a short name. */
  id: string;
  title: string;
  /** What is compared or shown, in one sentence. */
  goal: string;
  where: "console" | "lab";
  requirements: string[];
  /** Lab only: the command that runs it, from the repository root. */
  command?: string;
  /** Console only: the section where it is run by hand instead of from the catalogue. */
  section?: { to: string; label: string };
  /** What the numbers do not show. Printed next to the result and in the bundle. */
  limits?: string;
  /** False for an experiment that changes state (a rotation) or floods; "collect everything" skips it. */
  collect?: boolean;
  run?(api: CryptoConsoleApi, say: (progress: string) => void): Promise<RunDraft>;
}

export const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Facts about where a browser-side run was measured. */
export function environment() {
  return {
    origin: window.location.origin,
    user_agent: navigator.userAgent,
    logical_cores: navigator.hardwareConcurrency ?? null,
    cross_origin_isolated: window.crossOriginIsolated,
  };
}

export function draft(experiment: Experiment, started: Date, parts: { metadata?: Record<string, unknown>; samples: Sample[]; checks?: RunCheck[]; benchmarks?: RunBenchmark[]; notes?: string }): RunDraft {
  return {
    experiment: experiment.id,
    title: `${experiment.id} · ${experiment.title}`,
    environment: window.location.hostname,
    started_at: started.toISOString(),
    finished_at: new Date().toISOString(),
    notes: parts.notes ?? experiment.limits,
    metadata: { goal: experiment.goal, environment: environment(), ...parts.metadata },
    samples: parts.samples,
    checks: parts.checks ?? [],
    benchmarks: parts.benchmarks ?? [],
  };
}

export const round = (value: number, digits = 3) => Math.round(value * 10 ** digits) / 10 ** digits;
