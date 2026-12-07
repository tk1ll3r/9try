import { readFileSync } from "node:fs";
import { exportJWK, generateKeyPair } from "jose";
import { expect, test } from "vitest";
import { verifyAuditExport } from "../../scripts/verify-audit-log.mjs";
import {
  base64Encode,
  bytesToHex,
  consistencyProof,
  derToP1363,
  digitallySigned,
  eventHash,
  eventPayloadV2,
  inclusionPath,
  leafHash,
  metadataDigest,
  mth,
  p1363ToDer,
  parseDigitallySigned,
  treeHeadInput,
  verifyConsistency,
  verifyInclusion,
  verifyTreeHead,
} from "./transparency.js";

const vector = JSON.parse(readFileSync(new URL("./vectors/merkle-v1.json", import.meta.url), "utf8"));

test("RFC 6962 roots, inclusion paths and consistency proofs match merkle-v1.json for 1..8 leaves", async () => {
  const leaves = await Promise.all(vector.event_hashes.map(leafHash));

  for (const [size, expectedRoot] of Object.entries(vector.roots)) {
    const n = Number(size);
    const root = bytesToHex(await mth(leaves.slice(0, n)));
    expect(root).toBe(expectedRoot);
  }

  for (const item of vector.inclusion) {
    const path = await inclusionPath(item.index, leaves.slice(0, item.size));
    expect(path).toEqual(item.path);
    const root = vector.roots[String(item.size)];
    expect(await verifyInclusion({ index: item.index, size: item.size, leaf: leaves[item.index], path, root })).toBe(true);
    // Flipping any byte of the root or leaf fails inclusion.
    expect(await verifyInclusion({ index: item.index, size: item.size, leaf: leaves[item.index], path, root: "0".repeat(64) })).toBe(false);
    if (path.length > 0) {
      const badPath = ["f".repeat(64), ...path.slice(1)];
      expect(await verifyInclusion({ index: item.index, size: item.size, leaf: leaves[item.index], path: badPath, root })).toBe(false);
    }
  }

  for (const item of vector.consistency) {
    const proof = await consistencyProof(item.first, leaves.slice(0, item.second));
    expect(proof).toEqual(item.proof);
    const firstRoot = vector.roots[String(item.first)];
    const secondRoot = vector.roots[String(item.second)];
    expect(await verifyConsistency({ first: item.first, second: item.second, firstRoot, secondRoot, proof })).toBe(true);
    if (item.first < item.second) {
      expect(await verifyConsistency({ first: item.first, second: item.second, firstRoot: "0".repeat(64), secondRoot, proof })).toBe(false);
    }
  }
});

test("v2 canonical payload, metadata digest and event hash match merkle-v1.json", async () => {
  const { fields, metadata_salt: salt, metadata_text: metaText, payload, prev_hash: prevHash, event_hash: expectedHash } = vector.v2;
  expect(await metadataDigest(salt, metaText)).toBe(fields.metadata_digest);
  const built = eventPayloadV2(fields);
  expect(built).toBe(payload);
  expect(await eventHash(prevHash, built)).toBe(expectedHash);
});

test("DigitallySigned and TreeHeadSignature round-trip and verify for both ES256 and EdDSA", async () => {
  for (const alg of ["ES256", "EdDSA"]) {
    const pair = await generateKeyPair(alg, { extractable: true });
    const jwk = await exportJWK(pair.publicKey);
    const sth = { timestamp: 1764900000000, treeSize: 8, rootHash: vector.roots["8"] };
    const input = treeHeadInput(sth);
    expect(input).toHaveLength(50);

    const signParams = alg === "ES256" ? { name: "ECDSA", hash: "SHA-256" } : { name: "Ed25519" };
    const raw = new Uint8Array(await crypto.subtle.sign(signParams, pair.privateKey, input));
    if (alg === "ES256") {
      const der = p1363ToDer(raw);
      expect(derToP1363(der)).toEqual(raw);
    }
    const ds = digitallySigned(alg, raw);
    const parsed = parseDigitallySigned(ds);
    expect(parsed.alg).toBe(alg);
    expect(parsed.signature).toEqual(raw);

    const signature = base64Encode(ds);
    expect(await verifyTreeHead({ ...sth, signature }, jwk)).toBe(true);
    expect(await verifyTreeHead({ ...sth, treeSize: 7, signature }, jwk)).toBe(false);
    expect(await verifyTreeHead({ ...sth, rootHash: vector.roots["7"], signature }, jwk)).toBe(false);
  }
});

async function buildSampleExport() {
  const pair = await generateKeyPair("ES256", { extractable: true });
  const pub = { ...(await exportJWK(pair.publicKey)), kid: "audit-test-1", alg: "ES256", use: "sig" };

  // Event 0 (v1), Events 1..3 (v2)
  const events = [];
  let prev = "";
  const v1Payload = '{"event_type":"genesis","source":"db"}';
  const h0 = await eventHash(prev, v1Payload);
  events.push({ id: 1, leaf_index: 0, hash_version: 1, prev_hash: prev, event_hash: h0, payload_v1: v1Payload, fields: null, metadata_text: "{}", metadata_salt: null });
  prev = h0;

  for (let idx = 1; idx <= 3; idx += 1) {
    const salt = `${idx}`.padStart(32, "0");
    const metaText = JSON.stringify({ note: `secret-${idx}` });
    const fields = {
      actor_ref: "a".repeat(64),
      body_hash: null,
      decision: "allow",
      dpop_status: "valid",
      event_time_us: 1764900000000000 + idx * 1000,
      event_type: "token_issued",
      leaf_index: idx,
      metadata_digest: await metadataDigest(salt, metaText),
      method: "POST",
      policy_version: "crypto-gateway-v3",
      reason: null,
      request_id: `req-${idx}`,
      route: "/crypto/api/token",
      session_id: null,
      source: "gateway",
      status: 200,
      token_alg: "ES256",
      token_kid: "gw-1",
    };
    const h = await eventHash(prev, eventPayloadV2(fields));
    events.push({ id: idx + 1, leaf_index: idx, hash_version: 2, prev_hash: prev, event_hash: h, payload_v1: null, fields, metadata_text: metaText, metadata_salt: salt });
    prev = h;
  }

  const leaves = await Promise.all(events.map(event => leafHash(event.event_hash)));
  const signHead = async (size, timestamp) => {
    const rootHash = bytesToHex(await mth(leaves.slice(0, size)));
    const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, treeHeadInput({ timestamp, treeSize: size, rootHash })));
    return { tree_size: size, timestamp, root_hash: rootHash, signature: base64Encode(digitallySigned("ES256", raw)), kid: pub.kid, alg: "ES256" };
  };

  const sth2 = await signHead(2, 1764900002000);
  const sth4 = await signHead(4, 1764900004000);
  return {
    keys: [pub],
    exportData: {
      schema: "crypto-audit-export/v2",
      head: { event_id: 4, hash: prev, leaf_index: 3 },
      events,
      sths: [sth2, sth4],
    },
    witness: [sth2],
  };
}

test("offline verifier passes on clean export, tolerates redacted v2 metadata, and catches truncation/tampering/bad witness", async () => {
  const { keys, exportData, witness } = await buildSampleExport();

  const clean = await verifyAuditExport(exportData, { keys, witness, proofHash: exportData.events[2].event_hash });
  expect(clean.ok).toBe(true);
  expect(clean.checked_events).toBe(4);
  expect(clean.redacted_metadata).toBe(0);
  expect(clean.inclusion?.verified).toBe(true);
  expect(clean.sths.every(item => item.root_ok && item.signature_ok)).toBe(true);
  expect(clean.witnesses[0]).toMatchObject({ root_ok: true, signature_ok: true, extends_to_head: true });

  // Redacting metadata_text on a v2 event keeps the hash chain valid and reports redacted_metadata = 1.
  const redacted = structuredClone(exportData);
  redacted.events[2].metadata_text = '{"redacted": true}';
  const redactedReport = await verifyAuditExport(redacted, { keys, witness });
  expect(redactedReport.ok).toBe(true);
  expect(redactedReport.redacted_metadata).toBe(1);

  // Truncating the tail (dropping event 4 while head stays at 4) fails with head_mismatch.
  const truncated = structuredClone(exportData);
  truncated.events.pop();
  truncated.head.leaf_index = 2; // claims this export ends here while stored head hash is still event 4's
  const truncReport = await verifyAuditExport(truncated, { keys });
  expect(truncReport.ok).toBe(false);
  expect(truncReport.errors.some(err => err.kind === "head_mismatch")).toBe(true);

  // Mutating a hashed v2 field fails with event_hash_mismatch.
  const tampered = structuredClone(exportData);
  tampered.events[1].fields.decision = "deny";
  const tamperedReport = await verifyAuditExport(tampered, { keys });
  expect(tamperedReport.ok).toBe(false);
  expect(tamperedReport.errors[0].kind).toBe("event_hash_mismatch");

  // A conflicting external witness (split view) fails witness verification.
  const badWitness = [{ ...witness[0], root_hash: "0".repeat(64) }];
  const witnessReport = await verifyAuditExport(exportData, { keys, witness: badWitness });
  expect(witnessReport.ok).toBe(false);
  expect(witnessReport.errors.some(err => err.kind === "witness_root_mismatch")).toBe(true);
});
