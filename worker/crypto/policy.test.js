import { expect, test } from "vitest";
import { decide, MODES, POLICY_VERSION, scopeFor } from "./policy.js";

const item = { owner: "alice", zone: "a", shared_with: ["carol"] };
const SOC = scopeFor(["crypto_admin"]);
const reader = (subject, zone) => ({ plane: "sandbox", action: "sandbox.read", scope: SOC, subject, roles: ["reader"], attributes: { zone }, resource: item });

test("roles become capabilities: the token says what may be done, not who someone is", () => {
  expect(scopeFor(["crypto_admin"])).toBe("soc:read soc:operate soc:approve soc:audit");
  expect(scopeFor(["security_auditor"])).toBe("soc:read soc:audit");
  expect(scopeFor(["app_admin"])).toBe("admin:app");
  expect(scopeFor(["app_admin", "security_auditor"])).toBe("admin:app soc:read soc:audit");
  expect(scopeFor(["guest"])).toBe("");
});

test("anything the policy does not name is refused, with the policy version on the decision", () => {
  const decision = decide({ plane: "admin", action: "admin.delete_everything", scope: SOC, subject: "x" });
  expect(decision).toMatchObject({ allow: false, reason: "no_matching_rule", policy_version: POLICY_VERSION });
  expect(decide({ plane: "user", action: "admin.read", scope: SOC, subject: "x" }).allow).toBe(false);
  expect(decide(reader("alice", "a"), "everything").reason).toBe("unknown_policy_mode");
});

test("the capability and the role are checked in every mode", () => {
  for (const mode of MODES) {
    expect(decide({ ...reader("alice", "a"), scope: "user:expenses" }, mode).reason).toBe("scope_not_granted");
    expect(decide({ ...reader("alice", "a"), roles: ["guest"] }, mode).reason).toBe("role_not_granted");
  }
});

test("a security auditor reads the console and operates nothing", () => {
  const auditor = scopeFor(["security_auditor"]);
  expect(decide({ plane: "admin", action: "admin.read", scope: auditor, subject: "x" }).allow).toBe(true);
  expect(decide({ plane: "admin", action: "admin.operate", scope: auditor, subject: "x" })).toMatchObject({ allow: false, reason: "scope_not_granted" });
  expect(decide({ plane: "admin", action: "admin.operate", scope: SOC, subject: "x" }).allow).toBe(true);
});

test("each mode adds a check: role only, then the zone, then the relationship", () => {
  const table = [
    // subject, zone, rbac, abac, rebac
    ["alice", "a", true, true, true],
    ["carol", "a", true, true, true],
    ["mallory", "a", true, true, false],
    ["bob", "b", true, false, false],
  ];
  for (const [subject, zone, ...expected] of table) {
    expect(MODES.map(mode => decide(reader(subject, zone), mode).allow)).toEqual(expected);
  }
  expect(decide(reader("mallory", "a"), "rebac").reason).toBe("not_owner_or_shared");
  expect(decide(reader("bob", "b"), "abac").reason).toBe("zone_mismatch");
});

test("only the owner may change an object, and only with the operator role", () => {
  const write = (subject, roles) => decide({ plane: "sandbox", action: "sandbox.write", scope: SOC, subject, roles, attributes: { zone: "a" }, resource: item });
  expect(write("alice", ["operator"]).allow).toBe(true);
  expect(write("carol", ["operator"]).reason).toBe("not_owner");
  expect(write("alice", ["reader"]).reason).toBe("role_not_granted");
});

test("app_admin and crypto_admin planes stay strictly isolated", () => {
  const app = scopeFor(["app_admin"]);
  expect(decide({ plane: "app_admin", action: "app_admin.read", scope: app, subject: "a" }).allow).toBe(true);
  expect(decide({ plane: "app_admin", action: "app_admin.write", scope: app, subject: "a" }).allow).toBe(true);
  expect(decide({ plane: "app_admin", action: "app_admin.delete_account", scope: app, subject: "a" }).allow).toBe(true);
  expect(decide({ plane: "admin", action: "admin.read", scope: app, subject: "a" })).toMatchObject({ allow: false, reason: "scope_not_granted" });

  // A crypto_admin alone cannot act on the /admin plane.
  expect(decide({ plane: "app_admin", action: "app_admin.read", scope: SOC, subject: "c" })).toMatchObject({ allow: false, reason: "scope_not_granted" });
  expect(decide({ plane: "app_admin", action: "app_admin.write", scope: SOC, subject: "c" })).toMatchObject({ allow: false, reason: "scope_not_granted" });

  // Holding both roles opens both planes.
  const both = scopeFor(["app_admin", "crypto_admin"]);
  expect(decide({ plane: "app_admin", action: "app_admin.write", scope: both, subject: "s" }).allow).toBe(true);
  expect(decide({ plane: "admin", action: "admin.operate", scope: both, subject: "s" }).allow).toBe(true);
});
