// Offline verifier for CryptoTrust security log exports (P1d, zero external dependencies).
//
// Usage:
//   node scripts/verify-audit-log.mjs --export audit-export.json [--keys soc-keys.json] [--witness docs/evidence/sth-witness.jsonl] [--proof-hash <64-hex>]
//
// Checks:
//   1. Every event's hash (v1 payload_v1 and v2 canonical payload) and prev_hash chain link.
//   2. Contiguous leaf_index with no gaps, and computed head === stored head (detects tail truncation).
//   3. Metadata digest on v2 events (counts redacted metadata without treating erasure as tampering).
//   4. RFC 6962 Merkle root, STH signatures (when keys are provided), and consistency proofs across
//      all exported STHs and external witness entries (sth-witness.jsonl).
//   5. Optional inclusion proof check for a single event hash (--proof-hash).

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  bytesToHex,
  consistencyProof,
  eventHash,
  eventPayloadV2,
  inclusionPath,
  leafHash,
  metadataDigest,
  mth,
  verifyConsistency,
  verifyInclusion,
  verifyTreeHead,
} from "../worker/crypto/transparency.js";

function parseJsonl(text) {
  return text
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => JSON.parse(line));
}

function normalizeSth(raw) {
  return {
    tree_size: Number(raw.tree_size),
    timestamp: Number(raw.timestamp ?? raw.timestamp_ms),
    root_hash: String(raw.root_hash ?? raw.sha256_root_hash ?? ""),
    signature: String(raw.signature ?? raw.tree_head_signature ?? ""),
    kid: String(raw.kid ?? ""),
    alg: String(raw.alg ?? ""),
  };
}

/** Verifies an exported audit log bundle (schema crypto-audit-export/v2) offline. */
export async function verifyAuditExport(data, { keys = [], witness = [], proofHash = null } = {}) {
  const errors = [];
  const events = Array.isArray(data?.events) ? data.events : [];
  const sths = Array.isArray(data?.sths) ? data.sths.map(normalizeSth) : [];
  const witnessList = Array.isArray(witness) ? witness.map(normalizeSth) : [];
  const keyMap = new Map((Array.isArray(keys) ? keys : keys?.keys ?? []).map(key => [key.kid, key]));

  let prevHash = events.length > 0 && events[0].leaf_index > 0 ? String(events[0].prev_hash ?? "") : "";
  let expectedLeaf = events.length > 0 ? Number(events[0].leaf_index ?? 0) : 0;
  const startsAtZero = events.length === 0 || expectedLeaf === 0;
  let redacted = 0;

  for (const event of events) {
    if (Number(event.leaf_index) !== expectedLeaf) {
      errors.push({ kind: "leaf_gap", event_id: event.id, expected: expectedLeaf, actual: event.leaf_index });
      break;
    }
    if (String(event.prev_hash ?? "") !== prevHash) {
      errors.push({ kind: "prev_hash_mismatch", event_id: event.id, leaf_index: event.leaf_index });
      break;
    }
    let payload;
    if (event.hash_version === 2) {
      payload = eventPayloadV2(event.fields ?? {});
      if (event.metadata_salt && event.metadata_text !== undefined && event.fields?.metadata_digest) {
        const computedMeta = await metadataDigest(event.metadata_salt, event.metadata_text);
        if (computedMeta !== event.fields.metadata_digest) redacted += 1;
      }
    } else {
      payload = String(event.payload_v1 ?? "");
    }
    const expectedHash = await eventHash(prevHash, payload);
    if (expectedHash !== event.event_hash) {
      errors.push({ kind: "event_hash_mismatch", event_id: event.id, leaf_index: event.leaf_index, hash_version: event.hash_version });
      break;
    }
    prevHash = event.event_hash;
    expectedLeaf += 1;
  }

  const storedHead = data?.head?.hash ?? null;
  if (storedHead !== null && events.length > 0) {
    const reachedEnd = data?.head?.leaf_index === undefined || Number(data.head.leaf_index) <= Number(events.at(-1).leaf_index);
    if (reachedEnd && prevHash !== storedHead) {
      errors.push({ kind: "head_mismatch", computed_head: prevHash, stored_head: storedHead });
    }
  } else if (storedHead && events.length === 0) {
    errors.push({ kind: "head_mismatch", computed_head: "", stored_head: storedHead });
  }

  let leaves = [];
  let fullRoot = null;
  const sthChecks = [];
  const witnessChecks = [];
  let inclusionResult = null;

  if (startsAtZero && errors.length === 0) {
    leaves = await Promise.all(events.map(event => leafHash(event.event_hash)));
    fullRoot = leaves.length > 0 ? bytesToHex(await mth(leaves)) : bytesToHex(await mth([]));

    let previousSth = null;
    for (const sth of sths) {
      const check = { tree_size: sth.tree_size, kid: sth.kid, root_ok: false, signature_ok: keyMap.size ? false : null, consistency_ok: previousSth ? false : null };
      if (sth.tree_size < 1 || sth.tree_size > leaves.length) {
        errors.push({ kind: "sth_out_of_range", tree_size: sth.tree_size, available: leaves.length });
      } else {
        const computedRoot = bytesToHex(await mth(leaves.slice(0, sth.tree_size)));
        check.root_ok = computedRoot === sth.root_hash;
        if (!check.root_ok) errors.push({ kind: "sth_root_mismatch", tree_size: sth.tree_size, expected: sth.root_hash, computed: computedRoot });
      }
      if (keyMap.size > 0) {
        const key = keyMap.get(sth.kid);
        if (!key) {
          errors.push({ kind: "sth_unknown_key", tree_size: sth.tree_size, kid: sth.kid });
        } else {
          check.signature_ok = await verifyTreeHead({ timestamp: sth.timestamp, treeSize: sth.tree_size, rootHash: sth.root_hash, signature: sth.signature }, key).catch(() => false);
          if (!check.signature_ok) errors.push({ kind: "sth_bad_signature", tree_size: sth.tree_size, kid: sth.kid });
        }
      }
      if (previousSth && sth.tree_size <= leaves.length && previousSth.tree_size <= sth.tree_size) {
        const proof = await consistencyProof(previousSth.tree_size, leaves.slice(0, sth.tree_size));
        check.consistency_ok = await verifyConsistency({
          first: previousSth.tree_size,
          second: sth.tree_size,
          firstRoot: previousSth.root_hash,
          secondRoot: sth.root_hash,
          proof,
        });
        if (!check.consistency_ok) errors.push({ kind: "sth_consistency_failed", first: previousSth.tree_size, second: sth.tree_size });
      }
      sthChecks.push(check);
      previousSth = sth;
    }

    for (const entry of witnessList) {
      const wCheck = { tree_size: entry.tree_size, kid: entry.kid, root_ok: false, signature_ok: keyMap.size ? false : null, extends_to_head: false };
      if (entry.tree_size < 1 || entry.tree_size > leaves.length) {
        errors.push({ kind: "witness_exceeds_log", tree_size: entry.tree_size, log_size: leaves.length });
      } else {
        const computedRoot = bytesToHex(await mth(leaves.slice(0, entry.tree_size)));
        wCheck.root_ok = computedRoot === entry.root_hash;
        if (!wCheck.root_ok) errors.push({ kind: "witness_root_mismatch", tree_size: entry.tree_size });
        const proof = await consistencyProof(entry.tree_size, leaves);
        wCheck.extends_to_head = await verifyConsistency({
          first: entry.tree_size,
          second: leaves.length,
          firstRoot: entry.root_hash,
          secondRoot: fullRoot,
          proof,
        });
        if (!wCheck.extends_to_head) errors.push({ kind: "witness_consistency_failed", first: entry.tree_size, second: leaves.length });
      }
      if (keyMap.size > 0) {
        const key = keyMap.get(entry.kid);
        wCheck.signature_ok = key
          ? await verifyTreeHead({ timestamp: entry.timestamp, treeSize: entry.tree_size, rootHash: entry.root_hash, signature: entry.signature }, key).catch(() => false)
          : false;
        if (!wCheck.signature_ok) errors.push({ kind: "witness_bad_signature", tree_size: entry.tree_size, kid: entry.kid });
      }
      witnessChecks.push(wCheck);
    }

    if (proofHash) {
      const target = proofHash.toLowerCase();
      const index = events.findIndex(event => event.event_hash === target);
      if (index < 0) {
        errors.push({ kind: "proof_hash_not_found", hash: target });
      } else {
        const path = await inclusionPath(index, leaves);
        const verified = await verifyInclusion({ index, size: leaves.length, leaf: leaves[index], path, root: fullRoot });
        inclusionResult = { event_hash: target, leaf_index: index, tree_size: leaves.length, root_hash: fullRoot, path, verified };
        if (!verified) errors.push({ kind: "inclusion_proof_failed", hash: target });
      }
    }
  }

  return {
    ok: errors.length === 0,
    checked_events: events.length,
    starts_at_zero: startsAtZero,
    redacted_metadata: redacted,
    computed_head: prevHash,
    stored_head: storedHead,
    tree_size: startsAtZero ? leaves.length : null,
    root_hash: fullRoot,
    sths: sthChecks,
    witnesses: witnessChecks,
    inclusion: inclusionResult,
    errors,
  };
}

function argValue(args, flag) {
  const index = args.indexOf(flag);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const exportPath = argValue(args, "--export") ?? args.find(arg => !arg.startsWith("-"));
  if (!exportPath) {
    console.error("Usage: node scripts/verify-audit-log.mjs --export <audit-export.json> [--keys <soc-keys.json>] [--witness <sth-witness.jsonl>] [--proof-hash <hex>]");
    process.exit(2);
  }
  const keysPath = argValue(args, "--keys");
  const witnessPath = argValue(args, "--witness");
  const proofHash = argValue(args, "--proof-hash");

  const data = JSON.parse(readFileSync(exportPath, "utf8"));
  const keys = keysPath ? JSON.parse(readFileSync(keysPath, "utf8")) : [];
  const witness = witnessPath ? parseJsonl(readFileSync(witnessPath, "utf8")) : [];
  const report = await verifyAuditExport(data, { keys, witness, proofHash });
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}
