import { contentDigest, signMessage } from "./httpsig.js";

// The gateway's door into the database, attestation v3 (migration 0130): every call is one POST to
// /rest/v1/rpc/gw whose text/plain body is {"fn","args"}, signed with RFC 9421 hmac-sha256 over the
// method, the RFC 9530 Content-Digest of that body, the request id, the session and the subject.
// The database recomputes all of it from the bytes it received (private.gw_verify).

export const GW_TAG = "9try-gw-db-v3";
export const GW_COMPONENTS = ["@method", "content-digest", "x-crypto-request-id", "x-crypto-session", "x-crypto-subject"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQUEST_ID = /^[A-Za-z0-9-]{1,128}$/;

/**
 * The keys from the Worker secret CRYPTO_GW_KEYS: {"user":{"keyid","secret"},"service":{"keyid","secret"}}.
 * Null when v3 is not configured (the Worker then keeps the legacy header).
 */
export function gwKeys(env) {
  if (!env.CRYPTO_GW_KEYS) return null;
  let parsed;
  try {
    parsed = JSON.parse(env.CRYPTO_GW_KEYS);
  } catch {
    return null;
  }
  const valid = entry => entry && /^[a-z0-9][a-z0-9-]{0,39}$/.test(entry.keyid ?? "") && typeof entry.secret === "string" && entry.secret.length >= 32;
  return valid(parsed?.user) ? { user: parsed.user, service: valid(parsed.service) ? parsed.service : null } : null;
}

/** Whether calls go through gw: v3 keys present, and not switched back with CRYPTO_ATTESTATION=v2. */
export function gwEnabled(env) {
  return env.CRYPTO_ATTESTATION !== "v2" && gwKeys(env) !== null;
}

/** 128 random bits, base64url: 22 characters. */
export function gwNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/**
 * Builds the signed request for one call. `subject` is the account (uuid) for a user call, or
 * "svc:<name>" for a call the gateway makes on its own behalf (then `kind` is "service").
 */
export async function gwRequest(env, { fn, args = {}, subject, sessionId = null, requestId = null, kind = "user", created = Math.floor(Date.now() / 1000), nonce = gwNonce() }) {
  const keys = gwKeys(env);
  const key = kind === "service" ? keys?.service : keys?.user;
  if (!key) throw new Error(`no gateway ${kind} key`);
  if (kind === "user" && !UUID.test(subject ?? "")) throw new Error("a user call needs the account id");
  if (kind === "service" && !/^svc:[a-z][a-z0-9_-]{1,30}$/.test(subject ?? "")) throw new Error("a service call needs svc:<name>");

  const body = JSON.stringify({ fn, args });
  const headers = {
    "content-type": "text/plain; charset=utf-8",
    "content-digest": await contentDigest(body),
    "x-crypto-request-id": REQUEST_ID.test(requestId ?? "") ? requestId : crypto.randomUUID(),
    "x-crypto-session": sessionId ? String(sessionId).toLowerCase() : "-",
    "x-crypto-subject": kind === "user" ? subject.toLowerCase() : subject,
  };
  const signed = await signMessage({ method: "POST", url: `${env.SUPABASE_URL}/rest/v1/rpc/gw`, headers }, {
    label: "gw",
    components: GW_COMPONENTS,
    params: [["created", created], ["nonce", nonce], ["keyid", key.keyid], ["alg", "hmac-sha256"], ["tag", GW_TAG]],
    alg: "hmac-sha256",
    key: key.secret,
  });
  return {
    url: `${env.SUPABASE_URL}/rest/v1/rpc/gw`,
    body,
    headers: { ...headers, "signature-input": signed["signature-input"], signature: signed.signature },
    base: signed.base,
  };
}
