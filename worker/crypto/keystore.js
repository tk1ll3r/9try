import { DurableObject } from "cloudflare:workers";
import { signingAlgs, webCryptoOf } from "./algorithms.js";
import { auditKeys as legacyAuditKeys, auditSign as legacyAuditSign, rotateAuditKey as legacyRotateAuditKey } from "./guard.js";
import { base64url, HttpError, json } from "./http.js";
import { digitallySigned, treeHeadInput, verifyConsistency } from "./transparency.js";

// The gateway's key store, a signing service (P1c of the 2026-12-04 plan; fixes 4.8 and 4.9 of the review).
//
// Private keys never leave this Durable Object. A new key exists in extractable form only long enough to
// be wrapped: AES-256-GCM under the Worker secret CRYPTO_KEK, with kid|alg|purpose as additional data, so
// a wrapped key copied to another row or purpose does not open. It is then imported again as
// non-extractable and kept in memory. Callers ask the store to sign; it builds the JWS itself and fixes
// its type for the key's purpose, so a token key can never sign an audit batch or the other way round.
// Every signature counts as a KMS call (kms_calls in the telemetry, E6 in the lab).
//
// Purposes: token (gateway access tokens), audit (sealed log batches, tree heads), receipt (ingestion
// receipts, P3), action (SOAR actions, P5), edge-batch (edge log batches, P2).

const INSTANCE = "keys-v2";
const TYP = {
  token: "at+jwt",
  audit: "crypto-audit-batch+jwt",
  receipt: "soc-receipt+jwt",
  action: "soc-action+jwt",
  "edge-batch": "edge-batch+jwt",
};
const PREFIX = { token: "gw", audit: "audit", receipt: "rcpt", action: "act", "edge-batch": "edge" };
const RAW_PURPOSES = new Set(["audit", "receipt"]);
const encoder = new TextEncoder();

/** The store is used when its binding and the key-encryption key are both configured. */
export function keystoreEnabled(env) {
  return Boolean(env?.CRYPTO_KEYSTORE && env?.CRYPTO_KEK);
}

async function call(env, path, body) {
  let response;
  try {
    const stub = env.CRYPTO_KEYSTORE.get(env.CRYPTO_KEYSTORE.idFromName(INSTANCE));
    response = await stub.fetch(`https://crypto-keystore${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    // Signing is part of authentication: when the store cannot answer, the gateway refuses (SR-11).
    throw new HttpError(503, "key_store_unavailable");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 409 || response.status === 404 || response.status === 400) throw new HttpError(response.status, data.error ?? "key_store_refused", data.error ?? "key_store_refused", data);
    throw new HttpError(503, data.error ?? "key_store_unavailable");
  }
  return data;
}

/** The client side, used by tokens.js, audit.js and the routes. */
export const keystore = {
  sign: (env, purpose, claims) => call(env, "/sign", { purpose, claims }),
  signRaw: (env, purpose, bytes) => call(env, "/sign-raw", { purpose, bytes: base64(bytes) }),
  lastSth: env => call(env, "/last-sth", {}),
  signSth: (env, { tree_size, root_hash, timestamp_ms, consistency }) => call(env, "/sign-sth", { tree_size, root_hash, timestamp_ms, consistency }),
  keys: (env, purpose) => call(env, "/keys", { purpose }),
  allKeys: env => call(env, "/all-keys", {}),
  rotate: (env, purpose, alg, overlapSeconds = 0) => call(env, "/rotate", { purpose, alg, overlapSeconds }),
  retire: (env, kid) => call(env, "/retire", { kid }),
  revokeActive: (env, purpose, alg) => call(env, "/revoke-active", { purpose, alg }),
  stats: env => call(env, "/stats", {}),
};

// ---- Audit keys: the store when configured, the guard's old keys kept for batches they signed ----------

export async function auditSign(env, claims) {
  if (!keystoreEnabled(env)) return legacyAuditSign(env, claims);
  const signed = await keystore.sign(env, "audit", claims);
  return { ok: true, signature: signed.jws, kid: signed.kid, alg: signed.alg, public_jwk: signed.public_jwk };
}

export async function auditKeys(env) {
  if (!keystoreEnabled(env)) return legacyAuditKeys(env);
  const [current, legacy] = await Promise.all([
    keystore.keys(env, "audit"),
    legacyAuditKeys(env).catch(() => ({ items: [] })),
  ]);
  const seen = new Set();
  const items = [];
  for (const key of [...(current.items ?? []), ...(legacy.items ?? [])]) {
    if (seen.has(key.kid)) continue;
    seen.add(key.kid);
    items.push({ kid: key.kid, alg: key.alg, status: key.status, created: key.created, public_jwk: key.public_jwk });
  }
  return { items };
}

export async function rotateAuditKey(env, alg) {
  if (!keystoreEnabled(env)) return legacyRotateAuditKey(env, alg);
  const rotated = await keystore.rotate(env, "audit", alg);
  return { ok: true, kid: rotated.kid, alg: rotated.alg };
}

/** Public keys across every SOC purpose (token, audit, receipt, action, edge-batch) plus retired legacy audit keys. */
export async function socKeys(env) {
  const seen = new Set();
  const items = [];
  const push = (key, fallbackPurpose) => {
    if (!key?.kid || seen.has(key.kid)) return;
    seen.add(key.kid);
    items.push({
      ...key.public_jwk,
      kid: key.kid,
      alg: key.alg,
      use: "sig",
      purpose: key.purpose ?? fallbackPurpose,
      status: key.status,
    });
  };
  if (keystoreEnabled(env)) {
    const current = await keystore.allKeys(env);
    for (const key of current.items ?? []) push(key, "audit");
  }
  const legacy = await legacyAuditKeys(env).catch(() => ({ items: [] }));
  for (const key of legacy.items ?? []) push(key, "audit");
  return { keys: items };
}

// ---- The store ------------------------------------------------------------------------------------------

function base64(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function fromBase64url(text) {
  return fromBase64(text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4));
}

/** The public members of a JWK only (WebCrypto adds key_ops and ext). */
function publicJwk(jwk) {
  return jwk.kty === "EC" ? { kty: "EC", crv: jwk.crv, x: jwk.x, y: jwk.y } : { kty: jwk.kty, crv: jwk.crv, x: jwk.x };
}

export class CryptoKeyStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
    this.handles = new Map();
    this.kek = null;
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS store_keys (
      kid TEXT PRIMARY KEY, purpose TEXT NOT NULL, alg TEXT NOT NULL, status TEXT NOT NULL,
      wrapped TEXT, iv TEXT, public_jwk TEXT NOT NULL, created INTEGER NOT NULL,
      verify_until INTEGER, ended INTEGER, sign_count INTEGER NOT NULL DEFAULT 0)`);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS sth_state (
      id INTEGER PRIMARY KEY CHECK (id = 1), tree_size INTEGER NOT NULL, root_hash TEXT NOT NULL,
      timestamp_ms INTEGER NOT NULL, kid TEXT NOT NULL, alg TEXT NOT NULL)`);
  }

  async kekKey() {
    if (this.kek) return this.kek;
    const raw = this.env.CRYPTO_KEK ? fromBase64url(this.env.CRYPTO_KEK) : null;
    if (!raw || raw.length !== 32) throw new HttpError(503, "key_store_unconfigured");
    this.kek = await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    return this.kek;
  }

  aad(kid, alg, purpose) {
    return encoder.encode(`${kid}|${alg}|${purpose}`);
  }

  async create(purpose, alg, now) {
    if (!signingAlgs(purpose).includes(alg)) throw new HttpError(400, "algorithm_not_allowed");
    const algorithm = webCryptoOf(alg);
    const pair = await crypto.subtle.generateKey(algorithm.generate, true, ["sign", "verify"]);
    const pkcs8 = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
    const pub = publicJwk(await crypto.subtle.exportKey("jwk", pair.publicKey));
    const stamp = new Date(now * 1000).toISOString().slice(0, 19).replace(/[-:T]/g, "");
    const kid = `${PREFIX[purpose]}-${alg.toLowerCase()}-${stamp}-${base64url(crypto.getRandomValues(new Uint8Array(3)))}`;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const wrapped = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: this.aad(kid, alg, purpose) }, await this.kekKey(), pkcs8);
    this.ctx.storage.sql.exec(
      "INSERT INTO store_keys (kid, purpose, alg, status, wrapped, iv, public_jwk, created) VALUES (?, ?, ?, 'active', ?, ?, ?, ?)",
      kid, purpose, alg, base64(wrapped), base64(iv), JSON.stringify(pub), now,
    );
    this.handles.set(kid, await crypto.subtle.importKey("pkcs8", pkcs8, algorithm.import, false, ["sign"]));
    return this.row(kid);
  }

  row(kid) {
    return this.ctx.storage.sql.exec("SELECT * FROM store_keys WHERE kid = ?", kid).toArray()[0] ?? null;
  }

  /** The non-extractable signing key of a row: from memory, or unwrapped once with its own kid|alg|purpose. */
  async handle(row) {
    const cached = this.handles.get(row.kid);
    if (cached) return cached;
    if (!row.wrapped) throw new HttpError(409, "key_not_signing");
    let pkcs8;
    try {
      pkcs8 = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(row.iv), additionalData: this.aad(row.kid, row.alg, row.purpose) }, await this.kekKey(), fromBase64(row.wrapped));
    } catch {
      throw new HttpError(503, "key_unwrap_failed");
    }
    const key = await crypto.subtle.importKey("pkcs8", pkcs8, webCryptoOf(row.alg).import, false, ["sign"]);
    this.handles.set(row.kid, key);
    return key;
  }

  sweep(now) {
    const sql = this.ctx.storage.sql;
    const ended = sql.exec("UPDATE store_keys SET status = 'retired', wrapped = NULL, iv = NULL, ended = ? WHERE status = 'verify' AND verify_until < ? RETURNING kid", now, now).toArray();
    for (const { kid } of ended) this.handles.delete(kid);
  }

  async active(purpose, now) {
    const row = this.ctx.storage.sql.exec("SELECT * FROM store_keys WHERE purpose = ? AND status = 'active' ORDER BY created DESC LIMIT 1", purpose).toArray()[0];
    return row ?? this.create(purpose, signingAlgs(purpose)[0], now);
  }

  end(kid, status, now) {
    this.ctx.storage.sql.exec("UPDATE store_keys SET status = ?, wrapped = NULL, iv = NULL, ended = ?, verify_until = NULL WHERE kid = ?", status, now, kid);
    this.handles.delete(kid);
  }

  async fetch(request) {
    if (request.method !== "POST") return json({ error: "not_found" }, 404);
    const url = new URL(request.url);
    const body = await request.json().catch(() => ({}));
    const now = Math.floor(Date.now() / 1000);
    const sql = this.ctx.storage.sql;
    try {
      this.sweep(now);
      const purpose = body.purpose;
      if (["/sign", "/sign-raw", "/keys", "/rotate", "/revoke-active"].includes(url.pathname) && !TYP[purpose]) {
        return json({ error: "purpose_unknown" }, 400);
      }

      if (url.pathname === "/sign") {
        const claims = body.claims;
        if (!claims || typeof claims !== "object" || Array.isArray(claims)) return json({ error: "claims_invalid" }, 400);
        // A token key signs only gateway tokens.
        if (purpose === "token" && claims.iss !== "crypto-gateway") return json({ error: "issuer_not_allowed" }, 400);
        const row = await this.active(purpose, now);
        const header = { alg: row.alg, kid: row.kid, typ: TYP[purpose] };
        const payload = { iat: now, ...claims };
        const input = `${base64url(encoder.encode(JSON.stringify(header)))}.${base64url(encoder.encode(JSON.stringify(payload)))}`;
        const signature = await crypto.subtle.sign(webCryptoOf(row.alg).sign, await this.handle(row), encoder.encode(input));
        sql.exec("UPDATE store_keys SET sign_count = sign_count + 1 WHERE kid = ?", row.kid);
        return json({ jws: `${input}.${base64url(signature)}`, kid: row.kid, alg: row.alg, public_jwk: JSON.parse(row.public_jwk) });
      }

      if (url.pathname === "/sign-raw") {
        // Raw signatures (a tree head, a receipt digest) for purposes that need them; ECDSA in IEEE P1363 form.
        if (!RAW_PURPOSES.has(purpose) || typeof body.bytes !== "string" || body.bytes.length > 4096) return json({ error: "raw_signing_not_allowed" }, 400);
        const row = await this.active(purpose, now);
        const signature = await crypto.subtle.sign(webCryptoOf(row.alg).sign, await this.handle(row), fromBase64(body.bytes));
        sql.exec("UPDATE store_keys SET sign_count = sign_count + 1 WHERE kid = ?", row.kid);
        return json({ signature: base64(signature), kid: row.kid, alg: row.alg, public_jwk: JSON.parse(row.public_jwk) });
      }

      if (url.pathname === "/keys") {
        const items = sql.exec("SELECT kid, alg, status, public_jwk, created, verify_until, ended FROM store_keys WHERE purpose = ? ORDER BY created DESC", purpose).toArray()
          .map(row => ({ ...row, public_jwk: JSON.parse(row.public_jwk) }));
        return json({ items });
      }

      if (url.pathname === "/all-keys") {
        const items = sql.exec("SELECT kid, purpose, alg, status, public_jwk, created, verify_until, ended FROM store_keys ORDER BY purpose, created DESC").toArray()
          .map(row => ({ ...row, public_jwk: JSON.parse(row.public_jwk) }));
        return json({ items });
      }

      if (url.pathname === "/last-sth") {
        const row = sql.exec("SELECT tree_size, root_hash, timestamp_ms, kid, alg FROM sth_state WHERE id = 1").toArray()[0] ?? null;
        return json({ sth: row });
      }

      if (url.pathname === "/sign-sth") {
        // Signs an RFC 6962 §3.5 TreeHeadSignature only after checking consistency with the last head
        // this store itself signed, so even a rewritten database cannot obtain a conflicting head.
        const treeSize = Number(body.tree_size);
        const rootHash = String(body.root_hash ?? "");
        const timestampMs = Number.isInteger(body.timestamp_ms) ? body.timestamp_ms : Date.now();
        const consistency = Array.isArray(body.consistency) ? body.consistency : [];
        if (!Number.isInteger(treeSize) || treeSize < 1 || !/^[0-9a-f]{64}$/.test(rootHash)) {
          return json({ error: "tree_head_invalid" }, 400);
        }
        const prev = sql.exec("SELECT tree_size, root_hash, timestamp_ms, kid, alg FROM sth_state WHERE id = 1").toArray()[0] ?? null;
        if (prev) {
          if (treeSize < prev.tree_size) {
            return json({ error: "tree_shrunk", last_tree_size: prev.tree_size, last_root_hash: prev.root_hash }, 409);
          }
          if (treeSize === prev.tree_size) {
            if (rootHash !== prev.root_hash) {
              return json({ error: "root_conflict", last_tree_size: prev.tree_size, last_root_hash: prev.root_hash }, 409);
            }
          } else {
            const consistent = await verifyConsistency({
              first: prev.tree_size,
              second: treeSize,
              firstRoot: prev.root_hash,
              secondRoot: rootHash,
              proof: consistency,
            }).catch(() => false);
            if (!consistent) {
              return json({ error: "consistency_failed", last_tree_size: prev.tree_size, last_root_hash: prev.root_hash }, 409);
            }
          }
        }
        const row = await this.active("audit", now);
        const input = treeHeadInput({ timestamp: timestampMs, treeSize, rootHash });
        const rawSig = await crypto.subtle.sign(webCryptoOf(row.alg).sign, await this.handle(row), input);
        const signature = base64(digitallySigned(row.alg, rawSig));
        sql.exec("UPDATE store_keys SET sign_count = sign_count + 1 WHERE kid = ?", row.kid);
        sql.exec(
          "INSERT INTO sth_state (id, tree_size, root_hash, timestamp_ms, kid, alg) VALUES (1, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET tree_size = excluded.tree_size, root_hash = excluded.root_hash, timestamp_ms = excluded.timestamp_ms, kid = excluded.kid, alg = excluded.alg",
          treeSize, rootHash, timestampMs, row.kid, row.alg,
        );
        return json({ tree_size: treeSize, timestamp: timestampMs, sha256_root_hash: rootHash, tree_head_signature: signature, kid: row.kid, alg: row.alg, public_jwk: JSON.parse(row.public_jwk) });
      }

      if (url.pathname === "/rotate") {
        const alg = body.alg ?? signingAlgs(purpose)[0];
        if (!signingAlgs(purpose).includes(alg)) return json({ error: "algorithm_not_allowed" }, 400);
        const overlap = Number.isInteger(body.overlapSeconds) && body.overlapSeconds > 0 ? body.overlapSeconds : 0;
        for (const row of sql.exec("SELECT kid FROM store_keys WHERE purpose = ? AND status = 'active'", purpose).toArray()) {
          // A token key keeps verifying until its tokens expire; other purposes keep only the public half.
          if (overlap > 0) sql.exec("UPDATE store_keys SET status = 'verify', verify_until = ? WHERE kid = ?", now + overlap, row.kid);
          else this.end(row.kid, "retired", now);
        }
        const created = await this.create(purpose, alg, now);
        return json({ ok: true, kid: created.kid, alg: created.alg, verify_until: overlap > 0 ? now + overlap : null });
      }

      if (url.pathname === "/revoke-active") {
        // Emergency: the signing key is suspect. It stops verifying at once and a new one signs.
        const alg = body.alg ?? signingAlgs(purpose)[0];
        if (!signingAlgs(purpose).includes(alg)) return json({ error: "algorithm_not_allowed" }, 400);
        const revoked = sql.exec("SELECT kid FROM store_keys WHERE purpose = ? AND status = 'active'", purpose).toArray().map(row => row.kid);
        for (const kid of revoked) this.end(kid, "revoked", now);
        const created = await this.create(purpose, alg, now);
        return json({ ok: true, revoked, kid: created.kid, alg: created.alg });
      }

      if (url.pathname === "/retire") {
        const row = this.row(String(body.kid ?? ""));
        if (!row) return json({ error: "key_not_found" }, 404);
        if (row.status === "active") return json({ error: "key_still_signing" }, 409);
        if (row.status !== "verify") return json({ ok: true, kid: row.kid, already: true });
        this.end(row.kid, "retired", now);
        return json({ ok: true, kid: row.kid });
      }

      if (url.pathname === "/stats") {
        return json({ items: sql.exec("SELECT purpose, count(*) AS keys, sum(sign_count) AS kms_calls FROM store_keys GROUP BY purpose ORDER BY purpose").toArray() });
      }

      return json({ error: "not_found" }, 404);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.code }, error.status);
      return json({ error: "key_store_error" }, 500);
    }
  }
}
