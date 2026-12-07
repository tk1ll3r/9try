import { seenProof } from "./guard.js";
import { base64url, HttpError } from "./http.js";
import { bytesToHex } from "./transparency.js";
import { b64uDecode } from "./webauthnVerify.js";

export { b64uDecode, decodeCbor, verifyAssertion, verifyRegistration } from "./webauthnVerify.js";

// Stateless WebAuthn step-up challenges bound to (purpose, sub, jkt) with one-time replay memory in CryptoGuard (P1e, spec §E).

const encoder = new TextEncoder();
const PREFIX = encoder.encode("soc-stepup-v1");
const CHALLENGE_TTL_SECONDS = 180;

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

function stepupSecret(env) {
  const secret = env?.CRYPTO_STEPUP_KEY || env?.CRYPTO_DPOP_NONCE_KEY || env?.CRYPTO_KEK || env?.CRYPTO_DB_GATEWAY_SECRET;
  if (!secret || secret.length < 16) throw new HttpError(503, "stepup_unconfigured");
  return secret;
}

async function challengeMac(secret, { purpose, sub, jkt, nonce, expBytes }) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const msg = concat(PREFIX, encoder.encode(purpose), Uint8Array.of(0), encoder.encode(sub), Uint8Array.of(0), encoder.encode(jkt), Uint8Array.of(0), nonce, expBytes);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
}

/** Spec §E: stateless challenge bound to (sub, jkt) so a stolen bearer token cannot complete step-up on another key. */
export async function issueStepupChallenge(env, { sub, jkt, purpose = "authenticate", now = Math.floor(Date.now() / 1000) }) {
  const secret = stepupSecret(env);
  const nonce = crypto.getRandomValues(new Uint8Array(16));
  const exp = BigInt(now + CHALLENGE_TTL_SECONDS);
  const expBytes = new Uint8Array(8);
  new DataView(expBytes.buffer).setBigUint64(0, exp);
  const mac = await challengeMac(secret, { purpose, sub, jkt, nonce, expBytes });
  return {
    challenge: base64url(concat(PREFIX, nonce, expBytes, mac)),
    expires_at: Number(exp),
  };
}

/** Verifies the HMAC binding to (sub, jkt), checks expiry, and consumes the one-time nonce in CryptoGuard. */
export async function verifyStepupChallenge(env, challenge, { sub, jkt, purpose = "authenticate", now = Math.floor(Date.now() / 1000) }) {
  const secret = stepupSecret(env);
  let bytes;
  try { bytes = b64uDecode(challenge); } catch { throw new HttpError(401, "stepup_challenge_invalid"); }
  if (bytes.length !== PREFIX.length + 16 + 8 + 32 || !bytesEqual(bytes.subarray(0, PREFIX.length), PREFIX)) {
    throw new HttpError(401, "stepup_challenge_invalid");
  }
  const nonce = bytes.subarray(PREFIX.length, PREFIX.length + 16);
  const expBytes = bytes.subarray(PREFIX.length + 16, PREFIX.length + 24);
  const mac = bytes.subarray(PREFIX.length + 24);
  const exp = Number(new DataView(expBytes.buffer, expBytes.byteOffset, 8).getBigUint64(0));
  if (now > exp) throw new HttpError(401, "stepup_challenge_expired");
  const expected = await challengeMac(secret, { purpose, sub, jkt, nonce, expBytes });
  if (!bytesEqual(mac, expected)) throw new HttpError(401, "stepup_challenge_mismatch");
  const replayed = await seenProof(env, `stepup:${bytesToHex(nonce)}`, exp + 60);
  if (replayed) throw new HttpError(401, "stepup_challenge_replayed");
  return { nonce: bytesToHex(nonce), exp };
}
