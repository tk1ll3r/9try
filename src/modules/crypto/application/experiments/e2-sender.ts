import { defaultTarget, sandboxPath, type Exchange, type RawRequest } from "../../domain/Exchange";
import { benchmarkOf, type Sample } from "../../domain/Run";
import { draft, round, type Experiment } from "./types";

// E2 — sender constraint: the same token and resource under the bearer profile and the DPoP profile.

const REQUESTS = 30;
// Kept small: each refused replay counts against this browser at the guard.
const REPLAYS = 5;

export const e2: Experiment = {
  id: "E2",
  title: "Sender constraint: bearer against DPoP",
  goal: "Count how often a stolen token is accepted under each profile, and what the proof adds to a request.",
  where: "console",
  requirements: ["T9-SR-04"],
  collect: true,
  limits: "Round-trip time from this browser, network included; under DPoP it also contains making the proof here. The certificate-bound profile (RFC 8705) is measured in the lab.",
  async run(api, say) {
    const started = new Date();
    const { token } = await api.sandboxCredentials(100);
    const thief = api.newSigner();
    const path = (profile: "p0" | "p1") => sandboxPath({ ...defaultTarget, profile });
    const samples: Sample[] = [];
    const record = (profile: string, kind: string, exchange: Exchange) => {
      samples.push({ profile, request: kind, status: exchange.status, code: exchange.code, accepted: exchange.status === 200, round_trip_ms: round(exchange.ms, 2) });
      return exchange;
    };

    const legitimate: Record<"p0" | "p1", () => Promise<RawRequest>> = {
      p0: async () => ({ method: "GET", path: path("p0"), authorization: `Bearer ${token}` }),
      p1: async () => ({ method: "GET", path: path("p1"), authorization: `DPoP ${token}`, proof: await api.dpop.proof("GET", path("p1"), token) }),
    };
    const latency: Record<string, number[]> = { p0: [], p1: [] };
    for (const profile of ["p0", "p1"] as const) {
      say(`${profile}: ${REQUESTS} legitimate requests`);
      for (let index = 0; index < REQUESTS; index += 1) {
        // The proof is made inside the timed part: it is work the holder of the key must do per request.
        const began = performance.now();
        const exchange = await api.exchange(await legitimate[profile]());
        const total = performance.now() - began;
        record(profile, "legitimate", { ...exchange, ms: total });
        if (exchange.status === 200) latency[profile].push(total);
      }
    }

    say("replaying the stolen token");
    const accepted = { p0: 0, p1_token_only: 0, p1_other_key: 0, p1_captured_request: 0 };
    const captured = await legitimate.p1();
    await api.exchange(captured);
    for (let index = 0; index < REPLAYS; index += 1) {
      if (record("p0", "stolen token", await api.exchange({ method: "GET", path: path("p0"), authorization: `Bearer ${token}` })).status === 200) accepted.p0 += 1;
      if (record("p1", "stolen token, no proof", await api.exchange({ method: "GET", path: path("p1"), authorization: `DPoP ${token}` })).status === 200) accepted.p1_token_only += 1;
      if (record("p1", "stolen token, thief's key", await api.exchange({ method: "GET", path: path("p1"), authorization: `DPoP ${token}`, proof: await thief.proof("GET", path("p1"), token) })).status === 200) accepted.p1_other_key += 1;
      if (record("p1", "captured request replayed", await api.exchange(captured)).status === 200) accepted.p1_captured_request += 1;
    }
    const p1Accepted = accepted.p1_token_only + accepted.p1_other_key + accepted.p1_captured_request;

    return draft(e2, started, {
      metadata: { requests_per_profile: REQUESTS, replay_attempts_per_kind: REPLAYS, replay_accepted: accepted },
      samples,
      benchmarks: [
        benchmarkOf("bearer (p0)", "request round trip", latency.p0, { profile: "p0" }),
        benchmarkOf("DPoP (p1)", "request round trip incl. proof", latency.p1, { profile: "p1" }),
      ],
      checks: [
        { test_id: "sender.bearer_replay_accepted", requirement_id: null, status: "skip", expected: "shown, not required: a bearer token is accepted from anyone who holds it", observed: `${accepted.p0} of ${REPLAYS} replays accepted under p0` },
        { test_id: "sender.dpop_replay_refused", requirement_id: "T9-SR-04", status: p1Accepted === 0 ? "pass" : "fail", expected: "0 replays accepted under p1", observed: `${p1Accepted} of ${REPLAYS * 3} accepted (token only ${accepted.p1_token_only}, other key ${accepted.p1_other_key}, captured request ${accepted.p1_captured_request})` },
      ],
    });
  },
};
