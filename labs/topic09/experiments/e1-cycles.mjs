import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { bootstrapCi, newRun, perfAvailable, round, seeded, shuffled } from "./lib.mjs";
import { suites } from "./primitives.mjs";

// E1 — token verification and signing cost of HS256, ES256, EdDSA and RS256 in Node's OpenSSL.
// Time per operation from a monotonic clock, in interleaved repetitions; CPU cycles and
// instructions from hardware counters when the kernel lets this account read them.

const BATCH = 200;

function perfCount(alg, operation, count) {
  const child = fileURLToPath(new URL("./primitives.mjs", import.meta.url));
  const once = n => {
    const result = execFileSync("sh", ["-c", `perf stat -x, -e cycles:u,instructions:u "${process.execPath}" "${child}" ${alg} ${operation} ${n} 2>&1 >/dev/null`], { encoding: "utf8" });
    const values = {};
    for (const line of result.split("\n")) {
      const cells = line.split(",");
      if (/^(cycles|instructions)/.test(cells[2] ?? "") && Number.isFinite(Number(cells[0]))) values[cells[2].split(":")[0]] = Number(cells[0]);
    }
    return values;
  };
  // The difference between a run with the operations and one without removes Node's start-up.
  const base = once(0);
  const full = once(count);
  if (!base.cycles || !full.cycles) return null;
  return { cycles: (full.cycles - base.cycles) / count, instructions: (full.instructions - base.instructions) / count };
}

export default {
  id: "E1-cycles",
  title: "Signature suites: time, cycles and instructions per operation",
  requirements: ["T9-SR-02"],
  async run({ reps, seed }) {
    const run = newRun("E1-cycles", {
      title: "Signature suites: time, cycles and instructions per operation",
      goal: "Compare HS256, ES256, EdDSA and RS256 verification and signing cost, measured in CPU work rather than only wall time.",
      limits: "Node 22 with its bundled OpenSSL on one machine. HS256 needs every verifier to hold the signing secret, so its speed is bought with a wider exposure of the key. No post-quantum suite: Node 22 does not expose ML-DSA through its crypto API, although its bundled OpenSSL 3.5 implements it.",
      settings: { batch: BATCH, repetitions: reps, seed, order: "algorithms and operations shuffled in every repetition" },
    });
    const all = suites();
    const random = seeded(seed);
    const pairs = Object.keys(all).flatMap(alg => ["verify", "sign"].map(operation => ({ alg, operation })));
    const times = Object.fromEntries(pairs.map(({ alg, operation }) => [`${alg}.${operation}`, []]));
    for (const { alg, operation } of pairs) for (let index = 0; index < BATCH; index += 1) all[alg][operation]();
    for (let rep = 0; rep < reps; rep += 1) {
      for (const { alg, operation } of shuffled(pairs, random)) {
        const call = all[alg][operation];
        const started = process.hrtime.bigint();
        for (let index = 0; index < BATCH; index += 1) call();
        const ms = Number(process.hrtime.bigint() - started) / 1e6 / BATCH;
        times[`${alg}.${operation}`].push(ms);
        run.sample({ repetition: rep, algorithm: alg, operation, us_per_operation: round(ms * 1000, 3) });
      }
    }

    const perf = perfAvailable();
    const summary = {};
    for (const { alg, operation } of pairs) {
      const counted = perf.available ? perfCount(alg, operation, 2000) : null;
      const values = times[`${alg}.${operation}`];
      const result = run.bench(alg, operation, values, { key: all[alg].key, signature_bytes: all[alg].signature_bytes, operations_per_sample: BATCH }, counted ? { cycles: round(counted.cycles, 1), instructions: round(counted.instructions, 1) } : {});
      const ci = bootstrapCi(values, { seed });
      summary[`${alg}.${operation}`] = { median_us: round(result.p50 * 1000, 3), ci95_us: ci && [round(ci.low * 1000, 3), round(ci.high * 1000, 3)], cycles: counted ? round(counted.cycles, 0) : null, instructions: counted ? round(counted.instructions, 0) : null };
    }
    console.table(summary);

    const median = name => summary[name].median_us;
    run.check("e1.asymmetric_verify_costs_more_than_mac", "T9-SR-02", median("ES256.verify") > median("HS256.verify") && median("EdDSA.verify") > median("HS256.verify"), "asymmetric verification costs more than an HMAC check", `HS256 ${median("HS256.verify")} µs, ES256 ${median("ES256.verify")} µs, EdDSA ${median("EdDSA.verify")} µs, RS256 ${median("RS256.verify")} µs`);
    run.check("e1.rsa_signing_is_the_slowest", "T9-SR-02", median("RS256.sign") > Math.max(median("ES256.sign"), median("EdDSA.sign")), "RSA signing is the most expensive operation", `RS256 sign ${median("RS256.sign")} µs`);
    run.check("e1.hardware_counters", null, perf.available ? true : null, "cycles and instructions per operation", perf.available ? "read from perf" : `not readable (kernel.perf_event_paranoid = ${perf.perf_event_paranoid}; needs 2 or lower)`);
    return run.finish({ per_operation: summary, perf });
  },
};
