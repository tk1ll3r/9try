import { createHash, createPrivateKey, createPublicKey, randomBytes, verify as cryptoVerify } from "node:crypto";

// RFC 9421 + RFC 9530 HTTP Message Signatures for CryptoTrust SOC signed log ingestion (Spec §B)
// and Spec §D SOAR action polling. Zero external dependencies so the forwarder runs cleanly on Node 22.

export const INGEST_TAG = "soc-ingest-v1";
export const ACTION_POLL_TAG = "soc-actions-v1";
const encoder = new TextEncoder();

export const ALLOWED_INGEST_FIELDS = new Set([
  "event_id",
  "event_time",
  "request_id",
  "source",
  "event_type",
  "principal_hash",
  "actor_ref",
  "ip_hash",
  "session_id",
  "client_id",
  "workload_id",
  "workload_identity",
  "authn_method",
  "token_type",
  "alg",
  "token_alg",
  "kid",
  "token_kid",
  "iss",
  "aud_hash",
  "scope_set",
  "proof_status",
  "dpop_status",
  "proof_jti_hash",
  "token_binding",
  "signature_status",
  "policy_id",
  "policy_version",
  "decision",
  "decision_reason",
  "reason",
  "plane",
  "stage",
  "stages",
  "backend_object_authz",
  "object_ref_hash",
  "credential_change",
  "tls_version",
  "tls_cipher",
  "tls_peer_fingerprint",
  "route_template",
  "route",
  "method",
  "status_code",
  "status",
  "country",
  "asn",
  "latency_ms",
  "gateway_cycles",
  "crypto_verify_cycles",
  "policy_eval_us",
  "kms_calls",
  "body_hash",
]);

export const FORBIDDEN_LABEL_FIELDS = new Set(["attack_label", "attack_id", "scenario_id"]);

const HIGH_SIGNAL_TYPES = new Set([
  "gateway_token_rejected",
  "gateway_route_rejected",
  "policy_evaluation_failed",
  "mtls_peer_rejected",
  "soar_action_enforced",
  "soar_action_applied",
  "soar_action_rejected",
  "vault_transit_encrypt",
  "vault_transit_decrypt",
  "vault_audit",
  "opa_decision",
  "spire_svid_issued",
  "keycloak_auth_event",
]);

export function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

/** RFC 9530 Content-Digest: sha-256=:<base64>: */
export function contentDigest(body) {
  const bytes = typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.from(body);
  return `sha-256=:${createHash("sha256").update(bytes).digest("base64")}:`;
}

function escapeParam(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function serializeSignatureParams(components, params) {
  const covered = components.map(name => `"${name.toLowerCase()}"`).join(" ");
  const items = params
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([name, value]) => (typeof value === "number" ? `;${name}=${Math.trunc(value)}` : `;${name}="${escapeParam(value)}"`))
    .join("");
  return `(${covered})${items}`;
}

export function signatureBase({ method, url, headers }, components, signatureParams) {
  const parsed = new URL(url);
  const getHeader = name => (typeof headers?.get === "function" ? headers.get(name) : headers?.[name] ?? headers?.[name.toLowerCase()]);
  const lines = components.map(raw => {
    const name = raw.toLowerCase();
    let value;
    if (name === "@method") value = method.toUpperCase();
    else if (name === "@target-uri") value = parsed.href;
    else if (name === "@path") value = parsed.pathname;
    else if (name === "@authority") value = parsed.host.toLowerCase();
    else if (name === "@query") value = parsed.search || "?";
    else {
      const h = getHeader(name);
      if (h === undefined || h === null) throw new Error(`covered field ${name} is missing`);
      value = String(h).trim();
    }
    if (/[\r\n]/.test(value)) throw new Error(`covered field ${name} has line break`);
    return `"${name}": ${value}`;
  });
  lines.push(`"@signature-params": ${signatureParams}`);
  return lines.join("\n");
}

export async function generateEd25519Keypair() {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  const b64 = Buffer.from(pkcs8).toString("base64");
  const pem = `-----BEGIN PRIVATE KEY-----\n${(b64.match(/.{1,64}/g) ?? [b64]).join("\n")}\n-----END PRIVATE KEY-----\n`;
  return {
    privateKey: pair.privateKey,
    publicKey: pair.publicKey,
    privatePem: pem,
    publicJwk: { kty: pub.kty, crv: pub.crv, x: pub.x },
  };
}

export async function importPrivateKeyPem(pem, alg = "ed25519") {
  const b64 = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Buffer.from(b64, "base64");
  const params = alg === "ecdsa-p256-sha256" ? { name: "ECDSA", namedCurve: "P-256" } : { name: "Ed25519" };
  const privateKey = await crypto.subtle.importKey("pkcs8", der, params, true, ["sign"]);
  // Derive matching public JWK via node:crypto so we never store private component `d`
  const nodeKey = createPrivateKey({ key: pem, format: "pem" });
  const pubJwk = createPublicKey(nodeKey).export({ format: "jwk" });
  const cleanPub = alg === "ecdsa-p256-sha256"
    ? { kty: pubJwk.kty, crv: pubJwk.crv, x: pubJwk.x, y: pubJwk.y }
    : { kty: pubJwk.kty, crv: pubJwk.crv, x: pubJwk.x };
  return { privateKey, publicJwk: cleanPub };
}

/**
 * Signs a POST /crypto/api/ingest/v1/events batch with RFC 9421 + RFC 9530 (Spec §B).
 */
export async function signIngestBatch({
  url,
  keyid,
  privateKey,
  alg = "ed25519",
  seq,
  prevBatchDigest = "",
  events,
  sentAt = new Date().toISOString(),
  now = Math.floor(Date.now() / 1000),
  ttlSeconds = 120,
  nonce = randomBytes(16).toString("base64url"),
  tag = INGEST_TAG,
}) {
  const payload = { v: 1, source_seq: seq, prev_batch_digest: prevBatchDigest, sent_at: sentAt, events };
  const rawBody = JSON.stringify(payload);
  const batchDigest = sha256Hex(rawBody);
  const digestHeader = contentDigest(rawBody);
  const headers = {
    "content-type": "application/json",
    "content-digest": digestHeader,
  };
  const components = ["@method", "@target-uri", "content-digest", "content-type"];
  const params = [
    ["created", now],
    ["expires", now + Math.min(Math.max(ttlSeconds, 30), 300)],
    ["nonce", nonce],
    ["keyid", keyid],
    ["alg", alg],
    ["tag", tag],
  ];
  const sigParams = serializeSignatureParams(components, params);
  const base = signatureBase({ method: "POST", url, headers }, components, sigParams);
  const webAlg = alg === "ecdsa-p256-sha256" ? { name: "ECDSA", hash: "SHA-256" } : { name: "Ed25519" };
  const sigBytes = new Uint8Array(await crypto.subtle.sign(webAlg, privateKey, encoder.encode(base)));
  const sigB64 = Buffer.from(sigBytes).toString("base64");
  return {
    url,
    rawBody,
    batchDigest,
    payload,
    base,
    headers: {
      ...headers,
      "signature-input": `sig1=${sigParams}`,
      signature: `sig1=:${sigB64}:`,
    },
  };
}

/**
 * Signs a GET request (e.g. Spec §D GET /crypto/api/ingest/v1/actions?after_seq=...) with RFC 9421.
 */
export async function signSignedGet({
  url,
  keyid,
  privateKey,
  alg = "ed25519",
  now = Math.floor(Date.now() / 1000),
  ttlSeconds = 120,
  nonce = randomBytes(16).toString("base64url"),
  tag = ACTION_POLL_TAG,
}) {
  const headers = { accept: "application/json" };
  const components = ["@method", "@target-uri", "accept"];
  const params = [
    ["created", now],
    ["expires", now + Math.min(Math.max(ttlSeconds, 30), 300)],
    ["nonce", nonce],
    ["keyid", keyid],
    ["alg", alg],
    ["tag", tag],
  ];
  const sigParams = serializeSignatureParams(components, params);
  const base = signatureBase({ method: "GET", url, headers }, components, sigParams);
  const webAlg = alg === "ecdsa-p256-sha256" ? { name: "ECDSA", hash: "SHA-256" } : { name: "Ed25519" };
  const sigBytes = new Uint8Array(await crypto.subtle.sign(webAlg, privateKey, encoder.encode(base)));
  return {
    url,
    base,
    headers: {
      ...headers,
      "signature-input": `sig1=${sigParams}`,
      signature: `sig1=:${Buffer.from(sigBytes).toString("base64")}:`,
    },
  };
}

/**
 * Verifies a `soc-receipt+jwt` returned by POST /crypto/api/ingest/v1/events against public JWKS.
 */
export function verifyReceiptJws(receipt, jwks, { expectedKeyid, expectedSeq, expectedBatchDigest } = {}) {
  if (typeof receipt !== "string") return { ok: false, reason: "receipt_missing" };
  const parts = receipt.split(".");
  if (parts.length !== 3) return { ok: false, reason: "receipt_malformed" };
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "receipt_decode_failed" };
  }
  if (header.typ !== "soc-receipt+jwt") return { ok: false, reason: "wrong_typ" };
  const keys = Array.isArray(jwks?.keys) ? jwks.keys : Array.isArray(jwks) ? jwks : [];
  const pub = keys.find(k => k.kid === header.kid && (!k.purpose || k.purpose === "receipt"));
  if (!pub) return { ok: false, reason: "unknown_receipt_kid" };

  const keyObj = createPublicKey({ key: pub, format: "jwk" });
  const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`);
  const sig = Buffer.from(parts[2], "base64url");
  let valid = false;
  if (header.alg === "ES256" && pub.kty === "EC") {
    valid = cryptoVerify("sha256", signingInput, { key: keyObj, dsaEncoding: "ieee-p1363" }, sig);
  } else if (header.alg === "EdDSA" && pub.kty === "OKP") {
    valid = cryptoVerify(null, signingInput, keyObj, sig);
  } else {
    return { ok: false, reason: "alg_mismatch" };
  }
  if (!valid) return { ok: false, reason: "bad_signature" };
  if (expectedKeyid && payload.sub !== expectedKeyid) return { ok: false, reason: "sub_mismatch" };
  if (expectedSeq !== undefined && payload.seq !== expectedSeq) return { ok: false, reason: "seq_mismatch" };
  if (expectedBatchDigest && payload.batch_digest !== expectedBatchDigest) return { ok: false, reason: "digest_mismatch" };
  return { ok: true, header, payload };
}

// Scrub secret/PII patterns from free-text fields before transmitting to production SOC.
const REDACT_PATTERNS = [
  /eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /-----BEGIN [A-Z0-9 ]+-----/g,
  /\b(?:Bearer|DPoP|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bsb_secret_[A-Za-z0-9_-]{8,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  /\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b/g,
];

function scrubText(value) {
  let out = String(value);
  for (const re of REDACT_PATTERNS) out = out.replace(re, "[redacted]");
  return out;
}

const HASH_FIELDS = new Set(["principal_hash", "actor_ref", "ip_hash", "aud_hash", "proof_jti_hash", "object_ref_hash", "tls_peer_fingerprint", "body_hash", "request_id", "session_id", "event_id"]);

export function sanitizeForIngest(raw, fallbackSource = "forwarder") {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (FORBIDDEN_LABEL_FIELDS.has(k)) continue;
    if (!ALLOWED_INGEST_FIELDS.has(k)) continue;
    if (v === undefined || v === null) continue;
    if (typeof v === "string") {
      out[k] = HASH_FIELDS.has(k) ? v.slice(0, 128) : scrubText(v).slice(0, 512);
    } else if (typeof v === "number" || typeof v === "boolean") {
      out[k] = v;
    } else if (Array.isArray(v)) {
      out[k] = v.slice(0, 32).map(item => (typeof item === "string" ? scrubText(item).slice(0, 128) : item));
    }
  }
  if (!out.event_time) out.event_time = new Date().toISOString();
  if (!out.source) out.source = fallbackSource;
  if (!out.event_type) out.event_type = "lab_event";
  return out;
}

/**
 * Free-tier budget policy: keep 100% of deny & high-signal security events, sample benign allows.
 */
export function shouldKeepEvent(event, { allowSampleRate = 0.2, random = Math.random } = {}) {
  if (!event) return false;
  if (event.decision && event.decision !== "allow") return true;
  if (HIGH_SIGNAL_TYPES.has(event.event_type)) return true;
  if (event.kms_calls && event.kms_calls > 0) return true;
  if (allowSampleRate >= 1) return true;
  if (allowSampleRate <= 0) return false;
  return random() < allowSampleRate;
}
