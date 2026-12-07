import { HttpError, callDb, readBody, sha256Hex } from "../http.js";
import { evictSource, ingestEvents } from "../ingest.js";
import { route } from "./route.js";

// Multi-org SOC management, continuous jobs (P2, 0136) and signed log ingestion (P3, 0137).
// Every admin RPC checks gateway attestation v3, an active SOC session, and explicit org membership.

const read = { plane: "admin", action: "admin.read" };
const operate = { plane: "admin", action: "admin.operate" };
const SLUG = /^[a-z0-9][a-z0-9-]{1,31}$/;
const KEYID = /^[a-z0-9][a-z0-9._-]{2,63}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SOC_ROLES = new Set(["owner", "admin", "analyst", "viewer", "auditor"]);
const SOURCE_KINDS = new Set(["forwarder", "envoy", "opa", "keycloak", "spire", "vault", "bridge", "custom"]);
const SOURCE_ALGS = new Set(["ed25519", "ecdsa-p256-sha256"]);
const ALERT_STATUSES = new Set(["open", "triaged", "investigating", "resolved", "closed"]);
const ALERT_FILTERS = new Set(["all", "active", "open", "acknowledged", "triaged", "investigating", "resolved", "closed"]);
const CASE_STATUSES = new Set(["open", "investigating", "contained", "resolved", "closed"]);
const CASE_FILTERS = new Set(["all", "active", "open", "investigating", "contained", "resolved", "closed"]);
const SEVERITIES = new Set(["low", "medium", "high", "critical"]);
const DISPOSITIONS = new Set(["true_positive", "false_positive", "benign", "duplicate"]);
const SLA_FILTERS = new Set(["all", "breached", "ok"]);

function parseBigIntId(raw, code) {
  if (!/^\d{1,18}$/.test(String(raw ?? ""))) throw new HttpError(400, code);
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1) throw new HttpError(400, code);
  return n;
}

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

  // ---- P3: signed external log ingestion & source lifecycle ----
  route("POST", "/crypto/api/ingest/v1/events", {
    plane: "ingest",
    action: "ingest.events",
    event: "ingest_batch_received",
    handler: ingestEvents,
  }),

  route("GET", "/crypto/api/soc/sources", {
    ...read,
    handler: call => {
      const org = orgParam(call.url.searchParams.get("org") ?? "9try");
      return callDb(call, "soc_sources", { p_org: org });
    },
  }),

  route("POST", "/crypto/api/soc/sources", {
    ...operate,
    event: "ingest_source_registered",
    handler: async call => {
      const payload = await body(call);
      const org = orgParam(payload.org ?? "9try");
      const keyid = typeof payload.keyid === "string" ? payload.keyid.trim().toLowerCase() : "";
      const name = typeof payload.name === "string" ? payload.name.trim() : "";
      const kind = typeof payload.kind === "string" ? payload.kind.trim().toLowerCase() : "forwarder";
      const alg = typeof payload.alg === "string" ? payload.alg.trim().toLowerCase() : "ed25519";
      const publicJwk = payload.public_jwk;
      if (!KEYID.test(keyid)) throw new HttpError(400, "source_keyid_invalid");
      if (name.length < 1 || name.length > 80) throw new HttpError(400, "source_name_invalid");
      if (!SOURCE_KINDS.has(kind)) throw new HttpError(400, "source_kind_invalid");
      if (!SOURCE_ALGS.has(alg)) throw new HttpError(400, "source_alg_invalid");
      if (!publicJwk || typeof publicJwk !== "object" || Array.isArray(publicJwk) || "d" in publicJwk) {
        throw new HttpError(400, "source_public_jwk_invalid");
      }
      const dailyQuota = payload.daily_quota === undefined || payload.daily_quota === null
        ? null
        : Number(payload.daily_quota);
      if (dailyQuota !== null && (!Number.isInteger(dailyQuota) || dailyQuota < 100 || dailyQuota > 10_000_000)) {
        throw new HttpError(400, "source_quota_invalid");
      }
      const res = await callDb(call, "soc_register_source", {
        p_org: org,
        p_keyid: keyid,
        p_name: name,
        p_kind: kind,
        p_alg: alg,
        p_public_jwk: publicJwk,
        p_daily_quota: dailyQuota,
      });
      evictSource(keyid);
      return res;
    },
  }),

  route("POST", /^\/crypto\/api\/soc\/sources\/([a-z0-9][a-z0-9._-]{2,63})\/activate$/, {
    ...operate,
    event: "ingest_source_activated",
    handler: async call => {
      const keyid = call.params[0];
      const payload = await body(call);
      const org = orgParam(payload.org ?? "9try");
      const res = await callDb(call, "soc_activate_source", { p_org: org, p_keyid: keyid });
      evictSource(keyid);
      return res;
    },
  }),

  route("POST", /^\/crypto\/api\/soc\/sources\/([a-z0-9][a-z0-9._-]{2,63})\/revoke$/, {
    ...operate,
    event: "ingest_source_revoked",
    handler: async call => {
      const keyid = call.params[0];
      const payload = await body(call);
      const org = orgParam(payload.org ?? "9try");
      const reason = typeof payload.reason === "string" && payload.reason.trim().length >= 3
        ? payload.reason.trim().slice(0, 300)
        : "revoked by operator";
      const res = await callDb(call, "soc_revoke_source", { p_org: org, p_keyid: keyid, p_reason: reason });
      evictSource(keyid);
      return res;
    },
  }),

  route("GET", /^\/crypto\/api\/soc\/sources\/([a-z0-9][a-z0-9._-]{2,63})\/batches$/, {
    ...read,
    handler: call => {
      const keyid = call.params[0];
      const org = orgParam(call.url.searchParams.get("org") ?? "9try");
      const rawLimit = call.url.searchParams.get("limit");
      const limit = rawLimit ? Math.min(Math.max(Number(rawLimit) || 50, 1), 200) : 50;
      return callDb(call, "soc_source_batches", { p_org: org, p_keyid: keyid, p_limit: limit });
    },
  }),

  // ---- P5.1: Alert Queue lifecycle, SLA clocks, and Case management ----
  route("GET", "/crypto/api/soc/alerts", {
    ...read,
    handler: call => {
      const sp = call.url.searchParams;
      const org = orgParam(sp.get("org") ?? "9try");
      const status = sp.get("status");
      const severity = sp.get("severity");
      const assignee = sp.get("assignee");
      const sla = sp.get("sla");
      const rawLimit = sp.get("limit");
      if (status && !ALERT_FILTERS.has(status)) throw new HttpError(400, "status_invalid");
      if (severity && severity !== "all" && !SEVERITIES.has(severity)) throw new HttpError(400, "severity_invalid");
      if (assignee && assignee !== "all" && assignee !== "me" && assignee !== "unassigned" && !UUID.test(assignee)) {
        throw new HttpError(400, "assignee_invalid");
      }
      if (sla && !SLA_FILTERS.has(sla)) throw new HttpError(400, "sla_invalid");
      const limit = rawLimit ? Math.min(Math.max(Number(rawLimit) || 100, 1), 500) : 100;
      return callDb(call, "soc_alert_queue", {
        p_org: org,
        p_status: status || null,
        p_severity: severity || null,
        p_assignee: assignee || null,
        p_sla: sla || null,
        p_limit: limit,
      });
    },
  }),

  route("POST", /^\/crypto\/api\/soc\/alerts\/(\d{1,18})$/, {
    ...operate,
    event: "soc_alert_updated",
    handler: async call => {
      const alertId = parseBigIntId(call.params[0], "alert_id_invalid");
      const payload = await body(call);
      const org = orgParam(payload.org ?? "9try");
      const status = payload.status === undefined || payload.status === null ? null : String(payload.status);
      const disposition = payload.disposition === undefined || payload.disposition === null ? null : String(payload.disposition);
      const assigneeId = payload.assignee_id === undefined || payload.assignee_id === null || payload.assignee_id === ""
        ? null
        : String(payload.assignee_id);
      const clearAssignee = payload.clear_assignee === true || payload.assignee_id === "";
      const note = typeof payload.note === "string" ? payload.note.trim() : null;
      if (status !== null && !ALERT_STATUSES.has(status)) throw new HttpError(400, "status_invalid");
      if (disposition !== null && !DISPOSITIONS.has(disposition)) throw new HttpError(400, "disposition_invalid");
      if (assigneeId !== null && !UUID.test(assigneeId)) throw new HttpError(400, "assignee_invalid");
      if (note !== null && note.length > 500) throw new HttpError(400, "note_too_long");
      return callDb(call, "soc_update_alert", {
        p_org: org,
        p_alert_id: alertId,
        p_status: status,
        p_disposition: disposition,
        p_assignee_id: assigneeId,
        p_clear_assignee: clearAssignee,
        p_note: note,
      });
    },
  }),

  route("GET", "/crypto/api/soc/cases", {
    ...read,
    handler: call => {
      const sp = call.url.searchParams;
      const org = orgParam(sp.get("org") ?? "9try");
      const status = sp.get("status");
      const severity = sp.get("severity");
      const rawLimit = sp.get("limit");
      if (status && !CASE_FILTERS.has(status)) throw new HttpError(400, "status_invalid");
      if (severity && severity !== "all" && !SEVERITIES.has(severity)) throw new HttpError(400, "severity_invalid");
      const limit = rawLimit ? Math.min(Math.max(Number(rawLimit) || 100, 1), 200) : 100;
      return callDb(call, "soc_cases", {
        p_org: org,
        p_status: status || null,
        p_severity: severity || null,
        p_limit: limit,
      });
    },
  }),

  route("POST", "/crypto/api/soc/cases", {
    ...operate,
    event: "soc_case_created",
    handler: async call => {
      const payload = await body(call);
      const org = orgParam(payload.org ?? "9try");
      const title = typeof payload.title === "string" ? payload.title.trim() : "";
      const severity = payload.severity === undefined || payload.severity === null ? "medium" : String(payload.severity);
      const summary = typeof payload.summary === "string" ? payload.summary.trim() : null;
      const assigneeId = payload.assignee_id === undefined || payload.assignee_id === null || payload.assignee_id === ""
        ? null
        : String(payload.assignee_id);
      if (title.length < 3 || title.length > 200) throw new HttpError(400, "case_title_invalid");
      if (!SEVERITIES.has(severity)) throw new HttpError(400, "severity_invalid");
      if (summary !== null && summary.length > 2000) throw new HttpError(400, "summary_too_long");
      if (assigneeId !== null && !UUID.test(assigneeId)) throw new HttpError(400, "assignee_invalid");
      let alertIds = null;
      if (Array.isArray(payload.alert_ids)) {
        if (payload.alert_ids.length > 100) throw new HttpError(400, "too_many_alerts");
        alertIds = payload.alert_ids.map(id => parseBigIntId(id, "alert_id_invalid"));
      }
      return callDb(call, "soc_create_case", {
        p_org: org,
        p_title: title,
        p_severity: severity,
        p_alert_ids: alertIds,
        p_assignee_id: assigneeId,
        p_summary: summary,
      });
    },
  }),

  route("GET", /^\/crypto\/api\/soc\/cases\/(\d{1,18})$/, {
    ...read,
    handler: call => {
      const caseId = parseBigIntId(call.params[0], "case_id_invalid");
      const org = orgParam(call.url.searchParams.get("org") ?? "9try");
      return callDb(call, "soc_case_detail", { p_org: org, p_case_id: caseId });
    },
  }),

  route("POST", /^\/crypto\/api\/soc\/cases\/(\d{1,18})$/, {
    ...operate,
    event: "soc_case_updated",
    handler: async call => {
      const caseId = parseBigIntId(call.params[0], "case_id_invalid");
      const payload = await body(call);
      const org = orgParam(payload.org ?? "9try");
      const status = payload.status === undefined || payload.status === null ? null : String(payload.status);
      const severity = payload.severity === undefined || payload.severity === null ? null : String(payload.severity);
      const disposition = payload.disposition === undefined || payload.disposition === null ? null : String(payload.disposition);
      const assigneeId = payload.assignee_id === undefined || payload.assignee_id === null || payload.assignee_id === ""
        ? null
        : String(payload.assignee_id);
      const clearAssignee = payload.clear_assignee === true || payload.assignee_id === "";
      const title = typeof payload.title === "string" ? payload.title.trim() : null;
      const summary = typeof payload.summary === "string" ? payload.summary.trim() : null;
      const note = typeof payload.note === "string" ? payload.note.trim() : null;
      if (status !== null && !CASE_STATUSES.has(status)) throw new HttpError(400, "status_invalid");
      if (severity !== null && !SEVERITIES.has(severity)) throw new HttpError(400, "severity_invalid");
      if (disposition !== null && !DISPOSITIONS.has(disposition)) throw new HttpError(400, "disposition_invalid");
      if (assigneeId !== null && !UUID.test(assigneeId)) throw new HttpError(400, "assignee_invalid");
      if (title !== null && (title.length < 3 || title.length > 200)) throw new HttpError(400, "case_title_invalid");
      if (note !== null && note.length > 2000) throw new HttpError(400, "note_too_long");
      return callDb(call, "soc_update_case", {
        p_org: org,
        p_case_id: caseId,
        p_status: status,
        p_severity: severity,
        p_disposition: disposition,
        p_assignee_id: assigneeId,
        p_clear_assignee: clearAssignee,
        p_title: title,
        p_summary: summary,
        p_note: note,
      });
    },
  }),

  route("POST", /^\/crypto\/api\/soc\/cases\/(\d{1,18})\/notes$/, {
    ...operate,
    event: "soc_case_note_added",
    handler: async call => {
      const caseId = parseBigIntId(call.params[0], "case_id_invalid");
      const payload = await body(call);
      const org = orgParam(payload.org ?? "9try");
      const text = typeof payload.body === "string" ? payload.body.trim() : "";
      if (text.length < 1 || text.length > 2000) throw new HttpError(400, "note_body_invalid");
      return callDb(call, "soc_add_case_note", { p_org: org, p_case_id: caseId, p_body: text });
    },
  }),

  route("POST", /^\/crypto\/api\/soc\/cases\/(\d{1,18})\/alerts$/, {
    ...operate,
    event: "soc_case_alert_linked",
    handler: async call => {
      const caseId = parseBigIntId(call.params[0], "case_id_invalid");
      const payload = await body(call);
      const org = orgParam(payload.org ?? "9try");
      const alertId = parseBigIntId(payload.alert_id, "alert_id_invalid");
      const unlink = payload.unlink === true;
      return callDb(call, "soc_link_case_alert", { p_org: org, p_case_id: caseId, p_alert_id: alertId, p_unlink: unlink });
    },
  }),
];
