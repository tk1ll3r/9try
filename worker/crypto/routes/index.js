import { jwks } from "../tokens.js";
import { adminRoutes } from "./admin.js";
import { appAdminRoutes } from "./appAdmin.js";
import { auditKeysRoute, responseRoutes } from "./response.js";
import { reviewRoutes } from "./review.js";
import { route } from "./route.js";
import { sandboxRoutes } from "./sandbox.js";
import { sessionRoutes } from "./session.js";
import { socRoutes } from "./soc.js";
import { transparencyRoutes } from "./transparency.js";

const publicRoutes = [
  // The public halves of the keys that verify gateway tokens now, including a key in its overlap.
  route("GET", "/crypto/api/.well-known/jwks.json", { plane: "public", action: "public.jwks", event: "jwks_read", handler: call => jwks(call.env) }),
  // The public halves of the keys that signed audit batches, retired ones included.
  auditKeysRoute,
  ...transparencyRoutes,
];

/** Every endpoint of the gateway. A new group of endpoints is one file and one line here. */
export const routes = [...publicRoutes, ...adminRoutes, ...sessionRoutes, ...appAdminRoutes, ...responseRoutes, ...reviewRoutes, ...socRoutes, ...sandboxRoutes];

export function findRoute(method, path) {
  for (const candidate of routes) {
    const params = candidate.match(method, path);
    if (params) return { route: candidate, params };
  }
  return null;
}
