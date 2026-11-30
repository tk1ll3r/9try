import { bootstrapCi, docker, endpoints, labToken, newRun, round, sleep } from "./lib.mjs";

// E11 — failure injection on the lab's request path: Envoy → authorization bridge (JWT + JWKS) → OPA
// → workload over mTLS, with Vector as the telemetry sink. Each dependency is stopped in turn; the
// question is whether a request that needs it is refused (fail closed) or served (fail open), and how
// long the path takes to serve again once the dependency is back.

const PROJECT = "topic09-cryptotrust";
const PATH_ALICE = "/service-a/items/17";

async function through(token, path = PATH_ALICE) {
  const started = process.hrtime.bigint();
  try {
    const response = await fetch(`${endpoints.gateway}${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(8000) });
    await response.text();
    return { status: response.status, ms: Number(process.hrtime.bigint() - started) / 1e6 };
  } catch (error) {
    return { status: 0, error: error.name, ms: Number(process.hrtime.bigint() - started) / 1e6 };
  }
}

const container = service => `${PROJECT}-${service}-1`;
const stop = service => docker(["stop", "-t", "2", container(service)]);
const start = service => docker(["start", container(service)]);

/** Polls until the request is served again; returns the seconds it took. */
async function recovery(token, limitSeconds = 90) {
  const started = Date.now();
  while (Date.now() - started < limitSeconds * 1000) {
    if ((await through(token)).status === 200) return (Date.now() - started) / 1000;
    await sleep(500);
  }
  return null;
}

const forge = (token, change) => {
  const [header, payload, signature] = token.split(".");
  const decoded = JSON.parse(Buffer.from(header, "base64url").toString());
  return [Buffer.from(JSON.stringify(change(decoded))).toString("base64url"), payload, signature].join(".");
};

export default {
  id: "E11",
  title: "Failure injection on the lab request path",
  requirements: ["T9-SR-11", "T9-SR-02"],
  needs: ["envoy", "authz", "opa", "keycloak", "service-a", "vector"],
  async run({ reps, seed }) {
    const run = newRun("E11", {
      title: "Failure injection on the lab request path",
      goal: "Stop each dependency of the request path in turn and record whether the gateway refuses or serves, and how long it takes to serve again.",
      limits: "Containers are stopped with `docker stop`, a clean shutdown; a hung or partitioned dependency (packets dropped) is not exercised. One request per state; latency is measured on the healthy path only. The authorization bridge caches the identity provider's keys, so a token issued before the outage keeps working while the provider is down: that is a recorded trade-off, not a failure of the check.",
      settings: { repetitions_for_baseline: reps, seed, gateway: endpoints.gateway, envoy_ext_authz: "failure_mode_allow: false, timeout 1 s" },
    });
    const alice = await labToken("alice");
    const mallory = await labToken("mallory");

    const baseline = [];
    for (let index = 0; index < reps * 5; index += 1) {
      const answer = await through(alice);
      if (answer.status !== 200) throw new Error(`the healthy path refused Alice (${answer.status}); is the lab running?`);
      baseline.push(answer.ms);
    }
    const base = run.bench("healthy path", "Envoy + JWT + OPA + mTLS workload", baseline);
    const ci = bootstrapCi(baseline, { seed });

    const outcomes = [];
    const record = (state, expected, answer, note = null) => {
      const failClosed = answer.status !== 200;
      const ok = expected === "refuse" ? failClosed : !failClosed;
      outcomes.push({ state, expected, status: answer.status, ok });
      run.sample({ kind: "state", state, expected, status: answer.status || `no answer (${answer.error})`, as_expected: ok, note });
      console.log(`    ${ok ? "ok " : "BAD"} ${state}: ${answer.status || answer.error}${note ? ` · ${note}` : ""}`);
      return ok;
    };

    // Requests that must be refused with every dependency up.
    record("healthy: Mallory reads Alice's object", "refuse", await through(mallory));
    record("healthy: no token", "refuse", await through(null));
    record("healthy: token header says alg none", "refuse", await through(forge(alice, header => ({ ...header, alg: "none" }))));
    record("healthy: token names an unknown kid", "refuse", await through(forge(alice, header => ({ ...header, kid: "attacker-key" }))));
    record("healthy: signature changed", "refuse", await through(`${alice.slice(0, -8)}AAAAAAAA`));

    const injections = [
      { service: "opa", state: "policy decision point stopped", expected: "refuse" },
      { service: "authz", state: "authorization bridge stopped", expected: "refuse" },
      { service: "service-a", state: "workload stopped", expected: "refuse" },
      { service: "keycloak", state: "identity provider stopped (token issued before)", expected: "serve", note: "keys cached by the bridge" },
      { service: "vector", state: "telemetry sink stopped", expected: "serve", note: "events are dropped and reported, the request is not held" },
    ];
    const recoveries = {};
    for (const injection of injections) {
      stop(injection.service);
      await sleep(1500);
      record(injection.state, injection.expected, await through(alice), injection.note);
      if (injection.service === "keycloak") {
        let issued = "issued";
        try { await labToken("alice"); } catch { issued = "refused"; }
        record("identity provider stopped: a new sign-in", "refuse", { status: issued === "issued" ? 200 : 503 }, `token request ${issued}`);
      }
      start(injection.service);
      recoveries[injection.service] = await recovery(alice);
      run.sample({ kind: "recovery", service: injection.service, seconds_to_serve_again: recoveries[injection.service] === null ? null : round(recoveries[injection.service], 1) });
      console.log(`        back after ${recoveries[injection.service] ?? "—"} s`);
      if (recoveries[injection.service] === null) throw new Error(`the path did not recover after ${injection.service} restarted`);
    }

    const closed = outcomes.filter(item => item.expected === "refuse");
    run.check("e11.fail_closed", "T9-SR-11", closed.every(item => item.ok), "every state where the request cannot be checked or served ends in a refusal", `${closed.filter(item => item.ok).length}/${closed.length} refused`);
    run.check("e11.token_validation_negatives", "T9-SR-02", outcomes.filter(item => item.state.startsWith("healthy:")).every(item => item.ok), "forged and missing tokens are refused at the gateway", `${outcomes.filter(item => item.state.startsWith("healthy:") && item.ok).length}/5`);
    run.check("e11.availability_tradeoffs", null, outcomes.filter(item => item.expected === "serve").every(item => item.ok), "a cached key and a lost telemetry sink do not stop service (recorded trade-offs)", outcomes.filter(item => item.expected === "serve").map(item => `${item.state}: ${item.status}`).join("; "));
    run.check("e11.recovers", "T9-SR-11", Object.values(recoveries).every(value => value !== null), "the path serves again after each dependency returns", Object.entries(recoveries).map(([service, seconds]) => `${service} ${round(seconds, 1)} s`).join(", "));
    return run.finish({ healthy_path_ms: { p50: round(base.p50), p95: round(base.p95), p99: round(base.p99), median_ci95: ci && [round(ci.low), round(ci.high)] }, outcomes, recovery_seconds: recoveries });
  },
};
