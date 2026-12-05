import { sandboxPath, type Persona, type PolicyMode } from "../../domain/Exchange";
import type { Sample } from "../../domain/Run";
import { draft, type Experiment } from "./types";

// E8 — authorization: what the gateway decides under each policy mode, against what the backend decides.

const personas: Persona[] = ["alice", "bob", "mallory"];
const modes: PolicyMode[] = ["rbac", "abac", "rebac"];
const items = [1, 2, 5, 6, 15];

/** The ground truth of the sandbox: who may read an item (see worker/crypto/routes/sandbox.js). */
const mayRead = (persona: Persona, item: number) => (item % 2 ? "alice" : "bob") === persona || (persona === "mallory" && item % 10 === 5);

export const e8: Experiment = {
  id: "E8",
  title: "Object-level authorization: gateway against backend",
  goal: "For every person, object and policy mode, compare the gateway's decision with the backend's own check.",
  where: "console",
  requirements: ["T9-SR-06"],
  collect: true,
  limits: "Invented people and objects in the sandbox. The same split between a coarse gateway decision and the resource server's object check protects the real user flow through row-level security.",
  async run(api, say) {
    const started = new Date();
    const { token } = await api.sandboxCredentials(100);
    const samples: Sample[] = [];
    const gaps: Record<PolicyMode, number> = { rbac: 0, abac: 0, rebac: 0 };
    let wrongFinal = 0;
    for (const mode of modes) {
      say(`policy mode ${mode}`);
      for (const persona of personas) {
        for (const item of items) {
          const path = sandboxPath({ item, method: "GET", profile: "p1", persona, mode });
          const exchange = await api.exchange({ method: "GET", path, authorization: `DPoP ${token}`, proof: await api.dpop.proof("GET", path, token) });
          const gateway = exchange.code?.startsWith("policy_denied") ? "deny" : exchange.status === 200 || exchange.code?.startsWith("object_access_denied") ? "allow" : "error";
          const backend = exchange.status === 200 ? "allow" : exchange.code?.startsWith("object_access_denied") ? "deny" : "not reached";
          const entitled = mayRead(persona, item);
          const gap = gateway === "allow" && backend === "deny";
          if (gap) gaps[mode] += 1;
          if ((exchange.status === 200) !== entitled) wrongFinal += 1;
          samples.push({ policy_mode: mode, persona, item, entitled, gateway, gateway_reason: exchange.code?.startsWith("policy_denied") ? exchange.code.split(":")[1] : null, backend, final_status: exchange.status, gateway_let_through_what_backend_refused: gap });
        }
      }
    }
    const total = personas.length * items.length;
    return draft(e8, started, {
      metadata: { personas, items, modes, requests_per_mode: total, gateway_allowed_backend_refused: gaps, wrong_final_answers: wrongFinal },
      samples,
      checks: [
        { test_id: "authz.final_answer_correct", requirement_id: "T9-SR-06", status: wrongFinal === 0 ? "pass" : "fail", expected: "in every mode, data is returned only to the owner or a person it is shared with", observed: `${wrongFinal} wrong answers in ${total * modes.length} requests` },
        { test_id: "authz.backend_needed_under_rbac", requirement_id: "T9-SR-06", status: gaps.rbac > 0 ? "pass" : "fail", expected: "a role-only gateway lets object requests through that only the backend stops", observed: `${gaps.rbac} of ${total} under rbac, ${gaps.abac} under abac` },
        { test_id: "authz.relationship_policy_closes_gap", requirement_id: "T9-SR-06", status: gaps.rebac === 0 ? "pass" : "fail", expected: "with the relationship rule the gateway refuses them itself", observed: `${gaps.rebac} of ${total} under rebac` },
      ],
    });
  },
};
