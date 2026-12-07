import { DEFAULT_ORIGINS, HttpError, callDb, pseudonym, readBody, rpc, sha256Hex } from "../http.js";
import { scopeFor } from "../policy.js";
import { activeKid, signToken, TOKEN_TTL_SECONDS } from "../tokens.js";
import { issueStepupChallenge, verifyAssertion, verifyRegistration, verifyStepupChallenge } from "../webauthn.js";
import { route } from "./route.js";

// Passkey step-up and 8-hour SOC sessions (P1e, migration 0135):
//   POST /crypto/api/session/challenge   (mint plane: issues stateless challenge bound to sub || jkt)
//   POST /crypto/api/session             (mint plane: verifies passkey assertion -> 8h SOC session + 5m token)
//   POST /crypto/api/passkeys/register   (mint plane: registers a passkey during bootstrap or with aal2 session)
//   GET  /crypto/api/passkeys            (admin plane: lists active passkeys + policy state)
//   DELETE /crypto/api/passkeys/:id      (admin plane: revokes a passkey)

const read = { plane: "admin", action: "admin.read" };
const operate = { plane: "admin", action: "admin.operate" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function webauthnContext(call) {
  const origins = new Set([
    ...DEFAULT_ORIGINS,
    ...(call.env.CRYPTO_ALLOWED_ORIGINS ?? "").split(",").map(item => item.trim()).filter(Boolean),
    call.url.origin,
  ]);
  const originHeader = call.request.headers.get("origin");
  if (originHeader && origins.has(originHeader)) {
    return { rpId: new URL(originHeader).hostname, allowedOrigins: origins };
  }
  return { rpId: call.url.hostname, allowedOrigins: origins };
}

async function jsonBody(call, maxBytes = 32 * 1024) {
  const { body, raw } = await readBody(call.request, maxBytes);
  call.event.body_hash = await sha256Hex(raw);
  return body;
}

export const sessionRoutes = [
  route("POST", "/crypto/api/session/challenge", {
    plane: "mint",
    action: "admin.token",
    event: "stepup_challenge_issued",
    handler: async call => {
      const body = await jsonBody(call);
      const mode = body.mode === "register" ? "register" : "authenticate";
      const list = await rpc(call.env, call.supabaseToken, "crypto_list_passkeys", {}, {
        requestId: call.event.request_id,
        subject: call.subject,
      });
      const { rpId } = webauthnContext(call);
      const issued = await issueStepupChallenge(call.env, {
        sub: call.subject,
        jkt: call.proof.jkt,
        purpose: mode,
      });
      const items = Array.isArray(list?.items) ? list.items : [];
      return {
        mode,
        challenge: issued.challenge,
        expires_at: issued.expires_at,
        rpId,
        timeout: 180_000,
        userVerification: "required",
        passkey_required: Boolean(list?.passkey_required),
        bootstrap_open: Boolean(list?.bootstrap_open),
        has_passkeys: items.length > 0,
        allowCredentials: items.map(item => ({ id: item.credential_id, type: "public-key", transports: item.transports ?? [] })),
      };
    },
  }),

  route("POST", "/crypto/api/session", {
    plane: "mint",
    action: "admin.token",
    event: "soc_session_opened",
    handler: async call => {
      const { env, exec, supabaseToken, subject, proof, event } = call;
      const body = await jsonBody(call);
      if (typeof body.challenge !== "string" || typeof body.credential_id !== "string"
        || typeof body.client_data_json !== "string" || typeof body.authenticator_data !== "string"
        || typeof body.signature !== "string") {
        throw new HttpError(400, "webauthn_payload_incomplete");
      }

      // 1. Verify stateless challenge bound to (sub || proof.jkt) and consume its one-time nonce.
      await verifyStepupChallenge(env, body.challenge, { sub: subject, jkt: proof.jkt, purpose: "authenticate" });

      // 2. Load roles and stored passkey, verify assertion.
      const [roles, list] = await Promise.all([
        rpc(env, supabaseToken, "my_gateway_roles", {}, { requestId: event.request_id, subject }),
        rpc(env, supabaseToken, "crypto_list_passkeys", {}, { requestId: event.request_id, subject }),
      ]);
      const names = Array.isArray(roles) ? [...new Set(roles.map(item => item?.role).filter(Boolean))] : [];
      const scope = scopeFor(names);
      if (!scope) throw new HttpError(403, "admin_role_required");

      const stored = (list?.items ?? []).find(item => item.credential_id === body.credential_id);
      if (!stored) throw new HttpError(401, "passkey_unknown");

      const { rpId, allowedOrigins } = webauthnContext(call);
      const verified = await verifyAssertion({
        clientDataJSON: body.client_data_json,
        authenticatorData: body.authenticator_data,
        signature: body.signature,
        publicJwk: stored.public_jwk,
        alg: stored.alg,
        prevSignCount: Number(stored.sign_count ?? 0),
        expectedChallenge: body.challenge,
        rpId,
        allowedOrigins,
      });

      await rpc(env, supabaseToken, "crypto_use_passkey", {
        p_credential_id: stored.credential_id,
        p_new_sign_count: verified.signCount,
      }, { requestId: event.request_id, subject });

      // 3. Reauth an existing session (e.g. fresh 5-minute approval check) or open a new 8-hour SOC session.
      let sessionRow;
      let sessionId;
      if (typeof body.session_id === "string" && UUID.test(body.session_id)) {
        sessionId = body.session_id;
        sessionRow = await rpc(env, supabaseToken, "crypto_reauth_soc_session", {
          p_session_id: sessionId,
          p_passkey_id: stored.id,
        }, { requestId: event.request_id, sessionId, subject });
      } else {
        sessionId = crypto.randomUUID();
        const ua = call.request.headers.get("user-agent");
        const uaHash = ua ? (await pseudonym(env, "ua", ua)).slice(0, 16) : null;
        sessionRow = await rpc(env, supabaseToken, "crypto_open_soc_session", {
          p_session_id: sessionId,
          p_jkt: proof.jkt,
          p_passkey_id: stored.id,
          p_ip_hash: event.ip_hash ?? null,
          p_ua_hash: uaHash,
          p_asn: event.asn ?? null,
          p_country: event.country ?? null,
        }, { requestId: event.request_id, subject });
      }

      const token = await signToken(env, "admin", { sub: subject, sid: sessionId, jkt: proof.jkt, roles: names, scope, acr: "aal2-passkey" });
      event.session_id = sessionId;
      event.token_kid = await activeKid(env);
      exec.waitUntil(rpc(env, supabaseToken, "crypto_log_event", {
        p_session_id: sessionId,
        p_event_type: "token_issued",
        p_metadata: { jkt: proof.jkt, roles: names, kid: event.token_kid, acr: "aal2-passkey" },
        p_scope: "read",
      }, { requestId: event.request_id, sessionId, subject }).catch(() => undefined));

      return {
        token,
        token_type: "DPoP",
        expires_in: TOKEN_TTL_SECONDS,
        session_id: sessionId,
        acr: "aal2-passkey",
        stepup_at: sessionRow?.stepup_at ?? null,
        session_expires_at: sessionRow?.expires_at ?? null,
        idle_expires_at: sessionRow?.idle_expires_at ?? null,
        scope,
        roles: names,
      };
    },
  }),

  route("POST", "/crypto/api/passkeys/register", {
    plane: "mint",
    action: "admin.token",
    event: "passkey_registered",
    handler: async call => {
      const { env, supabaseToken, subject, proof, event } = call;
      const body = await jsonBody(call);
      if (typeof body.challenge !== "string" || typeof body.client_data_json !== "string"
        || (!body.attestation_object && !body.authenticator_data)) {
        throw new HttpError(400, "webauthn_payload_incomplete");
      }
      await verifyStepupChallenge(env, body.challenge, { sub: subject, jkt: proof.jkt, purpose: "register" });
      const { rpId, allowedOrigins } = webauthnContext(call);
      const reg = await verifyRegistration({
        clientDataJSON: body.client_data_json,
        attestationObject: body.attestation_object,
        authenticatorData: body.authenticator_data,
        publicKey: body.public_key,
        publicKeyAlgorithm: body.public_key_algorithm,
        expectedChallenge: body.challenge,
        rpId,
        allowedOrigins,
      });
      const sessionId = typeof body.session_id === "string" && UUID.test(body.session_id) ? body.session_id : null;
      const transports = Array.isArray(body.transports) ? body.transports.filter(item => typeof item === "string").slice(0, 8) : [];
      const label = typeof body.label === "string" && body.label.trim() ? body.label.trim().slice(0, 80) : "Passkey";
      return rpc(env, supabaseToken, "crypto_register_passkey", {
        p_credential_id: reg.credentialId,
        p_public_jwk: reg.publicJwk,
        p_alg: reg.alg,
        p_transports: transports,
        p_label: label,
        p_session_id: sessionId,
      }, { requestId: event.request_id, sessionId, subject });
    },
  }),

  route("GET", "/crypto/api/passkeys", {
    ...read,
    handler: async call => {
      const list = await rpc(call.env, call.supabaseToken, "crypto_list_passkeys", {}, {
        requestId: call.event.request_id,
        sessionId: call.sessionId,
        subject: call.subject,
      });
      return {
        passkey_required: Boolean(list?.passkey_required),
        bootstrap_open: Boolean(list?.bootstrap_open),
        bootstrap_until: list?.bootstrap_until ?? null,
        items: (list?.items ?? []).map(({ public_jwk: _jwk, ...rest }) => rest),
      };
    },
  }),

  route("DELETE", /^\/crypto\/api\/passkeys\/([0-9a-f-]{36})$/i, {
    ...operate,
    event: "passkey_revoked",
    handler: call => {
      if (!UUID.test(call.params[0])) throw new HttpError(400, "passkey_id_invalid");
      return callDb(call, "crypto_revoke_passkey", { p_passkey_id: call.params[0] });
    },
  }),
];
