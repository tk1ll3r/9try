import { HttpError, callDb, readBody, sha256Hex } from "../http.js";
import { route } from "./route.js";

// Account administration: the admin reads and changes any account. The gateway checks the shape of
// a change and the database decides it (crypto_account_action): role, operate scope, live session,
// reason, guards, and the record in the chained log.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Action → the fields it takes and their kind. Anything else is refused before the database. */
export const ACCOUNT_ACTIONS = {
  "profile.update": { display_name: "text", username: "text", bio: "text" },
  "profile.clear_avatar": {},
  "role.grant": { role: "text" },
  "role.revoke": { role: "text" },
  "feature.grant": { feature: "text" },
  "feature.revoke": { feature: "text" },
  "friend.add": { other_id: "uuid" },
  "friend.remove": { other_id: "uuid" },
  "relationship.remove": { other_id: "uuid" },
  "block.remove": { other_id: "uuid" },
  "post.delete": { post_id: "uuid" },
  "comment.delete": { comment_id: "uuid" },
  "moment.delete": { moment_id: "uuid" },
  "account.suspend": { hours: "integer" },
  "account.unsuspend": {},
  "account.sign_out": {},
};

export function checkAction(body) {
  const fields = ACCOUNT_ACTIONS[body?.action];
  if (!fields) throw new HttpError(400, "account_action_unknown");
  const args = body.args && typeof body.args === "object" && !Array.isArray(body.args) ? body.args : {};
  const clean = {};
  for (const [name, value] of Object.entries(args)) {
    const kind = fields[name];
    if (!kind) throw new HttpError(400, "account_action_field_unknown", `The field ${name} does not belong to ${body.action}.`);
    const ok = kind === "uuid" ? typeof value === "string" && UUID.test(value)
      : kind === "integer" ? Number.isInteger(value)
        : typeof value === "string" && value.length <= 500;
    if (!ok) throw new HttpError(400, "account_action_field_invalid", `The field ${name} is not valid.`);
    clean[name] = value;
  }
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (reason.length < 3 || reason.length > 300) throw new HttpError(400, "account_reason_required", "Write why, in 3 to 300 characters.");
  return { action: body.action, args: clean, reason };
}

const read = { plane: "admin", action: "admin.accounts.read" };
const write = { plane: "admin", action: "admin.accounts.write" };
const db = callDb;

export const accountRoutes = [
  route("GET", "/crypto/api/accounts", {
    ...read,
    event: "accounts_listed",
    handler: call => {
      const params = call.url.searchParams;
      const filter = params.get("filter") ?? "all";
      if (!["all", "admins", "suspended", "new"].includes(filter)) throw new HttpError(400, "account_filter_unknown");
      return db(call, "crypto_accounts", {
        p_query: (params.get("q") ?? "").slice(0, 120),
        p_filter: filter,
        p_limit: Math.min(Math.max(Number(params.get("limit") ?? 50) || 50, 1), 200),
        p_offset: Math.max(Number(params.get("offset") ?? 0) || 0, 0),
      });
    },
  }),

  route("GET", /^\/crypto\/api\/accounts\/([0-9a-f-]{36})$/, {
    ...read,
    event: "account_viewed",
    handler: call => db(call, "crypto_account", { p_user_id: call.params[0] }),
  }),

  route("POST", /^\/crypto\/api\/accounts\/([0-9a-f-]{36})\/actions$/, {
    ...write,
    event: "account_changed",
    handler: async call => {
      const { body, raw } = await readBody(call.request, 8 * 1024);
      call.event.body_hash = await sha256Hex(raw);
      const { action, args, reason } = checkAction(body);
      return db(call, "crypto_account_action", { p_user_id: call.params[0], p_action: action, p_args: args, p_reason: reason });
    },
  }),
];
