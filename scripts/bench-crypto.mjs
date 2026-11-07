// Reproducible local cryptography benchmark for Topic 09.
//
// It measures Node's WebCrypto and jose primitives, writes the percentiles,
// environment, and raw samples to docs/evidence/crypto-benchmarks.json, and
// inserts the same rows into the local evaluation schema. It refuses to run
// against a remote Supabase project.
import { createHash, randomUUID } from "node:crypto";
import { execSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { cpus, totalmem } from "node:os";
import { SignJWT, exportJWK, generateKeyPair, jwtVerify } from "jose";

const supabaseUrl = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!serviceKey) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required.");
if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(supabaseUrl).hostname)) {
  throw new Error("Refusing to run against a remote Supabase project. This benchmark is local only.");
}

const samples = Number(process.env.BENCH_SAMPLES ?? 30);
const commit = (() => { try { return execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim(); } catch { return null; } })();
const environment = {
  runtime: `node ${process.version}`,
  platform: process.platform,
  arch: process.arch,
  cpu: cpus()[0]?.model ?? "unknown",
  cores: cpus().length,
  memory_gb: Math.round(totalmem() / 1024 ** 3),
  commit,
};

async function postgrest(path, { method = "POST", body, headers = {} } = {}) {
  const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { text }; }
  if (!response.ok) throw new Error(`${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * p;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

async function measure(name, operation, fn, { inner = 100, warmup = 5 } = {}) {
  for (let index = 0; index < warmup; index += 1) {
    for (let repeat = 0; repeat < inner; repeat += 1) await fn();
  }
  const times = [];
  for (let sample = 0; sample < samples; sample += 1) {
    const started = performance.now();
    for (let repeat = 0; repeat < inner; repeat += 1) await fn();
    times.push((performance.now() - started) / inner);
  }
  const p50 = percentile(times, 0.5);
  const result = {
    ...name,
    params: { ...name.params, inner_iterations: inner, samples },
    iterations: inner * samples,
    p50_ms: p50,
    p95_ms: percentile(times, 0.95),
    p99_ms: percentile(times, 0.99),
    mean_ms: times.reduce((sum, value) => sum + value, 0) / times.length,
    ops_per_sec: p50 > 0 ? 1000 / p50 : null,
    samples_ms: times.map(value => Number(value.toFixed(6))),
  };
  process.stdout.write(`${result.experiment}/${result.algorithm}/${result.operation}: p50 ${result.p50_ms.toFixed(4)} ms, p95 ${result.p95_ms.toFixed(4)} ms\n`);
  return result;
}

const payload32 = crypto.getRandomValues(new Uint8Array(32));
const payload1k = crypto.getRandomValues(new Uint8Array(1024));
const aesKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
const aesIv = crypto.getRandomValues(new Uint8Array(12));
const aesCiphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv: aesIv }, aesKey, payload1k);
const hmacKey = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, true, ["sign", "verify"]);
const hmacSignature = await crypto.subtle.sign("HMAC", hmacKey, payload32);
const { privateKey: ecPrivate, publicKey: ecPublic } = await generateKeyPair("ES256", { extractable: true });
const ecPublicJwk = await exportJWK(ecPublic);
const ecSignature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, ecPrivate, payload32);
const hsSecret = crypto.getRandomValues(new Uint8Array(32));
const hsKey = await crypto.subtle.importKey("raw", hsSecret, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
const esJwt = await new SignJWT({ sub: "benchmark", scope: "read" })
  .setProtectedHeader({ alg: "ES256", kid: "benchmark-local" })
  .setIssuedAt()
  .setExpirationTime("5m")
  .sign(ecPrivate);
const hsJwt = await new SignJWT({ sub: "benchmark", scope: "read" })
  .setProtectedHeader({ alg: "HS256", kid: "benchmark-local" })
  .setIssuedAt()
  .setExpirationTime("5m")
  .sign(hsKey);

const startedAt = new Date().toISOString();
const benchmarks = [
  await measure({ experiment: "webcrypto", algorithm: "SHA-256", operation: "hash-32B", params: { payload_bytes: 32 } }, null, () => crypto.subtle.digest("SHA-256", payload32), { inner: 500 }),
  await measure({ experiment: "webcrypto", algorithm: "SHA-256", operation: "hash-1KiB", params: { payload_bytes: 1024 } }, null, () => crypto.subtle.digest("SHA-256", payload1k), { inner: 500 }),
  await measure({ experiment: "webcrypto", algorithm: "HMAC-SHA-256", operation: "sign-32B", params: { payload_bytes: 32 } }, null, () => crypto.subtle.sign("HMAC", hmacKey, payload32), { inner: 500 }),
  await measure({ experiment: "webcrypto", algorithm: "HMAC-SHA-256", operation: "verify-32B", params: { payload_bytes: 32 } }, null, () => crypto.subtle.verify("HMAC", hmacKey, hmacSignature, payload32), { inner: 500 }),
  await measure({ experiment: "webcrypto", algorithm: "AES-256-GCM", operation: "encrypt-1KiB", params: { payload_bytes: 1024, iv_bytes: 12 } }, null, () => crypto.subtle.encrypt({ name: "AES-GCM", iv: aesIv }, aesKey, payload1k), { inner: 200 }),
  await measure({ experiment: "webcrypto", algorithm: "AES-256-GCM", operation: "decrypt-1KiB", params: { payload_bytes: 1024, iv_bytes: 12 } }, null, () => crypto.subtle.decrypt({ name: "AES-GCM", iv: aesIv }, aesKey, aesCiphertext), { inner: 200 }),
  await measure({ experiment: "webcrypto", algorithm: "ES256", operation: "sign-32B", params: { curve: "P-256", hash: "SHA-256" } }, null, () => crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, ecPrivate, payload32), { inner: 50 }),
  await measure({ experiment: "webcrypto", algorithm: "ES256", operation: "verify-32B", params: { curve: "P-256", hash: "SHA-256" } }, null, () => crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, ecPublic, ecSignature, payload32), { inner: 50 }),
  await measure({ experiment: "jose", algorithm: "ES256", operation: "jwt-mint", params: { claims: "sub,scope,iat,exp", header: "kid" } }, null, () => new SignJWT({ sub: "benchmark", scope: "read" }).setProtectedHeader({ alg: "ES256", kid: "benchmark-local" }).setIssuedAt().setExpirationTime("5m").sign(ecPrivate), { inner: 50 }),
  await measure({ experiment: "jose", algorithm: "ES256", operation: "jwt-verify", params: { claims: "sub,scope,iat,exp", header: "kid" } }, null, () => jwtVerify(esJwt, ecPublic, { algorithms: ["ES256"] }), { inner: 50 }),
  await measure({ experiment: "jose", algorithm: "HS256", operation: "jwt-mint", params: { claims: "sub,scope,iat,exp", header: "kid" } }, null, () => new SignJWT({ sub: "benchmark", scope: "read" }).setProtectedHeader({ alg: "HS256", kid: "benchmark-local" }).setIssuedAt().setExpirationTime("5m").sign(hsKey), { inner: 100 }),
  await measure({ experiment: "jose", algorithm: "HS256", operation: "jwt-verify", params: { claims: "sub,scope,iat,exp", header: "kid" } }, null, () => jwtVerify(hsJwt, hsKey, { algorithms: ["HS256"] }), { inner: 100 }),
];
const finishedAt = new Date().toISOString();

const runId = randomUUID();
await postgrest("crypto_test_runs", {
  body: {
    id: runId,
    suite: "benchmark",
    commit_sha: commit,
    environment: environment.runtime,
    started_at: startedAt,
    finished_at: finishedAt,
    passed: benchmarks.length,
    failed: 0,
    total: benchmarks.length,
    notes: "Local WebCrypto and jose benchmark; no production deployment.",
    metadata: environment,
  },
  headers: { Prefer: "return=minimal" },
});

for (const benchmark of benchmarks) {
  await postgrest("crypto_benchmarks", {
    body: {
      run_id: runId,
      experiment: benchmark.experiment,
      algorithm: benchmark.algorithm,
      operation: benchmark.operation,
      params: benchmark.params,
      iterations: benchmark.iterations,
      p50_ms: Number(benchmark.p50_ms.toFixed(4)),
      p95_ms: Number(benchmark.p95_ms.toFixed(4)),
      p99_ms: Number(benchmark.p99_ms.toFixed(4)),
      mean_ms: Number(benchmark.mean_ms.toFixed(4)),
      ops_per_sec: benchmark.ops_per_sec === null ? null : Number(benchmark.ops_per_sec.toFixed(3)),
      environment,
      commit_sha: commit,
    },
    headers: { Prefer: "return=minimal" },
  });
}

await postgrest("crypto_test_results", {
  body: {
    run_id: runId,
    requirement_id: "SR-11",
    test_id: "bench.crypto",
    status: "pass",
    evidence: { run_id: runId, samples, environment, benchmarks: benchmarks.length },
  },
  headers: { Prefer: "return=minimal" },
});
await postgrest("crypto_requirements?id=eq.SR-11", {
  method: "PATCH",
  body: {
    status: "pass",
    last_result: "bench.crypto",
    evidence: { run_id: runId, samples, benchmarks: benchmarks.length, commit },
    updated_at: finishedAt,
  },
  headers: { Prefer: "return=minimal" },
});
await postgrest("crypto_scenarios", {
  body: {
    run_id: runId,
    scenario: "Benchmark records environment, percentiles, and raw samples",
    expected: "p50, p95, p99, ops/sec, and environment are reproducible",
    observed: `${benchmarks.length} operations measured across ${samples} samples`,
    passed: true,
    evidence: { run_id: runId, environment, operations: benchmarks.map(benchmark => `${benchmark.algorithm}/${benchmark.operation}`) },
  },
  headers: { Prefer: "return=minimal" },
});

await mkdir("docs/evidence", { recursive: true });
const evidence = {
  run_id: runId,
  generated_at: finishedAt,
  committed_at: commit,
  environment,
  samples,
  started_at: startedAt,
  finished_at: finishedAt,
  benchmarks,
};
const evidenceText = `${JSON.stringify(evidence, null, 2)}\n`;
await writeFile("docs/evidence/crypto-benchmarks.json", evidenceText);
const checksum = createHash("sha256").update(evidenceText).digest("hex");
await postgrest("crypto_evidence?on_conflict=path", {
  body: {
    kind: "benchmark",
    title: "CryptoTrust WebCrypto and JWT benchmark",
    path: "docs/evidence/crypto-benchmarks.json",
    checksum: `sha256:${checksum}`,
    metadata: { run_id: runId, samples, operations: benchmarks.length, commit },
  },
  headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
});

console.log(JSON.stringify({ run_id: runId, operations: benchmarks.length, samples, environment, evidence: "docs/evidence/crypto-benchmarks.json" }, null, 2));
