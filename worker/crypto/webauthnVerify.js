import { base64url, HttpError } from "./http.js";
import { derToP1363, sha256 } from "./transparency.js";

// Pure-WebCrypto WebAuthn (Level 2/3) registration & assertion verifier (zero external or Workers-only deps).
// Supports ES256 (COSE -7), EdDSA (COSE -8) and RS256 (COSE -257), requires UP + UV, attestation "none" only.

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const COSE_ALG = { "-7": "ES256", "-8": "EdDSA", "-257": "RS256" };

export function b64uDecode(text) {
  if (typeof text !== "string" || !/^[A-Za-z0-9_-]+$/.test(text)) throw new HttpError(400, "webauthn_malformed_base64url");
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function concat(...parts) {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** Minimal strict CBOR decoder (RFC 8949) for attestationObject and COSE public keys. */
export function decodeCbor(bytes, start = 0) {
  let offset = start;
  const readLength = info => {
    if (info < 24) return info;
    if (info === 24) { const v = bytes[offset]; offset += 1; return v; }
    if (info === 25) { const v = (bytes[offset] << 8) | bytes[offset + 1]; offset += 2; return v; }
    if (info === 26) { const v = new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0); offset += 4; return v; }
    throw new HttpError(400, "webauthn_cbor_unsupported");
  };
  const read = () => {
    if (offset >= bytes.length) throw new HttpError(400, "webauthn_cbor_truncated");
    const head = bytes[offset];
    offset += 1;
    const major = head >> 5;
    const info = head & 0x1f;
    if (major === 0) return readLength(info);
    if (major === 1) return -1 - readLength(info);
    if (major === 2) {
      const len = readLength(info);
      if (offset + len > bytes.length) throw new HttpError(400, "webauthn_cbor_truncated");
      const out = bytes.slice(offset, offset + len);
      offset += len;
      return out;
    }
    if (major === 3) {
      const len = readLength(info);
      if (offset + len > bytes.length) throw new HttpError(400, "webauthn_cbor_truncated");
      const out = decoder.decode(bytes.subarray(offset, offset + len));
      offset += len;
      return out;
    }
    if (major === 4) {
      const len = readLength(info);
      const arr = [];
      for (let i = 0; i < len; i += 1) arr.push(read());
      return arr;
    }
    if (major === 5) {
      const len = readLength(info);
      const map = new Map();
      for (let i = 0; i < len; i += 1) {
        const k = read();
        const v = read();
        map.set(k, v);
      }
      return map;
    }
    if (major === 7) {
      if (info === 20) return false;
      if (info === 21) return true;
      if (info === 22) return null;
    }
    throw new HttpError(400, "webauthn_cbor_unsupported");
  };
  return { value: read(), offset };
}

function coseToJwk(cose) {
  if (!(cose instanceof Map)) throw new HttpError(400, "webauthn_cose_invalid");
  const kty = cose.get(1);
  const algNum = cose.get(3);
  const alg = COSE_ALG[String(algNum)];
  if (!alg) throw new HttpError(400, "webauthn_algorithm_not_allowed");
  if (alg === "ES256" && kty === 2 && cose.get(-1) === 1) {
    const x = cose.get(-2);
    const y = cose.get(-3);
    if (!(x instanceof Uint8Array) || !(y instanceof Uint8Array) || x.length !== 32 || y.length !== 32) {
      throw new HttpError(400, "webauthn_cose_invalid");
    }
    return { alg, publicJwk: { kty: "EC", crv: "P-256", x: base64url(x), y: base64url(y) } };
  }
  if (alg === "EdDSA" && kty === 1 && cose.get(-1) === 6) {
    const x = cose.get(-2);
    if (!(x instanceof Uint8Array) || x.length !== 32) throw new HttpError(400, "webauthn_cose_invalid");
    return { alg, publicJwk: { kty: "OKP", crv: "Ed25519", x: base64url(x) } };
  }
  if (alg === "RS256" && kty === 3) {
    const n = cose.get(-1);
    const e = cose.get(-2);
    if (!(n instanceof Uint8Array) || !(e instanceof Uint8Array) || n.length < 256) throw new HttpError(400, "webauthn_cose_invalid");
    return { alg, publicJwk: { kty: "RSA", n: base64url(n), e: base64url(e) } };
  }
  throw new HttpError(400, "webauthn_cose_invalid");
}

function cleanPublicJwk(jwk) {
  if (jwk.kty === "EC") return { kty: "EC", crv: jwk.crv, x: jwk.x, y: jwk.y };
  if (jwk.kty === "OKP") return { kty: "OKP", crv: jwk.crv, x: jwk.x };
  if (jwk.kty === "RSA") return { kty: "RSA", n: jwk.n, e: jwk.e };
  throw new HttpError(400, "webauthn_key_unsupported");
}

async function importSpkiToJwk(spkiBytes, coseAlg) {
  const alg = COSE_ALG[String(coseAlg)];
  if (!alg) throw new HttpError(400, "webauthn_algorithm_not_allowed");
  const importParams = alg === "ES256"
    ? { name: "ECDSA", namedCurve: "P-256" }
    : alg === "EdDSA"
      ? { name: "Ed25519" }
      : { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  let key;
  try {
    key = await crypto.subtle.importKey("spki", spkiBytes, importParams, true, ["verify"]);
  } catch {
    throw new HttpError(400, "webauthn_spki_invalid");
  }
  return { alg, publicJwk: cleanPublicJwk(await crypto.subtle.exportKey("jwk", key)) };
}

function checkClientData(rawBytes, expectedType, expectedChallenge, allowedOrigins) {
  let parsed;
  try { parsed = JSON.parse(decoder.decode(rawBytes)); } catch { throw new HttpError(400, "webauthn_client_data_invalid"); }
  if (parsed.type !== expectedType) throw new HttpError(401, "webauthn_type_mismatch");
  if (parsed.challenge !== expectedChallenge) throw new HttpError(401, "webauthn_challenge_mismatch");
  if (!allowedOrigins.has(parsed.origin)) throw new HttpError(401, "webauthn_origin_mismatch");
  return parsed;
}

async function checkAuthDataHeader(authData, rpId) {
  if (!(authData instanceof Uint8Array) || authData.length < 37) throw new HttpError(400, "webauthn_auth_data_invalid");
  const rpHash = await sha256(encoder.encode(rpId));
  if (!bytesEqual(authData.subarray(0, 32), rpHash)) throw new HttpError(401, "webauthn_rpid_mismatch");
  const flags = authData[32];
  const up = Boolean(flags & 0x01);
  const uv = Boolean(flags & 0x04);
  const at = Boolean(flags & 0x40);
  if (!up || !uv) throw new HttpError(401, "webauthn_uv_required");
  const signCount = new DataView(authData.buffer, authData.byteOffset + 33, 4).getUint32(0);
  return { flags, up, uv, at, signCount };
}

/** Verifies a WebAuthn registration response (attestation "none" only) and returns the clean public JWK. */
export async function verifyRegistration({
  clientDataJSON,
  attestationObject,
  authenticatorData,
  publicKey,
  publicKeyAlgorithm,
  expectedChallenge,
  rpId,
  allowedOrigins,
}) {
  const rawClientData = b64uDecode(clientDataJSON);
  checkClientData(rawClientData, "webauthn.create", expectedChallenge, allowedOrigins);

  let authData;
  if (attestationObject) {
    const { value: att } = decodeCbor(b64uDecode(attestationObject));
    if (!(att instanceof Map)) throw new HttpError(400, "webauthn_attestation_invalid");
    if (att.get("fmt") !== "none") throw new HttpError(400, "webauthn_attestation_not_none");
    authData = att.get("authData");
  } else if (authenticatorData) {
    authData = b64uDecode(authenticatorData);
  } else {
    throw new HttpError(400, "webauthn_auth_data_missing");
  }

  const header = await checkAuthDataHeader(authData, rpId);
  if (!header.at || authData.length < 55) throw new HttpError(400, "webauthn_attested_data_missing");
  const credLen = (authData[53] << 8) | authData[54];
  if (credLen < 16 || 55 + credLen > authData.length) throw new HttpError(400, "webauthn_credential_id_invalid");
  const credentialId = base64url(authData.subarray(55, 55 + credLen));

  let extracted;
  if (publicKey && publicKeyAlgorithm !== undefined && publicKeyAlgorithm !== null) {
    extracted = await importSpkiToJwk(b64uDecode(publicKey), publicKeyAlgorithm);
  } else {
    const { value: cose } = decodeCbor(authData, 55 + credLen);
    extracted = coseToJwk(cose);
  }

  return {
    credentialId,
    alg: extracted.alg,
    publicJwk: extracted.publicJwk,
    signCount: header.signCount,
  };
}

/** Verifies a WebAuthn authentication assertion against a stored public JWK and previous signCount. */
export async function verifyAssertion({
  clientDataJSON,
  authenticatorData,
  signature,
  publicJwk,
  alg,
  prevSignCount = 0,
  expectedChallenge,
  rpId,
  allowedOrigins,
}) {
  const rawClientData = b64uDecode(clientDataJSON);
  checkClientData(rawClientData, "webauthn.get", expectedChallenge, allowedOrigins);

  const authData = b64uDecode(authenticatorData);
  const header = await checkAuthDataHeader(authData, rpId);
  if ((prevSignCount > 0 || header.signCount > 0) && header.signCount <= prevSignCount) {
    throw new HttpError(401, "passkey_sign_count_rollback");
  }

  const clientDataHash = await sha256(rawClientData);
  const signedData = concat(authData, clientDataHash);
  const rawSigBytes = b64uDecode(signature);

  let importParams;
  let verifyParams;
  let sigBytes = rawSigBytes;
  if (alg === "ES256") {
    importParams = { name: "ECDSA", namedCurve: "P-256" };
    verifyParams = { name: "ECDSA", hash: "SHA-256" };
    try { sigBytes = derToP1363(rawSigBytes); } catch { throw new HttpError(401, "webauthn_signature_invalid"); }
  } else if (alg === "EdDSA") {
    importParams = { name: "Ed25519" };
    verifyParams = { name: "Ed25519" };
  } else if (alg === "RS256") {
    importParams = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
    verifyParams = { name: "RSASSA-PKCS1-v1_5" };
  } else {
    throw new HttpError(401, "webauthn_algorithm_not_allowed");
  }

  const key = await crypto.subtle.importKey("jwk", publicJwk, importParams, false, ["verify"]);
  const ok = await crypto.subtle.verify(verifyParams, key, sigBytes, signedData);
  if (!ok) throw new HttpError(401, "webauthn_signature_invalid");

  return { signCount: header.signCount };
}
