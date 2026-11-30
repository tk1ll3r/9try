import { createServer } from "node:http";
import { decide } from "../../../worker/crypto/policy.js";
import { bootstrapCi, endpoints, newRun, reachable, round, seeded, shuffled } from "./lib.mjs";

// E3 — where the policy decision point sits: a function inside the enforcement point (the CryptoTrust
// Worker's policy.js) against a separate PDP service reached over HTTP (the lab's OPA).
// Also: whether both give the decisions the policy intends, and what the enforcement point does
// when the PDP cannot be reached.

const PER_CELL = 50;

/** The lab policy's intended answers (labs/topic09/opa/topic09.rego with opa/data.json). */
const CASES = [
  { name: "reader reads own object", subject: { username: "alice", roles: ["reader"], zone: "zone-a" }, action: "read", resource: { service: "service-a", ref: "service-a:17", owner: "alice" }, allow: true },
  { name: "reader reads another's object", subject: { username: "mallory", roles: ["reader"], zone: "zone-a" }, action: "read", resource: { service: "service-a", ref: "service-a:17", owner: "alice" }, allow: false },
  { name: "reader reads a related object", subject: { username: "alice", roles: ["reader"], zone: "zone-a" }, action: "read", resource: { service: "service-b", ref: "service-b:28", owner: "bob" }, allow: true },
  { name: "reader writes own object", subject: { username: "alice", roles: ["reader"], zone: "zone-a" }, action: "write", resource: { service: "service-a", ref: "service-a:17", owner: "alice" }, allow: false },
  { name: "operator writes in own zone", subject: { username: "bob", roles: ["operator"], zone: "zone-b" }, action: "write", resource: { service: "service-b", ref: "service-b:27", owner: "bob" }, allow: true },
  { name: "operator writes in another zone", subject: { username: "bob", roles: ["operator"], zone: "zone-b" }, action: "write", resource: { service: "service-a", ref: "service-a:17", owner: "alice" }, allow: false },
  { name: "unknown action", subject: { username: "alice", roles: ["reader"], zone: "zone-a" }, action: "delete", resource: { service: "service-a", ref: "service-a:17", owner: "alice" }, allow: false },
  { name: "platform admin", subject: { username: "root", roles: ["platform-admin"], zone: "zone-a" }, action: "write", resource: { service: "service-b", ref: "service-b:27", owner: "bob" }, allow: true },
];

/** The same rules as an in-process function, for the latency comparison. */
const RELATIONSHIPS = { alice: ["service-a:17", "service-a:19", "service-b:28"], bob: ["service-a:18", "service-b:27"] };
const ZONES = { "service-a": "zone-a", "service-b": "zone-b" };
function local(input) {
  const { subject, action, resource } = input;
  if (subject.roles.includes("platform-admin")) return true;
  if (subject.roles.includes("reader") && action === "read" && (resource.owner === subject.username || (RELATIONSHIPS[subject.username] ?? []).includes(resource.ref))) return true;
  return subject.roles.includes("operator") && ["read", "write"].includes(action) && ZONES[resource.service] === subject.zone;
}

async function opa(input, { base = endpoints.opa, timeoutMs = 250 } = {}) {
  const response = await fetch(`${base}/v1/data/topic09/authz/allow`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ input }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`OPA ${response.status}`);
  const body = await response.json();
  return body.result === true;
}

/** The enforcement point's rule: no answer in time is a refusal. */
async function enforce(input, pdp) {
  try {
    return { allow: await pdp(input), failed: false };
  } catch {
    return { allow: false, failed: true };
  }
}

export default {
  id: "E3",
  title: "Policy decision point placement: in-process against a PDP service",
  requirements: ["T9-SR-06", "T9-SR-11"],
  needs: ["opa"],
  async run({ reps, seed }) {
    const run = newRun("E3", {
      title: "Policy decision point placement: in-process against a PDP service",
      goal: "Compare the decision latency of a policy evaluated inside the enforcement point with OPA reached over loopback HTTP, check both decide as intended, and show the enforcement point fails closed when the PDP is unreachable.",
      limits: "OPA runs in Docker on the same machine and is reached through the lab's loopback port bridge, which adds one local hop; a PDP in another zone or region would add network latency on top. The in-process rules reproduce the lab's Rego by hand; the Worker's own policy.js is timed as well.",
      settings: { decisions_per_cell: PER_CELL, repetitions: reps, seed, opa: endpoints.opa },
    });
    if (!await reachable(`${endpoints.opa}/health`)) throw new Error(`OPA does not answer at ${endpoints.opa}; start the lab and the port bridge first.`);

    // 1. Both decide as the policy intends.
    let agree = 0;
    for (const testCase of CASES) {
      const input = { subject: testCase.subject, action: testCase.action, resource: testCase.resource };
      const fromOpa = await opa(input);
      const fromLocal = local(input);
      if (fromOpa === testCase.allow && fromLocal === testCase.allow) agree += 1;
      run.sample({ kind: "decision", case: testCase.name, intended: testCase.allow ? "allow" : "deny", opa: fromOpa ? "allow" : "deny", in_process: fromLocal ? "allow" : "deny" });
    }
    run.check("e3.decisions_match_policy", "T9-SR-06", agree === CASES.length, "OPA and the in-process rules give the intended answer for every case", `${agree}/${CASES.length}`);

    // 2. Latency, interleaved.
    const workerInput = { plane: "sandbox", action: "sandbox.read", scope: "crypto", subject: "alice", roles: ["reader"], attributes: { zone: "a" }, resource: { owner: "alice", zone: "a", shared_with: [] } };
    const pdps = {
      "in-process (lab rules)": async input => local(input),
      "in-process (Worker policy.js)": async () => decide(workerInput, "rebac").allow,
      "OPA over loopback HTTP": input => opa(input),
    };
    const random = seeded(seed);
    const times = Object.fromEntries(Object.keys(pdps).map(name => [name, []]));
    for (const name of Object.keys(pdps)) for (let index = 0; index < 20; index += 1) await pdps[name](CASES[0]);
    for (let rep = 0; rep < reps; rep += 1) {
      for (const name of shuffled(Object.keys(pdps), random)) {
        for (let index = 0; index < PER_CELL; index += 1) {
          const testCase = CASES[index % CASES.length];
          const input = { subject: testCase.subject, action: testCase.action, resource: testCase.resource };
          const started = process.hrtime.bigint();
          await pdps[name](input);
          times[name].push(Number(process.hrtime.bigint() - started) / 1e6);
        }
      }
    }
    const summary = { latency_ms: {} };
    for (const name of Object.keys(pdps)) {
      const result = run.bench(name, "one authorization decision", times[name]);
      const ci = bootstrapCi(times[name], { seed });
      summary.latency_ms[name] = { p50: round(result.p50, 5), p95: round(result.p95, 5), p99: round(result.p99, 5), median_ci95: ci && [round(ci.low, 5), round(ci.high, 5)] };
      run.sample({ kind: "latency", pdp: name, decisions: times[name].length, p50_ms: round(result.p50, 5), p95_ms: round(result.p95, 5), p99_ms: round(result.p99, 5) });
    }
    console.table(summary.latency_ms);

    // 3. The PDP unreachable: the enforcement point must refuse, never allow.
    const down = { subject: CASES[0].subject, action: CASES[0].action, resource: CASES[0].resource };
    const unreachable = await enforce(down, input => opa(input, { base: "http://127.0.0.1:9" }));
    // A PDP that answers allow, but only after 500 ms, against the enforcement point's 100 ms budget.
    const late = createServer((_request, response) => setTimeout(() => { response.writeHead(200, { "content-type": "application/json" }); response.end('{"result":true}'); }, 500));
    await new Promise(done => late.listen(0, "127.0.0.1", done));
    const slow = await enforce(down, input => opa(input, { base: `http://127.0.0.1:${late.address().port}`, timeoutMs: 100 }));
    late.close();
    late.closeAllConnections();
    run.sample({ kind: "failure", pdp: "OPA unreachable", allow: unreachable.allow, failed: unreachable.failed });
    run.sample({ kind: "failure", pdp: "PDP answering allow after 500 ms, budget 100 ms", allow: slow.allow, failed: slow.failed });
    run.check("e3.fail_closed_unreachable", "T9-SR-11", unreachable.failed && !unreachable.allow, "an unreachable PDP gives a refusal", unreachable.allow ? "allowed" : "refused");
    run.check("e3.fail_closed_timeout", "T9-SR-11", !slow.allow, "a PDP that answers too late gives a refusal", slow.allow ? "allowed" : `refused${slow.failed ? " (timed out)" : ""}`);
    return run.finish(summary);
  },
};
