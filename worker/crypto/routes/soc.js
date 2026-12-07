import { HttpError, callDb, readBody, sha256Hex } from "../http.js";
import { route } from "./route.js";

// Multi-org SOC management & continuous job routes (P2, migration 0136).
// Every RPC checks gateway attestation v3, an active SOC session, and explicit org membership in DB.

const read = { plane: "admin", action: "admin.read" };
const operate = { plane: "admin", action: "admin.operate" };
const SLUG = /^[a-z0-9][a-z0-9-]{1,31}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SOC_ROLES = new Set(["owner", "admin", "analyst", "viewer", "auditor"]);

async function body(call, maxBytes = 16 * 1024) {
  const { body: parsed, raw } = await readBody(call.request, maxBytes);
  call.event.body_hash = await sha256Hex(raw);
  return parsed;
}

function orgParam(raw, fallback = "9try") {
  const value = (raw ?? fallback).trim().toLowerCase();
  if (!SLUG.test(value)) throw new HttpError(400, "invalid_org");
  return value;
}

export const socRoutes = [
  route("GET", "/crypto/api/soc/orgs", {
    ...read,
    handler: call => callDb(call, "soc_my_orgs"),
  }),

  route("GET", /^\/crypto\/api\/soc\/orgs\/([a-z0-9][a-z0-9-]{1,31})\/members$/, {
    ...read,
    handler: call => callDb(call, "soc_org_members", { p_org: orgParam(call.params[0]) }),
  }),

  route("POST", /^\/crypto\/api\/soc\/orgs\/([a-z0-9][a-z0-9-]{1,31})\/members$/, {
    ...operate,
    event: "soc_member_changed",
    handler: async call => {
      const org = orgParam(call.params[0]);
      const { user_id: userId, role = "viewer", revoke = false } = await body(call);
      if (typeof userId !== "string" || !UUID.test(userId)) throw new HttpError(400, "user_id_invalid");
      if (typeof revoke !== "boolean") throw new HttpError(400, "revoke_invalid");
      if (!revoke && (typeof role !== "string" || !SOC_ROLES.has(role))) throw new HttpError(400, "role_invalid");
      return callDb(call, "soc_set_member", {
        p_org: org,
        p_user_id: userId,
        p_role: revoke ? "viewer" : role,
        p_revoke: revoke,
      });
    },
  }),

  route("GET", "/crypto/api/soc/jobs", {
    ...read,
    handler: call => {
      const org = orgParam(call.url.searchParams.get("org") ?? "9try");
      return callDb(call, "soc_jobs", { p_org: org });
    },
  }),

  route("POST", "/crypto/api/soc/hunts/run", {
    ...operate,
    event: "soc_hunts_run",
    handler: async call => {
      const payload = await body(call);
      const org = orgParam(payload.org ?? "9try");
      const rawWindow = payload.window_seconds;
      const windowSeconds = rawWindow === undefined ? 86_400 : Math.min(Math.max(Number(rawWindow) || 86_400, 300), 7 * 86_400);
      return callDb(call, "soc_run_hunts_now", { p_org: org, p_window_seconds: windowSeconds });
    },
  }),
];
