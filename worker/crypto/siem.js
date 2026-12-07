const EVENTS_INDEX = "crypto-lab-events-v1";
const HUNTS_INDEX = "crypto-lab-hunts-v1";
const BENCHMARKS_INDEX = "crypto-lab-benchmarks-v1";
const DATASETS_INDEX = "crypto-lab-datasets-v1";
const DEFAULT_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

export const eventFields = [
  "event_id", "event_time", "request_id", "source", "event_type", "principal_hash", "client_id",
  "workload_id", "authn_method", "token_type", "alg", "kid", "iss", "aud_hash", "scope_set",
  "proof_status", "policy_id", "policy_version", "decision", "decision_reason", "route_template",
  "backend_object_authz", "status_code", "gateway_cycles", "crypto_verify_cycles", "policy_eval_us",
  "kms_calls", "tls_peer_fingerprint", "attack_label", "attack_id", "event_integrity", "latency_ms",
  "run_id", "profile", "scenario_id", "proof_jti_hash", "object_ref_hash", "workload_identity",
  "token_binding", "signature_status", "credential_change", "ingested_at",
];

const huntFields = [
  "detection_id", "created_at", "run_id", "rule_id", "title", "severity", "confidence", "status",
  "attack_id", "event_count", "first_seen", "last_seen", "evidence_summary", "mitre_technique", "source",
  "profile", "scenario_id",
];
const benchmarkFields = [
  "benchmark_id", "run_id", "created_at", "profile", "mode", "operation", "algorithm", "sample_count",
  "warmup_requests", "p50_ms", "p95_ms", "p99_ms", "mean_ms", "ops_per_sec", "cpu_user_ms", "cpu_system_ms",
  "hardware_cycles", "hardware_instructions", "runtime",
];

export class SiemError extends Error {
  constructor(status, code, message = code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function isSiemRoute(path) {
  return path === "/crypto/api/siem/summary"
    || path === "/crypto/api/siem/events"
    || path === "/crypto/api/siem/detections"
    || path === "/crypto/api/siem/benchmarks"
    || path === "/crypto/api/siem/datasets";
}

export function isGanRoute(method, path) {
  return (method === "POST" && path === "/crypto/api/siem/generate")
    || (method === "GET" && /^\/crypto\/api\/siem\/generate\/[A-Za-z0-9-]{1,80}$/.test(path));
}

function fail(status, code) {
  throw new SiemError(status, code);
}

function assertKnownParams(url, allowed) {
  const seen = new Set();
  for (const key of url.searchParams.keys()) {
    if (!allowed.has(key)) fail(400, "siem_unknown_parameter");
    if (seen.has(key)) fail(400, "siem_duplicate_parameter");
    seen.add(key);
  }
}

function windowFrom(url) {
  const to = url.searchParams.has("to") ? Date.parse(url.searchParams.get("to")) : Date.now();
  const from = url.searchParams.has("from") ? Date.parse(url.searchParams.get("from")) : to - DEFAULT_WINDOW_MS;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) fail(400, "siem_invalid_time_window");
  if (to - from > MAX_WINDOW_MS || to > Date.now() + 60_000) fail(400, "siem_time_window_too_large");
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}

function limitFrom(url) {
  const raw = url.searchParams.get("limit");
  if (raw === null) return DEFAULT_LIMIT;
  if (!/^\d{1,3}$/.test(raw)) fail(400, "siem_invalid_limit");
  const limit = Number(raw);
  if (limit < 1 || limit > MAX_LIMIT) fail(400, "siem_limit_exceeded");
  return limit;
}

function isPrivateIPv4(hostname) {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return false;
  const octets = hostname.split(".").map(Number);
  if (octets.some(octet => octet > 255)) return false;
  const [a, b] = octets;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function cursorFrom(value) {
  if (!value) return undefined;
  if (value.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value)) fail(400, "siem_invalid_cursor");
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const parsed = JSON.parse(atob(normalized));
    if (!Array.isArray(parsed) || parsed.length !== 2 || typeof parsed[0] !== "string" || typeof parsed[1] !== "string") {
      fail(400, "siem_invalid_cursor");
    }
    if (!Number.isFinite(Date.parse(parsed[0])) || parsed[1].length > 200) fail(400, "siem_invalid_cursor");
    return parsed;
  } catch (error) {
    if (error instanceof SiemError) throw error;
    fail(400, "siem_invalid_cursor");
  }
}

function cursorFor(sort) {
  if (!Array.isArray(sort) || sort.length < 2) return null;
  return btoa(JSON.stringify(sort.slice(0, 2))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function filters(url, from, to) {
  const result = [{ range: { event_time: { gte: from, lte: to } } }];
  const source = url.searchParams.get("source");
  const decision = url.searchParams.get("decision");
  const requestId = url.searchParams.get("request_id");
  if (source) {
    if (!/^[a-z][a-z0-9_-]{0,31}$/.test(source)) fail(400, "siem_invalid_source");
    result.push({ term: { "source.keyword": source } });
  }
  if (decision) {
    if (!["allow", "deny", "info"].includes(decision)) fail(400, "siem_invalid_decision");
    result.push({ term: { "decision.keyword": decision } });
  }
  if (requestId) {
    if (requestId.length > 128 || /[\r\n]/.test(requestId)) fail(400, "siem_invalid_request_id");
    result.push({ term: { "request_id.keyword": requestId } });
  }
  return result;
}

function siemUrl(env, index) {
  if (!env.CRYPTO_SIEM_URL) fail(503, "siem_not_configured");
  let base;
  try { base = new URL(env.CRYPTO_SIEM_URL); } catch { fail(503, "siem_configuration_invalid"); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  const privateLab = env.CRYPTO_SIEM_ALLOW_PRIVATE_HTTP === "true" && isPrivateIPv4(base.hostname);
  if ((base.protocol !== "https:" && !((local || privateLab) && base.protocol === "http:"))
      || base.username || base.password || base.search || base.hash) fail(503, "siem_configuration_invalid");
  if (base.pathname.includes("..") || !/^[A-Za-z0-9/_-]*$/.test(base.pathname)) fail(503, "siem_configuration_invalid");
  if (!env.CRYPTO_SIEM_API_KEY && !local && !privateLab) fail(503, "siem_credentials_not_configured");
  if ((env.CRYPTO_SIEM_API_KEY ?? "").length > 4096 || /[\r\n]/.test(env.CRYPTO_SIEM_API_KEY ?? "")) fail(503, "siem_configuration_invalid");
  const prefix = base.pathname.replace(/\/+$/, "");
  return { url: `${base.origin}${prefix}/${index}/_search`, key: env.CRYPTO_SIEM_API_KEY ?? "" };
}

async function search(env, index, body) {
  const { url, key } = siemUrl(env, index);
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(key ? { Authorization: `ApiKey ${key}` } : {}),
      },
      body: JSON.stringify(body),
      // Cloudflare Workers does not implement redirect:"error". Manual mode keeps the
      // upstream from redirecting a server-side request to an unintended destination.
      redirect: "manual",
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    fail(503, "siem_unavailable");
  }
  if (response.status === 404) {
    return { hits: { total: { value: 0 }, hits: [] }, aggregations: {} };
  }
  if (!response.ok) fail(response.status === 401 || response.status === 403 ? 503 : 502, "siem_upstream_error");
  const declaredLength = Number(response.headers.get("content-length") ?? 0);
  if (declaredLength > 1_000_000) fail(502, "siem_response_too_large");
  const reader = response.body?.getReader();
  if (!reader) fail(502, "siem_invalid_response");
  const chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 1_000_000) {
        await reader.cancel().catch(() => {});
        fail(502, "siem_response_too_large");
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof SiemError) throw error;
    fail(502, "siem_upstream_error");
  }
  const joined = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.byteLength; }
  const text = new TextDecoder().decode(joined);
  try { return JSON.parse(text); } catch { fail(502, "siem_invalid_response"); }
}

function ganService(env) {
  if (!env.CRYPTO_GAN_URL) fail(503, "gan_not_configured");
  let base;
  try { base = new URL(env.CRYPTO_GAN_URL); } catch { fail(503, "gan_configuration_invalid"); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  const privateLab = env.CRYPTO_GAN_ALLOW_PRIVATE_HTTP === "true" && isPrivateIPv4(base.hostname);
  if ((base.protocol !== "https:" && !((local || privateLab) && base.protocol === "http:"))
      || base.username || base.password || base.search || base.hash
      || base.pathname !== "" && base.pathname !== "/") fail(503, "gan_configuration_invalid");
  if (!env.CRYPTO_GAN_API_KEY) fail(503, "gan_credentials_not_configured");
  if (env.CRYPTO_GAN_API_KEY.length > 4096 || /[\r\n]/.test(env.CRYPTO_GAN_API_KEY)) fail(503, "gan_configuration_invalid");
  return { origin: base.origin, key: env.CRYPTO_GAN_API_KEY };
}

export async function handleGanRequest(request, url, env) {
  const service = ganService(env);
  const method = request.method.toUpperCase();
  let path;
  let payload;
  if (method === "POST" && url.pathname === "/crypto/api/siem/generate") {
    const text = await request.text();
    if (text.length > 16_384) fail(413, "gan_request_too_large");
    try { payload = text ? JSON.parse(text) : {}; } catch { fail(400, "gan_invalid_json"); }
    const sampleCount = Number(payload.sample_count ?? 500);
    const seed = Number(payload.seed ?? 20261023);
    const condition = payload.condition ?? "mixed";
    const allowed = new Set(["mixed", "benign", "proof-jti-replay", "token-binding-mismatch", "invalid-signature-or-algorithm", "unapproved-role-change", "object-enumeration", "untrusted-workload-certificate", "kms-policy-denied", "unexpected-cloud-role", "telemetry-integrity-gap", "signature-failure-burst"]);
    if (!Number.isInteger(sampleCount) || sampleCount < 100 || sampleCount > 5000) fail(400, "gan_invalid_sample_count");
    if (!Number.isInteger(seed) || seed < 0 || seed > 4_294_967_295) fail(400, "gan_invalid_seed");
    if (typeof condition !== "string" || !allowed.has(condition)) fail(400, "gan_invalid_condition");
    payload = { sample_count: sampleCount, seed, condition };
    path = "/generate";
  } else {
    const match = url.pathname.match(/^\/crypto\/api\/siem\/generate\/([A-Za-z0-9-]{1,80})$/);
    if (!match) fail(404, "gan_route_not_found");
    path = `/jobs/${match[1]}`;
  }

  let response;
  try {
    response = await fetch(`${service.origin}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${service.key}`,
        ...(payload ? { "Content-Type": "application/json" } : {}),
      },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
      redirect: "manual",
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    fail(503, "gan_unavailable");
  }
  if (response.status >= 300 && response.status < 400) fail(502, "gan_upstream_redirect");
  const raw = await response.text();
  if (raw.length > 256_000) fail(502, "gan_response_too_large");
  let data;
  try { data = raw ? JSON.parse(raw) : {}; } catch { fail(502, "gan_invalid_response"); }
  if (!response.ok) fail(response.status >= 500 ? 502 : response.status, "gan_upstream_error");
  return data;
}

function pick(source, fields) {
  const result = {};
  for (const field of fields) if (source?.[field] !== undefined) result[field] = source[field];
  return result;
}

function hitsOf(result) {
  return Array.isArray(result?.hits?.hits) ? result.hits.hits : [];
}

export async function handleSiemRequest(url, env) {
  const path = url.pathname;
  const allowedParams = path === "/crypto/api/siem/summary"
    ? new Set(["from", "to"])
    : path === "/crypto/api/siem/events"
      ? new Set(["from", "to", "limit", "after", "source", "decision", "request_id"])
      : path === "/crypto/api/siem/detections"
        ? new Set(["from", "to", "limit", "after", "status", "severity", "rule_id"])
        : path === "/crypto/api/siem/benchmarks"
          ? new Set(["from", "to", "limit", "after", "profile"])
          : new Set(["from", "to", "limit", "after"]);
  assertKnownParams(url, allowedParams);
  const { from, to } = windowFrom(url);
  if (path === "/crypto/api/siem/summary") {
    const result = await search(env, EVENTS_INDEX, {
      size: 0,
      track_total_hits: true,
      query: { bool: { filter: [{ range: { event_time: { gte: from, lte: to } } }] } },
      aggs: {
        by_source: { terms: { field: "source.keyword", size: 32 } },
        by_decision: { terms: { field: "decision.keyword", size: 8 } },
        latency: { percentiles: { field: "latency_ms", percents: [50, 95, 99] } },
      },
    });
    const buckets = result.aggregations?.by_decision?.buckets ?? [];
    const byDecision = Object.fromEntries(buckets.map(row => [row.key, row.doc_count]));
    const latency = result.aggregations?.latency?.values ?? {};
    return {
      generated_at: new Date().toISOString(), from, to,
      total: result.hits?.total?.value ?? 0,
      allow: byDecision.allow ?? 0,
      deny: byDecision.deny ?? 0,
      p50_ms: latency["50.0"] ?? null,
      p95_ms: latency["95.0"] ?? null,
      p99_ms: latency["99.0"] ?? null,
      by_source: (result.aggregations?.by_source?.buckets ?? []).map(row => ({ source: row.key, total: row.doc_count })),
      source_status: "ok",
    };
  }

  if (path === "/crypto/api/siem/events") {
    const limit = limitFrom(url);
    const searchAfter = cursorFrom(url.searchParams.get("after"));
    const result = await search(env, EVENTS_INDEX, {
      size: limit,
      track_total_hits: true,
      _source: eventFields,
      query: { bool: { filter: filters(url, from, to) } },
      sort: [{ event_time: "desc" }, { "event_id.keyword": "desc" }],
      ...(searchAfter ? { search_after: searchAfter } : {}),
    });
    const hits = hitsOf(result);
    const items = hits.map(hit => pick(hit._source, eventFields));
    return {
      generated_at: new Date().toISOString(), from, to,
      total: result.hits?.total?.value ?? 0,
      items,
      next_cursor: hits.length === limit ? cursorFor(hits.at(-1)?.sort) : null,
      source_status: "ok",
    };
  }

  if (path === "/crypto/api/siem/detections") {
    const limit = limitFrom(url);
    const searchAfter = cursorFrom(url.searchParams.get("after"));
    const resultFilters = [{ range: { created_at: { gte: from, lte: to } } }];
    const status = url.searchParams.get("status");
    const severity = url.searchParams.get("severity");
    const ruleId = url.searchParams.get("rule_id");
    if (status) {
      if (!["open", "acknowledged", "closed"].includes(status)) fail(400, "siem_invalid_status");
      resultFilters.push({ term: { "status.keyword": status } });
    }
    if (severity) {
      if (!["low", "medium", "high", "critical"].includes(severity)) fail(400, "siem_invalid_severity");
      resultFilters.push({ term: { "severity.keyword": severity } });
    }
    if (ruleId) {
      if (!/^LAB-H(?:0[1-9]|10)$/.test(ruleId)) fail(400, "siem_invalid_rule_id");
      resultFilters.push({ term: { "rule_id.keyword": ruleId } });
    }
    const result = await search(env, HUNTS_INDEX, {
      size: limit,
      track_total_hits: true,
      _source: huntFields,
      query: { bool: { filter: resultFilters } },
      sort: [{ created_at: "desc" }, { "detection_id.keyword": "desc" }],
      ...(searchAfter ? { search_after: searchAfter } : {}),
    });
    const hits = hitsOf(result);
    return {
      generated_at: new Date().toISOString(), from, to,
      total: result.hits?.total?.value ?? 0,
      items: hits.map(hit => pick(hit._source, huntFields)),
      next_cursor: hits.length === limit ? cursorFor(hits.at(-1)?.sort) : null,
      source_status: "ok",
    };
  }

  if (path === "/crypto/api/siem/benchmarks") {
    const limit = limitFrom(url);
    const searchAfter = cursorFrom(url.searchParams.get("after"));
    const profile = url.searchParams.get("profile");
    if (profile && !/^[A-Za-z0-9._:-]{1,64}$/.test(profile)) fail(400, "siem_invalid_profile");
    const resultFilters = [{ range: { created_at: { gte: from, lte: to } } }];
    if (profile) resultFilters.push({ term: { "profile.keyword": profile } });
    const result = await search(env, BENCHMARKS_INDEX, {
      size: limit,
      track_total_hits: true,
      _source: benchmarkFields,
      query: { bool: { filter: resultFilters } },
      sort: [{ created_at: "desc" }, { "benchmark_id.keyword": "desc" }],
      ...(searchAfter ? { search_after: searchAfter } : {}),
    });
    const hits = hitsOf(result);
    return {
      generated_at: new Date().toISOString(), from, to,
      total: result.hits?.total?.value ?? 0,
      items: hits.map(hit => pick(hit._source, benchmarkFields)),
      next_cursor: hits.length === limit ? cursorFor(hits.at(-1)?.sort) : null,
      source_status: "ok",
    };
  }

  if (path === "/crypto/api/siem/datasets") {
    const limit = limitFrom(url);
    const searchAfter = cursorFrom(url.searchParams.get("after"));
    const result = await search(env, DATASETS_INDEX, {
      size: limit,
      track_total_hits: true,
      _source: ["dataset_id", "run_id", "status", "created_at", "finished_at", "profile", "generator", "generator_version", "condition", "seed", "sample_count", "benign_count", "attack_count", "class_counts", "training_rows", "train_rows", "holdout_rows", "epochs", "batch_size", "pac", "loss_curve", "training_data", "synthetic_only", "labels_excluded_from_hunt_queries", "indexed_events", "hunts", "hunt_count", "quality", "utility", "constraints", "host"],
      query: { bool: { filter: [{ range: { created_at: { gte: from, lte: to } } }] } },
      sort: [{ created_at: "desc" }, { "run_id.keyword": "desc" }],
      ...(searchAfter ? { search_after: searchAfter } : {}),
    });
    const hits = hitsOf(result);
    return {
      generated_at: new Date().toISOString(), from, to,
      total: result.hits?.total?.value ?? 0,
      items: hits.map(hit => pick(hit._source, ["dataset_id", "run_id", "status", "created_at", "finished_at", "profile", "generator", "generator_version", "condition", "seed", "sample_count", "benign_count", "attack_count", "class_counts", "training_rows", "train_rows", "holdout_rows", "epochs", "batch_size", "pac", "loss_curve", "training_data", "synthetic_only", "labels_excluded_from_hunt_queries", "indexed_events", "hunts", "hunt_count", "quality", "utility", "constraints", "host"])),
      next_cursor: hits.length === limit ? cursorFor(hits.at(-1)?.sort) : null,
      source_status: "ok",
    };
  }

  fail(404, "siem_route_not_found");
}
