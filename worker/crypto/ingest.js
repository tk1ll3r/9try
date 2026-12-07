import { seenProof } from "./guard.js";
import { HttpError, readRawBody, serviceRpc, sha256Hex } from "./http.js";
import { verifyMessage } from "./httpsig.js";
import { keystore, keystoreEnabled } from "./keystore.js";
import { eventFields } from "./siem.js";
import { ISSUER } from "./tokens.js";

// Signed external log ingestion (P3, migration 0137, Spec §B).
//
// Wire profile:
//   POST /crypto/api/ingest/v1/events
//   Signature-Input: sig1=("@method" "@target-uri" "content-digest" "content-type");
//                    created=<unix>;expires=<unix>;nonce="<16..128 b64url>";keyid="<id>";
//                    alg="ed25519"|"ecdsa-p256-sha256";tag="soc-ingest-v1"
//   Signature:       sig1=:<base64>:
//   Content-Digest:  sha-256=:<base64>:
//   TLS 1.3 required; body <= 64 KiB; <= 200 events; ground-truth labels & leaked secrets rejected;
//   returns 202 with signed JWS receipt (`typ: soc-receipt+jwt`) only AFTER database commit.

export const INGEST_TAG = "soc-ingest-v1";
export const MAX_INGEST_BYTES = 64 * 1024;
export const MAX_INGEST_EVENTS = 200;
export const MAX_SIGNATURE_WINDOW_SECONDS = 300;
export const MAX_CLOCK_SKEW_SECONDS = 60;
export const NONCE_TTL_SECONDS = 600;
const SOURCE_CACHE_TTL_MS = 60_000;

/** Ground-truth labels from experiments must NEVER enter the detection pipeline. */
export const FORBIDDEN_LABEL_FIELDS = new Set(["attack_label", "attack_id", "scenario_id"]);

/** Allow-list derived from siem.js eventFields minus forbidden labels, plus edge/pipeline fields. */
export const ALLOWED_INGEST_FIELDS = new Set([
  ...eventFields.filter(name => !FORBIDDEN_LABEL_FIELDS.has(name)),
  "plane", "route", "method", "status", "reason", "stage", "stages",
  "actor_ref", "ip_hash", "session_id", "token_alg", "token_kid",
  "dpop_status", "tls_version", "tls_cipher", "country", "asn", "body_hash",
]);

const HASH_OR_ID_FIELD = /(_hash|_id|_kid|_fingerprint|_digest|_ref|_integrity)$|^(iss|route|route_template|policy_id|policy_version|tls_cipher|workload_identity|event_time|ingested_at|sent_at)$/;

/** Leak detectors (Spec §B). Never return or log the matched secret — only field name and detector id. */
export const LEAK_DETECTORS = [
  { id: "jwt_or_jws", pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/ },
  { id: "pem_block", pattern: /-----BEGIN [A-Z0-9 ]+-----/ },
  { id: "auth_scheme_header", pattern: /\b(?:Bearer|DPoP|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/i },
  { id: "aws_access_key", pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: "supabase_secret", pattern: /\bsb_secret_[A-Za-z0-9_-]{8,}\b/ },
  { id: "github_token", pattern: /\bgh[pousr]_[A-Za-z0-9]{16,}\b/ },
  { id: "slack_token", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { id: "email", pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/ },
  { id: "raw_ip", pattern: /\b(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\b|\b(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{1,4}\b/i },
];

function shannonEntropy(text) {
  const counts = new Map();
  for (const ch of text) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / text.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function detectStringLeak(field, value) {
  for (const { id, pattern } of LEAK_DETECTORS) {
    if (pattern.test(value)) return id;
  }
  if (!HASH_OR_ID_FIELD.test(field)) {
    for (const token of value.split(/[^A-Za-z0-9+/=_-]+/)) {
      if (token.length >= 32 && shannonEntropy(token) >= 4.2) {
        return "high_entropy_secret";
      }
    }
  }
  return null;
}

/**
 * Inspects one event for forbidden ground-truth labels and leaked credentials/PII.
 * Returns `{ field, detector }` on the first hit, or null when clean. Never includes the value.
 */
export function scanEventForLeaks(event) {
  if (!event || typeof event !== "object" || Array.isArray(event)) {
    return { field: "$root", detector: "invalid_event_object" };
  }
  for (const key of Object.keys(event)) {
    if (FORBIDDEN_LABEL_FIELDS.has(key)) {
      return { field: key, detector: "ground_truth_label" };
    }
  }
  const walk = (field, value, depth = 0) => {
    if (depth > 4 || value === null || value === undefined) return null;
    if (typeof value === "string") {
      const hit = detectStringLeak(field, value);
      return hit ? { field, detector: hit } : null;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        const hit = walk(field, item, depth + 1);
        if (hit) return hit;
      }
      return null;
    }
    if (typeof value === "object") {
      for (const [k, v] of Object.entries(value)) {
        if (FORBIDDEN_LABEL_FIELDS.has(k)) return { field: `${field}.${k}`, detector: "ground_truth_label" };
        const hit = walk(k, v, depth + 1);
        if (hit) return hit;
      }
    }
    return null;
  };
  for (const [key, value] of Object.entries(event)) {
    const hit = walk(key, value, 0);
    if (hit) return hit;
  }
  return null;
}

export function sanitizeEvent(event) {
  const out = {};
  for (const [key, value] of Object.entries(event)) {
    if (ALLOWED_INGEST_FIELDS.has(key) && value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

// ---- 60-second source key cache ---------------------------------------------------------------------------

const sourceCache = new Map();

export function evictSource(keyid) {
  sourceCache.delete(keyid);
}

export function clearSourceCache() {
  sourceCache.clear();
}

export async function lookupSource(env, keyid, { requestId = null } = {}) {
  const now = Date.now();
  const cached = sourceCache.get(keyid);
  if (cached && cached.expiresAt > now) return cached.value;

  let row;
  try {
    row = await serviceRpc(env, "svc:ingest", "soc_svc_lookup_source", { p_keyid: keyid }, { requestId });
  } catch (error) {
    if (error instanceof HttpError && error.status >= 500) {
      throw new HttpError(503, "database_unavailable");
    }
    throw error;
  }

  const value = row?.found ? row : null;
  if (sourceCache.size > 256) sourceCache.clear();
  sourceCache.set(keyid, { value, expiresAt: now + SOURCE_CACHE_TTL_MS });
  return value;
}

// ---- PEP ingest plane steps (token & proof) ---------------------------------------------------------------

function isLoopbackHost(host) {
  if (!host) return false;
  const clean = host.toLowerCase().replace(/^\[|\]$/g, "");
  const name = clean.startsWith("::1") ? "::1" : clean.split(":")[0];
  return name === "127.0.0.1" || name === "localhost" || name === "::1";
}

function localCandidateMessages(request, env, url) {
  // In local `wrangler dev` with a custom_domain route in wrangler.jsonc, wrangler rewrites
  // request.url and Host to the route domain (e.g. http://9try.gnouht.space/...). When
  // CRYPTO_INGEST_ALLOW_LOCAL_HTTP=true, also allow loopback origins listed in CRYPTO_HTU_ORIGIN.
  // Production never sets CRYPTO_INGEST_ALLOW_LOCAL_HTTP and always verifies exact request.url.
  if (env?.CRYPTO_INGEST_ALLOW_LOCAL_HTTP !== "true") return [];
  const out = [];
  for (const raw of (env.CRYPTO_HTU_ORIGIN ?? "").split(",")) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const candidate = new URL(trimmed);
      if (isLoopbackHost(candidate.hostname)) {
        out.push({
          origin: candidate.origin,
          message: { method: request.method, url: `${candidate.origin}${url.pathname}${url.search}`, headers: request.headers },
        });
      }
    } catch { /* ignore malformed origin */ }
  }
  return out;
}

export async function verifyIngestToken(call) {
  const { env, request, url, event } = call;
  if (env?.CRYPTO_INGEST !== "on") {
    throw new HttpError(503, "ingest_disabled", "Signed log ingestion is currently disabled.");
  }
  const { raw, bytes } = await readRawBody(request, MAX_INGEST_BYTES);
  call.rawBody = raw;
  call.rawBytes = bytes;
  event.body_hash = await sha256Hex(raw);

  const now = Math.floor(Date.now() / 1000);
  let matchedSource = null;
  const verifyOpts = {
    required: ["@method", "@target-uri", "content-digest", "content-type"],
    requiredParams: ["created", "expires", "nonce", "keyid", "alg", "tag"],
    tag: INGEST_TAG,
    maxAgeSeconds: MAX_CLOCK_SKEW_SECONDS,
    futureSeconds: MAX_CLOCK_SKEW_SECONDS,
    now,
    body: raw,
    lookupKey: async keyid => {
      const source = await lookupSource(env, keyid, { requestId: event.request_id });
      if (!source) return null;
      matchedSource = source;
      return { alg: source.alg, key: source.public_jwk };
    },
  };

  let verified = await verifyMessage(request, verifyOpts);
  let matchedLocalOrigin = null;
  if (!verified.ok && verified.reason === "signature_invalid") {
    for (const cand of localCandidateMessages(request, env, url)) {
      const attempt = await verifyMessage(cand.message, verifyOpts);
      if (attempt.ok) {
        verified = attempt;
        matchedLocalOrigin = cand.origin;
        break;
      }
    }
  }

  if (!verified.ok) {
    throw new HttpError(401, "ingest_signature_invalid", "HTTP signature verification failed.", { reason: verified.reason });
  }

  const { created, expires, nonce } = verified.params;
  if (typeof expires !== "number" || expires - created > MAX_SIGNATURE_WINDOW_SECONDS) {
    throw new HttpError(401, "ingest_signature_invalid", "Signature validity window exceeds 300 seconds.", { reason: "signature_window_too_long" });
  }
  if (typeof nonce !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(nonce)) {
    throw new HttpError(401, "ingest_signature_invalid", "Malformed signature nonce.", { reason: "malformed_nonce" });
  }

  call.subject = matchedSource.keyid;
  call.ingestSource = matchedSource;
  call.ingestSig = verified;
  call.ingestLocalOrigin = matchedLocalOrigin;
  event.token_type = "rfc9421";
  event.token_alg = matchedSource.alg;
  event.token_kid = matchedSource.keyid;
}

export async function verifyIngestProof(call) {
  const { env, request, url, ingestSource, ingestSig, ingestLocalOrigin } = call;
  const tlsVersion = request.cf?.tlsVersion ?? null;
  const isLoopback = isLoopbackHost(url.hostname) || Boolean(ingestLocalOrigin);
  const localAllowed = env?.CRYPTO_INGEST_ALLOW_LOCAL_HTTP === "true" && url.protocol === "http:" && isLoopback;
  if (tlsVersion !== "TLSv1.3" && !localAllowed) {
    throw new HttpError(403, "tls_1_3_required", "Signed log ingestion requires TLS 1.3.", { reason: tlsVersion ? `tls_version:${tlsVersion}` : "tls_missing" });
  }

  const nonceKey = `ingest:${ingestSource.keyid}:${ingestSig.params.nonce}`;
  const exp = Math.floor(Date.now() / 1000) + NONCE_TTL_SECONDS;
  const replayed = await seenProof(env, nonceKey, exp);
  if (replayed) {
    throw new HttpError(401, "ingest_nonce_replayed", "Ingestion nonce was already used.", { reason: "nonce_replayed" });
  }
  call.event.dpop_status = "rfc9421_valid";
}

export function checkIngestPolicy(call) {
  const source = call.ingestSource;
  if (!source || source.state !== "active") {
    throw new HttpError(403, "source_not_active", "Ingest source is not active.", { reason: `source_${source?.state ?? "unknown"}` });
  }
  if (!source.org_enabled) {
    throw new HttpError(403, "org_disabled", "Target organization is disabled.", { reason: "org_disabled" });
  }
}

// ---- Backend handler: POST /crypto/api/ingest/v1/events ---------------------------------------------------

export async function ingestEvents(call) {
  const { env, exec, request, ingestSource, ingestSig, rawBody, rawBytes, event } = call;

  let payload;
  try {
    payload = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    throw new HttpError(400, "invalid_json");
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new HttpError(422, "invalid_batch", "Batch payload must be a JSON object.");
  }
  if (payload.v !== 1) {
    throw new HttpError(422, "unsupported_batch_version", "Batch payload must specify v: 1.");
  }
  if (!Number.isSafeInteger(payload.source_seq) || payload.source_seq < 1) {
    throw new HttpError(422, "invalid_source_seq", "source_seq must be a positive integer.");
  }
  const prevDigest = typeof payload.prev_batch_digest === "string" ? payload.prev_batch_digest : "";
  if (prevDigest !== "" && !/^[0-9a-f]{64}$/.test(prevDigest)) {
    throw new HttpError(422, "invalid_prev_batch_digest", "prev_batch_digest must be empty or a 64-hex SHA-256 digest.");
  }
  if (!Array.isArray(payload.events) || payload.events.length === 0) {
    throw new HttpError(422, "empty_batch", "Batch must contain between 1 and 200 events.");
  }
  if (payload.events.length > MAX_INGEST_EVENTS) {
    throw new HttpError(422, "too_many_events", `At most ${MAX_INGEST_EVENTS} events per batch are allowed.`);
  }

  const acceptedEvents = [];
  const rejected = [];
  for (let i = 0; i < payload.events.length; i += 1) {
    const rawEvent = payload.events[i];
    const leak = scanEventForLeaks(rawEvent);
    if (leak) {
      rejected.push({ index: i, field: leak.field, detector: leak.detector });
      continue;
    }
    acceptedEvents.push(sanitizeEvent(rawEvent));
  }

  const batchDigest = await sha256Hex(rawBody);
  const sentAt = typeof payload.sent_at === "string" && Number.isFinite(Date.parse(payload.sent_at))
    ? new Date(Date.parse(payload.sent_at)).toISOString()
    : new Date().toISOString();

  let persisted;
  try {
    persisted = await serviceRpc(env, "svc:ingest", "soc_svc_ingest_batch", {
      p_keyid: ingestSource.keyid,
      p_seq: payload.source_seq,
      p_prev_batch_digest: prevDigest,
      p_batch_digest: batchDigest,
      p_signature_input: request.headers.get("signature-input") ?? "",
      p_signature: request.headers.get("signature") ?? "",
      p_nonce: String(ingestSig.params.nonce),
      p_sent_at: sentAt,
      p_events: acceptedEvents,
      p_rejected: rejected,
      p_bytes: rawBytes ?? rawBody.length,
    }, { requestId: event.request_id });
  } catch (error) {
    if (error instanceof HttpError) {
      const msg = String(error.detail?.message ?? error.message ?? "");
      const seqMatch = /^(seq_mismatch|prev_digest_mismatch):(\d+):(.*)$/.exec(msg);
      if (seqMatch) {
        throw new HttpError(409, seqMatch[1], "Batch sequence or previous digest does not match source state.", {
          reason: seqMatch[1],
          extra: { expected_seq: Number(seqMatch[2]), expected_prev_digest: seqMatch[3] },
        });
      }
      if (/daily_quota_exceeded/.test(msg)) {
        throw new HttpError(429, "daily_quota_exceeded", "Daily ingestion event quota exceeded.");
      }
      if (error.status >= 500) {
        // DB down -> 503 and NEVER mint a receipt.
        throw new HttpError(503, "database_unavailable", "Database unavailable; batch was not stored.");
      }
    }
    throw error;
  }

  // Only sign a receipt AFTER Postgres has durably stored the batch and events.
  if (!keystoreEnabled(env)) {
    throw new HttpError(503, "key_store_unconfigured", "Receipt signing key store is not configured.");
  }
  const receiptJti = crypto.randomUUID();
  const signed = await keystore.sign(env, "receipt", {
    iss: ISSUER,
    sub: ingestSource.keyid,
    org: persisted.org,
    jti: receiptJti,
    batch_id: persisted.batch_id,
    seq: persisted.seq,
    batch_digest: batchDigest,
    accepted: persisted.accepted,
    rejected: rejected.length,
    next_seq: persisted.next_seq,
  });

  exec.waitUntil(
    serviceRpc(env, "svc:ingest", "soc_svc_attach_receipt", {
      p_batch_id: persisted.batch_id,
      p_receipt: signed.jws,
      p_receipt_kid: signed.kid,
    }, { requestId: event.request_id }).catch(() => undefined),
  );

  call.status = 202;
  return {
    receipt: signed.jws,
    receipt_kid: signed.kid,
    batch_id: persisted.batch_id,
    batch_digest: batchDigest,
    accepted: persisted.accepted,
    rejected,
    next_seq: persisted.next_seq,
  };
}
