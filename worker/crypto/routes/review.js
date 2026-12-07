import { HttpError, callDb, readBody, sha256Hex } from "../http.js";
import { describeKeys } from "../tokens.js";
import { route } from "./route.js";

// SOC review & two-person approval workflow (migration 0129):
//   - Review /admin & /tournaments/admin operations (unreviewed -> ok | suspicious -> resolved).
//   - List, decide (approve / reject / solo 30-min self-approve with H14), and cancel approvals.
//   - Request early retirement of a signing key still inside its verify overlap window.

const read = { plane: "admin", action: "admin.read" };
const operate = { plane: "admin", action: "admin.operate" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function body(call, maxBytes = 16 * 1024) {
  const { body: parsed, raw } = await readBody(call.request, maxBytes);
  call.event.body_hash = await sha256Hex(raw);
  return parsed;
}

export const reviewRoutes = [
  route("GET", "/crypto/api/review/admin-trail", {
    ...read,
    handler: call => {
      const status = call.url.searchParams.get("status") ?? "unreviewed";
      if (!["unreviewed", "suspicious", "reviewed", "all"].includes(status)) {
        throw new HttpError(400, "invalid_status");
      }
      const limit = Math.min(Math.max(Number(call.url.searchParams.get("limit")) || 50, 1), 200);
      const beforeParam = call.url.searchParams.get("before");
      const before = beforeParam && /^\d+$/.test(beforeParam) ? Number(beforeParam) : null;
      return callDb(call, "crypto_admin_trail", {
        p_status: status,
        p_limit: limit,
        p_before: before,
      });
    },
  }),

  route("POST", "/crypto/api/review/admin-trail", {
    ...operate,
    event: "admin_events_reviewed",
    handler: async call => {
      const { ids, verdict, note = null } = await body(call);
      if (!Array.isArray(ids) || !ids.length || ids.length > 200 || !ids.every(Number.isInteger)) {
        throw new HttpError(400, "event_ids_invalid");
      }
      if (!["ok", "suspicious", "resolved"].includes(verdict)) {
        throw new HttpError(400, "verdict_invalid");
      }
      const trimmed = typeof note === "string" ? note.trim() : "";
      if ((verdict === "suspicious" || verdict === "resolved") && (trimmed.length < 3 || trimmed.length > 300)) {
        throw new HttpError(400, "note_required", "Write a note of 3 to 300 characters.");
      }
      if (verdict === "ok" && trimmed.length > 0 && (trimmed.length < 3 || trimmed.length > 300)) {
        throw new HttpError(400, "note_invalid", "A note must be 3 to 300 characters.");
      }
      return callDb(call, "crypto_review_admin_events", {
        p_ids: ids,
        p_verdict: verdict,
        p_note: trimmed || null,
      });
    },
  }),

  route("GET", "/crypto/api/approvals", {
    ...read,
    handler: call => {
      const status = call.url.searchParams.get("status") ?? "all";
      if (!["pending", "approved", "history", "all"].includes(status)) {
        throw new HttpError(400, "invalid_status");
      }
      return callDb(call, "crypto_list_approvals", { p_status: status });
    },
  }),

  route("POST", /^\/crypto\/api\/approvals\/([0-9a-f-]{36})\/decide$/i, {
    ...operate,
    event: "approval_decided",
    handler: async call => {
      const id = call.params[0];
      if (!UUID.test(id)) throw new HttpError(400, "approval_id_invalid");
      const { decision, note } = await body(call);
      if (!["approve", "reject"].includes(decision)) throw new HttpError(400, "decision_invalid");
      const trimmed = typeof note === "string" ? note.trim() : "";
      if (trimmed.length < 3 || trimmed.length > 300) {
        throw new HttpError(400, "note_required", "Write a note of 3 to 300 characters.");
      }
      return callDb(call, "crypto_decide_approval", {
        p_id: id,
        p_decision: decision,
        p_note: trimmed,
      });
    },
  }),

  route("POST", /^\/crypto\/api\/approvals\/([0-9a-f-]{36})\/cancel$/i, {
    ...operate,
    event: "approval_cancelled",
    handler: call => {
      const id = call.params[0];
      if (!UUID.test(id)) throw new HttpError(400, "approval_id_invalid");
      return callDb(call, "crypto_cancel_approval", { p_id: id });
    },
  }),

  // A two-person request from the console: switching off H6/H10/H14 (0132), granting SOC admin/owner (0136), or activating an ingest source (0137).
  route("POST", "/crypto/api/approvals/request", {
    ...operate,
    event: "approval_requested",
    handler: async call => {
      const { kind, target, reason } = await body(call);
      if (kind !== "rule_disable" && kind !== "soc_role_grant" && kind !== "source_activate") throw new HttpError(400, "approval_kind_invalid");
      if (kind === "rule_disable" && (typeof target !== "string" || !/^H[0-9]{1,2}$/.test(target))) {
        throw new HttpError(400, "approval_target_invalid");
      }
      if (kind === "soc_role_grant" && (typeof target !== "string" || !/^(?:[a-z0-9][a-z0-9-]{1,31}|[0-9a-f-]{36}):[0-9a-f-]{36}:(owner|admin)$/i.test(target))) {
        throw new HttpError(400, "approval_target_invalid");
      }
      if (kind === "source_activate" && (typeof target !== "string" || !/^(?:[a-z0-9][a-z0-9-]{1,31}|[0-9a-f-]{36}):[a-z0-9][a-z0-9._-]{2,63}$/i.test(target))) {
        throw new HttpError(400, "approval_target_invalid");
      }
      const trimmed = typeof reason === "string" ? reason.trim() : "";
      if (trimmed.length < 3 || trimmed.length > 300) {
        throw new HttpError(400, "reason_required", "Write a reason of 3 to 300 characters.");
      }
      return callDb(call, "crypto_request_approval", { p_kind: kind, p_target: target, p_reason: trimmed });
    },
  }),

  route("POST", /^\/crypto\/api\/keys\/([A-Za-z0-9._-]{1,120})\/retire\/request$/, {
    ...operate,
    event: "approval_requested",
    handler: async call => {
      const kid = call.params[0];
      const { reason } = await body(call);
      const trimmed = typeof reason === "string" ? reason.trim() : "";
      if (trimmed.length < 3 || trimmed.length > 300) {
        throw new HttpError(400, "reason_required", "Write a reason of 3 to 300 characters.");
      }
      const keys = await describeKeys(call.env);
      const target = (keys.items ?? []).find(item => item.kid === kid);
      if (!target) throw new HttpError(404, "key_not_found", "No key with this id is accepted now.");
      if (target.status === "active") throw new HttpError(409, "key_still_signing", "Rotate first: the active signing key cannot be retired.");
      if (target.status !== "verify" || !target.verify_until || target.verify_until * 1000 <= Date.now()) {
        throw new HttpError(409, "key_retire_approval_not_needed", "Only a verify-overlap key needs early retirement approval.");
      }
      return callDb(call, "crypto_request_key_retire_approval", {
        p_kid: kid,
        p_reason: trimmed,
      });
    },
  }),
];
