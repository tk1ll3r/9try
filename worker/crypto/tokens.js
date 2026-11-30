import { SignJWT, createRemoteJWKSet, decodeProtectedHeader, exportJWK, generateKeyPair, importJWK, jwtVerify } from "jose";
import { HttpError } from "./http.js";
import { retireKey, rotateKey, storedKeys } from "./guard.js";

// Gateway tokens and the keys that sign them.
//
// A key is known by its `kid`, and the algorithm belongs to the key record, never to the token
// header (RFC 8725): a token naming a known `kid` with another algorithm is refused. Rotation
// keeps the previous key for verification until every token it signed has expired.

export const TOKEN_TTL_SECONDS = 300;
export const ISSUER = "crypto-gateway";
export const AUDIENCES = { admin: "crypto-admin" };
export const SUPPORTED_ALGS = ["ES256", "EdDSA"];
const KEY_CACHE_SECONDS = 30;
const KID_MISS_REFRESH_SECONDS = 5;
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
    ephemeral = { kid: "crypto-admin-ephemeral", alg: "ES256", origin: "ephemeral", privateKey: pair.privateKey, publicJwk: await exportJWK(pair.publicKey) };
  }
  return ephemeral;
}

async function loadKeys(env) {
  const configured = await configuredKey(env);
  let stored = [];
  try {
    stored = (await storedKeys(env, true)).items ?? [];
  } catch {
    // Without the key store the gateway still runs on its configured key.
  }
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

async function keySet(env, { fresh = false } = {}) {
  const stale = !cache || cache.source !== (env.CRYPTO_ADMIN_PRIVATE_JWK ?? "") || Date.now() - cache.loaded > KEY_CACHE_SECONDS * 1000;
  if (fresh || stale) cache = await loadKeys(env);
  return cache;
}

export async function activeKid(env) {
  return (await keySet(env)).active.kid;
}

export async function signToken(env, plane, { sub, sid, jkt, roles = [], scope }) {
  const { active } = await keySet(env);
  return new SignJWT({ sid, scope, cnf: { jkt }, roles })
    .setProtectedHeader({ alg: active.alg, typ: "at+jwt", kid: active.kid })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCES[plane])
    .setSubject(sub)
    .setIssuedAt()
    .setExpirationTime(`${TOKEN_TTL_SECONDS}s`)
    .setJti(crypto.randomUUID())
    .sign(active.privateKey);
}

/** Verifies a gateway access token for one plane. The reason of a refusal is a stable code. */
export async function verifyToken(env, plane, token) {
  const invalid = reason => new HttpError(401, plane === "admin" ? "admin_token_invalid" : "token_invalid", "The access token was refused.", { reason });
  let header;
  try {
    header = decodeProtectedHeader(token);
  } catch {
    throw invalid("malformed");
  }
  if (header.typ !== "at+jwt") throw invalid("wrong_type");
  if (!SUPPORTED_ALGS.includes(header.alg)) throw invalid("algorithm_not_allowed");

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
      audience: AUDIENCES[plane],
      algorithms: [key.alg],
      clockTolerance: 5,
    });
    if (!payload.sub || !payload.sid || !payload.cnf?.jkt) throw invalid("missing_claims");
    return { ...payload, kid: key.kid, alg: key.alg };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    const reason = { ERR_JWT_EXPIRED: "expired", ERR_JWS_SIGNATURE_VERIFICATION_FAILED: "bad_signature" }[error?.code]
      ?? (error?.claim === "aud" ? "wrong_audience" : error?.claim === "iss" ? "wrong_issuer" : "invalid");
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
    active_kid: keys.active.kid,
    overlap_seconds: OVERLAP_SECONDS,
    supported_algorithms: SUPPORTED_ALGS,
    items: [
      ...[...keys.verify.values()].map(key => ({ kid: key.kid, alg: key.alg, status: key.kid === keys.active.kid ? "active" : key.status === "active" ? "verify" : key.status, origin: key.origin, verify_until: key.verify_until })),
      ...keys.retired.map(key => ({ kid: key.kid, alg: key.alg, status: "retired", origin: key.origin, verify_until: key.verify_until })),
    ],
  };
}

export async function rotate(env, alg) {
  if (!SUPPORTED_ALGS.includes(alg)) throw new HttpError(400, "algorithm_not_supported");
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
  const result = await retireKey(env, kid);
  if (result.error === "key_not_found") throw new HttpError(404, "key_not_found", "No key with this id is accepted now.");
  if (result.error === "key_still_signing") throw new HttpError(409, "key_still_signing", "Rotate first: the key that signs new tokens cannot be retired.");
  if (!result.ok) throw new HttpError(502, "key_store_unavailable");
  cache = null;
  return result;
}

/** The public half and the state of every token key, for the key registry in the database. */
export async function publicKeys(env) {
  const keys = await keySet(env, { fresh: true });
  return [
    ...[...keys.verify.values()].map(key => ({
      kid: key.kid, alg: key.alg, purpose: "token", origin: key.origin, verify_until: key.verify_until ?? null,
      state: key.kid === keys.active.kid ? "active" : key.status === "active" ? "verify" : key.status,
      public_jwk: key.publicJwk,
    })),
    ...keys.retired.map(key => ({ kid: key.kid, alg: key.alg, purpose: "token", origin: key.origin, verify_until: key.verify_until ?? null, state: "retired", public_jwk: key.public_jwk })),
  ];
}

/** Who the Supabase access token belongs to. The Auth server stays the authority for sign-in. */
export async function supabaseUser(env, token) {
  if (!env.SUPABASE_URL) throw new HttpError(500, "supabase_not_configured");
  try {
    const jwksUrl = env.SUPABASE_JWKS_URL ?? `${env.SUPABASE_URL}/auth/v1/.well-known/jwks.json`;
    if (!remoteJwks || remoteJwksUrl !== jwksUrl) {
      remoteJwks = createRemoteJWKSet(new URL(jwksUrl));
      remoteJwksUrl = jwksUrl;
    }
    const { payload } = await jwtVerify(token, remoteJwks, {
      issuer: `${env.SUPABASE_URL}/auth/v1`,
      audience: "authenticated",
      algorithms: ["ES256", "RS256"],
      clockTolerance: 5,
    });
    if (!payload.sub) throw new Error("missing sub");
    return { sub: payload.sub, role: payload.role ?? "authenticated" };
  } catch {
    // Older local projects sign access tokens with the legacy HS256 secret. The Auth server
    // remains the authority for those tokens, so ask it rather than trusting an unverified JWT.
    let response;
    try {
      response = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
        headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY ?? "", Authorization: `Bearer ${token}` },
      });
    } catch {
      throw new HttpError(502, "auth_unavailable");
    }
    if (!response.ok) throw new HttpError(401, "supabase_token_invalid");
    const user = await response.json();
    if (!user?.id) throw new HttpError(401, "supabase_token_invalid");
    return { sub: user.id, role: user.role ?? "authenticated" };
  }
}
