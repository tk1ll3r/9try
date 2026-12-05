import { gwEnabled, gwRequest } from "../gw.js";
import { attestation, HttpError, readBody, rpc, sha256Hex } from "../http.js";
import { route } from "./route.js";

// The App G operational admin plane (/admin): every command from SupabaseAdminRepository passes
// through the 6-stage CryptoTrust PEP (guard -> token -> proof -> quota -> policy -> backend)
// before reaching PostgreSQL with a v2 session-bound HMAC attestation and request id.
//
// Only the exact allow-listed operational (/admin + /tournaments/admin) RPCs and the account-deletion
// proxy are reachable here; any unknown RPC name fails before token/proof checks with 404
// crypto_route_not_found (triggering H8).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Allow-listed read RPCs -> permitted parameter keys. */
export const APP_ADMIN_READ_RPCS = {
  admin_health: [],
  admin_dashboard: ["p_days"],
  admin_analytics: ["p_days"],
  admin_cohorts: ["p_weeks"],
  admin_list_reports: ["p_status"],
  admin_list_members: ["p_query", "p_filter", "p_sort", "p_limit", "p_offset"],
  admin_member: ["p_user"],
  admin_recent_public: ["p_kind", "p_before", "p_limit"],
  admin_recent_feed_posts: ["p_before", "p_limit"],
  admin_list_mutes: [],
  admin_list_feedback: ["p_state", "p_limit"],
  admin_list_groups: ["p_query", "p_filter", "p_limit"],
  admin_list_pins: [],
  admin_push_stats: [],
  admin_list_broadcasts: [],
  admin_system: [],
  admin_list_client_errors: ["p_state"],
  admin_list_challenges: [],
  admin_list_actions: ["p_limit"],
  admin_my_approvals: ["p_target"],
  // Tournament admin desk (/tournaments/admin)
  admin_list_tournament_wallets: [],
  admin_tournament_ledger: ["p_user"],
  get_tournament_game_state: [],
};

/** Allow-listed mutating RPCs -> permitted parameter keys. */
export const APP_ADMIN_WRITE_RPCS = {
  admin_resolve_report: ["p_kind", "p_id", "p_action", "p_mute_minutes"],
  admin_account_action: ["p_user", "p_action", "p_args", "p_reason"],
  admin_bulk_action: ["p_users", "p_action", "p_args", "p_reason"],
  admin_remove_content: ["p_kind", "p_id", "p_reason"],
  admin_pin_content: ["p_kind", "p_id", "p_pinned", "p_reason"],
  admin_post_public_message: ["p_body", "p_pin", "p_reason"],
  mute_public_chat_user: ["p_user_id", "p_minutes", "p_reason"],
  admin_mark_feedback: ["p_ids", "p_read"],
  admin_reply_feedback: ["p_feedback_id", "p_reply"],
  admin_archive_group: ["p_group_id", "p_archive", "p_reason"],
  admin_unpin_content: ["p_kind", "p_id", "p_reason"],
  admin_update_runtime_config: ["p_patch", "p_reason"],
  admin_broadcast: ["p_title", "p_body", "p_path", "p_audience"],
  admin_resolve_error: ["p_fingerprint", "p_resolved"],
  admin_start_challenge: ["p_starts_on", "p_title"],
  admin_cancel_challenge: ["p_id"],
  admin_request_approval: ["p_kind", "p_target", "p_args", "p_reason"],
  admin_cancel_approval: ["p_id"],
  // Tournament admin desk (/tournaments/admin)
  admin_add_tournament_category: ["p_id", "p_name", "p_sport"],
  admin_adjust_tournament_coins: ["p_user", "p_delta", "p_note"],
  admin_delete_tournament_category: ["p_id"],
  admin_rename_tournament_entrant: ["p_category_id", "p_old", "p_new"],
  admin_set_tournament_live_score: ["p_match_id", "p_score"],
  admin_set_tournament_match: ["p_match_id", "p_scheduled_at", "p_court", "p_side_a_name", "p_side_b_name"],
  admin_start_tournament_match: ["p_match_id"],
  admin_unstart_tournament_match: ["p_match_id"],
  admin_update_tournament_category: ["p_id", "p_name", "p_status", "p_play_date", "p_sort"],
  cancel_tournament_bet_market: ["p_match_id"],
  decide_tournament_coin_request: ["p_request_id", "p_approve"],
  lock_tournament_bet_market: ["p_match_id"],
  open_tournament_bet_market: ["p_match_id"],
  save_tournament_result: ["p_match_id", "p_score", "p_winner", "p_descendant_match_ids"],
};

function sanitizeArgs(body, allowedKeys) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "invalid_rpc_args", "RPC arguments must be a JSON object.");
  }
  const allowed = new Set(allowedKeys);
  const clean = {};
  for (const [key, value] of Object.entries(body)) {
    if (!allowed.has(key)) {
      throw new HttpError(400, "rpc_arg_unknown", `Unexpected parameter ${key}.`);
    }
    if (value !== undefined) clean[key] = value;
  }
  return clean;
}

function rpcRoute(name, allowedKeys, { write }) {
  const event = write
    ? "app_admin_write"
    : name === "admin_member"
      ? "app_admin_member_viewed"
      : "app_admin_read";
  return route("POST", `/crypto/api/app-admin/rpc/${name}`, {
    plane: "app_admin",
    action: write ? "app_admin.write" : "app_admin.read",
    event,
    handler: async call => {
      const { body, raw } = await readBody(call.request, 32 * 1024);
      if (write || name === "admin_member") {
        call.event.body_hash = await sha256Hex(raw);
      }
      const args = sanitizeArgs(body, allowedKeys);
      return rpc(call.env, call.supabaseToken, name, args, {
        requestId: call.event.request_id,
        sessionId: call.sessionId,
        subject: call.subject,
      });
    },
  });
}

async function deleteAccountHandler(call) {
  const { body, raw } = await readBody(call.request, 8 * 1024);
  call.event.body_hash = await sha256Hex(raw);
  const user = typeof body?.user === "string" ? body.user.trim() : "";
  const confirm = typeof body?.confirm === "string" ? body.confirm.trim() : "";
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  if (!UUID.test(user) || !confirm || confirm.length > 80 || reason.length < 3 || reason.length > 300) {
    throw new HttpError(400, "invalid_delete_request", "invalid request");
  }

  const headers = {
    apikey: call.env.SUPABASE_PUBLISHABLE_KEY ?? "",
    Authorization: `Bearer ${call.supabaseToken}`,
    "Content-Type": "application/json",
    "X-Crypto-Request-Id": call.event.request_id,
  };
  let payload;
  if (gwEnabled(call.env)) {
    // v3: the Edge Function receives the database call already signed and forwards it unchanged;
    // it deletes the account named in the signed body, so it cannot be pointed at anyone else.
    const signed = await gwRequest(call.env, {
      fn: "admin_prepare_account_deletion",
      args: { p_user: user, p_confirm: confirm, p_reason: reason },
      subject: call.subject,
      sessionId: call.sessionId,
      requestId: call.event.request_id,
    });
    payload = { gw: { body: signed.body, headers: signed.headers } };
  } else {
    // Legacy v2 attestation for the SQL preparation RPC that the Edge Function invokes.
    const attested = await attestation(call.env, call.supabaseToken, "admin_prepare_account_deletion", undefined, {
      sessionId: call.sessionId,
      subject: call.subject,
    });
    if (attested) headers["X-Crypto-Gateway"] = attested;
    payload = { user, confirm, reason };
  }

  let response;
  try {
    response = await fetch(`${call.env.SUPABASE_URL}/functions/v1/admin-delete-account`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
  } catch {
    throw new HttpError(502, "edge_function_unavailable", "The account deletion service is unavailable.");
  }

  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: text.slice(0, 300) }; }
  if (!response.ok) {
    const message = String(data?.error ?? data?.message ?? "account deletion failed");
    if (response.status === 401) throw new HttpError(401, "supabase_token_invalid", message);
    if (/approval_required/i.test(message)) {
      throw new HttpError(403, "approval_required", message);
    }
    if (response.status === 403 || /not allowed|not authorized|session expired/i.test(message)) {
      throw new HttpError(403, "not_authorized", message);
    }
    if (response.status === 400 || response.status === 409) {
      throw new HttpError(response.status, "database_rejected", message);
    }
    throw new HttpError(502, "edge_function_error", "account deletion failed");
  }
  return data ?? { ok: true };
}

export const appAdminRoutes = [
  ...Object.entries(APP_ADMIN_READ_RPCS).map(([name, keys]) => rpcRoute(name, keys, { write: false })),
  ...Object.entries(APP_ADMIN_WRITE_RPCS).map(([name, keys]) => rpcRoute(name, keys, { write: true })),

  route("POST", "/crypto/api/app-admin/delete-account", {
    plane: "app_admin",
    action: "app_admin.delete_account",
    event: "app_admin_delete_account",
    handler: deleteAccountHandler,
  }),

  route("GET", "/crypto/api/app-admin/me", {
    plane: "app_admin",
    action: "app_admin.read",
    event: "app_admin_me",
    handler: async call => ({
      session_id: call.sessionId,
      expires_at: call.claims.exp,
      roles: call.claims.roles ?? [],
      scope: call.claims.scope,
      jkt: call.proof.jkt,
      kid: call.claims.kid,
      alg: call.claims.alg,
    }),
  }),

  route("POST", "/crypto/api/app-admin/sessions/revoke", {
    plane: "app_admin",
    action: "app_admin.write",
    event: "session_revoked",
    handler: async call => {
      const { body, raw } = await readBody(call.request, 4 * 1024);
      call.event.body_hash = await sha256Hex(raw);
      const targetId = typeof body.session_id === "string" && UUID.test(body.session_id) ? body.session_id : call.sessionId;
      await rpc(call.env, call.supabaseToken, "crypto_revoke_session", {
        p_session_id: targetId,
        p_actor_session_id: call.sessionId,
      }, {
        requestId: call.event.request_id,
        sessionId: call.sessionId,
        subject: call.subject,
      });
      return { ok: true, session_id: targetId };
    },
  }),
];
