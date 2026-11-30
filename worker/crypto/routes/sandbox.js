import { HttpError } from "../http.js";
import { decideIn } from "../pep.js";
import { MODES } from "../policy.js";
import { route } from "./route.js";

// A resource with invented data, where every control of the gateway can be exercised without
// touching a real record. The console's Request Studio, the load test and the experiments use it.
//
//   /crypto/api/sandbox/items/:id?profile=p0|p1&as=alice|bob|mallory&mode=rbac|abac|rebac
//
// profile  p0 = bearer token, p1 = DPoP-bound token (same token, same resource)
// as       the invented person the request is made for
// mode     how much of the policy the gateway evaluates
//
// The "backend" below always checks ownership itself, whatever the gateway decided: a gateway that
// lets a request through does not replace the resource server's own object-level check.

export const PERSONAS = {
  alice: { roles: ["reader"], zone: "a" },
  bob: { roles: ["operator"], zone: "b" },
  mallory: { roles: ["reader"], zone: "a" },
};

const OWNERS = ["alice", "bob"];

/**
 * Item n belongs to alice (odd) or bob (even), in its owner's zone. Alice shares items 5, 15, 25, …
 * with mallory, who works in the same zone: sharing never crosses a zone here.
 */
export function sandboxItem(id) {
  const owner = OWNERS[(id - 1) % OWNERS.length];
  return { id, owner, zone: PERSONAS[owner].zone, shared_with: id % 10 === 5 ? ["mallory"] : [] };
}

async function item(call, action) {
  const { url, params } = call;
  const id = Number(params[0]);
  if (!Number.isInteger(id) || id < 1 || id > 1000) throw new HttpError(404, "item_not_found");
  const persona = url.searchParams.get("as") ?? "alice";
  if (!PERSONAS[persona]) throw new HttpError(400, "unknown_persona");
  const mode = url.searchParams.get("mode") ?? "rebac";
  if (!MODES.includes(mode)) throw new HttpError(400, "unknown_policy_mode");
  const resource = sandboxItem(id);

  call.route = { ...call.route, action };
  await decideIn(call, { subject: persona, scope: call.claims.scope, roles: PERSONAS[persona].roles, attributes: { zone: PERSONAS[persona].zone }, resource }, mode);

  const backendAllows = resource.owner === persona || resource.shared_with.includes(persona);
  call.event.backend_object_authz = backendAllows ? "allow" : "deny";
  if (!backendAllows) throw new HttpError(403, "object_access_denied", "The resource server refused this object.", { reason: "backend_not_owner_or_shared" });

  return {
    item: { id, owner: resource.owner, zone: resource.zone },
    persona,
    profile: call.event.token_type === "bearer" ? "p0" : "p1",
    policy: call.decision,
    backend_object_authz: "allow",
  };
}

const pattern = /^\/crypto\/api\/sandbox\/items\/(\d{1,4})$/;

export const sandboxRoutes = [
  route("GET", pattern, { plane: "sandbox", action: "sandbox.read", event: "sandbox_request", handler: call => item(call, "sandbox.read") }),
  route("POST", pattern, { plane: "sandbox", action: "sandbox.write", event: "sandbox_request", handler: call => item(call, "sandbox.write") }),
];
