import { createHmac, generateKeyPairSync, randomBytes, sign, verify } from "node:crypto";

// The four JWS suites of the brief's E1, in Node's OpenSSL. One message the length of a typical
// access token's signing input; keys made fresh each run.

export const MESSAGE = Buffer.from(`${"h".repeat(60)}.${"p".repeat(340)}`);

export function suites() {
  const secret = randomBytes(32);
  const ec = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const ed = generateKeyPairSync("ed25519");
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048, publicExponent: 65537 });
  const ecSig = sign("sha256", MESSAGE, { key: ec.privateKey, dsaEncoding: "ieee-p1363" });
  const edSig = sign(null, MESSAGE, ed.privateKey);
  const rsaSig = sign("sha256", MESSAGE, rsa.privateKey);
  const mac = createHmac("sha256", secret).update(MESSAGE).digest();
  return {
    HS256: {
      key: "256-bit shared secret", signature_bytes: mac.length,
      sign: () => createHmac("sha256", secret).update(MESSAGE).digest(),
      verify: () => createHmac("sha256", secret).update(MESSAGE).digest().equals(mac),
    },
    ES256: {
      key: "ECDSA P-256", signature_bytes: ecSig.length,
      sign: () => sign("sha256", MESSAGE, { key: ec.privateKey, dsaEncoding: "ieee-p1363" }),
      verify: () => verify("sha256", MESSAGE, { key: ec.publicKey, dsaEncoding: "ieee-p1363" }, ecSig),
    },
    EdDSA: {
      key: "Ed25519", signature_bytes: edSig.length,
      sign: () => sign(null, MESSAGE, ed.privateKey),
      verify: () => verify(null, MESSAGE, ed.publicKey, edSig),
    },
    RS256: {
      key: "RSA 2048, e = 65537", signature_bytes: rsaSig.length,
      sign: () => sign("sha256", MESSAGE, rsa.privateKey),
      verify: () => verify("sha256", MESSAGE, rsa.publicKey, rsaSig),
    },
  };
}

// Run as a child under `perf stat`: node primitives.mjs <alg> <operation> <count>
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  const [alg, operation, count] = process.argv.slice(2);
  if (alg) {
    const suite = suites()[alg];
    for (let index = 0; index < Number(count); index += 1) suite[operation]();
  }
}
