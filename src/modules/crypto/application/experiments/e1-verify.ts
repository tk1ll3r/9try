import { benchmarkOf, type RunBenchmark, type Sample } from "../../domain/Run";
import { draft, round, type Experiment } from "./types";

// E1 — token verification cost of four signature suites, with the browser's own WebCrypto.

const BATCH = 25;
const BATCHES = 40;
// The length of a typical access token's signing input (header.payload).
const MESSAGE = new TextEncoder().encode(`${"h".repeat(60)}.${"p".repeat(340)}`);

interface Suite {
  alg: string;
  key: string;
  generate(): Promise<{ sign: CryptoKey; verify: CryptoKey }>;
  params: AlgorithmIdentifier | EcdsaParams;
}

const pair = async (algorithm: AlgorithmIdentifier | EcKeyGenParams | RsaHashedKeyGenParams) => {
  const keys = await crypto.subtle.generateKey(algorithm, false, ["sign", "verify"]) as CryptoKeyPair;
  return { sign: keys.privateKey, verify: keys.publicKey };
};

const suites: Suite[] = [
  {
    alg: "HS256", key: "256-bit shared secret", params: "HMAC",
    generate: async () => { const key = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]) as CryptoKey; return { sign: key, verify: key }; },
  },
  { alg: "ES256", key: "ECDSA P-256", params: { name: "ECDSA", hash: "SHA-256" }, generate: () => pair({ name: "ECDSA", namedCurve: "P-256" }) },
  { alg: "EdDSA", key: "Ed25519", params: "Ed25519", generate: () => pair("Ed25519") },
  {
    alg: "RS256", key: "RSA 2048, e = 65537", params: "RSASSA-PKCS1-v1_5",
    generate: () => pair({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }),
  },
];

/** The smallest step the page's clock can show, which bounds how short a batch may be. */
function clockStep() {
  let step = Infinity;
  for (let index = 0; index < 50; index += 1) {
    const start = performance.now();
    let next = performance.now();
    while (next === start) next = performance.now();
    step = Math.min(step, next - start);
  }
  return step;
}

async function measure(operation: () => Promise<unknown>) {
  for (let index = 0; index < BATCH; index += 1) await operation();
  const perOperation: number[] = [];
  for (let batch = 0; batch < BATCHES; batch += 1) {
    const started = performance.now();
    for (let index = 0; index < BATCH; index += 1) await operation();
    perOperation.push((performance.now() - started) / BATCH);
  }
  return perOperation;
}

export const e1: Experiment = {
  id: "E1",
  title: "Token verification microbenchmark",
  goal: "Compare the time to verify and to sign a token under HS256, ES256, EdDSA and RS256.",
  where: "console",
  requirements: ["T9-SR-02"],
  collect: true,
  limits: "Wall-clock time of WebCrypto calls in this browser, each including the call into the engine; a browser cannot read CPU cycles or instructions. Those come from the lab harness (scripts/bench-crypto.mjs under perf stat).",
  async run(_api, say) {
    const started = new Date();
    const samples: Sample[] = [];
    const benchmarks: RunBenchmark[] = [];
    const skipped: string[] = [];
    for (const suite of suites) {
      say(`${suite.alg}: generating a key`);
      let keys;
      try {
        keys = await suite.generate();
      } catch {
        skipped.push(suite.alg);
        continue;
      }
      const signature = await crypto.subtle.sign(suite.params, keys.sign, MESSAGE);
      if (!await crypto.subtle.verify(suite.params, keys.verify, signature, MESSAGE)) throw new Error(`${suite.alg}: a correct signature did not verify`);
      const tampered = new Uint8Array(signature);
      tampered[0] ^= 1;
      if (await crypto.subtle.verify(suite.params, keys.verify, tampered, MESSAGE)) throw new Error(`${suite.alg}: a changed signature verified`);

      for (const [operation, call] of [
        ["verify", () => crypto.subtle.verify(suite.params, keys.verify, signature, MESSAGE)],
        ["sign", () => crypto.subtle.sign(suite.params, keys.sign, MESSAGE)],
      ] as const) {
        say(`${suite.alg}: ${operation} × ${BATCH * BATCHES}`);
        const millis = await measure(call);
        millis.forEach((value, batch) => samples.push({ algorithm: suite.alg, operation, batch, ms_per_operation: round(value, 5) }));
        benchmarks.push(benchmarkOf(suite.alg, operation, millis, { key: suite.key, signature_bytes: signature.byteLength, message_bytes: MESSAGE.byteLength, operations_per_sample: BATCH }));
      }
    }
    return draft(e1, started, {
      metadata: { batch: BATCH, samples_per_operation: BATCHES, clock_step_ms: round(clockStep(), 4), skipped_algorithms: skipped },
      samples,
      benchmarks,
      notes: `${e1.limits}${skipped.length ? ` Not supported by this browser and left out: ${skipped.join(", ")}.` : ""}`,
    });
  },
};
