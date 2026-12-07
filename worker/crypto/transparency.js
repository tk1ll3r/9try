// Transparency of the security log (P1d): RFC 6962 Merkle proofs, signed tree heads, and the v2 event
// payload. Plain WebCrypto, no dependency, so the Worker, the tests and the offline verifier
// (scripts/verify-audit-log.mjs) all use this one file.
//
//   leaf hash      SHA-256(0x00 || event hash bytes)                      RFC 6962 §2.1
//   inner node     SHA-256(0x01 || left || right)
//   inclusion      verified as RFC 9162 §2.1.3.2 describes
//   consistency    verified as RFC 9162 §2.1.4.2 describes
//   tree head      TreeHeadSignature (version 0, type tree_hash 1, uint64 timestamp ms, uint64 size, root)
//                  RFC 6962 §3.5, in a DigitallySigned struct: ECDSA P-256 = (4 sha256, 3 ecdsa) + DER;
//                  Ed25519 = (8 intrinsic, 7 ed25519, RFC 8422) + the raw signature.

const encoder = new TextEncoder();

export function hexToBytes(hex) {
  if (!/^(?:[0-9a-f]{2})*$/i.test(hex)) throw new Error("not hex");
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

export function bytesToHex(bytes) {
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

export async function sha256(...parts) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", concat(...parts)));
}

export async function leafHash(eventHashHex) {
  return sha256(Uint8Array.of(0), hexToBytes(eventHashHex));
}

export async function nodeHash(left, right) {
  return sha256(Uint8Array.of(1), left, right);
}

const lsb = n => (n & 1n) === 1n;

/** RFC 9162 §2.1.3.2: does `path` prove the leaf at `index` is in the tree of `size` with `root`? */
export async function verifyInclusion({ index, size, leaf, path, root }) {
  let fn = BigInt(index);
  let sn = BigInt(size) - 1n;
  if (fn > sn) return false;
  let r = typeof leaf === "string" ? hexToBytes(leaf) : leaf;
  for (const hex of path) {
    const p = hexToBytes(hex);
    if (sn === 0n) return false;
    if (lsb(fn) || fn === sn) {
      r = await nodeHash(p, r);
      if (!lsb(fn)) while (!lsb(fn) && fn !== 0n) { fn >>= 1n; sn >>= 1n; }
    } else {
      r = await nodeHash(r, p);
    }
    fn >>= 1n;
    sn >>= 1n;
  }
  return sn === 0n && bytesToHex(r) === (typeof root === "string" ? root : bytesToHex(root));
}

/** RFC 9162 §2.1.4.2: does `proof` show the tree of `second` leaves extends the tree of `first`? */
export async function verifyConsistency({ first, second, firstRoot, secondRoot, proof }) {
  const m = BigInt(first);
  const n = BigInt(second);
  if (m < 1n || m > n) return false;
  if (m === n) return proof.length === 0 && firstRoot === secondRoot;
  let path = proof.map(hexToBytes);
  if ((m & (m - 1n)) === 0n) path = [hexToBytes(firstRoot), ...path];
  if (path.length === 0) return false;
  let fn = m - 1n;
  let sn = n - 1n;
  while (lsb(fn)) { fn >>= 1n; sn >>= 1n; }
  let fr = path[0];
  let sr = path[0];
  for (const c of path.slice(1)) {
    if (sn === 0n) return false;
    if (lsb(fn) || fn === sn) {
      fr = await nodeHash(c, fr);
      sr = await nodeHash(c, sr);
      if (!lsb(fn)) while (!lsb(fn) && fn !== 0n) { fn >>= 1n; sn >>= 1n; }
    } else {
      sr = await nodeHash(sr, c);
    }
    fn >>= 1n;
    sn >>= 1n;
  }
  return sn === 0n && bytesToHex(fr) === firstRoot && bytesToHex(sr) === secondRoot;
}

// ---- Reference computations over a list of leaves (tests and the offline verifier) -------------------------

const pow2Below = n => { let k = 1; while (k * 2 < n) k *= 2; return k; };

/** RFC 6962 §2.1 MTH over leaf hashes. */
export async function mth(leaves) {
  if (leaves.length === 0) return sha256(new Uint8Array(0));
  if (leaves.length === 1) return leaves[0];
  const k = pow2Below(leaves.length);
  return nodeHash(await mth(leaves.slice(0, k)), await mth(leaves.slice(k)));
}

/** RFC 6962 §2.1.1 PATH(m, D[n]). */
export async function inclusionPath(m, leaves) {
  if (leaves.length <= 1) return [];
  const k = pow2Below(leaves.length);
  if (m < k) return [...await inclusionPath(m, leaves.slice(0, k)), bytesToHex(await mth(leaves.slice(k)))];
  return [...await inclusionPath(m - k, leaves.slice(k)), bytesToHex(await mth(leaves.slice(0, k)))];
}

/** RFC 6962 §2.1.2 PROOF(m, D[n]). */
export async function consistencyProof(m, leaves) {
  async function sub(size, list, whole) {
    if (size === list.length) return whole ? [] : [bytesToHex(await mth(list))];
    const k = pow2Below(list.length);
    if (size <= k) return [...await sub(size, list.slice(0, k), whole), bytesToHex(await mth(list.slice(k)))];
    return [...await sub(size - k, list.slice(k), false), bytesToHex(await mth(list.slice(0, k)))];
  }
  return sub(m, leaves, true);
}

// ---- Signed tree heads -----------------------------------------------------------------------------------------

function uint64(value) {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, BigInt(value));
  return bytes;
}

/** The 50 bytes RFC 6962 §3.5 signs: version 0, signature type tree_hash (1), timestamp, size, root. */
export function treeHeadInput({ timestamp, treeSize, rootHash }) {
  const root = hexToBytes(rootHash);
  if (root.length !== 32) throw new Error("root must be 32 bytes");
  return concat(Uint8Array.of(0, 1), uint64(timestamp), uint64(treeSize), root);
}

function derInteger(bytes) {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) start += 1;
  let body = bytes.slice(start);
  if (body[0] & 0x80) body = concat(Uint8Array.of(0), body);
  return concat(Uint8Array.of(0x02, body.length), body);
}

/** ECDSA P-256 signature, IEEE P1363 (r‖s, 64 bytes) → DER. */
export function p1363ToDer(signature) {
  const sig = new Uint8Array(signature);
  if (sig.length !== 64) throw new Error("P-256 signature must be 64 bytes");
  const body = concat(derInteger(sig.slice(0, 32)), derInteger(sig.slice(32)));
  return concat(Uint8Array.of(0x30, body.length), body);
}

/** DER → IEEE P1363 (r‖s, 64 bytes). */
export function derToP1363(der) {
  const bytes = new Uint8Array(der);
  if (bytes[0] !== 0x30) throw new Error("not a DER sequence");
  let offset = 2;
  const take = () => {
    if (bytes[offset] !== 0x02) throw new Error("not a DER integer");
    const length = bytes[offset + 1];
    const value = bytes.slice(offset + 2, offset + 2 + length);
    offset += 2 + length;
    const trimmed = value[0] === 0 && value.length > 32 ? value.slice(value.length - 32) : value;
    if (trimmed.length > 32) throw new Error("integer too long");
    return concat(new Uint8Array(32 - trimmed.length), trimmed);
  };
  return concat(take(), take());
}

/** RFC 5246 DigitallySigned around a signature of a tree head. */
export function digitallySigned(alg, signature) {
  const [hash, sig, body] = alg === "ES256" ? [4, 3, p1363ToDer(signature)] : alg === "EdDSA" ? [8, 7, new Uint8Array(signature)] : (() => { throw new Error(`no DigitallySigned code for ${alg}`); })();
  return concat(Uint8Array.of(hash, sig, body.length >> 8, body.length & 0xff), body);
}

export function parseDigitallySigned(bytes) {
  const data = new Uint8Array(bytes);
  const length = (data[2] << 8) | data[3];
  if (data.length !== 4 + length) throw new Error("bad DigitallySigned length");
  const alg = data[0] === 4 && data[1] === 3 ? "ES256" : data[0] === 8 && data[1] === 7 ? "EdDSA" : null;
  if (!alg) throw new Error("unknown signature algorithm");
  const body = data.slice(4);
  return { alg, signature: alg === "ES256" ? derToP1363(body) : body };
}

export function base64Encode(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function base64Decode(text) {
  const binary = atob(text);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

/** Checks a tree head's signature with a public JWK (the key named by its kid). */
export async function verifyTreeHead({ timestamp, treeSize, rootHash, signature }, jwk) {
  const { alg, signature: raw } = parseDigitallySigned(base64Decode(signature));
  const params = alg === "ES256" ? [{ name: "ECDSA", namedCurve: "P-256" }, { name: "ECDSA", hash: "SHA-256" }] : [{ name: "Ed25519" }, { name: "Ed25519" }];
  const key = await crypto.subtle.importKey("jwk", jwk, params[0], false, ["verify"]);
  return crypto.subtle.verify(params[1], key, raw, treeHeadInput({ timestamp, treeSize, rootHash }));
}

// ---- The v2 event payload --------------------------------------------------------------------------------------

export const V2_FIELDS = ["actor_ref", "body_hash", "decision", "dpop_status", "event_time_us", "event_type", "leaf_index", "metadata_digest", "method", "policy_version", "reason", "request_id", "route", "session_id", "source", "status", "token_alg", "token_kid"];

/** The exact text migration 0134 hashes for a v2 event: these keys in this order, then "v":2. */
export function eventPayloadV2(fields) {
  const ordered = {};
  for (const name of V2_FIELDS) ordered[name] = fields[name] ?? null;
  ordered.v = 2;
  return JSON.stringify(ordered);
}

export async function eventHash(prevHash, payload) {
  return bytesToHex(await sha256(encoder.encode(prevHash ?? ""), encoder.encode(payload)));
}

export async function metadataDigest(saltHex, metadataText) {
  return bytesToHex(await sha256(hexToBytes(saltHex), encoder.encode(metadataText)));
}
