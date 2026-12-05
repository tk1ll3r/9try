import { calculateJwkThumbprint, importJWK, jwtVerify } from "jose";
import { HttpError, sha256Base64url } from "./http.js";
import { seenProof } from "./guard.js";
import { TOKEN_TTL_SECONDS } from "./tokens.js";

// DPoP (RFC 9449): each request carries a fresh proof signed by the key the token is bound to.

const PROOF_MAX_AGE_SECONDS = 60;

function normalizeHtu(value) {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch {
    return "";
  }
}

/** The addresses this request may legitimately be known by (the Worker can sit behind a dev proxy). */
function acceptedHtu(request, env) {
  const url = new URL(request.url);
  const candidates = new Set([normalizeHtu(request.url)]);
  const origin = request.headers.get("origin");
  if (origin) candidates.add(`${origin}${url.pathname}`);
  const host = request.headers.get("host");
  if (host) candidates.add(`${url.protocol}//${host}${url.pathname}`);
  for (const value of (env.CRYPTO_HTU_ORIGIN ?? "").split(",")) {
    if (value.trim()) candidates.add(`${value.trim()}${url.pathname}`);
  }
  return candidates;
}

const invalid = reason => new HttpError(401, "dpop_invalid", "The DPoP proof was refused.", { reason });

// Server-provided nonces (RFC 9449 §8) for the token endpoint: a proof made in advance by someone who
// holds the key only briefly cannot be used later. Stateless: "<seconds>.<HMAC(key, dpop-nonce:seconds)>",
// valid for five minutes, keyed with the Worker secret CRYPTO_DPOP_NONCE_KEY.
const NONCE_SECONDS = 300;
const encoder = new TextEncoder();
let nonceKey = null;

async function nonceMac(env, seconds) {
  if (nonceKey?.secret !== env.CRYPTO_DPOP_NONCE_KEY) {
    nonceKey = { secret: env.CRYPTO_DPOP_NONCE_KEY, key: await crypto.subtle.importKey("raw", encoder.encode(env.CRYPTO_DPOP_NONCE_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]) };
  }
  const mac = await crypto.subtle.sign("HMAC", nonceKey.key, encoder.encode(`dpop-nonce:${seconds}`));
  let binary = "";
  for (const byte of new Uint8Array(mac)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/** Whether the token endpoint asks for a nonce: only when its key is configured. */
export function noncesEnabled(env) {
  return typeof env.CRYPTO_DPOP_NONCE_KEY === "string" && env.CRYPTO_DPOP_NONCE_KEY.length >= 32;
}

export async function issueNonce(env, now = Math.floor(Date.now() / 1000)) {
  return `${now}.${await nonceMac(env, now)}`;
}

async function nonceValid(env, nonce, now = Math.floor(Date.now() / 1000)) {
  const match = /^(\d{10})\.([A-Za-z0-9_-]{43})$/.exec(nonce ?? "");
  if (!match) return false;
  const seconds = Number(match[1]);
  if (now - seconds > NONCE_SECONDS || seconds - now > 5) return false;
  return match[2] === await nonceMac(env, seconds);
}

async function useNonce(env) {
  const error = new HttpError(400, "use_dpop_nonce", "Repeat the request with the DPoP-Nonce given.");
  error.headers = { "DPoP-Nonce": await issueNonce(env) };
  return error;
}

/**
 * Checks one proof: type, algorithm, signature by the embedded key, age, method, address, token
 * hash, the key the token is bound to, and that this proof was not seen before.
 */
export async function verifyDpop({ request, env, proof, token, expectedJkt = null, requireAth, requireNonce = false }) {
  if (!proof) throw new HttpError(401, "dpop_required");
  let verified;
  try {
    verified = await jwtVerify(
      proof,
      async header => {
        if (header.alg !== "ES256" || header.jwk?.kty !== "EC" || header.jwk?.crv !== "P-256") throw new Error("unsupported proof key");
        return importJWK(header.jwk, "ES256");
      },
      { algorithms: ["ES256"], clockTolerance: 5, maxTokenAge: `${PROOF_MAX_AGE_SECONDS}s` },
    );
  } catch (error) {
    throw invalid(error?.code === "ERR_JWT_EXPIRED" || error?.claim === "iat" ? "stale" : "bad_signature");
  }

  const { payload, protectedHeader } = verified;
  if (protectedHeader.typ !== "dpop+jwt" || !protectedHeader.jwk) throw invalid("wrong_type");
  if (protectedHeader.jwk.d) throw invalid("private_key_in_proof");
  if (!payload.jti || typeof payload.iat !== "number") throw invalid("missing_claims");
  if (payload.iat > Math.floor(Date.now() / 1000) + 30) throw invalid("issued_in_future");
  if (String(payload.htm).toUpperCase() !== request.method.toUpperCase()) throw invalid("method_mismatch");
  if (!acceptedHtu(request, env).has(normalizeHtu(payload.htu))) throw invalid("address_mismatch");
  if (requireAth && payload.ath !== await sha256Base64url(token)) throw invalid("token_hash_mismatch");
  // The nonce is asked for before the replay store is touched, so the retry with it is not a replay.
  if (requireNonce && !await nonceValid(env, payload.nonce)) throw await useNonce(env);

  const jkt = await calculateJwkThumbprint(protectedHeader.jwk);
  if (expectedJkt && jkt !== expectedJkt) throw new HttpError(401, "dpop_key_mismatch");
  if (await seenProof(env, payload.jti, payload.iat + TOKEN_TTL_SECONDS)) throw new HttpError(401, "dpop_replayed");

  return { jkt, jti: payload.jti, iat: payload.iat, jwk: protectedHeader.jwk };
}
