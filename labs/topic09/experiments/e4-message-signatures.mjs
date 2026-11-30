import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes } from "node:crypto";
import { contentDigest, signatureBase, signRequest, verifyRequest } from "./httpsig.mjs";
import { newRun, round, seeded, shuffled } from "./lib.mjs";

// E4 — end-to-end request integrity: TLS alone against an HTTP Message Signature (RFC 9421) over the
// method, the target and a Content-Digest of the body (RFC 9530), by body size.

const SIZES = [256, 4096, 65536, 1048576];
const PER_SIZE = 20;
const COVERED = ["@method", "@target-uri", "content-type", "content-digest"];

// RFC 9421 Appendix B.1.4 test key and B.2.6 expected signature; RFC 9530 §2 example body.
const RFC_ED25519_PRIVATE = "-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIJ+DYvh6SEqVTm50DFtMDoQikTmiCqirVv9mWG9qfSnF\n-----END PRIVATE KEY-----\n";
const RFC_B26_SIGNATURE = "wqcAqbmYJ2ji2glfAMaRy4gruYYnx2nEFN2HN6jrnDnQCK1u02Gb04v9EDgwUPiu4A0w6vuQv5lIp5WPpBKRCw==";
const RFC_9530_BODY = '{"hello": "world"}';
const RFC_9530_DIGEST = "sha-256=:X48E9qOokqqrvdts8nOJRJN3OWDUoyWxBf7kbu9DBPE=:";

function conformance(run) {
  const request = {
    method: "POST",
    url: "https://example.com/foo?param=Value&Pet=dog",
    headers: { date: "Tue, 20 Apr 2021 02:07:55 GMT", "content-type": "application/json", "content-length": "18" },
  };
  const key = createPrivateKey(RFC_ED25519_PRIVATE);
  const signed = signRequest(request, { label: "sig-b26", components: ["date", "@method", "@path", "@authority", "content-type", "content-length"], keyid: "test-key-ed25519", alg: "ed25519", key, created: 1618884473, includeAlg: false });
  run.check("e4.rfc9421_b26_vector", "T9-SR-07", signed.signature === `sig-b26=:${RFC_B26_SIGNATURE}:`, "the Ed25519 signature equals RFC 9421 Appendix B.2.6", signed.signature.slice(0, 40) + "…");
  run.check("e4.rfc9530_digest_vector", "T9-SR-07", contentDigest(RFC_9530_BODY) === RFC_9530_DIGEST, "the Content-Digest equals the RFC 9530 example", contentDigest(RFC_9530_BODY));
}

function makeRequest(body, headers = {}) {
  return { method: "POST", url: "https://api.lab.test/orders/17?confirm=1", body, headers: { "content-type": "application/json", "content-digest": contentDigest(body), ...headers } };
}

export default {
  id: "E4",
  title: "End-to-end request integrity: RFC 9421 + RFC 9530",
  requirements: ["T9-SR-07"],
  async run({ reps, seed }) {
    const run = newRun("E4", {
      title: "End-to-end request integrity: RFC 9421 + RFC 9530",
      goal: "Measure what signing and verifying a request costs by body size, against TLS alone, and show which changes the signature catches.",
      limits: "Signing and verification in one Node process, without the network: the cost is the cryptography and hashing a client and a verifier add, which TLS alone does not pay. TLS protects each hop; the signature survives intermediaries that terminate TLS.",
      settings: { body_sizes: SIZES, requests_per_size_per_repetition: PER_SIZE, repetitions: reps, seed, covered: COVERED },
    });
    conformance(run);

    const ed = generateKeyPairSync("ed25519");
    const ec = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const secret = randomBytes(32);
    const signers = {
      ed25519: { keyid: "lab-ed25519", alg: "ed25519", sign: ed.privateKey, verify: ed.publicKey },
      "ecdsa-p256-sha256": { keyid: "lab-p256", alg: "ecdsa-p256-sha256", sign: ec.privateKey, verify: ec.publicKey },
      "hmac-sha256": { keyid: "lab-hmac", alg: "hmac-sha256", sign: secret, verify: secret },
    };
    const keys = Object.fromEntries(Object.values(signers).map(item => [item.keyid, { alg: item.alg, key: item.verify }]));
    const bodies = Object.fromEntries(SIZES.map(size => [size, JSON.stringify({ data: randomBytes(Math.max(0, Math.floor((size - 12) * 3 / 4))).toString("base64").slice(0, size - 12) })]));

    // Cost by body size and algorithm, in shuffled order.
    const random = seeded(seed);
    const cells = SIZES.flatMap(size => [...Object.keys(signers), "tls-only"].map(alg => ({ size, alg })));
    const times = Object.fromEntries(cells.map(({ size, alg }) => [`${alg}@${size}`, { sign: [], verify: [] }]));
    for (let rep = 0; rep < reps; rep += 1) {
      for (const { size, alg } of shuffled(cells, random)) {
        const body = bodies[size];
        for (let index = 0; index < PER_SIZE; index += 1) {
          if (alg === "tls-only") {
            times[`${alg}@${size}`].sign.push(0);
            times[`${alg}@${size}`].verify.push(0);
            continue;
          }
          const signer = signers[alg];
          let t = process.hrtime.bigint();
          const request = makeRequest(body);
          Object.assign(request.headers, signRequest(request, { components: COVERED, keyid: signer.keyid, alg, key: signer.sign }));
          const signMs = Number(process.hrtime.bigint() - t) / 1e6;
          t = process.hrtime.bigint();
          const result = verifyRequest(request, { keys, required: COVERED });
          const verifyMs = Number(process.hrtime.bigint() - t) / 1e6;
          if (!result.ok) throw new Error(`a correct ${alg} request was refused: ${result.reason}`);
          times[`${alg}@${size}`].sign.push(signMs);
          times[`${alg}@${size}`].verify.push(verifyMs);
        }
      }
    }
    const summary = { cost_us: {} };
    for (const { size, alg } of cells) {
      if (alg === "tls-only") continue;
      const { sign, verify } = times[`${alg}@${size}`];
      const s = run.bench(alg, `sign incl. digest · ${size} B`, sign, { body_bytes: size });
      const v = run.bench(alg, `verify incl. digest · ${size} B`, verify, { body_bytes: size });
      summary.cost_us[`${alg} ${size} B`] = { sign_p50: round(s.p50 * 1000, 1), verify_p50: round(v.p50 * 1000, 1), verify_p99: round(v.p99 * 1000, 1) };
      run.sample({ kind: "cost", algorithm: alg, body_bytes: size, sign_p50_us: round(s.p50 * 1000, 2), verify_p50_us: round(v.p50 * 1000, 2), verify_p99_us: round(v.p99 * 1000, 2), samples: sign.length });
    }
    console.table(summary.cost_us);

    // What a change between signing and verifying does.
    const signer = signers.ed25519;
    const signed = (body = bodies[256], change = request => request, options = {}) => {
      const request = makeRequest(body);
      Object.assign(request.headers, signRequest(request, { components: options.components ?? COVERED, keyid: options.keyid ?? signer.keyid, alg: options.alg ?? signer.alg, key: options.key ?? signer.sign, created: options.created }));
      return change(request);
    };
    const cases = [
      ["unchanged request", signed(), true],
      ["body changed, digest left", signed(undefined, request => ({ ...request, body: `${request.body} ` })), false],
      ["body and digest changed together", signed(undefined, request => ({ ...request, body: "{}", headers: { ...request.headers, "content-digest": contentDigest("{}") } })), false],
      ["method changed", signed(undefined, request => ({ ...request, method: "DELETE" })), false],
      ["target changed (another order)", signed(undefined, request => ({ ...request, url: request.url.replace("/17", "/18") })), false],
      ["query changed", signed(undefined, request => ({ ...request, url: request.url.replace("confirm=1", "confirm=0") })), false],
      ["uncovered header added", signed(undefined, request => ({ ...request, headers: { ...request.headers, "x-forwarded-for": "203.0.113.9" } })), true],
      ["signature six minutes old", signed(undefined, request => request, { created: Math.floor(Date.now() / 1000) - 360 }), false],
      ["signed over the method and target only", signed(undefined, request => request, { components: ["@method", "@target-uri"] }), false],
      ["unknown key id", signed(undefined, request => request, { keyid: "attacker" }), false],
      ["algorithm claimed for another key", signed(undefined, request => request, { keyid: "lab-p256" }), false],
      ["signature removed", signed(undefined, request => ({ ...request, headers: { ...request.headers, signature: undefined } })), false],
    ];
    let correct = 0;
    for (const [name, request, expected] of cases) {
      const result = verifyRequest(request, { keys, required: COVERED });
      if (result.ok === expected) correct += 1;
      run.sample({ kind: "tamper", case: name, expected: expected ? "accept" : "refuse", observed: result.ok ? "accept" : "refuse", reason: result.reason ?? null, as_expected: result.ok === expected });
      console.log(`    ${result.ok === expected ? "ok " : "BAD"} ${name}: ${result.ok ? "accepted" : result.reason}`);
    }
    run.check("e4.tamper_cases", "T9-SR-07", correct === cases.length, "every covered change is refused; an uncovered header passes (the signature covers what it names)", `${correct}/${cases.length} as expected`);
    const big = summary.cost_us[`ed25519 ${SIZES.at(-1)} B`];
    run.check("e4.digest_dominates_large_bodies", null, big.verify_p50 > summary.cost_us["ed25519 256 B"].verify_p50 * 2 ? true : false, "for a large body the SHA-256 digest, not the signature, is most of the cost", `ed25519 verify p50: ${summary.cost_us["ed25519 256 B"].verify_p50} µs at 256 B, ${big.verify_p50} µs at 1 MiB`);
    return run.finish(summary);
  },
};
