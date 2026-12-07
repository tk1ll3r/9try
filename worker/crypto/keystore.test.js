import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { decodeProtectedHeader, importJWK, jwtVerify } from "jose";
import { expect, test } from "vitest";
import { ALG_POLICY } from "./algorithms.js";
import { CryptoKeyStore } from "./keystore.js";
import { verifyTreeHead } from "./transparency.js";

// The key store as the Worker uses it: a real class over in-memory SQLite. A "restart" is a new
// instance over the same database, which must unwrap the stored keys with the same KEK.

const KEK = Buffer.alloc(32, 7).toString("base64url");

function sqlOver(db) {
  return {
    exec(query, ...params) {
      const statement = db.prepare(query);
      const reads = /^\s*(select|pragma)/i.test(query) || /\breturning\b/i.test(query);
      const rows = reads ? statement.all(...params) : (statement.run(...params), []);
      return { toArray: () => rows.map(row => ({ ...row })) };
    },
  };
}

function storeOver(db, env = { CRYPTO_KEK: KEK }) {
  const store = new CryptoKeyStore({ storage: { sql: sqlOver(db) } }, env);
  const ask = async (path, body = {}) => {
    const response = await store.fetch(new Request(`https://crypto-keystore${path}`, { method: "POST", body: JSON.stringify(body) }));
    return { status: response.status, text: await response.clone().text(), body: await response.json() };
  };
  return { store, ask };
}

test("the store signs a gateway token itself, with the type of its purpose, and publishes only the public half", async () => {
  const db = new DatabaseSync(":memory:");
  const { ask } = storeOver(db);
  const signed = await ask("/sign", { purpose: "token", claims: { iss: "crypto-gateway", sub: "u1", aud: "x", exp: Math.floor(Date.now() / 1000) + 60 } });
  expect(signed.status).toBe(200);
  expect(decodeProtectedHeader(signed.body.jws)).toMatchObject({ alg: "ES256", typ: "at+jwt", kid: signed.body.kid });
  const keys = await ask("/keys", { purpose: "token" });
  const key = keys.body.items[0];
  const { payload } = await jwtVerify(signed.body.jws, await importJWK(key.public_jwk, key.alg), { issuer: "crypto-gateway", typ: "at+jwt" });
  expect(payload.sub).toBe("u1");
  for (const answer of [signed, keys]) expect(answer.text).not.toMatch(/"d"\s*:/);
});

test("a token key signs only gateway tokens; raw signatures only for purposes that need them", async () => {
  const { ask } = storeOver(new DatabaseSync(":memory:"));
  expect((await ask("/sign", { purpose: "token", claims: { iss: "someone-else" } })).body.error).toBe("issuer_not_allowed");
  expect((await ask("/sign", { purpose: "nonsense", claims: {} })).body.error).toBe("purpose_unknown");
  expect((await ask("/sign-raw", { purpose: "token", bytes: "AAAA" })).body.error).toBe("raw_signing_not_allowed");
  const raw = await ask("/sign-raw", { purpose: "audit", bytes: Buffer.from("tree head").toString("base64") });
  expect(Buffer.from(raw.body.signature, "base64")).toHaveLength(64);
  const audit = await ask("/sign", { purpose: "audit", claims: { iss: "crypto-gateway", sub: "audit-batch" } });
  expect(decodeProtectedHeader(audit.body.jws).typ).toBe("crypto-audit-batch+jwt");
});

test("keys are stored wrapped under the KEK with kid|alg|purpose as additional data", async () => {
  const db = new DatabaseSync(":memory:");
  const { ask } = storeOver(db);
  const first = await ask("/sign", { purpose: "token", claims: { iss: "crypto-gateway" } });
  const row = db.prepare("SELECT * FROM store_keys WHERE kid = ?").get(first.body.kid);
  expect(row.wrapped).toBeTruthy();
  // After a restart the same KEK opens it and the store keeps signing with the same key.
  const restarted = storeOver(db);
  expect((await restarted.ask("/sign", { purpose: "token", claims: { iss: "crypto-gateway" } })).body.kid).toBe(first.body.kid);
  // The wrapped bytes moved under another kid do not open: the additional data no longer matches.
  db.prepare("INSERT INTO store_keys (kid, purpose, alg, status, wrapped, iv, public_jwk, created) VALUES ('gw-copied', 'token', 'ES256', 'active', ?, ?, ?, ?)")
    .run(row.wrapped, row.iv, row.public_jwk, row.created + 10);
  const moved = storeOver(db);
  expect((await moved.ask("/sign", { purpose: "token", claims: { iss: "crypto-gateway" } })).body.error).toBe("key_unwrap_failed");
  // Another KEK opens nothing.
  db.prepare("DELETE FROM store_keys WHERE kid = 'gw-copied'").run();
  const otherKek = storeOver(db, { CRYPTO_KEK: Buffer.alloc(32, 9).toString("base64url") });
  expect((await otherKek.ask("/sign", { purpose: "token", claims: { iss: "crypto-gateway" } })).body.error).toBe("key_unwrap_failed");
});

test("without a KEK the store signs nothing", async () => {
  const { ask } = storeOver(new DatabaseSync(":memory:"), {});
  const answer = await ask("/sign", { purpose: "token", claims: { iss: "crypto-gateway" } });
  expect([answer.status, answer.body.error]).toEqual([503, "key_store_unconfigured"]);
});

test("rotation keeps the old token key verifying, retirement ends it, emergency revocation ends it at once", async () => {
  const { ask } = storeOver(new DatabaseSync(":memory:"));
  const first = (await ask("/sign", { purpose: "token", claims: { iss: "crypto-gateway" } })).body.kid;
  const rotated = await ask("/rotate", { purpose: "token", alg: "EdDSA", overlapSeconds: 360 });
  expect(rotated.body).toMatchObject({ ok: true, alg: "EdDSA" });
  let items = (await ask("/keys", { purpose: "token" })).body.items;
  expect(items.find(item => item.kid === first).status).toBe("verify");
  expect((await ask("/retire", { kid: rotated.body.kid })).body.error).toBe("key_still_signing");
  expect((await ask("/retire", { kid: first })).body.ok).toBe(true);
  items = (await ask("/keys", { purpose: "token" })).body.items;
  expect(items.find(item => item.kid === first).status).toBe("retired");

  const revoked = await ask("/revoke-active", { purpose: "token" });
  expect(revoked.body.revoked).toEqual([rotated.body.kid]);
  items = (await ask("/keys", { purpose: "token" })).body.items;
  expect(items.find(item => item.kid === rotated.body.kid).status).toBe("revoked");
  expect(items.filter(item => item.status === "active").map(item => item.kid)).toEqual([revoked.body.kid]);
  expect((await ask("/rotate", { purpose: "token", alg: "RS256" })).body.error).toBe("algorithm_not_allowed");
});

test("every signature counts as a KMS call", async () => {
  const { ask } = storeOver(new DatabaseSync(":memory:"));
  for (let index = 0; index < 3; index += 1) await ask("/sign", { purpose: "token", claims: { iss: "crypto-gateway" } });
  await ask("/sign-raw", { purpose: "audit", bytes: "AAAA" });
  const stats = Object.fromEntries((await ask("/stats")).body.items.map(item => [item.purpose, item.kms_calls]));
  expect(stats).toEqual({ audit: 1, token: 3 });
});

test("the algorithm policy is the same in the Worker and in the database (0133)", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/0133_crypto_alg_policy_keystore.sql", import.meta.url), "utf8");
  const seed = sql.slice(sql.indexOf("insert into private.crypto_alg_policy"), sql.indexOf("on conflict (purpose, alg)"));
  const rows = [...seed.matchAll(/\('([a-z-]+)', '([A-Za-z0-9]+)', '(active|verify)'\)/g)].map(match => `${match[1]}:${match[2]}:${match[3]}`).sort();
  const policy = Object.entries(ALG_POLICY).flatMap(([purpose, algs]) => Object.entries(algs).map(([alg, state]) => `${purpose}:${alg}:${state}`)).sort();
  expect(rows).toEqual(policy);
});

test("STH signing checks consistency against the last signed head and refuses rewritten history", async () => {
  const merkle = JSON.parse(readFileSync(new URL("./vectors/merkle-v1.json", import.meta.url), "utf8"));
  const db = new DatabaseSync(":memory:");
  const { ask } = storeOver(db);

  expect((await ask("/last-sth")).body.sth).toBeNull();

  // First STH at tree size 3 signs cleanly and verifies with its published audit key.
  const first = await ask("/sign-sth", { tree_size: 3, root_hash: merkle.roots["3"], timestamp_ms: 1764900003000, consistency: [] });
  expect(first.status).toBe(200);
  expect(await verifyTreeHead({
    timestamp: first.body.timestamp,
    treeSize: first.body.tree_size,
    rootHash: first.body.sha256_root_hash,
    signature: first.body.tree_head_signature,
  }, first.body.public_jwk)).toBe(true);
  expect((await ask("/last-sth")).body.sth).toMatchObject({ tree_size: 3, root_hash: merkle.roots["3"] });

  // Shrinking the tree or giving a conflicting root at the same size is refused.
  expect((await ask("/sign-sth", { tree_size: 2, root_hash: merkle.roots["2"], timestamp_ms: 1764900004000, consistency: [] })).status).toBe(409);
  expect((await ask("/sign-sth", { tree_size: 3, root_hash: "0".repeat(64), timestamp_ms: 1764900004000, consistency: [] })).body.error).toBe("root_conflict");

  // Growing with a forged consistency proof is refused and does not advance sth_state.
  const badGrow = await ask("/sign-sth", { tree_size: 7, root_hash: merkle.roots["7"], timestamp_ms: 1764900005000, consistency: ["f".repeat(64)] });
  expect([badGrow.status, badGrow.body.error]).toEqual([409, "consistency_failed"]);
  expect((await ask("/last-sth")).body.sth.tree_size).toBe(3);

  // Growing with the real RFC 6962 consistency proof (3 -> 7) succeeds and advances sth_state.
  const proof3to7 = merkle.consistency.find(item => item.first === 3 && item.second === 7).proof;
  const grown = await ask("/sign-sth", { tree_size: 7, root_hash: merkle.roots["7"], timestamp_ms: 1764900006000, consistency: proof3to7 });
  expect(grown.status).toBe(200);
  expect(await verifyTreeHead({
    timestamp: grown.body.timestamp,
    treeSize: grown.body.tree_size,
    rootHash: grown.body.sha256_root_hash,
    signature: grown.body.tree_head_signature,
  }, grown.body.public_jwk)).toBe(true);
  expect((await ask("/last-sth")).body.sth).toMatchObject({ tree_size: 7, root_hash: merkle.roots["7"] });

  // /all-keys exposes public keys with their purpose and never leaks private material.
  const all = await ask("/all-keys");
  expect(all.status).toBe(200);
  expect(all.body.items.some(item => item.purpose === "audit" && item.kid === grown.body.kid)).toBe(true);
  expect(all.text).not.toMatch(/"d"\s*:/);
});
