import type { Session, SupabaseClient } from "@supabase/supabase-js";
import type {
  AccessState,
  AdminHealthSummary,
  AdminTrailPage,
  ApprovalItem,
  ApprovalsList,
  Audit,
  AuditKey,
  AuditPending,
  BatchCheck,
  Benchmarks,
  ChainVerification,
  Detections,
  EdgeTelemetry,
  Evidence,
  EvidenceRecord,
  Lab,
  Me,
  Overview,
  PasskeysList,
  SecurityEvent,
  SiemDetectionsPage,
  SiemEventsPage,
  SiemBenchmarksPage,
  SiemDatasetJob,
  SiemDatasetsPage,
  SiemSummary,
  SocAlertQueueResponse,
  SocCaseDetailResponse,
  SocCaseNote,
  SocCasesResponse,
  SocCreateCaseInput,
  SocJobsResponse,
  SocMembersResponse,
  SocOrgsResponse,
  SocRegisterSourceInput,
  SocSource,
  SocSourceBatchesResponse,
  SocSourcesResponse,
  SocUpdateAlertInput,
  SocUpdateCaseInput,
  SweepResult,
  Telemetry,
  Traceability,
} from "../domain/CryptoGateway";
import { STEPS, type Exchange, type GuardState, type KeyState, type RawRequest, type RequestPort, type StepName, type TraceStep } from "../domain/Exchange";
import type { RunDetail, RunDraft, RunList } from "../domain/Run";
import { DpopSession } from "./DpopSession";

export class CryptoApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId: string | null = null,
  ) {
    super(message);
    this.name = "CryptoApiError";
  }
}

interface AdminSession {
  token: string;
  expiresAt: number;
  sessionId: string;
  supabaseToken: string;
}

function parseTrace(header: string | null): TraceStep[] {
  try {
    const steps = JSON.parse(header ?? "[]") as TraceStep[];
    return Array.isArray(steps) ? steps.filter(item => (STEPS as readonly string[]).includes(item.step as StepName)) : [];
  } catch {
    return [];
  }
}

/**
 * The browser side of the CryptoTrust admin plane.
 *
 * It holds a short-lived ES256 token from the Worker and a per-page P-256 DPoP key. The Supabase
 * access token is sent separately so the Worker can prove that the same person is behind both
 * credentials; the database still checks the admin role and session on every RPC.
 */
export class CryptoGatewayClient implements RequestPort {
  private admin: AdminSession | null = null;
  private minting: Promise<AdminSession> | null = null;
  private sandbox: { token: string; expiresAt: number; adminToken: string } | null = null;
  private dpopNonce: string | null = null;
  private refreshing: Promise<Session> | null = null;
  readonly dpop = new DpopSession();

  constructor(private readonly db: SupabaseClient) {}

  dispose() {
    this.admin = null;
    this.dpop.reset();
  }

  overview() { return this.request<Overview>("/crypto/api/overview"); }

  access() { return this.request<AccessState>("/crypto/api/access"); }

  telemetry(from?: string, to?: string) {
    return this.request<Telemetry>(this.withQuery("/crypto/api/telemetry", { from, to }));
  }

  edgeTelemetry(from?: number, to?: number) {
    return this.request<EdgeTelemetry>(this.withQuery("/crypto/api/edge-telemetry", {
      from: from === undefined ? undefined : String(from),
      to: to === undefined ? undefined : String(to),
    }));
  }

  detections(status?: string) {
    return this.request<Detections>(this.withQuery("/crypto/api/detections", { status }));
  }

  siemSummary(from?: string, to?: string) {
    return this.request<SiemSummary>(this.withQuery("/crypto/api/siem/summary", { from, to }));
  }

  siemEvents(filters: { from?: string; to?: string; source?: string; decision?: string; requestId?: string; after?: string; limit?: number } = {}) {
    return this.request<SiemEventsPage>(this.withQuery("/crypto/api/siem/events", {
      from: filters.from,
      to: filters.to,
      source: filters.source,
      decision: filters.decision,
      request_id: filters.requestId,
      after: filters.after,
      limit: filters.limit === undefined ? undefined : String(filters.limit),
    }));
  }

  siemDetections(filters: { from?: string; to?: string; status?: string; severity?: string; ruleId?: string; after?: string; limit?: number } = {}) {
    return this.request<SiemDetectionsPage>(this.withQuery("/crypto/api/siem/detections", {
      from: filters.from,
      to: filters.to,
      status: filters.status,
      severity: filters.severity,
      rule_id: filters.ruleId,
      after: filters.after,
      limit: filters.limit === undefined ? undefined : String(filters.limit),
    }));
  }

  siemBenchmarks(filters: { from?: string; to?: string; profile?: string; after?: string; limit?: number } = {}) {
    return this.request<SiemBenchmarksPage>(this.withQuery("/crypto/api/siem/benchmarks", {
      from: filters.from,
      to: filters.to,
      profile: filters.profile,
      after: filters.after,
      limit: filters.limit === undefined ? undefined : String(filters.limit),
    }));
  }

  siemDatasets(filters: { from?: string; to?: string; after?: string; limit?: number } = {}) {
    return this.request<SiemDatasetsPage>(this.withQuery("/crypto/api/siem/datasets", {
      from: filters.from,
      to: filters.to,
      after: filters.after,
      limit: filters.limit === undefined ? undefined : String(filters.limit),
    }));
  }

  generateDataset(input: { sample_count: number; seed: number; condition: string }) {
    return this.request<{ job_id: string; status: "running"; profile: string }>("/crypto/api/siem/generate", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  datasetJob(jobId: string) {
    return this.request<SiemDatasetJob>(`/crypto/api/siem/generate/${encodeURIComponent(jobId)}`);
  }

  ackDetection(id: number) {
    return this.request<unknown>("/crypto/api/detections/ack", {
      method: "POST",
      body: JSON.stringify({ detection_id: id }),
    });
  }

  revokeSession(id: string) {
    return this.request<unknown>("/crypto/api/sessions/revoke", {
      method: "POST",
      body: JSON.stringify({ session_id: id }),
    });
  }

  verifyChain() { return this.request<ChainVerification>("/crypto/api/verify"); }

  lab() { return this.request<Lab>("/crypto/api/lab"); }

  benchmarks() { return this.request<Benchmarks>("/crypto/api/benchmarks"); }

  traceability() { return this.request<Traceability>("/crypto/api/traceability"); }

  audit() { return this.request<Audit>("/crypto/api/audit"); }

  evidence() { return this.request<Evidence>("/crypto/api/evidence"); }

  me() { return this.request<Me>("/crypto/api/me"); }

  guard() { return this.request<GuardState>("/crypto/api/blocks"); }

  block(key: string, seconds: number, reason: string) {
    return this.request<{ ok: boolean; until: number }>("/crypto/api/blocks", { method: "POST", body: JSON.stringify({ key, seconds, reason }) });
  }

  unblock(key: string) {
    return this.request<{ ok: boolean }>(`/crypto/api/blocks/${encodeURIComponent(key)}`, { method: "DELETE" });
  }

  keys() { return this.request<KeyState>("/crypto/api/keys"); }

  async rotateKey(alg: string) {
    const result = await this.request<{ ok: boolean; kid: string; alg: string; verify_until: number }>("/crypto/api/keys/rotate", { method: "POST", body: JSON.stringify({ alg }) });
    // The next request asks for a token signed by the new key.
    this.admin = null;
    return result;
  }

  recordRun(run: RunDraft) {
    return this.request<{ run_id: string }>("/crypto/api/runs", { method: "POST", body: JSON.stringify({ run }) });
  }

  runs() { return this.request<RunList>("/crypto/api/runs"); }

  run(id: string) { return this.request<RunDetail>(`/crypto/api/runs/${encodeURIComponent(id)}`); }

  edgeEvents(filters: { requestId?: string; plane?: string; decision?: string; limit?: number } = {}) {
    return this.request<{ items: SecurityEvent[] }>(this.withQuery("/crypto/api/edge-events", {
      request_id: filters.requestId,
      plane: filters.plane,
      decision: filters.decision,
      limit: filters.limit === undefined ? undefined : String(filters.limit),
    }));
  }

  // ---- detection and response ----

  sweepDetections(options: { windowSeconds?: number; seal?: boolean } = {}) {
    return this.request<SweepResult>("/crypto/api/detections/sweep", { method: "POST", body: JSON.stringify({ window_seconds: options.windowSeconds, seal: options.seal }) });
  }

  closeDetections(ids: number[], resolution: string) {
    return this.request<{ closed: number; ids: number[] }>("/crypto/api/detections/close", { method: "POST", body: JSON.stringify({ ids, resolution }) });
  }

  setRule(id: string, enabled: boolean) {
    return this.request<{ rule_id: string; enabled: boolean }>(`/crypto/api/detections/rules/${encodeURIComponent(id)}`, { method: "POST", body: JSON.stringify({ enabled }) });
  }

  auditPending() { return this.request<AuditPending>("/crypto/api/audit/pending"); }

  sealAudit() {
    return this.request<{ sealed: number; batches: { id: string; from_event_id: number; to_event_id: number; count: number; root_hash: string; kid: string }[] }>("/crypto/api/audit/seal", { method: "POST", body: "{}" });
  }

  signTreeHead() {
    return this.request<{ signed: boolean; unchanged?: boolean; sth: { tree_size: number; root_hash: string; timestamp_ms: number; kid: string; alg: string } | null }>("/crypto/api/audit/sth", { method: "POST", body: "{}" });
  }

  exportAudit(from = 0, limit = 1000) {
    return this.request<Record<string, unknown>>(this.withQuery("/crypto/api/audit/export", { from: String(from), limit: String(limit) }));
  }

  verifyBatch(id: string) {
    return this.request<BatchCheck>(`/crypto/api/audit/batches/${encodeURIComponent(id)}/verify`, { method: "POST", body: "{}" });
  }

  /** Public: the audit keys, as anyone checking a batch offline would read them. */
  async auditKeys() {
    const response = await fetch("/crypto/api/.well-known/audit-keys.json", { cache: "no-store" });
    return this.read<{ keys: AuditKey[] }>(response);
  }

  rotateAuditKey(alg: string) {
    return this.request<{ ok: boolean; kid: string; alg: string }>("/crypto/api/audit/keys/rotate", { method: "POST", body: JSON.stringify({ alg }) });
  }

  async retireKey(kid: string) {
    const result = await this.request<{ ok: boolean; kid: string }>(`/crypto/api/keys/${encodeURIComponent(kid)}/retire`, { method: "POST", body: "{}" });
    // A token of the retired key is refused from now on; take one of the signing key.
    this.admin = null;
    return result;
  }

  requestKeyRetire(kid: string, reason: string) {
    return this.request<ApprovalItem>(`/crypto/api/keys/${encodeURIComponent(kid)}/retire/request`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  }

  revokeOtherSessions() { return this.request<{ revoked: number }>("/crypto/api/sessions/revoke-others", { method: "POST", body: "{}" }); }

  recordEvidence(item: EvidenceRecord) {
    return this.request<{ id: string; event_id: number }>("/crypto/api/evidence", { method: "POST", body: JSON.stringify(item) });
  }

  adminTrail(filters: { status?: "unreviewed" | "suspicious" | "reviewed" | "all"; limit?: number; before?: number } = {}) {
    return this.request<AdminTrailPage>(this.withQuery("/crypto/api/review/admin-trail", {
      status: filters.status,
      limit: filters.limit === undefined ? undefined : String(filters.limit),
      before: filters.before === undefined ? undefined : String(filters.before),
    }));
  }

  reviewAdminEvents(ids: number[], verdict: "ok" | "suspicious" | "resolved", note?: string) {
    return this.request<{ updated: number; verdict: string; event_id: number }>("/crypto/api/review/admin-trail", {
      method: "POST",
      body: JSON.stringify({ ids, verdict, note }),
    });
  }

  approvals(status: "pending" | "approved" | "history" | "all" = "all") {
    return this.request<ApprovalsList>(this.withQuery("/crypto/api/approvals", { status }));
  }

  async decideApproval(id: string, decision: "approve" | "reject", note: string) {
    try {
      return await this.request<ApprovalItem>(`/crypto/api/approvals/${encodeURIComponent(id)}/decide`, {
        method: "POST",
        body: JSON.stringify({ decision, note }),
      });
    } catch (error) {
      if (error instanceof CryptoApiError && error.code === "stepup_fresh_required") {
        await this.reauthSession();
        return this.request<ApprovalItem>(`/crypto/api/approvals/${encodeURIComponent(id)}/decide`, {
          method: "POST",
          body: JSON.stringify({ decision, note }),
        });
      }
      throw error;
    }
  }

  passkeys() {
    return this.request<PasskeysList>("/crypto/api/passkeys");
  }

  async registerPasskey(label: string) {
    const supabase = await this.supabaseSession();
    const { createPasskeyCredential } = await import("../../../kernel/webauthn");
    const challenge = await this.mintPost<import("../../../kernel/webauthn").StepupChallengeResponse>(supabase, "/crypto/api/session/challenge", { mode: "register" });
    const registration = await createPasskeyCredential(challenge, {
      id: supabase.user.id,
      name: supabase.user.email ?? supabase.user.id,
      displayName: supabase.user.email ?? "SOC Admin",
    });
    return this.mintPost<{ id: string; credential_id: string; alg: string; label: string; created_at: string }>(supabase, "/crypto/api/passkeys/register", {
      challenge: challenge.challenge,
      ...registration,
      label: label.trim() || "Passkey",
      session_id: this.admin?.sessionId ?? null,
    });
  }

  revokePasskey(id: string) {
    return this.request<{ id: string; revoked: boolean }>(`/crypto/api/passkeys/${encodeURIComponent(id)}`, { method: "DELETE" });
  }

  socOrgs() {
    return this.request<SocOrgsResponse>("/crypto/api/soc/orgs");
  }

  socOrgMembers(org: string) {
    return this.request<SocMembersResponse>(`/crypto/api/soc/orgs/${encodeURIComponent(org)}/members`);
  }

  async socSetMember(org: string, input: { user_id: string; role: string; revoke?: boolean }) {
    const path = `/crypto/api/soc/orgs/${encodeURIComponent(org)}/members`;
    const body = JSON.stringify(input);
    try {
      return await this.request<{ org: string; user_id: string; role: string; revoked_at: string | null }>(path, { method: "POST", body });
    } catch (error) {
      if (error instanceof CryptoApiError && error.code === "stepup_fresh_required") {
        await this.reauthSession();
        return this.request<{ org: string; user_id: string; role: string; revoked_at: string | null }>(path, { method: "POST", body });
      }
      throw error;
    }
  }

  socJobs(org = "9try") {
    return this.request<SocJobsResponse>(this.withQuery("/crypto/api/soc/jobs", { org }));
  }

  runSocHunts(org = "9try", windowSeconds?: number) {
    return this.request<SweepResult & { org?: string }>("/crypto/api/soc/hunts/run", {
      method: "POST",
      body: JSON.stringify({ org, ...(windowSeconds === undefined ? {} : { window_seconds: windowSeconds }) }),
    });
  }

  requestApproval(kind: "rule_disable" | "soc_role_grant" | "source_activate", target: string, reason: string) {
    return this.request<ApprovalItem>("/crypto/api/approvals/request", {
      method: "POST",
      body: JSON.stringify({ kind, target, reason }),
    });
  }

  socSources(org = "9try") {
    return this.request<SocSourcesResponse>(this.withQuery("/crypto/api/soc/sources", { org }));
  }

  registerSocSource(input: SocRegisterSourceInput) {
    return this.request<SocSource>("/crypto/api/soc/sources", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  activateSocSource(org: string, keyid: string) {
    return this.request<{ id: string; org: string; keyid: string; state: string; approval_id: string | null; activated_at: string }>(
      `/crypto/api/soc/sources/${encodeURIComponent(keyid)}/activate`,
      { method: "POST", body: JSON.stringify({ org }) },
    );
  }

  revokeSocSource(org: string, keyid: string, reason: string) {
    return this.request<{ id: string; org: string; keyid: string; state: string; revoked_at: string }>(
      `/crypto/api/soc/sources/${encodeURIComponent(keyid)}/revoke`,
      { method: "POST", body: JSON.stringify({ org, reason }) },
    );
  }

  socSourceBatches(org: string, keyid: string, limit = 50) {
    return this.request<SocSourceBatchesResponse>(
      this.withQuery(`/crypto/api/soc/sources/${encodeURIComponent(keyid)}/batches`, { org, limit: String(limit) }),
    );
  }

  // ---- P5.1: Alert Queue & Cases ----

  socAlertQueue(filters: { org?: string; status?: string; severity?: string; assignee?: string; sla?: string; limit?: number } = {}) {
    return this.request<SocAlertQueueResponse>(
      this.withQuery("/crypto/api/soc/alerts", {
        org: filters.org ?? "9try",
        status: filters.status,
        severity: filters.severity,
        assignee: filters.assignee,
        sla: filters.sla,
        limit: filters.limit === undefined ? undefined : String(filters.limit),
      }),
    );
  }

  socUpdateAlert(id: number, input: SocUpdateAlertInput) {
    return this.request<{ id: number; status: string; disposition: string | null; assignee_id: string | null; reopen_count: number }>(
      `/crypto/api/soc/alerts/${id}`,
      { method: "POST", body: JSON.stringify(input) },
    );
  }

  socCases(filters: { org?: string; status?: string; severity?: string; limit?: number } = {}) {
    return this.request<SocCasesResponse>(
      this.withQuery("/crypto/api/soc/cases", {
        org: filters.org ?? "9try",
        status: filters.status,
        severity: filters.severity,
        limit: filters.limit === undefined ? undefined : String(filters.limit),
      }),
    );
  }

  socCaseDetail(org: string, id: number) {
    return this.request<SocCaseDetailResponse>(
      this.withQuery(`/crypto/api/soc/cases/${id}`, { org }),
    );
  }

  socCreateCase(input: SocCreateCaseInput) {
    return this.request<{ id: number; code: string; title: string; severity: string; status: string; alert_count: number }>(
      "/crypto/api/soc/cases",
      { method: "POST", body: JSON.stringify(input) },
    );
  }

  socUpdateCase(id: number, input: SocUpdateCaseInput) {
    return this.request<{ id: number; code: string; status: string; disposition: string | null; reopen_count: number }>(
      `/crypto/api/soc/cases/${id}`,
      { method: "POST", body: JSON.stringify(input) },
    );
  }

  socAddCaseNote(id: number, org: string, body: string) {
    return this.request<SocCaseNote>(
      `/crypto/api/soc/cases/${id}/notes`,
      { method: "POST", body: JSON.stringify({ org, body }) },
    );
  }

  socLinkCaseAlert(id: number, org: string, alertId: number, unlink = false) {
    return this.request<{ case_id: number; code: string; alert_id: number; linked: boolean }>(
      `/crypto/api/soc/cases/${id}/alerts`,
      { method: "POST", body: JSON.stringify({ org, alert_id: alertId, unlink }) },
    );
  }

  private async reauthSession(): Promise<void> {
    const supabase = await this.supabaseSession();
    const { getPasskeyAssertion } = await import("../../../kernel/webauthn");
    const challenge = await this.mintPost<import("../../../kernel/webauthn").StepupChallengeResponse>(supabase, "/crypto/api/session/challenge", { mode: "authenticate" });
    const assertion = await getPasskeyAssertion(challenge);
    const body = await this.mintPost<{ token?: string; expires_in?: number; session_id?: string }>(supabase, "/crypto/api/session", {
      challenge: challenge.challenge,
      ...assertion,
      session_id: this.admin?.sessionId ?? null,
    });
    if (body.token && body.expires_in && body.session_id) {
      this.admin = {
        token: body.token,
        expiresAt: Date.now() + body.expires_in * 1000,
        sessionId: body.session_id,
        supabaseToken: supabase.access_token,
      };
    }
  }

  cancelApproval(id: string) {
    return this.request<ApprovalItem>(`/crypto/api/approvals/${encodeURIComponent(id)}/cancel`, {
      method: "POST",
      body: "{}",
    });
  }

  async adminHealth(): Promise<AdminHealthSummary> {
    const row = await this.request<Record<string, unknown>>("/crypto/api/app-admin/rpc/admin_health", {
      method: "POST",
      body: "{}",
    });
    const num = (key: string) => Number(row?.[key] ?? 0) || 0;
    return {
      users: num("users"),
      openReports: num("open_reports"),
      unreadFeedback: num("unread_feedback"),
      errors24h: num("errors_24h"),
      errorKinds24h: num("error_kinds_24h"),
      suspendedUsers: num("suspended_users"),
      adminsCount: row?.admins_count != null ? num("admins_count") : undefined,
      cryptoAdminsCount: row?.crypto_admins_count != null ? num("crypto_admins_count") : undefined,
    };
  }

  newSigner() { return new DpopSession(); }

  /** The current token and Supabase session, for code that builds a request by hand. */
  async credentials(minLifetimeSeconds = 30) {
    const admin = await this.adminSession(false, minLifetimeSeconds * 1000);
    return { token: admin.token, supabaseToken: admin.supabaseToken, sessionId: admin.sessionId };
  }

  /**
   * A token for the sandbox only (its own audience, two minutes), bound to the same key as the admin
   * token. `fresh` asks for a new one, signed by whichever key signs now (the rotation drill).
   */
  async sandboxCredentials(minLifetimeSeconds = 30, { fresh = false }: { fresh?: boolean } = {}) {
    const lifetime = Math.min(minLifetimeSeconds, 100) * 1000;
    const admin = await this.adminSession(fresh, lifetime);
    if (fresh || !this.sandbox || this.sandbox.adminToken !== admin.token || this.sandbox.expiresAt < Date.now() + lifetime) {
      const body = await this.request<{ token?: string; expires_in?: number }>("/crypto/api/sandbox/token", { method: "POST" });
      if (!body.token || !body.expires_in) throw new CryptoApiError(502, "sandbox_token_invalid", "The CryptoTrust gateway returned an incomplete sandbox token.");
      this.sandbox = { token: body.token, expiresAt: Date.now() + body.expires_in * 1000, adminToken: admin.token };
    }
    return { token: this.sandbox.token };
  }

  /**
   * Sends exactly the given request and reports what came back, whatever the status. Nothing is
   * added, retried or renewed, so a deliberately wrong request arrives as written.
   */
  async exchange(raw: RawRequest, signal?: AbortSignal): Promise<Exchange> {
    const headers = new Headers();
    if (raw.authorization) headers.set("Authorization", raw.authorization);
    if (raw.proof) headers.set("DPoP", raw.proof);
    if (raw.supabaseToken) headers.set("X-Supabase-Token", raw.supabaseToken);
    if (raw.body) headers.set("Content-Type", "application/json");
    const sentAt = Date.now();
    const started = performance.now();
    const response = await fetch(raw.path, { method: raw.method, headers, body: raw.body, cache: "no-store", signal });
    const text = await response.text();
    const ms = performance.now() - started;
    let body: unknown = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = text.slice(0, 500); }
    const record = body && typeof body === "object" ? body as Record<string, unknown> : {};
    const error = typeof record.error === "string" ? record.error : null;
    const reason = typeof record.reason === "string" ? record.reason : null;
    const limit = response.headers.get("ratelimit-limit");
    const retryAfter = response.headers.get("retry-after");
    return {
      sentAt,
      method: raw.method,
      path: raw.path,
      status: response.status,
      code: response.ok ? null : error ? (reason ? `${error}:${reason}` : error) : `http_${response.status}`,
      message: typeof record.message === "string" ? record.message : null,
      requestId: response.headers.get("x-request-id"),
      ms,
      trace: parseTrace(response.headers.get("x-decision-trace")),
      retryAfter: retryAfter === null ? null : Number(retryAfter),
      rate: limit === null ? null : { limit: Number(limit), remaining: Number(response.headers.get("ratelimit-remaining")), reset: Number(response.headers.get("ratelimit-reset")) },
      body,
    };
  }

  log(eventType: string, metadata: Record<string, unknown> = {}) {
    return this.request<{ ok: boolean; event_id: number }>("/crypto/api/log", {
      method: "POST",
      body: JSON.stringify({ event_type: eventType, metadata }),
    });
  }

  private withQuery(path: string, values: Record<string, string | undefined>) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(values)) if (value) query.set(key, value);
    return [...query].length ? `${path}?${query}` : path;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const method = (init.method ?? "GET").toUpperCase();
    let admin = await this.adminSession();

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const proof = await this.dpop.proof(method, path, admin.token);
      const headers = new Headers(init.headers);
      headers.set("Authorization", `DPoP ${admin.token}`);
      headers.set("DPoP", proof);
      headers.set("X-Supabase-Token", admin.supabaseToken);
      if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");

      const response = await fetch(path, { ...init, method, headers, cache: "no-store" });
      try {
        return await this.read<T>(response);
      } catch (error) {
        // Outside the sandbox the gateway answers a refused token with a bare "unauthorized".
        const retryable = error instanceof CryptoApiError
          && response.status === 401
          && (error.code === "unauthorized" || error.code === "admin_token_invalid" || error.code === "supabase_token_invalid");
        if (attempt === 0 && retryable) {
          this.admin = null;
          admin = await this.adminSession(true);
          continue;
        }
        throw error;
      }
    }
    throw new CryptoApiError(401, "admin_token_invalid", "The admin token could not be renewed.");
  }

  private async read<T>(response: Response): Promise<T> {
    const text = await response.text();
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!response.ok) {
      const record = data && typeof data === "object" ? data as Record<string, unknown> : {};
      const code = typeof record.error === "string" ? record.error : `http_${response.status}`;
      const message = typeof record.message === "string" ? record.message : `CryptoTrust request failed (${response.status}).`;
      const requestId = typeof record.request_id === "string" ? record.request_id : null;
      throw new CryptoApiError(response.status, code, message, requestId);
    }
    return data as T;
  }

  private async adminSession(force = false, minLifetimeMs = 30_000): Promise<AdminSession> {
    const supabase = await this.supabaseSession();
    if (!force && this.admin && this.admin.supabaseToken === supabase.access_token && this.admin.expiresAt > Date.now() + minLifetimeMs) {
      return this.admin;
    }
    if (!this.minting) {
      this.minting = this.mint(supabase).finally(() => { this.minting = null; });
    }
    return this.minting;
  }

  private async supabaseSession(): Promise<Session> {
    const { data, error } = await this.db.auth.getSession();
    if (error) throw new CryptoApiError(401, "supabase_session_unavailable", error.message);
    let session = data.session;
    if (!session) throw new CryptoApiError(401, "sign_in_required", "Sign in again to open the CryptoTrust console.");
    if (session.expires_at && session.expires_at * 1000 < Date.now() + 30_000) {
      if (!this.refreshing) {
        this.refreshing = this.db.auth.refreshSession().then(({ data: refreshed, error: refreshError }) => {
          if (refreshError || !refreshed.session) throw new CryptoApiError(401, "supabase_session_expired", refreshError?.message ?? "The sign-in session expired.");
          return refreshed.session;
        }).finally(() => { this.refreshing = null; });
      }
      session = await this.refreshing;
    }
    return session;
  }

  private async mintPost<T>(supabase: Session, path: string, payload?: Record<string, unknown>): Promise<T> {
    let response!: Response;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const proof = await this.dpop.proof("POST", path, supabase.access_token, this.dpopNonce ? { nonce: this.dpopNonce } : {});
      response = await fetch(path, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${supabase.access_token}`,
          DPoP: proof,
          ...(payload ? { "Content-Type": "application/json" } : {}),
        },
        ...(payload ? { body: JSON.stringify(payload) } : {}),
        cache: "no-store",
      });
      const nonce = response.headers.get("dpop-nonce");
      if (nonce) this.dpopNonce = nonce;
      if (!(response.status === 400 && nonce && attempt === 0)) break;
    }
    return this.read<T>(response);
  }

  private async mint(supabase: Session): Promise<AdminSession> {
    let body: { token?: string; expires_in?: number; session_id?: string };
    try {
      body = await this.mintPost<{ token?: string; expires_in?: number; session_id?: string }>(supabase, "/crypto/api/token");
    } catch (error) {
      if (error instanceof CryptoApiError && error.code === "stepup_required") {
        const { getPasskeyAssertion } = await import("../../../kernel/webauthn");
        const challenge = await this.mintPost<import("../../../kernel/webauthn").StepupChallengeResponse>(supabase, "/crypto/api/session/challenge", { mode: "authenticate" });
        const assertion = await getPasskeyAssertion(challenge);
        body = await this.mintPost<{ token?: string; expires_in?: number; session_id?: string }>(supabase, "/crypto/api/session", {
          challenge: challenge.challenge,
          ...assertion,
        });
      } else {
        throw error;
      }
    }
    if (!body.token || !body.expires_in || !body.session_id) {
      throw new CryptoApiError(502, "admin_token_invalid", "The CryptoTrust gateway returned an incomplete token.");
    }
    this.admin = {
      token: body.token,
      expiresAt: Date.now() + body.expires_in * 1000,
      sessionId: body.session_id,
      supabaseToken: supabase.access_token,
    };
    return this.admin;
  }
}
