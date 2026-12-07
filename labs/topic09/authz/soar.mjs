import { createPublicKey, timingSafeEqual, verify as cryptoVerify } from "node:crypto";
import { jwkThumbprint } from "./dpop.mjs";

// Spec §D SOAR Signed Action Verifier & Enforcement Engine for Topic 09 Authz Bridge.
//
// Pulls signed `soc-action+jwt` commands via RFC 9421 signed GET `/crypto/api/ingest/v1/actions?after_seq=<n>`,
// verifies every single cryptographic & protocol invariant strictly, and enforces active containment
// actions BEFORE OPA is consulted.

export const SOAR_ALLOWED_ACTIONS = new Set([
  "block_principal",
  "block_client",
  "block_ip",
  "require_stepup",
  "revoke_session",
  "rollback_policy",
]);

const MAX_LIFETIME_SECONDS = 3600;
const MAX_TTL_SECONDS = 86_400;

function safeEqual(a, b) {
  const left = Buffer.from(String(a ?? ""), "utf8");
  const right = Buffer.from(String(b ?? ""), "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

export class SoarController {
  constructor({
    bridgeKeyid,
    pinnedThumbprint,
    expectedIssuer = null,
    publicJwk = null,
    onPolicyRollback = null,
  }) {
    this.bridgeKeyid = bridgeKeyid;
    this.expectedAudience = `soc-source:${bridgeKeyid}`;
    this.pinnedThumbprint = pinnedThumbprint;
    this.expectedIssuer = expectedIssuer;
    this.publicJwk = publicJwk;
    this.onPolicyRollback = onPolicyRollback;

    this.lastSeq = 0;
    this.seenJti = new Map(); // jti -> expiresAtSec
    this.blocks = {
      principal: new Map(), // target -> { until, jti, seq, case_id, playbook }
      client: new Map(),
      ip: new Map(),
      session: new Map(),
      stepup: new Map(),
    };
  }

  /**
   * Verifies a `soc-action+jwt` JWS per Spec §D.
   * Checks: pinned key thumbprint, signature, typ, alg, aud, iss (if pinned), nbf/exp & <=1h lifetime,
   * strictly increasing seq, unseen jti, and allowed act.type + bounded ttl_s.
   */
  verifyActionJws(jws, { publicJwk = this.publicJwk, now = Math.floor(Date.now() / 1000) } = {}) {
    if (typeof jws !== "string" || !jws.trim()) return { ok: false, reason: "action_jws_missing" };
    const parts = jws.trim().split(".");
    if (parts.length !== 3 || parts.some(p => !p)) return { ok: false, reason: "action_jws_malformed" };

    let header;
    let payload;
    try {
      header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
      payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    } catch {
      return { ok: false, reason: "action_jws_decode_failed" };
    }

    if (header.typ !== "soc-action+jwt") return { ok: false, reason: "action_wrong_typ" };
    if (header.alg !== "ES256") return { ok: false, reason: "action_alg_not_allowed" };

    if (!publicJwk || typeof publicJwk !== "object" || "d" in publicJwk) {
      return { ok: false, reason: "action_key_missing" };
    }
    let thumbprint;
    try {
      thumbprint = jwkThumbprint(publicJwk);
    } catch {
      return { ok: false, reason: "action_key_invalid" };
    }
    if (!this.pinnedThumbprint || !safeEqual(thumbprint, this.pinnedThumbprint)) {
      return { ok: false, reason: "action_key_thumbprint_mismatch" };
    }

    let sigOk = false;
    try {
      const keyObj = createPublicKey({ key: publicJwk, format: "jwk" });
      sigOk = cryptoVerify("sha256", Buffer.from(`${parts[0]}.${parts[1]}`), { key: keyObj, dsaEncoding: "ieee-p1363" }, Buffer.from(parts[2], "base64url"));
    } catch {
      sigOk = false;
    }
    if (!sigOk) return { ok: false, reason: "action_signature_invalid" };

    if (this.expectedIssuer && payload.iss !== this.expectedIssuer) {
      return { ok: false, reason: "action_issuer_mismatch" };
    }
    if (payload.aud !== this.expectedAudience) {
      return { ok: false, reason: "action_aud_mismatch" };
    }

    if (typeof payload.exp !== "number" || payload.exp <= now) {
      return { ok: false, reason: "action_expired" };
    }
    const start = typeof payload.nbf === "number" ? payload.nbf : (typeof payload.iat === "number" ? payload.iat : now);
    if (typeof payload.nbf === "number" && payload.nbf > now + 30) {
      return { ok: false, reason: "action_not_yet_valid" };
    }
    if (payload.exp - start > MAX_LIFETIME_SECONDS) {
      return { ok: false, reason: "action_lifetime_exceeded" };
    }

    if (!Number.isSafeInteger(payload.seq) || payload.seq <= this.lastSeq) {
      return { ok: false, reason: "action_seq_not_monotonic" };
    }

    if (typeof payload.jti !== "string" || payload.jti.length < 8 || payload.jti.length > 128) {
      return { ok: false, reason: "action_jti_invalid" };
    }
    // Prune expired jtis
    for (const [k, exp] of this.seenJti.entries()) {
      if (exp <= now) this.seenJti.delete(k);
    }
    if (this.seenJti.has(payload.jti)) {
      return { ok: false, reason: "action_jti_replayed" };
    }

    const act = payload.act;
    if (!act || typeof act !== "object" || !SOAR_ALLOWED_ACTIONS.has(act.type)) {
      return { ok: false, reason: "action_type_not_allowed" };
    }
    if (typeof act.target !== "string" || act.target.trim().length < 1 || act.target.length > 256) {
      return { ok: false, reason: "action_target_invalid" };
    }
    if (!Number.isSafeInteger(act.ttl_s) || act.ttl_s < 1 || act.ttl_s > MAX_TTL_SECONDS) {
      return { ok: false, reason: "action_ttl_invalid" };
    }

    return { ok: true, header, payload };
  }

  /** Verifies and enforces one signed SOAR action. */
  async applyAction(jws, { publicJwk = this.publicJwk, now = Math.floor(Date.now() / 1000) } = {}) {
    const check = this.verifyActionJws(jws, { publicJwk, now });
    if (!check.ok) return check;

    const { payload } = check;
    this.lastSeq = payload.seq;
    this.seenJti.set(payload.jti, payload.exp + 300);

    const { type, target, ttl_s: ttl } = payload.act;
    const entry = {
      until: now + ttl,
      jti: payload.jti,
      seq: payload.seq,
      case_id: payload.case_id ?? null,
      playbook: payload.playbook ?? null,
      approval: payload.approval ?? null,
    };

    if (type === "block_principal") this.blocks.principal.set(target, entry);
    else if (type === "block_client") this.blocks.client.set(target, entry);
    else if (type === "block_ip") this.blocks.ip.set(target, entry);
    else if (type === "revoke_session") this.blocks.session.set(target, entry);
    else if (type === "require_stepup") this.blocks.stepup.set(target, entry);
    else if (type === "rollback_policy" && typeof this.onPolicyRollback === "function") {
      await this.onPolicyRollback(target, entry);
    }

    return { ok: true, seq: payload.seq, jti: payload.jti, act: payload.act, case_id: payload.case_id ?? null };
  }

  /**
   * Checks active SOAR containment rules BEFORE calling OPA.
   */
  checkRequest({ principalHash, clientId, ipHash, sessionId, hasStepup = false, now = Math.floor(Date.now() / 1000) }) {
    const lookup = (map, key) => {
      if (!key) return null;
      const entry = map.get(key);
      if (!entry) return null;
      if (entry.until <= now) {
        map.delete(key);
        return null;
      }
      return entry;
    };

    const byIp = lookup(this.blocks.ip, ipHash);
    if (byIp) return { blocked: true, reason: "soar_ip_blocked", action_type: "block_ip", ...byIp };

    const byPrincipal = lookup(this.blocks.principal, principalHash);
    if (byPrincipal) return { blocked: true, reason: "soar_principal_blocked", action_type: "block_principal", ...byPrincipal };

    const byClient = lookup(this.blocks.client, clientId);
    if (byClient) return { blocked: true, reason: "soar_client_blocked", action_type: "block_client", ...byClient };

    const bySession = lookup(this.blocks.session, sessionId);
    if (bySession) return { blocked: true, reason: "soar_session_revoked", action_type: "revoke_session", ...bySession };

    const byStepup = lookup(this.blocks.stepup, principalHash);
    if (byStepup && !hasStepup) return { blocked: true, reason: "soar_stepup_required", action_type: "require_stepup", ...byStepup };

    return { blocked: false };
  }
}
