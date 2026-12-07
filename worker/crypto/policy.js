// The policy decision point of the gateway: a pure function from a described request to a decision.
//
// The gateway (the enforcement point) builds the input, asks here, and enforces the answer. Nothing
// in this file reads a request, a token or a database, so every rule can be tested on its own, and
// each decision carries the policy id, version and a reason code for the security log.
//
// To add a rule: add an entry to RULES. To add an attribute or relationship check: add a function
// to CHECKS and name it in the rule.

export const POLICY_ID = "crypto-gateway";
export const POLICY_VERSION = "crypto-gateway-v3";

/** How much of the model is evaluated. The sandbox lets the three be compared on the same requests. */
export const MODES = ["rbac", "abac", "rebac"];

const CHECKS = {
  // Attribute: the caller works in the zone the object belongs to.
  same_zone: {
    mode: "abac",
    test: ({ attributes, resource }) => !resource || attributes?.zone === resource.zone,
    reason: "zone_mismatch",
  },
  // Relationship: the caller owns the object or it was shared with them.
  owner_or_shared: {
    mode: "rebac",
    test: ({ subject, resource }) => !resource || resource.owner === subject || (resource.shared_with ?? []).includes(subject),
    reason: "not_owner_or_shared",
  },
  // Relationship: only the owner may change an object.
  owner: {
    mode: "rebac",
    test: ({ subject, resource }) => !resource || resource.owner === subject,
    reason: "not_owner",
  },
};

// A token's scope lists capabilities (space-separated, as OAuth scopes): soc:read, soc:operate,
// soc:approve, soc:audit come from crypto_admin / security_auditor, admin:app from app_admin.
const RULES = [
  { action: "admin.read", plane: "admin", capability: "soc:read" },
  { action: "admin.operate", plane: "admin", capability: "soc:operate" },
  { action: "admin.audit", plane: "admin", capability: "soc:audit" },
  { action: "app_admin.read", plane: "app_admin", capability: "admin:app" },
  { action: "app_admin.write", plane: "app_admin", capability: "admin:app" },
  { action: "app_admin.delete_account", plane: "app_admin", capability: "admin:app" },
  { action: "sandbox.read", plane: "sandbox", capability: "soc:read", roles: ["reader", "operator"], checks: ["same_zone", "owner_or_shared"] },
  { action: "sandbox.write", plane: "sandbox", capability: "soc:read", roles: ["operator"], checks: ["same_zone", "owner"] },
];

/** The capabilities each role brings (the database has the same list in private.crypto_capabilities). */
export const ROLE_CAPABILITIES = {
  crypto_admin: ["soc:read", "soc:operate", "soc:approve", "soc:audit"],
  security_auditor: ["soc:read", "soc:audit"],
  app_admin: ["admin:app"],
};

/** The scope string of a token for these roles, or "" when none of them opens the gateway. */
export function scopeFor(roles) {
  const caps = new Set();
  for (const role of roles ?? []) for (const cap of ROLE_CAPABILITIES[role] ?? []) caps.add(cap);
  return [...caps].join(" ");
}

function modeIncludes(mode, required) {
  return MODES.indexOf(mode) >= MODES.indexOf(required);
}

/**
 * @param {{ plane: string, action: string, subject: string, scope?: string, roles?: string[],
 *           attributes?: Record<string, unknown>, resource?: { owner: string, zone: string, shared_with?: string[] } | null }} input
 * @param {"rbac" | "abac" | "rebac"} mode
 */
export function decide(input, mode = "rebac") {
  const decision = (allow, reason) => ({ allow, reason, policy_id: POLICY_ID, policy_version: POLICY_VERSION, mode });
  if (!MODES.includes(mode)) return decision(false, "unknown_policy_mode");
  const rule = RULES.find(item => item.action === input.action && item.plane === input.plane);
  // Anything the policy does not name is refused.
  if (!rule) return decision(false, "no_matching_rule");
  if (!String(input.scope ?? "").split(" ").includes(rule.capability)) return decision(false, "scope_not_granted");
  if (rule.roles?.length && !rule.roles.some(role => (input.roles ?? []).includes(role))) return decision(false, "role_not_granted");
  for (const name of rule.checks ?? []) {
    const check = CHECKS[name];
    if (modeIncludes(mode, check.mode) && !check.test(input)) return decision(false, check.reason);
  }
  return decision(true, "allowed");
}
