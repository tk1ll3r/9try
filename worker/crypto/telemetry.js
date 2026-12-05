import { DurableObject } from "cloudflare:workers";
import { json } from "./http.js";
import { POLICY_ID, POLICY_VERSION } from "./policy.js";

// Edge telemetry of the gateway. An event holds identifiers, hashes and decisions only: never a
// token, a proof, a request body or a raw address (SR-10).

// name → SQLite type. A new field is one line here; the table gains the column on the next start.
const COLUMNS = {
  event_time: "INTEGER NOT NULL",
  source: "TEXT",
  event_type: "TEXT",
  plane: "TEXT",
  route: "TEXT",
  method: "TEXT",
  status: "INTEGER",
  decision: "TEXT",
  reason: "TEXT",
  stage: "TEXT",
  latency_ms: "REAL",
  actor_hash: "TEXT",
  ip_hash: "TEXT",
  session_id: "TEXT",
  request_id: "TEXT",
  dpop_status: "TEXT",
  token_type: "TEXT",
  token_alg: "TEXT",
  token_kid: "TEXT",
  policy_id: "TEXT",
  policy_version: "TEXT",
  backend_object_authz: "TEXT",
  tls_version: "TEXT",
  tls_cipher: "TEXT",
  country: "TEXT",
  asn: "INTEGER",
  body_hash: "TEXT",
};
const NAMES = Object.keys(COLUMNS);
const KEEP_ROWS = 5000;
const KEEP_MS = 7 * 86400_000;
const PRUNE_EVERY = 100;

function stubOf(env) {
  if (!env.CRYPTO_TELEMETRY || env.CRYPTO_TELEMETRY_ENABLED === "false") return null;
  return env.CRYPTO_TELEMETRY.get(env.CRYPTO_TELEMETRY.idFromName("all"));
}

/** Records one event after the response, so logging never delays or fails a request. */
export function emit(env, ctx, event) {
  const stub = stubOf(env);
  if (!stub) return;
  ctx.waitUntil(stub.fetch("https://crypto-telemetry/event", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      event_time: Date.now(),
      source: "edge",
      event_type: "crypto_api_request",
      decision: "info",
      policy_id: POLICY_ID,
      policy_version: POLICY_VERSION,
      ...event,
    }),
  }).catch(() => undefined));
}

export async function query(env, path, body) {
  const stub = stubOf(env);
  if (!stub) return null;
  const response = await stub.fetch(`https://crypto-telemetry${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return response.json();
}

function percentile(sorted, p) {
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))] : null;
}

function tally(rows, pick) {
  const counts = new Map();
  for (const row of rows) {
    const value = pick(row);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]);
}

function hourlyBuckets(rows) {
  const HOUR_MS = 3_600_000;
  const buckets = new Map();
  for (const row of rows) {
    const time = Number(row.event_time);
    if (!Number.isFinite(time)) continue;
    const hour = Math.floor(time / HOUR_MS) * HOUR_MS;
    let bucket = buckets.get(hour);
    if (!bucket) {
      bucket = { hour, total: 0, allow: 0, deny: 0, unauthorized: 0, limited: 0, errors: 0 };
      buckets.set(hour, bucket);
    }
    bucket.total += 1;
    if (row.decision === "allow") bucket.allow += 1;
    else if (row.decision === "deny") bucket.deny += 1;
    if (row.status === 401) bucket.unauthorized += 1;
    if (row.status === 429) bucket.limited += 1;
    if (typeof row.status === "number" && row.status >= 500) bucket.errors += 1;
  }
  return [...buckets.values()].sort((a, b) => a.hour - b.hour);
}

export class CryptoTelemetry extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, ${NAMES.map(name => `${name} ${COLUMNS[name]}`).join(", ")})`);
    const present = new Set(sql.exec("PRAGMA table_info(events)").toArray().map(row => row.name));
    for (const name of NAMES) if (!present.has(name)) sql.exec(`ALTER TABLE events ADD COLUMN ${name} ${COLUMNS[name].replace(" NOT NULL", "")}`);
    sql.exec("CREATE INDEX IF NOT EXISTS events_time_idx ON events(event_time)");
    this.written = 0;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method !== "POST") return json({ error: "Not found" }, 404);
    const body = await request.json().catch(() => ({}));
    const sql = this.ctx.storage.sql;

    if (url.pathname === "/event") {
      const event = { ...body, event_time: Number(body.event_time ?? Date.now()) };
      sql.exec(
        `INSERT INTO events (${NAMES.join(", ")}) VALUES (${NAMES.map(() => "?").join(", ")})`,
        ...NAMES.map(name => event[name] ?? null),
      );
      this.written += 1;
      if (this.written % PRUNE_EVERY === 1) {
        sql.exec("DELETE FROM events WHERE event_time < ?", Date.now() - KEEP_MS);
        sql.exec("DELETE FROM events WHERE id NOT IN (SELECT id FROM events ORDER BY id DESC LIMIT ?)", KEEP_ROWS);
      }
      return new Response(null, { status: 204 });
    }

    if (url.pathname === "/stats") {
      const { from, to } = body;
      const rows = sql.exec("SELECT * FROM events WHERE event_time >= ? AND event_time <= ? ORDER BY id DESC", Number(from), Number(to)).toArray();
      const latencies = rows.map(row => row.latency_ms).filter(value => typeof value === "number").sort((a, b) => a - b);
      return json({
        generated_at: new Date().toISOString(),
        from,
        to,
        summary: {
          total: rows.length,
          allow: rows.filter(row => row.decision === "allow").length,
          deny: rows.filter(row => row.decision === "deny").length,
          info: rows.filter(row => row.decision === "info").length,
          p50_ms: percentile(latencies, 0.5),
          p95_ms: percentile(latencies, 0.95),
          p99_ms: percentile(latencies, 0.99),
        },
        by_route: tally(rows, row => row.route ?? "(none)").slice(0, 10).map(([route, total]) => ({ route, total })),
        by_status: tally(rows, row => row.status ?? 0).map(([status, total]) => ({ status, total })),
        by_reason: tally(rows.filter(row => row.decision === "deny"), row => row.reason ?? "(none)").slice(0, 12).map(([reason, total]) => ({ reason, total })),
        by_day: tally(rows, row => new Date(row.event_time).toISOString().slice(0, 10)).map(([day, total]) => ({ day, total })).sort((a, b) => a.day.localeCompare(b.day)),
        by_hour: hourlyBuckets(rows),
        recent: rows.slice(0, 50),
      });
    }

    // The events a detection sweep reads: newest first up to the limit, returned oldest first,
    // with the earliest time the log still covers (older rows are pruned).
    if (url.pathname === "/window") {
      const limit = Math.min(Math.max(Number(body.limit) || 5000, 1), KEEP_ROWS);
      const rows = sql.exec(
        `SELECT id, event_time, event_type, plane, route, method, status, decision, reason, stage, latency_ms, actor_hash, ip_hash, request_id
         FROM events WHERE event_time >= ? AND event_time <= ? ORDER BY id DESC LIMIT ?`,
        Number(body.from), Number(body.to), limit,
      ).toArray().reverse();
      const oldest = sql.exec("SELECT MIN(event_time) AS oldest FROM events").toArray()[0]?.oldest ?? null;
      const truncated = rows.length === limit;
      return json({ items: rows, truncated, covered_from: truncated ? rows[0].event_time : Math.max(Number(body.from), oldest ?? Number(body.from)) });
    }

    if (url.pathname === "/recent") {
      const limit = Math.min(Math.max(Number(body.limit) || 100, 1), 500);
      const filters = [];
      const values = [];
      for (const name of ["request_id", "actor_hash", "plane", "decision"]) {
        if (typeof body[name] === "string" && body[name]) {
          filters.push(`${name} = ?`);
          values.push(body[name]);
        }
      }
      const where = filters.length ? `WHERE ${filters.join(" AND ")}` : "";
      return json({ items: sql.exec(`SELECT * FROM events ${where} ORDER BY id DESC LIMIT ?`, ...values, limit).toArray() });
    }

    return json({ error: "Not found" }, 404);
  }
}
