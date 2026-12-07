import { DurableObject } from "cloudflare:workers";
import { json, sha256Hex } from "./http.js";
import { POLICY_ID, POLICY_VERSION } from "./policy.js";

// Edge telemetry of the gateway. An event holds identifiers, hashes and decisions only: never a
// token, a proof, a request body or a raw address (SR-10).
//
// P2 (migration 0136): every row is linked into a per-DO SHA-256 hash chain (seq, prev_hash,
// row_hash) and persisted until explicitly acknowledged by the minute cron job (/flush -> /ack).
// Normal pruning deletes only acknowledged rows; if an outage causes unacknowledged rows to reach
// the safety cap, the oldest unacked rows are trimmed and a chained `telemetry_overflow` summary
// row is written so a flood can never erase evidence silently.

// name → SQLite type. A new field is one line here; the table gains the column on the next start.
const COLUMNS = {
  seq: "INTEGER",
  prev_hash: "TEXT",
  row_hash: "TEXT",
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
const MAX_FLUSH_LIMIT = 500;
const DEFAULT_MAX_UNACKED = 5000;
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

export async function computeRowHash(prevHash, seq, event) {
  const canonical = [
    prevHash ?? "",
    seq,
    event.event_time ?? "",
    event.event_type ?? "",
    event.decision ?? "",
    event.route ?? "",
    event.status ?? "",
    event.reason ?? "",
    event.request_id ?? "",
    event.actor_hash ?? "",
    event.ip_hash ?? "",
  ].join("|");
  return sha256Hex(canonical);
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
    this.env = env;
    this.writeQueue = Promise.resolve();
    const sql = ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, ${NAMES.map(name => `${name} ${COLUMNS[name]}`).join(", ")})`);
    const present = new Set(sql.exec("PRAGMA table_info(events)").toArray().map(row => row.name));
    for (const name of NAMES) if (!present.has(name)) sql.exec(`ALTER TABLE events ADD COLUMN ${name} ${COLUMNS[name].replace(" NOT NULL", "")}`);
    sql.exec("CREATE INDEX IF NOT EXISTS events_time_idx ON events(event_time)");
    sql.exec("CREATE INDEX IF NOT EXISTS events_seq_idx ON events(seq)");
    sql.exec(`CREATE TABLE IF NOT EXISTS stream_meta (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      last_seq INTEGER NOT NULL DEFAULT 0,
      last_hash TEXT NOT NULL DEFAULT '',
      acked_seq INTEGER NOT NULL DEFAULT 0,
      dropped_unacked INTEGER NOT NULL DEFAULT 0
    )`);
    // Backfill legacy pre-P2 rows so existing DO instances upgrade cleanly without gaps.
    sql.exec("UPDATE events SET seq = id WHERE seq IS NULL");
    const existingMeta = sql.exec("SELECT last_seq, last_hash, acked_seq, dropped_unacked FROM stream_meta WHERE id = 1").toArray()[0];
    if (!existingMeta) {
      const maxRow = sql.exec("SELECT COALESCE(MAX(seq), 0) AS max_seq FROM events").toArray()[0];
      const maxSeq = Number(maxRow?.max_seq ?? 0);
      sql.exec("INSERT INTO stream_meta (id, last_seq, last_hash, acked_seq, dropped_unacked) VALUES (1, ?, '', ?, 0)", maxSeq, maxSeq);
    }
    this.written = 0;
  }

  meta() {
    return this.ctx.storage.sql.exec("SELECT last_seq, last_hash, acked_seq, dropped_unacked FROM stream_meta WHERE id = 1").toArray()[0];
  }

  maxUnacked() {
    const raw = Number(this.env?.CRYPTO_TELEMETRY_MAX_UNACKED);
    return Number.isInteger(raw) && raw >= 5 ? raw : DEFAULT_MAX_UNACKED;
  }

  pruneAcked() {
    const sql = this.ctx.storage.sql;
    const { acked_seq: ackedSeq } = this.meta();
    if (ackedSeq <= 0) return;
    // Never delete unacknowledged rows during routine pruning.
    sql.exec("DELETE FROM events WHERE seq <= ? AND event_time < ?", ackedSeq, Date.now() - KEEP_MS);
    sql.exec(
      "DELETE FROM events WHERE seq <= ? AND id NOT IN (SELECT id FROM events ORDER BY id DESC LIMIT ?)",
      ackedSeq, KEEP_ROWS,
    );
  }

  async insertChained(rawEvent) {
    const sql = this.ctx.storage.sql;
    const state = this.meta();
    const seq = Number(state.last_seq) + 1;
    const prevHash = String(state.last_hash ?? "");
    const event = {
      ...rawEvent,
      event_time: Number(rawEvent.event_time ?? Date.now()),
      seq,
      prev_hash: prevHash,
    };
    const rowHash = await computeRowHash(prevHash, seq, event);
    event.row_hash = rowHash;
    sql.exec(
      `INSERT INTO events (${NAMES.join(", ")}) VALUES (${NAMES.map(() => "?").join(", ")})`,
      ...NAMES.map(name => event[name] ?? null),
    );
    sql.exec("UPDATE stream_meta SET last_seq = ?, last_hash = ? WHERE id = 1", seq, rowHash);
    return { seq, prev_hash: prevHash, row_hash: rowHash };
  }

  async enforceUnackedCap() {
    const sql = this.ctx.storage.sql;
    const cap = this.maxUnacked();
    const { acked_seq: ackedSeq } = this.meta();
    const unackedCount = Number(sql.exec("SELECT COUNT(*) AS n FROM events WHERE seq > ?", ackedSeq).toArray()[0]?.n ?? 0);
    if (unackedCount <= cap) return;
    // Drop the oldest overflow chunk (at least 1, leaving room for the overflow summary row).
    const toDrop = Math.max(1, unackedCount - cap + 1);
    const oldest = sql.exec("SELECT seq FROM events WHERE seq > ? ORDER BY seq ASC LIMIT ?", ackedSeq, toDrop).toArray();
    if (!oldest.length) return;
    const firstSeq = Number(oldest[0].seq);
    const lastSeq = Number(oldest.at(-1).seq);
    sql.exec("DELETE FROM events WHERE seq >= ? AND seq <= ?", firstSeq, lastSeq);
    sql.exec("UPDATE stream_meta SET dropped_unacked = dropped_unacked + ? WHERE id = 1", oldest.length);
    await this.insertChained({
      event_time: Date.now(),
      source: "edge",
      event_type: "telemetry_overflow",
      plane: "system",
      route: `dropped:${oldest.length}:seq:${firstSeq}-${lastSeq}`,
      status: oldest.length,
      decision: "info",
      reason: "unacked_cap_exceeded",
      policy_id: POLICY_ID,
      policy_version: POLICY_VERSION,
    });
  }

  enqueueWrite(task) {
    const next = this.writeQueue.then(task, task);
    this.writeQueue = next.catch(() => undefined);
    return next;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method !== "POST") return json({ error: "Not found" }, 404);
    const body = await request.json().catch(() => ({}));
    const sql = this.ctx.storage.sql;

    if (url.pathname === "/event") {
      await this.enqueueWrite(async () => {
        await this.insertChained(body);
        this.written += 1;
        await this.enforceUnackedCap();
        if (this.written % PRUNE_EVERY === 1) {
          this.pruneAcked();
        }
      });
      return new Response(null, { status: 204 });
    }

    if (url.pathname === "/flush") {
      // Wait for any in-flight chained write so flush sees a consistent prefix.
      await this.writeQueue;
      const limit = Math.min(Math.max(Number(body.limit) || MAX_FLUSH_LIMIT, 1), MAX_FLUSH_LIMIT);
      const state = this.meta();
      const ackedSeq = Number(state.acked_seq);
      const items = sql.exec(
        "SELECT * FROM events WHERE seq > ? ORDER BY seq ASC LIMIT ?",
        ackedSeq, limit,
      ).toArray();
      const remaining = Number(sql.exec("SELECT COUNT(*) AS n FROM events WHERE seq > ?", ackedSeq).toArray()[0]?.n ?? 0);
      return json({
        items,
        from_seq: items.length ? Number(items[0].seq) : null,
        to_seq: items.length ? Number(items.at(-1).seq) : null,
        last_seq: Number(state.last_seq),
        acked_seq: ackedSeq,
        dropped_unacked: Number(state.dropped_unacked),
        remaining: Math.max(0, remaining - items.length),
      });
    }

    if (url.pathname === "/ack") {
      return this.enqueueWrite(async () => {
        const state = this.meta();
        const upto = Number(body.upto_seq);
        if (!Number.isInteger(upto) || upto < 0) return json({ error: "upto_seq_invalid" }, 400);
        const clamped = Math.min(upto, Number(state.last_seq));
        const nextAcked = Math.max(Number(state.acked_seq), clamped);
        if (nextAcked > Number(state.acked_seq)) {
          sql.exec("UPDATE stream_meta SET acked_seq = ? WHERE id = 1", nextAcked);
        }
        this.pruneAcked();
        return json({ ok: true, acked_seq: nextAcked, last_seq: Number(state.last_seq) });
      });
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
        `SELECT id, seq, prev_hash, row_hash, event_time, event_type, plane, route, method, status, decision, reason, stage, latency_ms, actor_hash, ip_hash, request_id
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
