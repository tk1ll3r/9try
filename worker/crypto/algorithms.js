// The one algorithm policy of the gateway (crypto-agility, Track F). Every place that signs or verifies
// asks here; the database holds the same table (private.crypto_alg_policy, migration 0133) and a test
// keeps the two equal. Adding an algorithm is a row here and in a migration, never a code search.

/** purpose → algorithms that may sign (state "active") or only verify old material ("verify"). */
export const ALG_POLICY = {
  token: { ES256: "active", EdDSA: "active" },
  audit: { ES256: "active", EdDSA: "active" },
  receipt: { ES256: "active", EdDSA: "active" },
  action: { ES256: "active" },
  "edge-batch": { ES256: "active", EdDSA: "active" },
  dpop: { ES256: "active" },
};

/** Algorithms a key of this purpose may be created with. */
export function signingAlgs(purpose) {
  return Object.entries(ALG_POLICY[purpose] ?? {}).filter(([, state]) => state === "active").map(([alg]) => alg);
}

/** Algorithms a signature of this purpose may be checked with (active or verify-only). */
export function verifyingAlgs(purpose) {
  return Object.keys(ALG_POLICY[purpose] ?? {});
}

/** WebCrypto parameters of a JOSE algorithm name. */
export function webCryptoOf(alg) {
  if (alg === "ES256") return { generate: { name: "ECDSA", namedCurve: "P-256" }, import: { name: "ECDSA", namedCurve: "P-256" }, sign: { name: "ECDSA", hash: "SHA-256" } };
  if (alg === "EdDSA") return { generate: { name: "Ed25519" }, import: { name: "Ed25519" }, sign: { name: "Ed25519" } };
  throw new Error(`algorithm ${alg} has no WebCrypto mapping`);
}
