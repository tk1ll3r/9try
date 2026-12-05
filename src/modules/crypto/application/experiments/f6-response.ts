import { defaultTarget, sandboxPath, type Exchange } from "../../domain/Exchange";
import type { Sample } from "../../domain/Run";
import { draft, round, sleep, type Experiment } from "./types";

// F6 — detection and response on the product: misuse that the gateway refuses must also be noticed
// (a detection, recorded once), and the security log must be sealed under a batch that verifies.

const base64url = (text: string) => btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
const headerOf = (token: string) => JSON.parse(atob(token.split(".")[0].replace(/-/g, "+").replace(/_/g, "/"))) as { kid?: string };

export const f6: Experiment = {
  id: "F6",
  title: "Detection and response: sweep, seal, verify",
  goal: "Replay a proof and present forged tokens; one sweep must raise H11 and H13 and a second must add nothing; then seal the log and verify the signed batch.",
  where: "console",
  requirements: ["T9-SR-16", "T9-SR-14"],
  collect: true,
  section: { to: "/crypto/detections", label: "Detections" },
  limits: "The drill raises detections from this console's own requests: close them afterwards with a note. That an edited event breaks a batch is tested where a stored row may be changed: the database tests and the gateway check.",
  async run(api, say) {
    const started = new Date();
    const { token } = await api.sandboxCredentials(100);
    const path = sandboxPath(defaultTarget);
    const samples: Sample[] = [];
    const note = (step: string, exchange: Exchange) => samples.push({ step, status: exchange.status, code: exchange.code, request_id: exchange.requestId, round_trip_ms: round(exchange.ms, 2) });

    say("replaying a proof");
    const proof = await api.dpop.proof("GET", path, token);
    note("first use of a proof", await api.exchange({ method: "GET", path, authorization: `DPoP ${token}`, proof }));
    const replay = await api.exchange({ method: "GET", path, authorization: `DPoP ${token}`, proof });
    note("same proof again", replay);

    say("presenting forged tokens");
    const forged = `${base64url(JSON.stringify({ alg: "HS256", typ: "at+jwt", kid: headerOf(token).kid }))}.${token.split(".")[1]}.AAAA`;
    for (let index = 0; index < 3; index += 1) note("token with algorithm HS256", await api.exchange({ method: "GET", path, authorization: `DPoP ${forged}`, proof: await api.dpop.proof("GET", path, forged) }));

    // The gateway writes its log after it answers.
    await sleep(1500);
    say("sweeping the log");
    const first = await api.sweepDetections({ seal: false });
    const second = await api.sweepDetections({ seal: false });
    samples.push({ step: "first sweep", matched: first.matched.join(" "), inserted: first.inserted, edge_events: first.scanned.edge_events, chain_events: first.scanned.chain_events });
    samples.push({ step: "second sweep", matched: second.matched.join(" "), inserted: second.inserted, edge_events: second.scanned.edge_events, chain_events: second.scanned.chain_events });

    say("sealing and verifying");
    const sealed = await api.sealAudit();
    let batchId = sealed.batches.at(-1)?.id ?? null;
    if (!batchId) batchId = (await api.audit()).batches.find(batch => batch.metadata.format === "crypto-audit-batch-v1")?.id ?? null;
    const verified = batchId ? await api.verifyBatch(batchId) : null;
    samples.push({ step: "seal and verify", sealed: sealed.sealed, batch: verified ? `#${verified.from_event_id}-#${verified.to_event_id}` : null, ok: verified?.ok ?? null, signature: verified?.checks.signature ?? null, root: verified?.checks.root ?? null });

    return draft(f6, started, {
      metadata: { first_sweep: first, second_sweep: { matched: second.matched, inserted: second.inserted, rules: second.rules }, batch: verified },
      samples,
      checks: [
        { test_id: "detect.replay", requirement_id: "T9-SR-16", status: replay.code === "dpop_replayed" && first.matched.includes("H11") ? "pass" : "fail", expected: "a replayed proof is refused and raises H11", observed: `${replay.status} ${replay.code ?? ""}; matched ${first.matched.join(", ") || "nothing"}` },
        { test_id: "detect.forgery", requirement_id: "T9-SR-16", status: first.matched.includes("H13") ? "pass" : "fail", expected: "three forged tokens from one address raise H13", observed: `matched ${first.matched.join(", ") || "nothing"}` },
        { test_id: "detect.recorded_once", requirement_id: "T9-SR-16", status: !second.rules.includes("H11") && !second.rules.includes("H13") ? "pass" : "fail", expected: "a second sweep records nothing twice", observed: `second sweep recorded ${second.rules.join(", ") || "nothing new"}` },
        { test_id: "seal.verify", requirement_id: "T9-SR-14", status: verified?.ok ? "pass" : "fail", expected: "the sealed batch verifies: signature, range, Merkle root and head", observed: verified ? `${Object.entries(verified.checks).map(([name, ok]) => `${name} ${ok ? "ok" : "failed"}`).join(", ")}` : "no batch to verify" },
      ],
    });
  },
};
