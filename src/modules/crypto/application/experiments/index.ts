import { runSuite } from "../sandbox";
import { defaultTarget } from "../../domain/Exchange";
import { e1 } from "./e1-verify";
import { e10 } from "./e10-concurrency";
import { e2 } from "./e2-sender";
import { e8 } from "./e8-authorization";
import { f6 } from "./f6-response";
import type { Experiment } from "./types";

export type { Experiment } from "./types";

const lab = (id: string, title: string, goal: string, requirements: string[], limits?: string): Experiment =>
  ({ id, title, goal, where: "lab", requirements, limits, command: `npm run lab:topic09:experiment -- ${id}` });

const suite: Experiment = {
  id: "security-suite",
  title: "Security test suite",
  goal: "Send every request variant of the Request Studio once and compare each answer with the one the gateway must give.",
  where: "console",
  requirements: ["T9-SR-02", "T9-SR-04", "T9-SR-06", "T9-SR-11"],
  collect: true,
  section: { to: "/crypto/requests", label: "Request Studio" },
  run: async (api, say) => (await runSuite(api, defaultTarget, (result, done, total) => say(`${done}/${total} ${result.variant.label}`))).run,
};

/** The experiments of the brief, in its order, then the two suites that are run from their own sections. */
export const experiments: Experiment[] = [
  lab("PKCE", "Interactive login: Authorization Code + PKCE S256", "A browser login through the lab identity provider, a call through the gateway with its token, and a changed redirect, state and verifier each refused.", ["T9-SR-03"]),
  e1,
  lab("E1-cycles", "Signature suites in OpenSSL: time, cycles, instructions", "HS256, ES256, EdDSA and RS256 in Node's OpenSSL, with CPU cycles and instructions per operation where the kernel allows perf.", ["T9-SR-02"], "Hardware counters need kernel.perf_event_paranoid ≤ 2; otherwise the run records them as unavailable."),
  e2,
  lab("E2-cert", "Sender constraint: bearer, DPoP, certificate-bound, both", "A thief with the token tries four ways under each constraint at a TLS 1.3 resource server; 10,000 requests per mode for the latency percentiles.", ["T9-SR-04"]),
  lab("E3", "Policy decision point placement", "An in-process decision against OPA over HTTP: correctness on the lab policy, latency, and refusal when the PDP is down or late.", ["T9-SR-06", "T9-SR-11"]),
  lab("E4", "End-to-end request integrity", "RFC 9421 signatures with an RFC 9530 Content-Digest, checked against the RFCs' test vectors; cost by body size and twelve tampering cases.", ["T9-SR-07"]),
  lab("E5", "East–west trust", "Which client identities the workload accepts over mTLS, a SPIRE SVID until it expires, and the handshake against a reused connection.", ["T9-SR-05"]),
  lab("E6", "Key management integration", "Software keys against Vault Transit: latency, least privilege, no export, and rotation of a key version.", ["T9-SR-08"]),
  lab("E7", "SIEM evidence integrity", "Sequence numbers, a hash chain, a keyed chain and signed batches against seven ways of changing a stored log, with the cost per event.", ["T9-SR-09", "T9-SR-10"]),
  e8,
  {
    id: "E9",
    title: "Key rotation",
    goal: "Rotate the signing key and algorithm; the previous key verifies during the overlap and the new one signs.",
    where: "console",
    requirements: ["T9-SR-08"],
    collect: false,
    section: { to: "/crypto/keys", label: "Keys" },
  },
  e10,
  lab("E11", "Failure injection", "Stop the policy service, the authorization bridge, the workload, the identity provider and the SIEM sink in turn; refused or served, and time to recover.", ["T9-SR-11", "T9-SR-02"]),
  lab("E12", "Threat hunting", "Score the ten hunts event by event on the development corpus and on held-out CTGAN corpora; count alerts on the lab's own traffic.", ["T9-SR-09"], "Labels are generated in the lab. They measure the hunts on these corpora, not how often an attack occurs in the wild."),
  f6,
  suite,
  {
    id: "load",
    title: "Bounded flood",
    goal: "Flood the sandbox with valid, invalid or replayed requests and record when the guard refuses and blocks.",
    where: "console",
    requirements: ["T9-SR-11"],
    collect: false,
    section: { to: "/crypto/shield", label: "DDoS Shield" },
  },
];

export const experimentById = (id: string) => experiments.find(item => item.id === id);
