import { expect, test } from "vitest";
import { decide, MODES, POLICY_VERSION } from "./policy.js";

const item = { owner: "alice", zone: "a", shared_with: ["carol"] };
const reader = (subject, zone) => ({ plane: "sandbox", action: "sandbox.read", scope: "crypto", subject, roles: ["reader"], attributes: { zone }, resource: item });

test("anything the policy does not name is refused, with the policy version on the decision", () => {
  const decision = decide({ plane: "admin", action: "admin.delete_everything", scope: "crypto", roles: ["crypto_admin"], subject: "x" });
  expect(decision).toMatchObject({ allow: false, reason: "no_matching_rule", policy_version: POLICY_VERSION });
  expect(decide({ plane: "user", action: "admin.read", scope: "crypto", roles: ["crypto_admin"], subject: "x" }).allow).toBe(false);
  expect(decide(reader("alice", "a"), "everything").reason).toBe("unknown_policy_mode");
});

test("scope and role are checked in every mode", () => {
  for (const mode of MODES) {
    expect(decide({ ...reader("alice", "a"), scope: "user:expenses" }, mode).reason).toBe("scope_not_granted");
    expect(decide({ ...reader("alice", "a"), roles: ["guest"] }, mode).reason).toBe("role_not_granted");
    expect(decide({ plane: "admin", action: "admin.read", scope: "crypto", roles: ["security_auditor"], subject: "x" }, mode).allow).toBe(false);
  }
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
  const write = (subject, roles) => decide({ plane: "sandbox", action: "sandbox.write", scope: "crypto", subject, roles, attributes: { zone: "a" }, resource: item });
  expect(write("alice", ["operator"]).allow).toBe(true);
  expect(write("carol", ["operator"]).reason).toBe("not_owner");
  expect(write("alice", ["reader"]).reason).toBe("role_not_granted");
});

test("app_admin and crypto_admin planes stay strictly isolated", () => {
  // app_admin-only principal can operate on app_admin plane but NEVER on crypto SOC admin plane
  expect(decide({ plane: "app_admin", action: "app_admin.read", scope: "app_admin", roles: ["app_admin"], subject: "a" }).allow).toBe(true);
  expect(decide({ plane: "app_admin", action: "app_admin.write", scope: "app_admin", roles: ["app_admin"], subject: "a" }).allow).toBe(true);
  expect(decide({ plane: "app_admin", action: "app_admin.delete_account", scope: "app_admin", roles: ["app_admin"], subject: "a" }).allow).toBe(true);
  expect(decide({ plane: "admin", action: "admin.read", scope: "app_admin", roles: ["app_admin"], subject: "a" })).toMatchObject({ allow: false, reason: "scope_not_granted" });
  expect(decide({ plane: "admin", action: "admin.read", scope: "crypto", roles: ["app_admin"], subject: "a" })).toMatchObject({ allow: false, reason: "role_not_granted" });

  // crypto_admin-only principal CANNOT operate on app_admin plane
  expect(decide({ plane: "app_admin", action: "app_admin.read", scope: "crypto", roles: ["crypto_admin"], subject: "c" })).toMatchObject({ allow: false, reason: "role_not_granted" });
  expect(decide({ plane: "app_admin", action: "app_admin.write", scope: "crypto", roles: ["crypto_admin"], subject: "c" })).toMatchObject({ allow: false, reason: "role_not_granted" });

  // Dual-role principal (both app_admin and crypto_admin) can operate on both planes
  expect(decide({ plane: "app_admin", action: "app_admin.write", scope: "crypto", roles: ["app_admin", "crypto_admin"], subject: "s" }).allow).toBe(true);
  expect(decide({ plane: "admin", action: "admin.operate", scope: "crypto", roles: ["app_admin", "crypto_admin"], subject: "s" }).allow).toBe(true);
});
