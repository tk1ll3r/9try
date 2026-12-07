// Independent backend object/function/attribute authorization (BOLA / BFLA / ABAC) for Topic 09
// workload fixtures (service-a, service-b). Evaluated locally by the workload regardless of what
// the gateway/OPA decided — catches misconfigured gateway policy bundles (S6 escalation drill).

export function checkBackendObjectAuthz({ service, itemId, method, principal, roles, zone, data }) {
  const ref = `${service}:${itemId}`;
  const owner = data.owners?.[ref] ?? null;
  const serviceZone = data.zones?.[service] ?? null;
  const roleSet = new Set(Array.isArray(roles) ? roles : []);
  const isRead = method === "GET" || method === "HEAD";
  const isWrite = ["POST", "PUT", "PATCH", "DELETE"].includes(method);

  if (!isRead && !isWrite) {
    return { allow: false, code: "denied_method", reason: "backend_method_not_allowed" };
  }
  if (!owner || !serviceZone) {
    return { allow: false, code: "denied_unknown_object", reason: "backend_object_not_found" };
  }
  if (roleSet.has("platform-admin")) {
    return { allow: true, code: "allowed_admin", reason: "backend_platform_admin" };
  }
  if (roleSet.has("operator")) {
    if (zone && zone === serviceZone) {
      return { allow: true, code: "allowed_abac_zone", reason: "backend_operator_zone_match" };
    }
    return { allow: false, code: "denied_abac", reason: "backend_zone_mismatch" };
  }
  if (roleSet.has("reader")) {
    if (!isRead) {
      return { allow: false, code: "denied_bfla", reason: "backend_reader_write_forbidden" };
    }
    const rels = data.relationships?.[principal] ?? [];
    if (principal && (owner === principal || rels.includes(ref))) {
      return { allow: true, code: owner === principal ? "allowed_owner" : "allowed_relationship", reason: "backend_object_allowed" };
    }
    return { allow: false, code: "denied_bola", reason: "backend_not_owner_or_shared" };
  }
  return { allow: false, code: "denied_no_role", reason: "backend_role_missing" };
}
