import { createHash, createHmac, generateKeyPairSync, randomBytes, sign, verify } from "node:crypto";
import { newRun, round, seeded } from "./lib.mjs";

// E7 — evidence integrity of security telemetry. Five ways a producer can protect a stream of events,
// against seven ways an attacker with write access to the stored log can change it.
//
//   plain      the event alone (what TLS-only intake leaves at rest)
//   sequence   a producer counter on every event
//   chain      H_i = SHA-256(H_{i-1} || event_i), the verifier knowing only the events
//   hmac       the same chain keyed with a secret the producer and the verifier share
//   signed     the chain plus an Ed25519 signature on the head every BATCH events (RFC 5848-style)
//
// The attacker never holds a key. The last case rewrites the whole log and recomputes everything it can.

const EVENTS = 2000;
const BATCH = 100;

function makeEvents(random) {
  const decisions = ["allow", "allow", "allow", "deny"];
  return Array.from({ length: EVENTS }, (_, index) => ({
    event_id: `evt-${index}`,
    event_time: new Date(Date.UTC(2026, 10, 14, 10, 0, 0) + index * 250).toISOString(),
    source: ["gateway", "pdp", "kms", "idp"][index % 4],
    principal_hash: createHash("sha256").update(`user-${Math.floor(random() * 40)}`).digest("hex").slice(0, 16),
    route_template: "/orders/{id}",
    decision: decisions[Math.floor(random() * decisions.length)],
    policy_version: "crypto-gateway-v2",
  }));
}

const canonical = event => JSON.stringify(event, Object.keys(event).sort());

function protect(mode, events, keys) {
  let previous = "0".repeat(64);
  const out = [];
  for (const [index, event] of events.entries()) {
    const record = { event: { ...event } };
    if (mode !== "plain") record.seq = index;
    if (mode === "chain" || mode === "signed") previous = createHash("sha256").update(previous + canonical(record.event) + record.seq).digest("hex");
    if (mode === "hmac") previous = createHmac("sha256", keys.secret).update(previous + canonical(record.event) + record.seq).digest("hex");
    if (["chain", "hmac", "signed"].includes(mode)) record.hash = previous;
    if (mode === "signed" && (index + 1) % BATCH === 0) record.batch_signature = sign(null, Buffer.from(`${index}:${previous}`), keys.signing.privateKey).toString("base64");
    out.push(record);
  }
  return out;
}

/** What a verifier holding only what each mode gives it can tell. */
function check(mode, records, keys, expectedCount) {
  if (mode === "plain") return { ok: true, reason: "nothing to check" };
  for (const [index, record] of records.entries()) if (record.seq !== index) return { ok: false, reason: `sequence gap or reorder at ${index}` };
  if (mode === "sequence") return records.length === expectedCount ? { ok: true } : { ok: false, reason: "count differs from the producer's count" };
  let previous = "0".repeat(64);
  let lastSigned = -1;
  for (const [index, record] of records.entries()) {
    const expected = mode === "hmac"
      ? createHmac("sha256", keys.secret).update(previous + canonical(record.event) + record.seq).digest("hex")
      : createHash("sha256").update(previous + canonical(record.event) + record.seq).digest("hex");
    if (record.hash !== expected) return { ok: false, reason: `chain broken at ${index}` };
    previous = expected;
    if (mode === "signed" && (index + 1) % BATCH === 0) {
      if (!record.batch_signature || !verify(null, Buffer.from(`${index}:${previous}`), keys.signing.publicKey, Buffer.from(record.batch_signature, "base64"))) return { ok: false, reason: `batch signature invalid at ${index}` };
      lastSigned = index;
    }
  }
  if (mode === "signed" && records.length - (lastSigned + 1) >= BATCH) return { ok: false, reason: "unsigned tail longer than one batch" };
  if (records.length !== expectedCount) return { ok: false, reason: "count differs from the producer's count" };
  return { ok: true };
}

/** Rewrites a protected log the way an attacker without keys would: change the events, then redo what it can. */
function rewrite(mode, records) {
  const events = records.map(record => ({ ...record.event }));
  events[500].decision = events[500].decision === "deny" ? "allow" : "deny";
  const redone = protect(mode === "signed" ? "chain" : mode === "hmac" ? "chain" : mode, events, {});
  // Keyed values the attacker cannot recompute are left as they were.
  return redone.map((record, index) => ({ ...record, ...(mode === "hmac" ? { hash: records[index].hash } : {}), ...(records[index].batch_signature ? { batch_signature: records[index].batch_signature } : {}) }));
}

const attacks = {
  "change one field": records => records.map((record, index) => (index === 700 ? { ...record, event: { ...record.event, decision: "allow" === record.event.decision ? "deny" : "allow" } } : record)),
  "delete one event": records => records.filter((_, index) => index !== 700),
  "swap two events": records => records.map((record, index) => (index === 700 ? records[701] : index === 701 ? records[700] : record)),
  "insert a forged event": records => [...records.slice(0, 700), { ...records[700], event: { ...records[700].event, event_id: "evt-forged" } }, ...records.slice(700)],
  "truncate the last 150": records => records.slice(0, -150),
  "replay an old event": records => [...records, records[10]],
  "rewrite the whole log consistently": (records, mode) => rewrite(mode, records),
};

export default {
  id: "E7",
  title: "SIEM evidence integrity: sequence, chain, keyed chain and signed batches",
  requirements: ["T9-SR-09", "T9-SR-10"],
  async run({ reps, seed }) {
    const run = newRun("E7", {
      title: "SIEM evidence integrity: sequence, chain, keyed chain and signed batches",
      goal: "Find which tampering each protection detects, and what it costs per event in time and size.",
      limits: "The stored log is modelled in memory and the attacker has write access to it but no key. The verifier knows the producer's event count (as a separate heartbeat would give it). Transport protection (mTLS intake) is a separate control and is not exercised here; the lab's Vector intake still uses a bearer token over an internal network.",
      settings: { events: EVENTS, batch: BATCH, repetitions_for_cost: reps, seed },
    });
    const random = seeded(seed);
    const events = makeEvents(random);
    const keys = { secret: randomBytes(32), signing: generateKeyPairSync("ed25519") };
    const modes = ["plain", "sequence", "chain", "hmac", "signed"];
    const leak = /eyJ[A-Za-z0-9_-]{10,}\.|-----BEGIN|Bearer /;
    run.check("e7.no_secrets_in_events", "T9-SR-10", !events.some(event => leak.test(canonical(event))), "events carry hashes and decisions, never a token or key", `${events.length} events scanned`);

    const detected = {};
    for (const mode of modes) {
      const records = protect(mode, events, keys);
      if (!check(mode, records, keys, EVENTS).ok) throw new Error(`${mode}: an untouched log fails its own check`);
      detected[mode] = {};
      for (const [name, attack] of Object.entries(attacks)) {
        const result = check(mode, attack(records, mode), keys, EVENTS);
        detected[mode][name] = !result.ok;
        run.sample({ kind: "detection", mode, attack: name, detected: !result.ok, reason: result.reason ?? null });
      }
    }
    console.table(Object.fromEntries(Object.entries(detected).map(([mode, row]) => [mode, Object.fromEntries(Object.entries(row).map(([name, value]) => [name.split(" ").slice(0, 2).join(" "), value ? "yes" : "—"]))])));

    // Cost per event, producer and verifier, over the whole stream.
    const cost = {};
    for (const mode of modes) {
      const produce = [];
      const verifyTimes = [];
      let records;
      for (let rep = 0; rep < reps; rep += 1) {
        let started = process.hrtime.bigint();
        records = protect(mode, events, keys);
        produce.push(Number(process.hrtime.bigint() - started) / 1e3 / EVENTS);
        started = process.hrtime.bigint();
        check(mode, records, keys, EVENTS);
        verifyTimes.push(Number(process.hrtime.bigint() - started) / 1e3 / EVENTS);
      }
      const bytes = records.reduce((sum, record) => sum + Buffer.byteLength(JSON.stringify(record)), 0) / EVENTS;
      const p = run.bench(mode, "protect one event", produce.map(value => value / 1000), { events: EVENTS });
      const v = run.bench(mode, "verify one event", verifyTimes.map(value => value / 1000), { events: EVENTS });
      cost[mode] = { produce_us: round(p.p50 * 1000, 2), verify_us: round(v.p50 * 1000, 2), bytes_per_event: round(bytes, 1) };
    }
    const baseBytes = cost.plain.bytes_per_event;
    for (const mode of modes) cost[mode].extra_bytes = round(cost[mode].bytes_per_event - baseBytes, 1);
    console.table(cost);

    const all = row => Object.values(row).every(Boolean);
    run.check("e7.plain_detects_nothing", null, !Object.values(detected.plain).some(Boolean), "a log without evidence shows no tampering (shown, not required)", `${Object.values(detected.plain).filter(Boolean).length}/7 detected`);
    run.check("e7.unkeyed_chain_rewritable", null, !detected.chain["rewrite the whole log consistently"], "an unkeyed chain can be recomputed by whoever rewrites the log (shown, not required)", detected.chain["rewrite the whole log consistently"] ? "detected" : "not detected");
    run.check("e7.hmac_detects_all", "T9-SR-09", all(detected.hmac), "a keyed chain detects every attack", `${Object.values(detected.hmac).filter(Boolean).length}/7`);
    run.check("e7.signed_detects_all", "T9-SR-09", all(detected.signed), "signed batches detect every attack, with a verifier that holds no secret", `${Object.values(detected.signed).filter(Boolean).length}/7`);
    return run.finish({ detected, cost });
  },
};
