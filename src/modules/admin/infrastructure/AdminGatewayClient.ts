import type { Session, SupabaseClient } from "@supabase/supabase-js";
import type { JWK, JWTPayload } from "jose";
import { clearDpopKeyPair, loadOrCreateDpopKeyPair } from "../../../kernel/dpopKeyStore";

function base64url(bytes: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function sha256Base64url(value: string): Promise<string> {
  return base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

export class AdminGatewayError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId: string | null = null,
  ) {
    super(message);
    this.name = "AdminGatewayError";
  }
}

interface GatewaySession {
  token: string;
  expiresAt: number;
  sessionId: string;
  supabaseToken: string;
}

/**
 * Lazy-loaded DPoP client for the /admin operational console.
 *
 * Keeps a non-extractable P-256 CryptoKeyPair and short-lived ES256/EdDSA gateway token in memory
 * only, never touching localStorage. Loaded dynamically on the first privileged /admin call so
 * normal users loading Home (`AppAnnouncementBanner` -> `get_app_runtime_config`) never download it.
 */
export class AdminGatewayClient {
  private session: GatewaySession | null = null;
  private minting: Promise<GatewaySession> | null = null;
  private refreshing: Promise<Session> | null = null;
  private dpopNonce: string | null = null;
  private readonly unsubAuth: (() => void) | null = null;

  constructor(private readonly db: SupabaseClient) {
    const subscription = db.auth?.onAuthStateChange?.(event => {
      if (event === "SIGNED_OUT") this.dispose();
    });
    this.unsubAuth = subscription?.data?.subscription ? () => subscription.data.subscription.unsubscribe() : null;
  }

  dispose(): void {
    this.session = null;
    this.minting = null;
    void clearDpopKeyPair();
  }

  destroy(): void {
    this.dispose();
    this.unsubAuth?.();
  }

  rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    return this.request<T>(`/crypto/api/app-admin/rpc/${encodeURIComponent(name)}`, {
      method: "POST",
      body: JSON.stringify(args),
    });
  }

  deleteAccount(user: string, confirm: string, reason: string): Promise<{ ok: boolean }> {
    return this.request<{ ok: boolean }>("/crypto/api/app-admin/delete-account", {
      method: "POST",
      body: JSON.stringify({ user, confirm, reason }),
    });
  }

  private async proof(method: string, path: string, accessToken?: string, nonce?: string | null): Promise<string> {
    const [{ SignJWT, exportJWK }, keys] = await Promise.all([import("jose"), loadOrCreateDpopKeyPair()]);
    const payload: JWTPayload = {
      jti: crypto.randomUUID(),
      htm: method.toUpperCase(),
      htu: `${window.location.origin}${path.split("?")[0]}`,
      iat: Math.floor(Date.now() / 1000),
    };
    if (accessToken) payload.ath = await sha256Base64url(accessToken);
    if (nonce) payload.nonce = nonce;
    return new SignJWT(payload)
      .setProtectedHeader({ typ: "dpop+jwt", alg: "ES256", jwk: await exportJWK(keys.publicKey) as JWK })
      .sign(keys.privateKey);
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const method = (init.method ?? "POST").toUpperCase();
    let gw = await this.gatewaySession();

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const proof = await this.proof(method, path, gw.token);
      const headers = new Headers(init.headers);
      headers.set("Authorization", `DPoP ${gw.token}`);
      headers.set("DPoP", proof);
      headers.set("X-Supabase-Token", gw.supabaseToken);
      if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");

      const response = await fetch(path, { ...init, method, headers, cache: "no-store" });
      try {
        return await this.read<T>(response);
      } catch (error) {
        // The gateway answers a refused token with a bare "unauthorized" (no reason) outside the sandbox.
        const retryable = error instanceof AdminGatewayError
          && response.status === 401
          && (error.code === "unauthorized" || error.code === "admin_token_invalid" || error.code === "supabase_token_invalid");
        if (attempt === 0 && retryable) {
          this.session = null;
          gw = await this.gatewaySession(true);
          continue;
        }
        throw error;
      }
    }
    throw new AdminGatewayError(401, "admin_token_invalid", "The admin gateway session could not be renewed.");
  }

  private async read<T>(response: Response): Promise<T> {
    const text = await response.text();
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!response.ok) {
      const record = data && typeof data === "object" ? data as Record<string, unknown> : {};
      const code = typeof record.error === "string" ? record.error : `http_${response.status}`;
      const message = typeof record.message === "string" && record.message
        ? record.message
        : typeof record.error === "string" ? record.error : `Admin gateway request failed (${response.status}).`;
      const requestId = typeof record.request_id === "string" ? record.request_id : null;
      throw new AdminGatewayError(response.status, code, message, requestId);
    }
    return data as T;
  }

  private async gatewaySession(force = false, minLifetimeMs = 30_000): Promise<GatewaySession> {
    const supabase = await this.supabaseSession();
    if (!force && this.session && this.session.supabaseToken === supabase.access_token && this.session.expiresAt > Date.now() + minLifetimeMs) {
      return this.session;
    }
    if (!this.minting) {
      this.minting = this.mint(supabase).finally(() => { this.minting = null; });
    }
    return this.minting;
  }

  private async supabaseSession(): Promise<Session> {
    const { data, error } = await this.db.auth.getSession();
    if (error) throw new AdminGatewayError(401, "supabase_session_unavailable", error.message);
    let session = data.session;
    if (!session) throw new AdminGatewayError(401, "sign_in_required", "unauthorized");
    if (session.expires_at && session.expires_at * 1000 < Date.now() + 30_000) {
      if (!this.refreshing) {
        this.refreshing = this.db.auth.refreshSession().then(({ data: refreshed, error: refreshError }) => {
          if (refreshError || !refreshed.session) {
            throw new AdminGatewayError(401, "supabase_session_expired", refreshError?.message ?? "session expired");
          }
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
      const proof = await this.proof("POST", path, supabase.access_token, this.dpopNonce);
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

  private async mint(supabase: Session): Promise<GatewaySession> {
    let body: { token?: string; expires_in?: number; session_id?: string };
    try {
      body = await this.mintPost<{ token?: string; expires_in?: number; session_id?: string }>(supabase, "/crypto/api/token");
    } catch (error) {
      if (error instanceof AdminGatewayError && error.code === "stepup_required") {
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
      throw new AdminGatewayError(502, "admin_token_invalid", "The CryptoTrust gateway returned an incomplete token.");
    }
    this.session = {
      token: body.token,
      expiresAt: Date.now() + body.expires_in * 1000,
      sessionId: body.session_id,
      supabaseToken: supabase.access_token,
    };
    return this.session;
  }
}
