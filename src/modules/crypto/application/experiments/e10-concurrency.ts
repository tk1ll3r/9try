import { runLoad } from "../load";
import { defaultTarget } from "../../domain/Exchange";
import { benchmarkOf, type RunBenchmark, type Sample } from "../../domain/Run";
import { draft, round, sleep, type Experiment } from "./types";

// E10 — the same valid request at rising concurrency.

const LEVELS = [1, 5, 25];
const REQUESTS = 30;

export const e10: Experiment = {
  id: "E10",
  title: "Concurrency: latency as connections rise",
  goal: "Send the same valid, proof-carrying request at 1, 5 and 25 connections at once and compare the round-trip time.",
  where: "console",
  requirements: ["T9-SR-11"],
  collect: true,
  limits: `A pilot of ${REQUESTS} requests per level from one browser, kept under the sandbox budget; with so few samples p99 is only the slowest request. The 10 000-request runs for p99 belong to the lab.`,
  async run(api, say) {
    const started = new Date();
    const samples: Sample[] = [];
    const benchmarks: RunBenchmark[] = [];
    const levels: Record<string, unknown>[] = [];
    for (const [index, concurrency] of LEVELS.entries()) {
      // The sandbox budget is counted per ten seconds; each level starts in a fresh window.
      if (index) { say("waiting for the sandbox budget to refill"); await sleep(10_500); }
      say(`${concurrency} at once`);
      const { run, progress } = await runLoad(api, { scenario: "valid", total: REQUESTS, concurrency, ratePerSecond: 0 }, defaultTarget, () => undefined, new AbortController().signal);
      const accepted = run.samples.filter(sample => sample.outcome === "accepted").map(sample => Number(sample.round_trip_ms));
      for (const sample of run.samples) samples.push({ concurrency, ...sample });
      benchmarks.push(benchmarkOf(`${concurrency} connections`, "valid request round trip", accepted, { concurrency }));
      levels.push({ concurrency, sent: progress.sent, accepted: accepted.length, elapsed_ms: Math.round(progress.elapsedMs), requests_per_second: round((progress.sent * 1000) / progress.elapsedMs, 1) });
    }
    const allAccepted = levels.every(level => level.accepted === level.sent);
    return draft(e10, started, {
      metadata: { levels, requests_per_level: REQUESTS },
      samples,
      benchmarks,
      checks: [{ test_id: "scale.valid_requests_served", requirement_id: "T9-SR-11", status: allAccepted ? "pass" : "fail", expected: "every valid request within the budget is served at each level", observed: levels.map(level => `${level.concurrency}: ${level.accepted}/${level.sent}`).join(", ") }],
    });
  },
};
