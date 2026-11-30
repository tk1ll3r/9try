// One entry of the gateway's route table.
//
//   route("GET", "/crypto/api/keys", { plane: "admin", action: "admin.read", handler })
//   route("DELETE", /^\/crypto\/api\/blocks\/([^/]+)$/, { ... })   → the groups arrive as call.params
//
// `plane` picks the checks that run before the handler (see pep.js), `action` is what the policy
// is asked about, and `event` is the name the request gets in the security log.

export function route(method, path, { plane, action, handler, event = "crypto_api_request" }) {
  const match = typeof path === "string"
    ? (requestMethod, requestPath) => (requestMethod === method && requestPath === path ? [] : null)
    : typeof path === "function"
      ? (requestMethod, requestPath) => (path(requestMethod, requestPath) ? [] : null)
      : (requestMethod, requestPath) => (requestMethod === method ? requestPath.match(path)?.slice(1).map(decodeURIComponent) ?? null : null);
  return { method, plane, action, handler, event, match };
}
