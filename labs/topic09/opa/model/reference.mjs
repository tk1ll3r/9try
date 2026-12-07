import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Exhaustive formal model checker for Topic 09 OPA policy (labs/topic09/opa/policy/authz.rego).
//
// Enumerates the complete finite state space:
//   users × role_sets × zones × resources × actions
// and verifies:
//   1. Exact 100% equivalence against OPA (`openpolicyagent/opa:1.21.3 eval`) across every tuple.
//   2. Four formal security invariants:
//      - INV-1 (Default-deny): no roles or unknown roles NEVER allowed.
//      - INV-2 (Reader never writes): subject with only `reader` NEVER allowed on `write` or `admin`.
//      - INV-3 (Zone isolation): subject with only `operator` NEVER accesses a service outside their zone.
//      - INV-4 (Admin path): `platform-admin` allowed on all valid actions (`read`/`write`/`admin`),
//        and no non-admin subject is EVER allowed on `admin` action; unknown actions are NEVER allowed.

const here = dirname(fileURLToPath(import.meta.url));
export const policyDir = resolve(here, "../policy");
export const defaultData = JSON.parse(readFileSync(resolve(policyDir, "data.json"), "utf8"));

const VALID_ACTIONS = new Set(["read", "write", "admin"]);

/** Pure mathematical reference specification of the Topic 09 authorization policy. */
export function evaluateReference(input, data = defaultData) {
  const subject = input?.subject ?? {};
  const resource = input?.resource ?? {};
  const action = input?.action ?? "";
  const roles = new Set(Array.isArray(subject.roles) ? subject.roles : []);
  const username = typeof subject.username === "string" ? subject.username : "";
  const zone = typeof subject.zone === "string" ? subject.zone : "";

  if (roles.has("platform-admin") && VALID_ACTIONS.has(action)) {
    return { allow: true, reason: "platform_admin" };
  }
  if (roles.has("reader") && action === "read" && username !== "") {
    if (resource.owner === username) {
      return { allow: true, reason: "reader_owner" };
    }
    const rels = data.relationships?.[username];
    if (Array.isArray(rels) && rels.includes(resource.ref)) {
      return { allow: true, reason: "reader_relationship" };
    }
  }
  if (roles.has("operator") && (action === "read" || action === "write") && zone !== "") {
    if (data.zones?.[resource.service] === zone) {
      return { allow: true, reason: "operator_zone" };
    }
  }
  return { allow: false, reason: "policy_deny" };
}

/** Enumerates the complete finite Cartesian product of the lab authorization domain. */
export function enumerateStateSpace(data = defaultData) {
  const users = ["", "alice", "bob", "mallory", "lab-admin", "outsider"];
  const roleSets = [
    [],
    ["guest"],
    ["reader"],
    ["operator"],
    ["platform-admin"],
    ["reader", "operator"],
  ];
  const zones = ["", "zone-a", "zone-b", "zone-c"];
  const resources = [
    ...Object.entries(data.owners).map(([ref, owner]) => {
      const [service, id] = ref.split(":");
      return { service, id, ref, owner };
    }),
    { service: "service-unknown", id: "99", ref: "service-unknown:99", owner: "nobody" },
  ];
  const actions = ["read", "write", "admin", "delete"];

  const cases = [];
  for (const username of users) {
    for (const roles of roleSets) {
      for (const zone of zones) {
        for (const resource of resources) {
          for (const action of actions) {
            cases.push({ subject: { username, roles, zone }, action, resource });
          }
        }
      }
    }
  }
  return cases;
}

/** Verifies the 4 formal security properties across every tuple in the state space. */
export function verifyInvariants(cases, evaluate = evaluateReference) {
  const violations = [];
  for (const input of cases) {
    const res = evaluate(input);
    const roles = new Set(input.subject.roles);
    const knownRoles = ["reader", "operator", "platform-admin"];

    // INV-1: Default deny
    if (!knownRoles.some(r => roles.has(r)) && res.allow) {
      violations.push({ invariant: "INV-1:default_deny", input, res });
    }
    // INV-2: Reader never writes (nor admin)
    if (roles.has("reader") && !roles.has("operator") && !roles.has("platform-admin")) {
      if ((input.action === "write" || input.action === "admin" || input.action === "delete") && res.allow) {
        violations.push({ invariant: "INV-2:reader_never_writes", input, res });
      }
    }
    // INV-3: Zone isolation for operator-only
    if (roles.has("operator") && !roles.has("reader") && !roles.has("platform-admin")) {
      const resourceZone = defaultData.zones[input.resource.service];
      if (resourceZone !== input.subject.zone && res.allow) {
        violations.push({ invariant: "INV-3:zone_isolation", input, res });
      }
    }
    // INV-4: Admin path & valid actions only
    if (!VALID_ACTIONS.has(input.action) && res.allow) {
      violations.push({ invariant: "INV-4:invalid_action_denied", input, res });
    }
    if (input.action === "admin" && !roles.has("platform-admin") && res.allow) {
      violations.push({ invariant: "INV-4:non_admin_on_admin_path", input, res });
    }
    if (roles.has("platform-admin") && VALID_ACTIONS.has(input.action) && !res.allow) {
      violations.push({ invariant: "INV-4:admin_allowed", input, res });
    }
  }
  return violations;
}

/** Evaluates ALL cases inside real OPA (`openpolicyagent/opa:1.21.3 eval`) in a single fast batch query. */
export function evaluateBatchInOpa(cases, { opaImage = process.env.TOPIC09_OPA_IMAGE ?? "openpolicyagent/opa:1.21.3" } = {}) {
  const query = "[{ \"allow\": data.topic09.authz.allow, \"reason\": data.topic09.authz.reason } | c := input[_]; data.topic09.authz.decision with input as c]";
  // OPA comprehension using `with input as c` per case:
  const batchQuery = "[d | c := input[_]; d := data.topic09.authz.decision with input as c]";
  void query;
  const stdout = execFileSync("docker", [
    "run", "--rm", "-i",
    "-v", `${policyDir}:/policy:ro`,
    opaImage,
    "eval",
    "--format", "raw",
    "--data", "/policy/authz.rego",
    "--data", "/policy/data.json",
    "--stdin-input",
    batchQuery,
  ], {
    input: JSON.stringify(cases),
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout: 60_000,
  });
  return JSON.parse(stdout);
}

/** Runs `opa test --coverage` via Docker and parses total line coverage %. */
export function runOpaCoverage({ opaImage = process.env.TOPIC09_OPA_IMAGE ?? "openpolicyagent/opa:1.21.3" } = {}) {
  const stdout = execFileSync("docker", [
    "run", "--rm",
    "-v", `${policyDir}:/policy:ro`,
    opaImage,
    "test", "--coverage", "--format=json", "/policy",
  ], { encoding: "utf8", timeout: 60_000 });
  const parsed = JSON.parse(stdout);
  const authzCov = parsed.files?.["/policy/authz.rego"] ?? Object.entries(parsed.files ?? {}).find(([k]) => k.endsWith("authz.rego"))?.[1];
  return {
    overall_coverage: parsed.coverage,
    authz_coverage: authzCov?.coverage ?? parsed.coverage,
    covered_lines: authzCov?.covered_lines ?? null,
    not_covered_lines: authzCov?.not_covered_lines ?? null,
  };
}

export function runFullModelCheck({ withOpa = true } = {}) {
  const cases = enumerateStateSpace(defaultData);
  const refResults = cases.map(c => evaluateReference(c, defaultData));
  const refViolations = verifyInvariants(cases, c => evaluateReference(c, defaultData));

  let opaMatches = null;
  let opaMismatches = [];
  let opaViolations = [];
  let coverage = null;

  if (withOpa) {
    const opaResults = evaluateBatchInOpa(cases);
    if (opaResults.length !== cases.length) {
      throw new Error(`OPA returned ${opaResults.length} results for ${cases.length} cases`);
    }
    opaMatches = 0;
    for (let i = 0; i < cases.length; i += 1) {
      const ref = refResults[i];
      const opa = opaResults[i];
      if (opa.allow === ref.allow && opa.reason === ref.reason) {
        opaMatches += 1;
      } else {
        opaMismatches.push({ index: i, input: cases[i], ref, opa });
      }
    }
    opaViolations = [];
    for (let i = 0; i < cases.length; i += 1) {
      const v = verifyInvariants([cases[i]], () => opaResults[i]);
      opaViolations.push(...v);
    }
    coverage = runOpaCoverage();
  }

  return {
    total_states: cases.length,
    allowed_states: refResults.filter(r => r.allow).length,
    denied_states: refResults.filter(r => !r.allow).length,
    ref_violations: refViolations,
    opa_matches: opaMatches,
    opa_mismatches: opaMismatches,
    opa_violations: opaViolations,
    coverage,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const skipOpa = process.argv.includes("--no-opa");
  const report = runFullModelCheck({ withOpa: !skipOpa });
  console.log(JSON.stringify({
    total_states: report.total_states,
    allowed_states: report.allowed_states,
    denied_states: report.denied_states,
    ref_violations: report.ref_violations.length,
    opa_matches: report.opa_matches,
    opa_mismatches: report.opa_mismatches.length,
    opa_violations: report.opa_violations.length,
    coverage: report.coverage,
  }, null, 2));
  if (report.ref_violations.length > 0 || report.opa_mismatches.length > 0 || report.opa_violations.length > 0) {
    process.exit(1);
  }
  if (report.coverage && report.coverage.authz_coverage < 90) {
    console.error(`OPA coverage ${report.coverage.authz_coverage}% is below 90%`);
    process.exit(1);
  }
}
