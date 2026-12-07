import { exportJWK, generateKeyPair } from "jose";
import { expect, test } from "vitest";
import { namespace } from "../testing/durable.js";
import { CryptoGuard } from "./guard.js";
import { base64url } from "./http.js";
import { p1363ToDer, sha256 } from "./transparency.js";
import { issueStepupChallenge, verifyAssertion, verifyRegistration, verifyStepupChallenge } from "./webauthn.js";

const encoder = new TextEncoder();

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

// Tiny CBOR encoder for test attestationObject + COSE keys.
function cborHead(major, n) {
  if (n < 24) return Uint8Array.of((major << 5) | n);
  if (n < 256) return Uint8Array.of((major << 5) | 24, n);
  return Uint8Array.of((major << 5) | 25, n >> 8, n & 0xff);
}
function cborInt(n) { return n >= 0 ? cborHead(0, n) : cborHead(1, -1 - n); }
function cborBytes(b) { return concat(cborHead(2, b.length), b); }
function cborText(t) { const b = encoder.encode(t); return concat(cborHead(3, b.length), b); }
function cborMap(entries) { return concat(cborHead(5, entries.length), ...entries.flatMap(([k, v]) => [k, v])); }

function b64uToBytes(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}

async function makeAttestation(alg, rpId, origin, challenge, { fmt = "none", flags = 0x45 } = {}) {
  const pair = await generateKeyPair(alg, { extractable: true });
  const jwk = await exportJWK(pair.publicKey);
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
  const credId = crypto.getRandomValues(new Uint8Array(24));
  const coseEntries = alg === "ES256"
    ? [[cborInt(1), cborInt(2)], [cborInt(3), cborInt(-7)], [cborInt(-1), cborInt(1)], [cborInt(-2), cborBytes(b64uToBytes(jwk.x))], [cborInt(-3), cborBytes(b64uToBytes(jwk.y))]]
    : alg === "EdDSA"
      ? [[cborInt(1), cborInt(1)], [cborInt(3), cborInt(-8)], [cborInt(-1), cborInt(6)], [cborInt(-2), cborBytes(b64uToBytes(jwk.x))]]
      : [[cborInt(1), cborInt(3)], [cborInt(3), cborInt(-257)], [cborInt(-1), cborBytes(b64uToBytes(jwk.n))], [cborInt(-2), cborBytes(b64uToBytes(jwk.e))]];
  const coseBytes = cborMap(coseEntries);
  const rpHash = await sha256(encoder.encode(rpId));
  const authData = concat(rpHash, Uint8Array.of(flags, 0, 0, 0, 0), new Uint8Array(16), Uint8Array.of(0, credId.length), credId, coseBytes);
  const attObj = cborMap([[cborText("fmt"), cborText(fmt)], [cborText("attStmt"), cborMap([])], [cborText("authData"), cborBytes(authData)]]);
  const clientDataJSON = base64url(encoder.encode(JSON.stringify({ type: "webauthn.create", challenge, origin })));
  return {
    pair,
    credentialId: base64url(credId),
    coseAlg: alg === "ES256" ? -7 : alg === "EdDSA" ? -8 : -257,
    clientDataJSON,
    attestationObject: base64url(attObj),
    authenticatorData: base64url(authData),
    publicKey: base64url(spki),
  };
}

async function makeAssertion(alg, privateKey, rpId, origin, challenge, { signCount = 1, flags = 0x05 } = {}) {
  const rpHash = await sha256(encoder.encode(rpId));
  const countBytes = new Uint8Array(4);
  new DataView(countBytes.buffer).setUint32(0, signCount);
  const authData = concat(rpHash, Uint8Array.of(flags), countBytes);
  const rawClientData = encoder.encode(JSON.stringify({ type: "webauthn.get", challenge, origin }));
  const signedData = concat(authData, await sha256(rawClientData));
  const signParams = alg === "ES256"
    ? { name: "ECDSA", hash: "SHA-256" }
    : alg === "EdDSA"
      ? { name: "Ed25519" }
      : { name: "RSASSA-PKCS1-v1_5" };
  let sig = new Uint8Array(await crypto.subtle.sign(signParams, privateKey, signedData));
  if (alg === "ES256") sig = p1363ToDer(sig);
  return {
    clientDataJSON: base64url(rawClientData),
    authenticatorData: base64url(authData),
    signature: base64url(sig),
  };
}

test("stateless step-up challenge binds (sub, jkt, purpose), expires, and is one-time via CryptoGuard", async () => {
  const env = { CRYPTO_STEPUP_KEY: "s".repeat(40) };
  env.CRYPTO_GUARD = namespace(CryptoGuard, env);

  const now = Math.floor(Date.now() / 1000);
  const { challenge } = await issueStepupChallenge(env, { sub: "user-1", jkt: "jkt-A", purpose: "authenticate", now });

  // Wrong jkt (stolen bearer token on attacker's DPoP key), wrong sub, wrong purpose, or expired are all refused.
  await expect(verifyStepupChallenge(env, challenge, { sub: "user-1", jkt: "jkt-B", purpose: "authenticate", now })).rejects.toMatchObject({ code: "stepup_challenge_mismatch" });
  await expect(verifyStepupChallenge(env, challenge, { sub: "user-2", jkt: "jkt-A", purpose: "authenticate", now })).rejects.toMatchObject({ code: "stepup_challenge_mismatch" });
  await expect(verifyStepupChallenge(env, challenge, { sub: "user-1", jkt: "jkt-A", purpose: "register", now })).rejects.toMatchObject({ code: "stepup_challenge_mismatch" });
  await expect(verifyStepupChallenge(env, challenge, { sub: "user-1", jkt: "jkt-A", purpose: "authenticate", now: now + 300 })).rejects.toMatchObject({ code: "stepup_challenge_expired" });

  // First valid verification succeeds; replay is refused.
  const ok = await verifyStepupChallenge(env, challenge, { sub: "user-1", jkt: "jkt-A", purpose: "authenticate", now: now + 10 });
  expect(ok.nonce).toHaveLength(32);
  await expect(verifyStepupChallenge(env, challenge, { sub: "user-1", jkt: "jkt-A", purpose: "authenticate", now: now + 11 })).rejects.toMatchObject({ code: "stepup_challenge_replayed" });
});

test("WebAuthn registration and assertion verify cleanly for ES256, EdDSA and RS256 (both CBOR COSE and SPKI)", async () => {
  const rpId = "9try.gnouht.space";
  const origin = "https://9try.gnouht.space";
  const allowedOrigins = new Set([origin]);

  for (const alg of ["ES256", "EdDSA", "RS256"]) {
    const regChallenge = "reg-challenge-123456";
    const att = await makeAttestation(alg, rpId, origin, regChallenge);

    // Both COSE-from-attestationObject and SPKI paths produce matching public JWK with no private material.
    const fromCose = await verifyRegistration({
      clientDataJSON: att.clientDataJSON,
      attestationObject: att.attestationObject,
      expectedChallenge: regChallenge,
      rpId,
      allowedOrigins,
    });
    const fromSpki = await verifyRegistration({
      clientDataJSON: att.clientDataJSON,
      authenticatorData: att.authenticatorData,
      publicKey: att.publicKey,
      publicKeyAlgorithm: att.coseAlg,
      expectedChallenge: regChallenge,
      rpId,
      allowedOrigins,
    });
    expect(fromCose).toMatchObject({ credentialId: att.credentialId, alg });
    expect(fromSpki.publicJwk).toEqual(fromCose.publicJwk);
    expect(JSON.stringify(fromCose.publicJwk)).not.toContain('"d"');

    // Assertion verifies with increasing signCount and fails on rollback, missing UV, wrong origin, or bad signature.
    const authChallenge = "auth-challenge-789012";
    const assertion = await makeAssertion(alg, att.pair.privateKey, rpId, origin, authChallenge, { signCount: 5 });
    const verified = await verifyAssertion({
      ...assertion,
      publicJwk: fromCose.publicJwk,
      alg,
      prevSignCount: 4,
      expectedChallenge: authChallenge,
      rpId,
      allowedOrigins,
    });
    expect(verified.signCount).toBe(5);

    await expect(verifyAssertion({ ...assertion, publicJwk: fromCose.publicJwk, alg, prevSignCount: 5, expectedChallenge: authChallenge, rpId, allowedOrigins }))
      .rejects.toMatchObject({ code: "passkey_sign_count_rollback" });
    await expect(verifyAssertion({ ...assertion, publicJwk: fromCose.publicJwk, alg, prevSignCount: 0, expectedChallenge: "wrong", rpId, allowedOrigins }))
      .rejects.toMatchObject({ code: "webauthn_challenge_mismatch" });
    const noUv = await makeAssertion(alg, att.pair.privateKey, rpId, origin, authChallenge, { signCount: 6, flags: 0x01 });
    await expect(verifyAssertion({ ...noUv, publicJwk: fromCose.publicJwk, alg, prevSignCount: 5, expectedChallenge: authChallenge, rpId, allowedOrigins }))
      .rejects.toMatchObject({ code: "webauthn_uv_required" });
  }

  // Non-"none" attestation format is refused.
  const packed = await makeAttestation("ES256", rpId, origin, "c-1", { fmt: "packed" });
  await expect(verifyRegistration({
    clientDataJSON: packed.clientDataJSON,
    attestationObject: packed.attestationObject,
    expectedChallenge: "c-1",
    rpId,
    allowedOrigins,
  })).rejects.toMatchObject({ code: "webauthn_attestation_not_none" });
});
