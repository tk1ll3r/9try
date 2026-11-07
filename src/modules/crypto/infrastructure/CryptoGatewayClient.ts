import type { Session, SupabaseClient } from "@supabase/supabase-js";
import type { JWK, JWTPayload } from "jose";
import type {
  AccessState,
  Audit,
  Benchmarks,
  ChainVerification,
  Detections,
  EdgeTelemetry,
  Evidence,
  Lab,
  Me,
  Overview,
  SiemDetectionsPage,
  SiemEventsPage,
  SiemBenchmarksPage,
  SiemDatasetJob,
  SiemDatasetsPage,
  SiemSummary,
  Telemetry,
  Traceability,
} from "../domain/CryptoGateway";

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

function base64url(bytes: ArrayBuffer) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function sha256Base64url(value: string) {
  return base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

/**
 * The browser side of the CryptoTrust admin plane.
 *
 * It holds a short-lived ES256 token from the Worker and a per-page P-256 DPoP key. The Supabase
 * access token is sent separately so the Worker can prove that the same person is behind both
 * credentials; the database still checks the admin role and session on every RPC.
 */
export class CryptoGatewayClient {
  private admin: AdminSession | null = null;
  private minting: Promise<AdminSession> | null = null;
  private refreshing: Promise<Session> | null = null;
  private keys: Promise<CryptoKeyPair> | null = null;

  constructor(private readonly db: SupabaseClient) {}

  dispose() {
    this.admin = null;
    this.keys = null;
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
      const proof = await this.proof(method, path, admin.token);
      const headers = new Headers(init.headers);
      headers.set("Authorization", `DPoP ${admin.token}`);
      headers.set("DPoP", proof);
      headers.set("X-Supabase-Token", admin.supabaseToken);
      if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");

      const response = await fetch(path, { ...init, method, headers, cache: "no-store" });
      try {
        return await this.read<T>(response);
      } catch (error) {
        const retryable = error instanceof CryptoApiError
          && response.status === 401
          && (error.code === "admin_token_invalid" || error.code === "supabase_token_invalid");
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

  private async adminSession(force = false): Promise<AdminSession> {
    const supabase = await this.supabaseSession();
    if (!force && this.admin && this.admin.supabaseToken === supabase.access_token && this.admin.expiresAt > Date.now() + 30_000) {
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

  private async mint(supabase: Session): Promise<AdminSession> {
    const proof = await this.proof("POST", "/crypto/api/token");
    const response = await fetch("/crypto/api/token", {
      method: "POST",
      headers: { Authorization: `Bearer ${supabase.access_token}`, DPoP: proof },
      cache: "no-store",
    });
    const body = await this.read<{ token?: string; expires_in?: number; session_id?: string }>(response);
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

  private async proof(method: string, path: string, accessToken?: string): Promise<string> {
    // jose loads with the first signed request, so the signed-in app of people who are not admins never downloads it.
    const [{ SignJWT, exportJWK }, keys] = await Promise.all([import("jose"), this.keyPair()]);
    const publicJwk = await exportJWK(keys.publicKey);
    const payload: JWTPayload = {
      jti: crypto.randomUUID(),
      htm: method.toUpperCase(),
      htu: `${window.location.origin}${path.split("?")[0]}`,
      iat: Math.floor(Date.now() / 1000),
    };
    if (accessToken) payload.ath = await sha256Base64url(accessToken);
    return new SignJWT(payload)
      .setProtectedHeader({ typ: "dpop+jwt", alg: "ES256", jwk: publicJwk as JWK })
      .sign(keys.privateKey);
  }

  private keyPair(): Promise<CryptoKeyPair> {
    if (!this.keys) {
      this.keys = crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as Promise<CryptoKeyPair>;
    }
    return this.keys;
  }
}
