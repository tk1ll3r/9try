import { createHash } from "node:crypto";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { expect, test } from "vitest";
import { checkBatch, merkleRoot, sealDue } from "./audit.js";
import { AUDIT_TYP } from "./guard.js";
import { ISSUER } from "./tokens.js";

// The Merkle tree hash of RFC 6962 §2.1, written out again with Node's own hash so the two can be
// compared, and the test leaves of the Certificate Transparency reference code.

function reference(leaves) {
  const hash = (...parts) => createHash("sha256").update(Buffer.concat(parts)).digest();
  const tree = items => {
    if (items.length === 0) return hash(Buffer.alloc(0));
    if (items.length === 1) return hash(Buffer.from([0]), items[0]);
    const split = 2 ** Math.floor(Math.log2(items.length - 1));
    return hash(Buffer.from([1]), tree(items.slice(0, split)), tree(items.slice(split)));
  };
  return tree(leaves.map(item => Buffer.from(item, "hex"))).toString("hex");
}

const CT_LEAVES = ["", "00", "10", "2021", "3031", "40414243", "5051525354555657", "606162636465666768696a6b6c6d6e6f"];
const CT_ROOTS = {
  1: "6e340b9cffb37a989ca544e6bb780a2c78901d3fb33738768511a30617afa01d",
  2: "fac54203e7cc696cf0dfcb42c92a1d9dbaf70ad9e621f4bd8d98662f00e3c125",
  3: "aeb6bcfe274b70a14fb067a5e5578264db0fa9b51af5e0ba159158f329e06e77",
  7: "ddb89be403809e325750d3d263cd78929c2942b7942a34b77e122c9594a74c8c",
  8: "5dc9da79a70659a9ad559cb701ded9a2ab9d823aad2f4960cfe370eff4604328",
};

test("the empty tree hashes the empty string", async () => {
  expect(await merkleRoot([])).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
});

test("the root matches the Certificate Transparency test vectors", async () => {
  for (const [size, root] of Object.entries(CT_ROOTS)) expect(await merkleRoot(CT_LEAVES.slice(0, Number(size)))).toBe(root);
});

test("the root matches an independent implementation for odd and even sizes", async () => {
  const leaves = Array.from({ length: 37 }, (_, index) => createHash("sha256").update(`event-${index}`).digest("hex"));
  for (const size of [1, 2, 5, 16, 37]) expect(await merkleRoot(leaves.slice(0, size))).toBe(reference(leaves.slice(0, size)));
});

async function signedBatch(hashes, { from = 11, alg = "ES256" } = {}) {
  const pair = await generateKeyPair(alg, { extractable: true });
  const key = { kid: "audit-test", alg, public_jwk: await exportJWK(pair.publicKey) };
  const root = await merkleRoot(hashes);
  const to = from + hashes.length - 1;
  const signature = await new SignJWT({ iss: ISSUER, sub: "audit-batch", from, to, n: hashes.length, root, head: hashes.at(-1) })
    .setProtectedHeader({ alg, kid: key.kid, typ: AUDIT_TYP })
    .setIssuedAt()
    .sign(pair.privateKey);
  return { key, batch: { from_event_id: from, to_event_id: to, root_hash: root, signature, kid: key.kid, hashes: [...hashes], head_hash: hashes.at(-1) } };
}

const HASHES = Array.from({ length: 9 }, (_, index) => createHash("sha256").update(`chained-${index}`).digest("hex"));

test("an untouched batch passes all four checks, with either algorithm", async () => {
  for (const alg of ["ES256", "EdDSA"]) {
    const { key, batch } = await signedBatch(HASHES, { alg });
    const result = await checkBatch(batch, [key]);
    expect(result).toMatchObject({ ok: true, checks: { signature: true, range: true, root: true, head: true }, problem: null });
  }
});

test("a changed, removed or added event breaks the root or the range", async () => {
  const { key, batch } = await signedBatch(HASHES);
  const changed = { ...batch, hashes: batch.hashes.map((hash, index) => (index === 3 ? "f".repeat(64) : hash)) };
  expect((await checkBatch(changed, [key])).checks).toMatchObject({ signature: true, root: false, range: true });
  const removed = { ...batch, hashes: batch.hashes.slice(1) };
  expect((await checkBatch(removed, [key])).checks).toMatchObject({ root: false, range: false });
  const rewritten = { ...batch, root_hash: "0".repeat(64) };
  expect((await checkBatch(rewritten, [key])).checks.root).toBe(false);
  const moved = { ...batch, head_hash: "e".repeat(64) };
  expect((await checkBatch(moved, [key])).checks.head).toBe(false);
});

test("a batch signed by another key, or with no known key, fails the signature", async () => {
  const { batch } = await signedBatch(HASHES);
  const { key: other } = await signedBatch(HASHES);
  expect(await checkBatch(batch, [other])).toMatchObject({ ok: false, problem: "bad_signature" });
  expect(await checkBatch(batch, [])).toMatchObject({ ok: false, problem: "unknown_audit_key" });
});

test("the sweep seals when enough events wait or the oldest waited an hour", () => {
  const now = Date.UTC(2026, 10, 18, 12);
  expect(sealDue({ pending_total: 0 }, now)).toBe(false);
  expect(sealDue({ pending_total: 199, oldest_pending_at: new Date(now - 60_000).toISOString() }, now)).toBe(false);
  expect(sealDue({ pending_total: 200, oldest_pending_at: new Date(now - 60_000).toISOString() }, now)).toBe(true);
  expect(sealDue({ pending_total: 3, oldest_pending_at: new Date(now - 3_700_000).toISOString() }, now)).toBe(true);
});
