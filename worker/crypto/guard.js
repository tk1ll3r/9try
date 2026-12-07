import { DurableObject } from "cloudflare:workers";
import { SignJWT, exportJWK, generateKeyPair, importJWK } from "jose";
import { HttpError, json } from "./http.js";

// The abuse guard of the gateway. Everything here is cheaper than one signature check, and the
// gateway asks it first, so a flood is refused before it reaches any cryptography (threat T10).
//
// Counters are spread over a fixed number of Durable Object instances by a hash of the key:
// one caller always lands on the same instance, and no single instance carries every request.

const SHARDS = 8;
const KEYS_INSTANCE = "keys";
const BLOCK_MEMORY_SECONDS = 3600;

/** Limits of the guard. A deployment may override any of them with CRYPTO_LIMITS (JSON). */
export const DEFAULT_LIMITS = {
  // Requests one address may send to one plane before any token is looked at.
  ip: { limit: 300, windowSeconds: 60 },
  sandboxIp: { limit: 400, windowSeconds: 10 },
  // Requests one signed-in principal may send after its token and proof were accepted.
  token: { limit: 10, windowSeconds: 60 },
  api: { limit: 120, windowSeconds: 60 },
  sandbox: { limit: 100, windowSeconds: 10 },
  // Signed log ingestion: 30 batches per minute per source keyid (Spec §B).
  ingest: { limit: 30, windowSeconds: 60 },
  // Failed token or proof checks from one address before it is blocked for a while.
  // The console's own test suite and experiments make a few dozen on purpose within a minute.
  strike: { limit: 60, windowSeconds: 60, baseSeconds: 60, maxSeconds: 900 },
};

export function limitsOf(env) {
  if (!env.CRYPTO_LIMITS) return DEFAULT_LIMITS;
  try {
    const custom = JSON.parse(env.CRYPTO_LIMITS);
    return Object.fromEntries(Object.entries(DEFAULT_LIMITS).map(([name, value]) => [name, { ...value, ...(custom[name] ?? {}) }]));
  } catch {
    return DEFAULT_LIMITS;
  }
}

function shardOf(key) {
  let hash = 2166136261;
  for (let index = 0; index < key.length; index += 1) hash = Math.imul(hash ^ key.charCodeAt(index), 16777619);
  return `s${(hash >>> 0) % SHARDS}`;
}

async function call(env, instance, path, body) {
  const guard = env.CRYPTO_GUARD;
  if (!guard) throw new HttpError(503, "guard_unavailable");
  try {
    const response = await guard.get(guard.idFromName(instance)).fetch(`https://crypto-guard${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return await response.json();
  } catch {
    // The guard is part of authentication: when it cannot answer, the gateway refuses (SR-11).
    throw new HttpError(503, "guard_unavailable");
  }
}

function rateHeaders(result) {
  return {
    "RateLimit-Limit": String(result.limit),
    "RateLimit-Remaining": String(Math.max(0, result.limit - result.count)),
    "RateLimit-Reset": String(Math.max(0, result.reset - Math.floor(Date.now() / 1000))),
  };
}

function refuse(code, message, result) {
  const now = Math.floor(Date.now() / 1000);
  const until = result.until ?? result.reset;
  const error = new HttpError(429, code, message, { retry_after: until, first: Boolean(result.first), key_class: result.key_class });
  error.headers = { "Retry-After": String(Math.max(1, until - now)), ...(result.limit ? rateHeaders(result) : {}) };
  return error;
}

/** Step 1 of the pipeline: is this caller blocked, and is it still within its request budget? */
export async function admit(env, key, { limit, windowSeconds }) {
  const result = await call(env, shardOf(key), "/admit", { key, limit, windowSeconds });
  if (result.blocked) throw refuse("blocked", "This address is blocked for a while after repeated abuse.", result);
  if (!result.ok) throw refuse("rate_limited", "Too many requests. Try again shortly.", result);
  return { ...result, headers: rateHeaders(result) };
}

/** A budget for a principal whose token and proof were already accepted. */
export async function quota(env, key, { limit, windowSeconds }) {
  const result = await call(env, shardOf(key), "/rate", { key, limit, windowSeconds });
  if (!result.ok) throw refuse("rate_limited", "Too many requests. Try again shortly.", result);
  return { ...result, headers: rateHeaders(result) };
}

/** A failed token or proof check. Enough of them from one caller create a temporary block. */
export function strike(env, key, settings) {
  return call(env, shardOf(key), "/strike", { key, ...settings });
}

export async function seenProof(env, jti, exp) {
  const result = await call(env, shardOf(`jti:${jti}`), "/check", { jti, exp });
  return !result.ok;
}

export async function listBlocks(env) {
  const shards = await Promise.all(Array.from({ length: SHARDS }, (_, index) => call(env, `s${index}`, "/blocks", {})));
  return shards.flatMap(shard => shard.items ?? []).sort((a, b) => b.created - a.created);
}

export function block(env, key, seconds, reason, by) {
  return call(env, shardOf(key), "/block", { key, seconds, reason, by });
}

export function unblock(env, key) {
  return call(env, shardOf(key), "/unblock", { key });
}

export function storedKeys(env, withPrivate = false) {
  return call(env, KEYS_INSTANCE, "/keys/list", { withPrivate });
}

export function rotateKey(env, input) {
  return call(env, KEYS_INSTANCE, "/keys/rotate", input);
}

/** Ends a key's overlap now: its tokens are refused from the next request on. */
export function retireKey(env, kid) {
  return call(env, KEYS_INSTANCE, "/keys/retire", { kid });
}

// The audit key signs sealed batches of the security log. It is not a token key, it never leaves
// this object, and its public half is kept for good, so an old batch can always be checked again.
export const AUDIT_TYP = "crypto-audit-batch+jwt";

export function auditSign(env, claims) {
  return call(env, KEYS_INSTANCE, "/audit/sign", { claims });
}

export function auditKeys(env) {
  return call(env, KEYS_INSTANCE, "/audit/keys", {});
}

export function rotateAuditKey(env, alg) {
  return call(env, KEYS_INSTANCE, "/audit/rotate", { alg });
}

export class CryptoGuard extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    sql.exec("CREATE TABLE IF NOT EXISTS dpop_seen (jti TEXT PRIMARY KEY, exp INTEGER NOT NULL)");
    sql.exec(`CREATE TABLE IF NOT EXISTS rate_window (
      key TEXT NOT NULL, window_start INTEGER NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (key, window_start))`);
    sql.exec(`CREATE TABLE IF NOT EXISTS blocks (
      key TEXT PRIMARY KEY, reason TEXT NOT NULL, until INTEGER NOT NULL, level INTEGER NOT NULL DEFAULT 1,
      created INTEGER NOT NULL, by TEXT, refused INTEGER NOT NULL DEFAULT 0)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS gateway_keys (
      kid TEXT PRIMARY KEY, alg TEXT NOT NULL, status TEXT NOT NULL, origin TEXT NOT NULL,
      private_jwk TEXT, public_jwk TEXT NOT NULL, created INTEGER NOT NULL, verify_until INTEGER)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS audit_keys (
      kid TEXT PRIMARY KEY, alg TEXT NOT NULL, status TEXT NOT NULL, private_jwk TEXT, public_jwk TEXT NOT NULL, created INTEGER NOT NULL)`);
  }

  async newAuditKey(alg, now) {
    const sql = this.ctx.storage.sql;
    sql.exec("UPDATE audit_keys SET status = 'retired', private_jwk = NULL WHERE status = 'active'");
    const pair = await generateKeyPair(alg, { extractable: true });
    const kid = `audit-${alg.toLowerCase()}-${new Date(now * 1000).toISOString().slice(0, 19).replace(/[-:T]/g, "")}`;
    sql.exec(
      "INSERT INTO audit_keys (kid, alg, status, private_jwk, public_jwk, created) VALUES (?, ?, 'active', ?, ?, ?)",
      kid, alg, JSON.stringify(await exportJWK(pair.privateKey)), JSON.stringify(await exportJWK(pair.publicKey)), now,
    );
    return sql.exec("SELECT * FROM audit_keys WHERE kid = ?", kid).toArray()[0];
  }

  count(key, windowSeconds, now) {
    const windowStart = Math.floor(now / windowSeconds) * windowSeconds;
    const sql = this.ctx.storage.sql;
    const row = sql.exec(
      `INSERT INTO rate_window (key, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT(key, window_start) DO UPDATE SET count = count + 1
       RETURNING count`,
      key,
      windowStart,
    ).toArray()[0];
    // Old windows are swept on the first request of a window, not on every request of a flood.
    if (row.count === 1) sql.exec("DELETE FROM rate_window WHERE window_start < ?", now - 3600);
    return { count: row.count, reset: windowStart + windowSeconds };
  }

  activeBlock(key, now) {
    return this.ctx.storage.sql.exec("SELECT * FROM blocks WHERE key = ? AND until > ?", key, now).toArray()[0] ?? null;
  }

  keys(now) {
    const sql = this.ctx.storage.sql;
    // A key that only verified during the overlap is retired once every token it signed has expired.
    sql.exec("UPDATE gateway_keys SET status = 'retired', private_jwk = NULL WHERE status = 'verify' AND verify_until < ?", now);
    return sql.exec("SELECT * FROM gateway_keys ORDER BY created DESC").toArray();
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method !== "POST") return json({ error: "Not found" }, 404);
    const body = await request.json().catch(() => ({}));
    const now = Math.floor(Date.now() / 1000);
    const sql = this.ctx.storage.sql;

    if (url.pathname === "/check") {
      const { jti, exp } = body;
      if (typeof jti !== "string" || typeof exp !== "number") return json({ ok: false }, 400);
      sql.exec("DELETE FROM dpop_seen WHERE exp < ?", now - 10);
      const row = sql.exec("INSERT OR IGNORE INTO dpop_seen (jti, exp) VALUES (?, ?) RETURNING jti", jti, exp).toArray()[0];
      return json({ ok: Boolean(row) });
    }

    if (url.pathname === "/rate" || url.pathname === "/admit") {
      const { key, limit, windowSeconds } = body;
      if (typeof key !== "string" || typeof limit !== "number" || typeof windowSeconds !== "number") return json({ ok: false }, 400);
      if (url.pathname === "/admit") {
        const blocked = this.activeBlock(key, now);
        if (blocked) {
          sql.exec("UPDATE blocks SET refused = refused + 1 WHERE key = ?", key);
          return json({ ok: false, blocked: true, until: blocked.until, reason: blocked.reason, first: blocked.refused === 0 });
        }
      }
      const { count, reset } = this.count(key, windowSeconds, now);
      return json({ ok: count <= limit, count, limit, reset, first: count === limit + 1 });
    }

    if (url.pathname === "/strike") {
      const { key, limit, windowSeconds, baseSeconds, maxSeconds } = body;
      if (typeof key !== "string") return json({ ok: false }, 400);
      const { count } = this.count(`strike:${key}`, windowSeconds, now);
      if (count <= limit || this.activeBlock(key, now)) return json({ blocked: false, count });
      // Each block within the memory window lasts twice as long as the one before it.
      sql.exec("DELETE FROM blocks WHERE until < ?", now - BLOCK_MEMORY_SECONDS);
      const previous = sql.exec("SELECT level FROM blocks WHERE key = ?", key).toArray()[0];
      const level = (previous?.level ?? 0) + 1;
      const until = now + Math.min(maxSeconds, baseSeconds * 2 ** (level - 1));
      sql.exec(
        `INSERT INTO blocks (key, reason, until, level, created, by, refused) VALUES (?, 'auto_failed_checks', ?, ?, ?, 'gateway', 0)
         ON CONFLICT(key) DO UPDATE SET reason = excluded.reason, until = excluded.until, level = excluded.level, created = excluded.created, by = excluded.by, refused = 0`,
        key, until, level, now,
      );
      return json({ blocked: true, created: true, until, level, count });
    }

    if (url.pathname === "/block") {
      const { key, seconds, reason, by } = body;
      if (typeof key !== "string" || typeof seconds !== "number") return json({ ok: false }, 400);
      sql.exec(
        `INSERT INTO blocks (key, reason, until, level, created, by, refused) VALUES (?, ?, ?, 1, ?, ?, 0)
         ON CONFLICT(key) DO UPDATE SET reason = excluded.reason, until = excluded.until, created = excluded.created, by = excluded.by, refused = 0`,
        key, String(reason ?? "manual").slice(0, 80), now + seconds, now, by ?? null,
      );
      return json({ ok: true, key, until: now + seconds });
    }

    if (url.pathname === "/unblock") {
      const removed = sql.exec("DELETE FROM blocks WHERE key = ? RETURNING key", String(body.key ?? "")).toArray().length;
      return json({ ok: removed > 0 });
    }

    if (url.pathname === "/blocks") {
      return json({ items: sql.exec("SELECT key, reason, until, level, created, by, refused FROM blocks WHERE until > ? ORDER BY created DESC", now).toArray() });
    }

    if (url.pathname === "/keys/list") {
      return json({
        items: this.keys(now).map(row => ({
          kid: row.kid,
          alg: row.alg,
          status: row.status,
          origin: row.origin,
          created: row.created,
          verify_until: row.verify_until,
          public_jwk: JSON.parse(row.public_jwk),
          private_jwk: body.withPrivate && row.status === "active" && row.private_jwk ? JSON.parse(row.private_jwk) : undefined,
        })),
      });
    }

    if (url.pathname === "/keys/rotate") {
      const { alg, overlapSeconds, current } = body;
      if (!["ES256", "EdDSA"].includes(alg) || typeof overlapSeconds !== "number") return json({ ok: false }, 400);
      const rows = this.keys(now);
      // The key the Worker was configured with is recorded first, so it keeps verifying during the overlap.
      if (current && !rows.some(row => row.kid === current.kid)) {
        sql.exec(
          "INSERT INTO gateway_keys (kid, alg, status, origin, private_jwk, public_jwk, created) VALUES (?, ?, 'active', 'env', NULL, ?, ?)",
          current.kid, current.alg, JSON.stringify(current.public_jwk), now - 1,
        );
      }
      sql.exec("UPDATE gateway_keys SET status = 'verify', verify_until = ? WHERE status = 'active'", now + overlapSeconds);
      const pair = await generateKeyPair(alg, { extractable: true });
      const kid = `gw-${alg.toLowerCase()}-${new Date(now * 1000).toISOString().slice(0, 19).replace(/[-:T]/g, "")}`;
      sql.exec(
        "INSERT INTO gateway_keys (kid, alg, status, origin, private_jwk, public_jwk, created) VALUES (?, ?, 'active', 'rotated', ?, ?, ?)",
        kid, alg, JSON.stringify(await exportJWK(pair.privateKey)), JSON.stringify(await exportJWK(pair.publicKey)), now,
      );
      return json({ ok: true, kid, alg, verify_until: now + overlapSeconds });
    }

    if (url.pathname === "/keys/retire") {
      const row = this.keys(now).find(item => item.kid === body.kid);
      if (!row) return json({ ok: false, error: "key_not_found" });
      if (row.status === "active") return json({ ok: false, error: "key_still_signing" });
      if (row.status === "retired") return json({ ok: true, kid: row.kid, already: true });
      sql.exec("UPDATE gateway_keys SET status = 'retired', private_jwk = NULL, verify_until = ? WHERE kid = ?", now, row.kid);
      return json({ ok: true, kid: row.kid });
    }

    if (url.pathname === "/audit/sign") {
      if (!body.claims || typeof body.claims !== "object") return json({ ok: false }, 400);
      const key = sql.exec("SELECT * FROM audit_keys WHERE status = 'active'").toArray()[0] ?? await this.newAuditKey("ES256", now);
      const signature = await new SignJWT(body.claims)
        .setProtectedHeader({ alg: key.alg, kid: key.kid, typ: AUDIT_TYP })
        .setIssuedAt(now)
        .sign(await importJWK(JSON.parse(key.private_jwk), key.alg));
      return json({ ok: true, signature, kid: key.kid, alg: key.alg, public_jwk: JSON.parse(key.public_jwk) });
    }

    if (url.pathname === "/audit/keys") {
      return json({ items: sql.exec("SELECT kid, alg, status, public_jwk, created FROM audit_keys ORDER BY created DESC").toArray().map(row => ({ ...row, public_jwk: JSON.parse(row.public_jwk) })) });
    }

    if (url.pathname === "/audit/rotate") {
      if (!["ES256", "EdDSA"].includes(body.alg)) return json({ ok: false }, 400);
      const key = await this.newAuditKey(body.alg, now);
      return json({ ok: true, kid: key.kid, alg: key.alg });
    }

    return json({ error: "Not found" }, 404);
  }
}
