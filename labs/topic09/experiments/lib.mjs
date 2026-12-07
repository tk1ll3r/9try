import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { cpus, platform, release, totalmem } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SignJWT } from "jose";

// Shared parts of the lab experiments: statistics, the run record, and where a run is kept.
//
// A run has the same shape as a run recorded from the CryptoTrust console (src/modules/crypto/domain/Run.ts),
// so the console lists lab runs next to its own and puts them in the evidence bundle.

export const labDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const repoDir = resolve(labDir, "../..");
export const resultsDir = resolve(labDir, ".lab-data/results");

const LOOPBACK = ["127.0.0.1", "localhost", "[::1]"];

export function loopback(value, name) {
  const url = new URL(value);
  if (!LOOPBACK.includes(url.hostname)) throw new Error(`${name} must be a loopback address; the lab never reaches a remote host.`);
  return url;
}

export const endpoints = {
  keycloak: loopback(process.env.TOPIC09_KEYCLOAK_URL ?? "http://127.0.0.1:8081", "TOPIC09_KEYCLOAK_URL").origin,
  gateway: loopback(process.env.TOPIC09_GATEWAY_URL ?? "http://127.0.0.1:10000", "TOPIC09_GATEWAY_URL").origin,
  gatewayTls: loopback(process.env.TOPIC09_GATEWAY_TLS_URL ?? "https://127.0.0.1:10443", "TOPIC09_GATEWAY_TLS_URL").origin,
  opa: loopback(process.env.TOPIC09_OPA_URL ?? "http://127.0.0.1:8181", "TOPIC09_OPA_URL").origin,
  vault: loopback(process.env.TOPIC09_VAULT_URL ?? "http://127.0.0.1:8200", "TOPIC09_VAULT_URL").origin,
  opensearch: loopback(process.env.TOPIC09_OPENSEARCH_URL ?? "http://127.0.0.1:9200", "TOPIC09_OPENSEARCH_URL").origin,
  forwarder: loopback(process.env.TOPIC09_FORWARDER_URL ?? "http://127.0.0.1:9100", "TOPIC09_FORWARDER_URL").origin,
  service: loopback(process.env.TOPIC09_DIRECT_URL ?? "https://127.0.0.1:18443", "TOPIC09_DIRECT_URL").origin,
  supabase: loopback(process.env.SUPABASE_URL ?? "http://127.0.0.1:54321", "SUPABASE_URL").origin,
};

// ---- statistics ---------------------------------------------------------------------------------

/** Nearest-rank percentile of an ascending list. */
export function percentile(sorted, p) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
}

export function stats(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return { count: 0, mean: null, sd: null, min: null, p50: null, p95: null, p99: null, max: null };
  const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  const sd = sorted.length > 1 ? Math.sqrt(sorted.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (sorted.length - 1)) : 0;
  return { count: sorted.length, mean, sd, min: sorted[0], p50: percentile(sorted, 0.5), p95: percentile(sorted, 0.95), p99: percentile(sorted, 0.99), max: sorted.at(-1) };
}

/** A small seeded generator, so a shuffled order or a resample can be repeated from the recorded seed. */
export function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffled(items, random) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

/**
 * Percentile bootstrap confidence interval of a statistic (default: the median). The method and the
 * number of resamples are part of the answer, so a report can state them.
 */
export function bootstrapCi(values, { statistic = list => percentile([...list].sort((a, b) => a - b), 0.5), resamples = 2000, level = 0.95, seed = 9 } = {}) {
  if (values.length < 2) return null;
  const random = seeded(seed);
  const estimates = [];
  for (let round = 0; round < resamples; round += 1) {
    const sample = Array.from({ length: values.length }, () => values[Math.floor(random() * values.length)]);
    estimates.push(statistic(sample));
  }
  estimates.sort((a, b) => a - b);
  const tail = (1 - level) / 2;
  return { low: percentile(estimates, tail), high: percentile(estimates, 1 - tail), level, resamples, method: "percentile bootstrap" };
}

export const round = (value, digits = 4) => (value === null || value === undefined ? null : Math.round(value * 10 ** digits) / 10 ** digits);

/** Milliseconds of one call, from a monotonic clock. */
export async function timed(run) {
  const started = process.hrtime.bigint();
  const value = await run();
  return { ms: Number(process.hrtime.bigint() - started) / 1e6, value };
}

// ---- where a run was measured -------------------------------------------------------------------

function quiet(command, args) {
  try {
    return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15000 }).trim();
  } catch {
    return null;
  }
}

export function perfAvailable() {
  const paranoid = Number(quiet("cat", ["/proc/sys/kernel/perf_event_paranoid"]) ?? 99);
  const probe = quiet("perf", ["stat", "-x,", "-e", "cycles", "true"]);
  return { available: paranoid <= 2 && probe !== null, perf_event_paranoid: paranoid };
}

export function labImages() {
  const names = quiet("docker", ["ps", "--filter", "name=topic09-cryptotrust-", "--format", "{{.Names}}"]);
  if (!names) return {};
  return Object.fromEntries(names.split("\n").filter(Boolean).map(name => [name.replace("topic09-cryptotrust-", "").replace(/-1$/, ""), quiet("docker", ["inspect", "--format", "{{.Image}}", name])?.slice(0, 19) ?? null]));
}

export function environment() {
  const processors = cpus();
  return {
    host: "local lab",
    node: process.version,
    openssl: process.versions.openssl,
    os: `${platform()} ${release()}`,
    cpu: processors[0]?.model ?? null,
    logical_cores: processors.length,
    memory_gb: Math.round(totalmem() / 1024 ** 3),
    commit: quiet("git", ["-C", repoDir, "rev-parse", "--short", "HEAD"]),
    tree_changed: Boolean(quiet("git", ["-C", repoDir, "status", "--porcelain"])),
    perf: perfAvailable(),
    images: labImages(),
  };
}

// ---- the run record -----------------------------------------------------------------------------

/**
 * Collects one run. `check` records a conclusion against a requirement, `bench` a timing summary,
 * `sample` one raw measurement. `finish` returns the run in the console's shape.
 */
export function newRun(experiment, { title, goal, limits, settings = {} }) {
  const started = new Date();
  const run = { experiment, title: `${experiment} · ${title}`, environment: "local-lab", notes: limits, samples: [], checks: [], benchmarks: [] };
  return {
    settings,
    sample(row) { run.samples.push(row); },
    check(testId, requirement, ok, expected, observed, evidence) {
      run.checks.push({ test_id: testId, requirement_id: requirement, status: ok === null ? "skip" : ok ? "pass" : "fail", expected, observed: String(observed), ...(evidence ? { evidence } : {}) });
      const mark = ok === null ? "skip" : ok ? "pass" : "FAIL";
      console.log(`  [${mark}] ${testId}: ${observed}`);
    },
    bench(algorithm, operation, millis, params = {}, counters = {}) {
      const summary = stats(millis);
      run.benchmarks.push({
        algorithm, operation, params, iterations: summary.count,
        p50_ms: round(summary.p50, 6), p95_ms: round(summary.p95, 6), p99_ms: round(summary.p99, 6), mean_ms: round(summary.mean, 6),
        ops_per_sec: summary.mean ? round(1000 / summary.mean, 2) : null,
        cycles: counters.cycles ?? null, instructions: counters.instructions ?? null,
      });
      return summary;
    },
    finish(summary = {}) {
      return {
        ...run,
        started_at: started.toISOString(),
        finished_at: new Date().toISOString(),
        metadata: { goal, settings, summary, environment: environment() },
      };
    },
  };
}

function cell(value) {
  if (value === null || value === undefined) return "";
  const raw = typeof value === "object" ? JSON.stringify(value) : String(value);
  const text = typeof value === "string" && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv(rows) {
  const columns = [];
  for (const row of rows) for (const name of Object.keys(row)) if (!columns.includes(name)) columns.push(name);
  return [columns, ...rows.map(row => columns.map(name => row[name]))].map(line => line.map(cell).join(",")).join("\n") + "\n";
}

/** The local stack's service key: given, or made from the local default secret. Never for a remote host. */
async function serviceKey() {
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) return process.env.SUPABASE_SERVICE_ROLE_KEY;
  const secret = new TextEncoder().encode("super-secret-jwt-token-with-at-least-32-characters-long");
  return new SignJWT({ iss: "supabase-demo", role: "service_role" }).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setExpirationTime("10m").sign(secret);
}

/** Keeps the run on disk and, when the local database answers, in the evidence store the console reads. */
export async function record(run, { store = true } = {}) {
  await mkdir(resultsDir, { recursive: true });
  const stem = `${run.experiment}-${run.started_at.replace(/[-:]/g, "").slice(0, 15)}`;
  await writeFile(resolve(resultsDir, `${stem}.json`), `${JSON.stringify(run, null, 2)}\n`);
  await writeFile(resolve(resultsDir, `${stem}.csv`), toCsv(run.samples));
  const files = [`labs/topic09/.lab-data/results/${stem}.json`, `labs/topic09/.lab-data/results/${stem}.csv`];
  let runId = null;
  if (store) {
    try {
      const key = await serviceKey();
      const response = await fetch(`${endpoints.supabase}/rest/v1/rpc/crypto_import_run`, {
        method: "POST",
        headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ p_run: run }),
        signal: AbortSignal.timeout(8000),
      });
      if (response.ok) runId = await response.json();
      else console.log(`  (not stored: the local database answered ${response.status})`);
    } catch {
      console.log("  (not stored: the local database is not running; the files are kept)");
    }
  }
  return { files, runId };
}

// ---- the lab's identity provider ----------------------------------------------------------------
// NOTE: `labToken` uses Resource Owner Password Credentials (`topic09-lab`) STRICTLY as a baseline
// comparison profile for unattended latency sweeps. Interactive and sender-constrained flows use
// `labTokenPkce`, `labTokenDpop` (RFC 9449), and `labTokenM2m` (`private_key_jwt`).

export const PERSONAS = { alice: "topic09-alice-local", bob: "topic09-bob-local", "lab-admin": "topic09-admin-local", mallory: "topic09-mallory-local" };

/** BASELINE ONLY (password grant): kept solely as a control benchmark against PKCE / DPoP / M2M. */
export async function labToken(username = "alice") {
  const response = await fetch(`${endpoints.keycloak}/realms/topic09/protocol/openid-connect/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "password", client_id: "topic09-lab", username, password: PERSONAS[username], scope: "openid topic09-api-audience" }),
    signal: AbortSignal.timeout(5000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || typeof body.access_token !== "string") throw new Error(`The lab identity provider refused ${username} (${response.status}).`);
  return body.access_token;
}

/** Interactive Authorization Code + PKCE S256 token via headless Chromium (surfaces all errors). */
export function labTokenPkce(username = "alice", { dpop = false } = {}) {
  const args = [resolve(labDir, "scripts/request-sample-pkce.mjs"), `--user=${username}`, "--token-only"];
  if (dpop) args.push("--dpop");
  const out = execFileSync(process.execPath, args, { encoding: "utf8", timeout: 90_000 });
  return JSON.parse(out.slice(out.indexOf("{")));
}

/** DPoP-bound token (RFC 9449): runs PKCE S256 on `topic09-dpop` with a fresh ES256 proof key. */
export function labTokenDpop(username = "alice") {
  return labTokenPkce(username, { dpop: true });
}

/** M2M client_credentials token using RFC 7523 `private_key_jwt` (ES256 client assertion). */
export async function labTokenM2m({ clientId = "topic09-m2m", privateKey, kid = "m2m-es256-1" }) {
  if (!privateKey) throw new Error("labTokenM2m requires an ES256 privateKey for private_key_jwt assertion.");
  const tokenEndpoint = `${endpoints.keycloak}/realms/topic09/protocol/openid-connect/token`;
  const assertion = await new SignJWT({ jti: `${Date.now()}-${Math.random().toString(36).slice(2)}` })
    .setProtectedHeader({ alg: "ES256", typ: "JWT", kid })
    .setIssuer(clientId)
    .setSubject(clientId)
    .setAudience(tokenEndpoint)
    .setIssuedAt()
    .setExpirationTime("2m")
    .sign(privateKey);
  const response = await fetch(tokenEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
      client_assertion: assertion,
      scope: "topic09-api-audience",
    }),
    signal: AbortSignal.timeout(5000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || typeof body.access_token !== "string") {
    throw new Error(`M2M private_key_jwt failed (${response.status}): ${body.error_description ?? body.error ?? "unknown"}`);
  }
  return body.access_token;
}

export async function reachable(url, init = {}) {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(3000) });
    return response.status < 500;
  } catch {
    return false;
  }
}

export function docker(args) {
  return execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120000 }).trim();
}

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
