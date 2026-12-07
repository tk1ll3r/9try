import { SignJWT, createRemoteJWKSet, decodeProtectedHeader, exportJWK, generateKeyPair, importJWK, jwtVerify } from "jose";
import { signingAlgs, verifyingAlgs } from "./algorithms.js";
import { HttpError } from "./http.js";
import { retireKey, rotateKey, storedKeys } from "./guard.js";
import { keystore, keystoreEnabled } from "./keystore.js";

// Gateway tokens and the keys that sign them.
//
// A key is known by its `kid`, and the algorithm belongs to the key record, never to the token
// header (RFC 8725): a token naming a known `kid` with another algorithm is refused. Rotation
// keeps the previous key for verification until every token it signed has expired.
//
// With the key store configured (keystore.js: binding CRYPTO_KEYSTORE and secret CRYPTO_KEK) the
// Worker never holds a private key: the store signs, and only public keys reach this file. Without
// it, the legacy path (an env key plus keys in the guard object) stays, but no longer fails open.

export const TOKEN_TTL_SECONDS = 300;
export const SANDBOX_TTL_SECONDS = 120;
export const ISSUER = "crypto-gateway";
const DEFAULT_ORIGIN = "https://9try.gnouht.space";
/** Algorithms a token may be signed with (algorithms.js is the one policy). */
export const SUPPORTED_ALGS = signingAlgs("token");

/**
 * One audience per plane, named by the resource it opens (RFC 8707 style): a token for the admin
 * console is refused by the sandbox and the other way round. /crypto and /admin share the admin
 * resource; the policy step tells their roles apart.
 */
export function audienceOf(env, plane) {
  const origin = (env.CRYPTO_RESOURCE_ORIGIN ?? DEFAULT_ORIGIN).replace(/\/+$/, "");
  if (plane === "admin") return `${origin}/crypto/api/admin`;
  if (plane === "sandbox") return `${origin}/crypto/api/sandbox`;
  throw new HttpError(500, "unknown_audience");
}

const TTL = { admin: TOKEN_TTL_SECONDS, sandbox: SANDBOX_TTL_SECONDS };
const KEY_CACHE_SECONDS = 30;
const KID_MISS_REFRESH_SECONDS = 1;
// Without the key store, the last good key set is used this long; then the gateway refuses (SR-11).
const KEY_STALE_LIMIT_SECONDS = 60;
const OVERLAP_SECONDS = TOKEN_TTL_SECONDS + 60;

let ephemeral;
let cache = null;
let remoteJwks;
let remoteJwksUrl;

function publicPart(jwk) {
  const { d: _d, p: _p, q: _q, dp: _dp, dq: _dq, qi: _qi, ...rest } = jwk;
  return rest;
}

async function configuredKey(env) {
  if (env.CRYPTO_ADMIN_PRIVATE_JWK) {
    let jwk;
    try {
      jwk = JSON.parse(env.CRYPTO_ADMIN_PRIVATE_JWK);
    } catch {
      throw new HttpError(500, "admin_key_invalid");
    }
    if (jwk.kty !== "EC" || jwk.crv !== "P-256" || !jwk.d) throw new HttpError(500, "admin_key_invalid");
    const { kid: _kid, alg: _alg, use: _use, key_ops: _ops, ...material } = jwk;
    return {
      kid: env.CRYPTO_ADMIN_KID ?? jwk.kid ?? "crypto-admin",
      alg: "ES256",
      origin: "env",
      privateKey: await importJWK(material, "ES256"),
      publicJwk: publicPart(material),
    };
  }
  if (!ephemeral) {
    const pair = await generateKeyPair("ES256", { extractable: true });
    // One kid per isolate: another isolate's token then reads as unknown_kid, not as a forgery (review 4.9).
    ephemeral = { kid: `crypto-admin-ephemeral-${crypto.randomUUID().slice(0, 8)}`, alg: "ES256", origin: "ephemeral", privateKey: pair.privateKey, publicJwk: await exportJWK(pair.publicKey) };
  }
  return ephemeral;
}

async function loadKeys(env) {
  if (keystoreEnabled(env)) {
    const items = (await keystore.keys(env, "token")).items ?? [];
    const verify = new Map();
    let active = null;
    for (const row of items) {
      if (row.status === "active") active = { kid: row.kid, alg: row.alg, oracle: true };
      if (row.status === "active" || row.status === "verify") {
        verify.set(row.kid, { kid: row.kid, alg: row.alg, status: row.status, origin: "keystore", publicJwk: row.public_jwk, verify_until: row.verify_until });
      }
    }
    return { loaded: Date.now(), source: "keystore", active, verify, configured: null, retired: items.filter(row => row.status === "retired" || row.status === "revoked") };
  }
  const configured = await configuredKey(env);
  // A key store that does not answer is an error, not "run on the env key": a retired env key must
  // never come back because the store was down (review 4.9).
  const stored = (await storedKeys(env, true)).items ?? [];
  const verify = new Map();
  let active = null;
  for (const row of stored) {
    if (row.status === "retired") continue;
    verify.set(row.kid, { kid: row.kid, alg: row.alg, status: row.status, origin: row.origin, publicJwk: row.public_jwk, verify_until: row.verify_until });
    if (row.status !== "active") continue;
    if (row.private_jwk) active = { kid: row.kid, alg: row.alg, privateKey: await importJWK(row.private_jwk, row.alg) };
    else if (row.kid === configured.kid) active = configured;
  }
  const configuredRow = stored.find(row => row.kid === configured.kid);
  if (!configuredRow) verify.set(configured.kid, { kid: configured.kid, alg: configured.alg, status: active ? "verify" : "active", origin: configured.origin, publicJwk: configured.publicJwk, verify_until: null });
  return { loaded: Date.now(), source: env.CRYPTO_ADMIN_PRIVATE_JWK ?? "", active: active ?? configured, verify, configured, retired: stored.filter(row => row.status === "retired") };
}

function sourceOf(env) {
  return keystoreEnabled(env) ? "keystore" : env.CRYPTO_ADMIN_PRIVATE_JWK ?? "";
}

async function keySet(env, { fresh = false } = {}) {
  const stale = !cache || cache.source !== sourceOf(env) || Date.now() - cache.loaded > KEY_CACHE_SECONDS * 1000;
  if (fresh || stale) {
    try {
      cache = await loadKeys(env);
    } catch (error) {
      // A short outage is ridden out on the last good key set; a long one is a refusal.
      if (!fresh && cache && cache.source === sourceOf(env) && Date.now() - cache.loaded < KEY_STALE_LIMIT_SECONDS * 1000) return cache;
      if (error instanceof HttpError && error.status < 500) throw error;
      throw new HttpError(503, "key_store_unavailable");
    }
  }
  return cache;
}

export async function activeKid(env) {
  return (await keySet(env)).active?.kid ?? null;
}

export async function signToken(env, plane, { sub, sid, jkt, roles = [], scope, acr = null }) {
  const extra = acr ? { acr } : {};
  if (keystoreEnabled(env)) {
    const now = Math.floor(Date.now() / 1000);
    const signed = await keystore.sign(env, "token", {
      iss: ISSUER, aud: audienceOf(env, plane), sub, iat: now, exp: now + TTL[plane], jti: crypto.randomUUID(),
      sid, scope, cnf: { jkt }, roles, ...extra,
    });
    // The store may have made its first key just now: read the key set again on the next check.
    if (!cache?.verify?.has(signed.kid)) cache = null;
    return signed.jws;
  }
  const { active } = await keySet(env);
  return new SignJWT({ sid, scope, cnf: { jkt }, roles, ...extra })
    .setProtectedHeader({ alg: active.alg, typ: "at+jwt", kid: active.kid })
    .setIssuer(ISSUER)
    .setAudience(audienceOf(env, plane))
    .setSubject(sub)
    .setIssuedAt()
    .setExpirationTime(`${TTL[plane]}s`)
    .setJti(crypto.randomUUID())
    .sign(active.privateKey);
}

/** Verifies a gateway access token for one plane. The reason of a refusal is a stable code. */
export async function verifyToken(env, plane, token) {
  // One code for every plane: detection rule H13 and the console read admin_token_invalid:<reason>.
  const invalid = reason => new HttpError(401, "admin_token_invalid", "The access token was refused.", { reason });
  let header;
  try {
    header = decodeProtectedHeader(token);
  } catch {
    throw invalid("malformed");
  }
  if (header.typ !== "at+jwt") throw invalid("wrong_type");
  if (!verifyingAlgs("token").includes(header.alg)) throw invalid("algorithm_not_allowed");

  let keys = await keySet(env);
  let key = keys.verify.get(header.kid);
  if (!key && Date.now() - keys.loaded > KID_MISS_REFRESH_SECONDS * 1000) {
    keys = await keySet(env, { fresh: true });
    key = keys.verify.get(header.kid);
  }
  if (!key) throw invalid("unknown_kid");
  if (key.alg !== header.alg) throw invalid("algorithm_key_mismatch");

  try {
    const { payload } = await jwtVerify(token, await importJWK(key.publicJwk, key.alg), {
      issuer: ISSUER,
      audience: audienceOf(env, plane),
      algorithms: [key.alg],
      typ: "at+jwt",
      requiredClaims: ["exp", "iat", "jti", "sub", "sid", "cnf"],
      maxTokenAge: `${TTL[plane]}s`,
      clockTolerance: 5,
    });
    if (!payload.sub || !payload.sid || !payload.cnf?.jkt) throw invalid("missing_claims");
    return { ...payload, kid: key.kid, alg: key.alg };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    const reason = { ERR_JWT_EXPIRED: "expired", ERR_JWS_SIGNATURE_VERIFICATION_FAILED: "bad_signature" }[error?.code]
      ?? (error?.claim === "aud" ? "wrong_audience" : error?.claim === "iss" ? "wrong_issuer" : error?.claim === "iat" ? "too_old"
        : error?.code === "ERR_JWT_CLAIM_VALIDATION_FAILED" && error?.reason === "missing" ? "missing_claims" : "invalid");
    throw invalid(reason);
  }
}

export async function jwks(env) {
  const { verify } = await keySet(env);
  return { keys: [...verify.values()].map(key => ({ ...key.publicJwk, kid: key.kid, alg: key.alg, use: "sig" })) };
}

/** Public facts about every key, for the console. No private material leaves the key store. */
export async function describeKeys(env) {
  const keys = await keySet(env, { fresh: true });
  return {
    active_kid: keys.active?.kid ?? null,
    store: keys.source === "keystore" ? "keystore" : "legacy",
    overlap_seconds: OVERLAP_SECONDS,
    supported_algorithms: SUPPORTED_ALGS,
    items: [
      ...[...keys.verify.values()].map(key => ({ kid: key.kid, alg: key.alg, status: key.kid === keys.active?.kid ? "active" : key.status === "active" ? "verify" : key.status, origin: key.origin, verify_until: key.verify_until })),
      ...keys.retired.map(key => ({ kid: key.kid, alg: key.alg, status: key.status === "revoked" ? "revoked" : "retired", origin: key.origin ?? "keystore", verify_until: key.verify_until })),
    ],
  };
}

export async function rotate(env, alg) {
  if (!SUPPORTED_ALGS.includes(alg)) throw new HttpError(400, "algorithm_not_supported");
  if (keystoreEnabled(env)) {
    const result = await keystore.rotate(env, "token", alg, OVERLAP_SECONDS);
    cache = null;
    return result;
  }
  const { configured } = await keySet(env, { fresh: true });
  if (configured.origin === "ephemeral") throw new HttpError(409, "signing_key_not_configured", "Rotation needs a configured signing key.");
  const result = await rotateKey(env, {
    alg,
    overlapSeconds: OVERLAP_SECONDS,
    current: { kid: configured.kid, alg: configured.alg, public_jwk: configured.publicJwk },
  });
  if (!result.ok) throw new HttpError(502, "key_store_unavailable");
  cache = null;
  return result;
}

/** Ends the overlap of a key that only verifies: its tokens are refused from now on (suspected compromise). */
export async function retire(env, kid) {
  if (keystoreEnabled(env)) {
    try {
      const result = await keystore.retire(env, kid);
      cache = null;
      return result;
    } catch (error) {
      if (error.code === "key_not_found") throw new HttpError(404, "key_not_found", "No key with this id is accepted now.");
      if (error.code === "key_still_signing") throw new HttpError(409, "key_still_signing", "Rotate first: the key that signs new tokens cannot be retired.");
      throw error;
    }
  }
  const result = await retireKey(env, kid);
  if (result.error === "key_not_found") throw new HttpError(404, "key_not_found", "No key with this id is accepted now.");
  if (result.error === "key_still_signing") throw new HttpError(409, "key_still_signing", "Rotate first: the key that signs new tokens cannot be retired.");
  if (!result.ok) throw new HttpError(502, "key_store_unavailable");
  cache = null;
  return result;
}

/** The public half and the state of every token key, for the key registry in the database. */
/**
 * Emergency revocation of the signing key (tightening, one operator; 0132 tier key_revoke_active):
 * its tokens stop verifying at once and a new key signs. Only with the key store.
 */
export async function revokeActive(env, alg) {
  if (!keystoreEnabled(env)) throw new HttpError(409, "key_store_required", "Emergency revocation needs the key store (CRYPTO_KEYSTORE and CRYPTO_KEK).");
  if (alg && !SUPPORTED_ALGS.includes(alg)) throw new HttpError(400, "algorithm_not_supported");
  const result = await keystore.revokeActive(env, "token", alg);
  cache = null;
  return result;
}

export async function publicKeys(env) {
  const keys = await keySet(env, { fresh: true });
  return [
    ...[...keys.verify.values()].map(key => ({
      kid: key.kid, alg: key.alg, purpose: "token", origin: key.origin, verify_until: key.verify_until ?? null,
      state: key.kid === keys.active?.kid ? "active" : key.status === "active" ? "verify" : key.status,
      public_jwk: key.publicJwk,
    })),
    ...keys.retired.map(key => ({ kid: key.kid, alg: key.alg, purpose: "token", origin: key.origin ?? "keystore", verify_until: key.verify_until ?? null, state: key.status === "revoked" ? "revoked" : "retired", public_jwk: key.public_jwk })),
  ];
}

function loopback(url) {
  try {
    return ["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * Who the Supabase access token belongs to, checked here against the project's published keys
 * (ES256, RFC 8725: the algorithm list is ours, not the token's). Nothing falls back to asking the
 * Auth server: a token that does not verify is refused with its reason, and an unreachable key set
 * (after the cache) is a 503, never a pass.
 *
 * The one exception is local development against a stack that still signs HS256: with
 * CRYPTO_AUTH_DEV_FALLBACK=1 and a loopback SUPABASE_URL, an HS256 token is checked by that local
 * Auth server. Production cannot reach this branch.
 */
export async function supabaseUser(env, token) {
  if (!env.SUPABASE_URL) throw new HttpError(500, "supabase_not_configured");
  const invalid = reason => new HttpError(401, "supabase_token_invalid", "The sign-in token was refused.", { reason });
  let header;
  try {
    header = decodeProtectedHeader(token);
  } catch {
    throw invalid("malformed");
  }
  if (header.alg === "HS256" && env.CRYPTO_AUTH_DEV_FALLBACK === "1" && loopback(env.SUPABASE_URL)) return localAuthUser(env, token);
  if (header.alg !== "ES256") throw invalid("algorithm_not_allowed");

  const jwksUrl = env.SUPABASE_JWKS_URL ?? `${env.SUPABASE_URL}/auth/v1/.well-known/jwks.json`;
  if (!remoteJwks || remoteJwksUrl !== jwksUrl) {
    remoteJwks = createRemoteJWKSet(new URL(jwksUrl));
    remoteJwksUrl = jwksUrl;
  }
  try {
    const { payload } = await jwtVerify(token, remoteJwks, {
      issuer: `${env.SUPABASE_URL}/auth/v1`,
      audience: "authenticated",
      algorithms: ["ES256"],
      requiredClaims: ["sub", "exp", "iat", "session_id"],
      maxTokenAge: "3605s",
      clockTolerance: 5,
    });
    return { sub: payload.sub, role: payload.role ?? "authenticated", session_id: payload.session_id };
  } catch (error) {
    if (["ERR_JWKS_TIMEOUT", "ERR_JOSE_GENERIC"].includes(error?.code) || error instanceof TypeError) throw new HttpError(503, "auth_unavailable");
    if (error?.code === "ERR_JWKS_NO_MATCHING_KEY") throw invalid("unknown_kid");
    if (error?.code === "ERR_JWT_EXPIRED") throw invalid("expired");
    if (error?.code === "ERR_JWS_SIGNATURE_VERIFICATION_FAILED") throw invalid("bad_signature");
    if (error?.claim === "aud") throw invalid("wrong_audience");
    if (error?.claim === "iss") throw invalid("wrong_issuer");
    if (error?.code === "ERR_JWT_CLAIM_VALIDATION_FAILED") throw invalid(error?.reason === "missing" ? "missing_claims" : "invalid_claims");
    throw invalid("invalid");
  }
}

async function localAuthUser(env, token) {
  let response;
  try {
    response = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY ?? "", Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new HttpError(503, "auth_unavailable");
  }
  if (!response.ok) throw new HttpError(401, "supabase_token_invalid", "The sign-in token was refused.", { reason: "local_auth_refused" });
  const user = await response.json();
  if (!user?.id) throw new HttpError(401, "supabase_token_invalid", "The sign-in token was refused.", { reason: "local_auth_refused" });
  return { sub: user.id, role: user.role ?? "authenticated" };
}
