import { decodeProtectedHeader, importJWK, jwtVerify } from "jose";
import { AUDIT_TYP } from "./guard.js";
import { auditKeys, auditSign, keystore, keystoreEnabled } from "./keystore.js";
import { HttpError, callDb } from "./http.js";
import { ISSUER } from "./tokens.js";

// Signed audit batches (requirement CR-05).
//
// The hash chain shows that an event was changed only to someone who trusts the stored head: a
// person who can write the database can recompute every hash after an edit (experiment E7). A
// batch closes that gap. The gateway takes the event hashes of a run of the chain, computes their
// Merkle root (RFC 6962), and signs {from, to, n, root, head} with the audit key, which lives in
// the gateway's key store and never in the database. Checking a batch later recomputes the root
// from what the database holds now and verifies the signature with the key store's public key.

const encoder = new TextEncoder();
const MAX_BATCHES_PER_SEAL = 4;
/** The sweep seals by itself once this many events wait, or the oldest has waited an hour. */
export const AUTO_SEAL = { events: 200, ageMs: 3_600_000 };

function bytesOf(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

const toHex = buffer => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, "0")).join("");

async function sha256(...parts) {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const joined = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) { joined.set(part, offset); offset += part.length; }
  return new Uint8Array(await crypto.subtle.digest("SHA-256", joined));
}

const LEAF = Uint8Array.of(0);
const NODE = Uint8Array.of(1);

/** RFC 6962 §2.1 Merkle Tree Hash over the given hex leaves. The empty tree hashes the empty string. */
export async function merkleRoot(hexLeaves) {
  async function tree(leaves) {
    if (leaves.length === 0) return sha256(encoder.encode(""));
    if (leaves.length === 1) return sha256(LEAF, leaves[0]);
    let split = 1;
    while (split * 2 < leaves.length) split *= 2;
    return sha256(NODE, await tree(leaves.slice(0, split)), await tree(leaves.slice(split)));
  }
  return toHex(await tree(hexLeaves.map(bytesOf)));
}

/** Seals every pending event, up to a few batches of 5000. Returns the batches written. */
export async function seal(call) {
  const sealed = [];
  for (let round = 0; round < MAX_BATCHES_PER_SEAL; round += 1) {
    const pending = await callDb(call, "crypto_audit_pending", { p_limit: 5000 });
    if (!pending?.count) break;
    const root = await merkleRoot(pending.hashes);
    const claims = { iss: ISSUER, sub: "audit-batch", from: pending.from_event_id, to: pending.to_event_id, n: pending.count, root, head: pending.head_hash };
    const signed = await auditSign(call.env, claims);
    if (!signed.ok) throw new HttpError(502, "key_store_unavailable");
    sealed.push(await callDb(call, "crypto_record_batch", {
      p_from: pending.from_event_id,
      p_to: pending.to_event_id,
      p_count: pending.count,
      p_root: root,
      p_head: pending.head_hash,
      p_signature: signed.signature,
      p_kid: signed.kid,
      p_alg: signed.alg,
      p_public_jwk: signed.public_jwk,
    }));
    // Sealing writes one event of its own; stop when only that is left.
    if (pending.pending_total <= pending.count) break;
  }
  return sealed;
}

/** Whether the sweep should seal now. */
export function sealDue(pending, now = Date.now()) {
  if (!pending?.pending_total) return false;
  const age = pending.oldest_pending_at ? now - Date.parse(pending.oldest_pending_at) : 0;
  return pending.pending_total >= AUTO_SEAL.events || age >= AUTO_SEAL.ageMs;
}

/**
 * Checks one batch against what the database holds now. Four checks, each against the signed
 * claims rather than the stored copy: signature, range (count), root and head.
 */
export async function checkBatch(batch, keys) {
  const checks = { signature: false, range: false, root: false, head: false };
  let claims = null;
  let problem = null;
  try {
    const header = decodeProtectedHeader(batch.signature);
    const key = keys.find(item => item.kid === header.kid);
    if (!key) problem = "unknown_audit_key";
    else if (header.typ !== AUDIT_TYP || key.alg !== header.alg) problem = "wrong_type_or_algorithm";
    else {
      ({ payload: claims } = await jwtVerify(batch.signature, await importJWK(key.public_jwk, key.alg), { issuer: ISSUER, subject: "audit-batch", algorithms: [key.alg], typ: AUDIT_TYP }));
      checks.signature = header.kid === batch.kid;
      if (!checks.signature) problem = "kid_mismatch";
    }
  } catch {
    problem = "bad_signature";
  }
  if (claims) {
    checks.range = claims.from === Number(batch.from_event_id) && claims.to === Number(batch.to_event_id) && claims.n === batch.hashes.length;
    checks.root = claims.root === await merkleRoot(batch.hashes) && claims.root === batch.root_hash;
    checks.head = claims.head === batch.head_hash;
  }
  return { ok: Object.values(checks).every(Boolean), checks, problem, count: batch.hashes.length };
}

export async function verifyBatch(call, batchId) {
  const [batch, keys] = await Promise.all([callDb(call, "crypto_audit_batch", { p_batch_id: batchId }), auditKeys(call.env)]);
  const result = await checkBatch(batch, keys.items ?? []);
  const marked = await callDb(call, "crypto_mark_batch", { p_batch_id: batchId, p_ok: result.ok, p_detail: { ...result.checks, problem: result.problem } });
  return { batch_id: batchId, from_event_id: batch.from_event_id, to_event_id: batch.to_event_id, kid: batch.kid, ...result, detection_id: marked?.detection_id ?? null };
}

/**
 * Signs and records an RFC 6962 §3.5 Signed Tree Head (STH) via CryptoKeyStore.
 * The key store verifies a consistency proof against the last head it signed itself; if the database
 * history shrank or diverged, signing is refused and an H6 critical detection is raised immediately.
 */
export async function signTreeHead(call) {
  if (!keystoreEnabled(call.env)) throw new HttpError(503, "key_store_unconfigured");
  const { sth: last } = await keystore.lastSth(call.env);
  const head = await callDb(call, "crypto_merkle_head", { p_since: last?.tree_size ?? null });
  const treeSize = Number(head?.tree_size ?? 0);
  if (!treeSize || !head?.root_hash) return { signed: false, reason: "empty_log", sth: last ?? null };
  if (last && last.tree_size === treeSize && last.root_hash === head.root_hash) {
    return { signed: false, unchanged: true, sth: last };
  }
  let signed;
  try {
    signed = await keystore.signSth(call.env, {
      tree_size: treeSize,
      root_hash: head.root_hash,
      timestamp_ms: Date.now(),
      consistency: head.consistency ?? [],
    });
  } catch (error) {
    if (error instanceof HttpError && error.status === 409 && ["tree_shrunk", "root_conflict", "consistency_failed"].includes(error.code)) {
      const fingerprint = `H6|sth|${error.code}|${last?.tree_size ?? 0}|${treeSize}`;
      await callDb(call, "crypto_record_detections", {
        p_items: [{
          rule_id: "H6",
          fingerprint,
          title: `Transparency tree consistency failed (${error.code})`,
          confidence: 1,
          evidence: {
            reason: error.code,
            last_tree_size: last?.tree_size ?? null,
            last_root_hash: last?.root_hash ?? null,
            observed_tree_size: treeSize,
            observed_root_hash: head.root_hash,
          },
        }],
        p_scan: { source: "sth_signer" },
      }).catch(() => undefined);
    }
    throw error;
  }
  const recorded = await callDb(call, "crypto_record_sth", {
    p_tree_size: signed.tree_size,
    p_root_hash: signed.sha256_root_hash,
    p_timestamp_ms: signed.timestamp,
    p_signature: signed.tree_head_signature,
    p_kid: signed.kid,
    p_alg: signed.alg,
  });
  return {
    signed: true,
    id: recorded?.id ?? null,
    sth: {
      tree_size: signed.tree_size,
      timestamp: signed.timestamp,
      sha256_root_hash: signed.sha256_root_hash,
      tree_head_signature: signed.tree_head_signature,
      kid: signed.kid,
      alg: signed.alg,
    },
  };
}
