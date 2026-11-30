import { record } from "../experiments/lib.mjs";

// Runs lab experiments of the Topic 09 brief and records each run where the CryptoTrust console
// reads it (Experiments → Saved runs) and under labs/topic09/.lab-data/results.
//
//   npm run lab:topic09:experiment -- E4
//   npm run lab:topic09:experiment -- E2-cert E7 --reps=30
//   npm run lab:topic09:experiment -- all
//   npm run lab:topic09:experiment -- list
//
// Options: --reps=N (repetitions, default 30), --seed=N (order and resampling, default 20261114),
// --no-store (keep files only).
//
// To add an experiment: write labs/topic09/experiments/<id>.mjs with a default export
// { id, title, requirements, needs?, run({ reps, seed }) } and add it to `catalogue` below.

const catalogue = {
  "E1-cycles": () => import("../experiments/e1-cycles.mjs"),
  "E2-cert": () => import("../experiments/e2-cert.mjs"),
  E3: () => import("../experiments/e3-pdp.mjs"),
  E4: () => import("../experiments/e4-message-signatures.mjs"),
  E5: () => import("../experiments/e5-workload.mjs"),
  E6: () => import("../experiments/e6-kms.mjs"),
  E7: () => import("../experiments/e7-siem-integrity.mjs"),
  E11: () => import("../experiments/e11-failure.mjs"),
  E12: () => import("../experiments/e12-hunts.mjs"),
  PKCE: () => import("../experiments/pkce.mjs"),
};

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const value = args.find(item => item.startsWith(`--${name}=`))?.split("=")[1];
  return value === undefined ? fallback : Number(value);
};
const reps = option("reps", 30);
const seed = option("seed", 20261114);
if (!Number.isInteger(reps) || reps < 2 || reps > 1000) throw new Error("--reps must be a whole number from 2 to 1000.");
const store = !args.includes("--no-store");
const asked = args.filter(item => !item.startsWith("--"));

if (!asked.length || asked[0] === "list") {
  console.log(`Experiments: ${Object.keys(catalogue).join(", ")}, or all.`);
  process.exit(asked.length ? 0 : 1);
}
const ids = asked[0] === "all" ? Object.keys(catalogue) : asked.map(id => Object.keys(catalogue).find(known => known.toLowerCase() === id.toLowerCase()) ?? id);
const unknown = ids.filter(id => !catalogue[id]);
if (unknown.length) throw new Error(`Unknown experiment: ${unknown.join(", ")}. Known: ${Object.keys(catalogue).join(", ")}.`);

let failed = 0;
for (const id of ids) {
  const { default: experiment } = await catalogue[id]();
  console.log(`\n${experiment.id} · ${experiment.title}${experiment.repeats === false ? "" : ` (${reps} repetitions, seed ${seed})`}`);
  try {
    const run = await experiment.run({ reps, seed });
    const { files, runId } = await record(run, { store });
    const checks = run.checks.filter(check => check.status !== "skip");
    const passed = checks.filter(check => check.status === "pass").length;
    if (passed < checks.length) failed += 1;
    console.log(`  → ${passed}/${checks.length} checks passed · ${run.samples.length} samples · ${files[0]}${runId ? ` · stored as run ${String(runId).slice(0, 8)}` : ""}`);
  } catch (error) {
    failed += 1;
    console.log(`  ✗ ${experiment.id} did not complete: ${error.message}`);
  }
}
process.exitCode = failed ? 1 : 0;
