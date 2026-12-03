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
  ({ id, title, goal, where: "lab", requirements, limits });

const suite: Experiment = {
  id: "security-suite",
  title: "Security test suite",
  goal: "Send every request variant once and compare each Gateway decision with the expected security outcome.",
  where: "console",
  requirements: ["T9-SR-02", "T9-SR-04", "T9-SR-06", "T9-SR-11"],
  collect: true,
  section: { to: "/crypto/requests", label: "PEP Studio" },
  run: async (api, say) => (await runSuite(api, defaultTarget, (result, done, total) => say(`${done}/${total} ${result.variant.label}`))).run,
};

/** Automated verification & cryptographic benchmark catalogue. */
export const experiments: Experiment[] = [
  lab("PKCE", "Interactive login: Authorization Code + PKCE S256", "Browser login via OIDC provider, API call through the gateway, and tampered redirect/state/verifier checks refused.", ["T9-SR-03"]),
  e1,
  lab("E1-cycles", "Signature suites in OpenSSL: time, cycles, instructions", "HS256, ES256, EdDSA and RS256 verification latency and CPU cycles per operation.", ["T9-SR-02"], "Hardware counters require perf access on the host kernel."),
  e2,
  lab("E2-cert", "Sender constraint: bearer, DPoP, certificate-bound, both", "Replay and theft resistance across bearer, DPoP, and mTLS certificate-bound tokens at a TLS 1.3 resource server.", ["T9-SR-04"]),
  lab("E3", "Policy decision point placement", "In-process PEP policy vs external OPA over HTTP: correctness, latency, and fail-closed refusal when PDP is unreachable.", ["T9-SR-06", "T9-SR-11"]),
  lab("E4", "End-to-end request integrity", "RFC 9421 HTTP Message Signatures with RFC 9530 Content-Digest across 12 tampering cases.", ["T9-SR-07"]),
  lab("E5", "East–west workload trust", "Workload mTLS identity verification with SPIRE SVID expiration and connection reuse checks.", ["T9-SR-05"]),
  lab("E6", "Key management integration", "Software signing keys vs KMS/Vault Transit: latency, least privilege, non-exportability, and key version rotation.", ["T9-SR-08"]),
  lab("E7", "Audit ledger integrity", "Hash chain and externally signed Merkle batches tested against 7 database log tampering patterns.", ["T9-SR-09", "T9-SR-10"]),
  e8,
  {
    id: "E9",
    title: "Key rotation",
    goal: "Rotate the signing key and algorithm; verify old tokens during the overlap window and sign new tokens immediately.",
    where: "console",
    requirements: ["T9-SR-08"],
    collect: false,
    section: { to: "/crypto/keys", label: "Keys" },
  },
  e10,
  lab("E11", "Failure injection (Fail-Closed)", "Verify strict fail-closed refusal and recovery times when policy, identity, or logging dependencies go offline.", ["T9-SR-11", "T9-SR-02"]),
  lab("E12", "SIEM threat hunting", "Evaluate automated threat-hunting rules across normal traffic and synthetic attack telemetry.", ["T9-SR-09"]),
  f6,
  suite,
  {
    id: "load",
    title: "Bounded DDoS flood",
    goal: "Send bounded valid, forged, or replayed bursts and verify pre-auth Guard blocking at 0 µs crypto cost.",
    where: "console",
    requirements: ["T9-SR-11"],
    collect: false,
    section: { to: "/crypto/requests?tab=ddos", label: "DDoS Shield" },
  },
];

export const experimentById = (id: string) => experiments.find(item => item.id === id);
