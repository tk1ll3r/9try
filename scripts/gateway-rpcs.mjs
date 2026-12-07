// The database functions the CryptoTrust Worker calls, read from its source. Migration 0130 seeds
// private.gw_routes with exactly this list (a test compares the two), and 0131 revokes direct
// EXECUTE on the ones the browser never calls itself.
//
//   node scripts/gateway-rpcs.mjs            → one name per line
//   node scripts/gateway-rpcs.mjs --sql      → the VALUES list for a migration

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workerDir = join(root, "worker/crypto");

function sources() {
  const files = [];
  for (const dir of [workerDir, join(workerDir, "routes")]) {
    for (const name of readdirSync(dir)) {
      if (name.endsWith(".js") && !name.endsWith(".test.js")) files.push(join(dir, name));
    }
  }
  return files.map(file => readFileSync(file, "utf8"));
}

/** Names passed as a literal to rpc(), callDb(), db(), plus the route tables of admin.js and appAdmin.js. */
export function workerRpcNames(texts = sources()) {
  const names = new Set();
  const NAME = "([a-z][a-z0-9_]{2,80})";
  const patterns = [
    new RegExp(`\\brpc\\(\\s*[\\w.]+\\s*,\\s*[\\w.]+\\s*,\\s*"${NAME}"`, "g"),
    new RegExp(`\\bserviceRpc\\(\\s*[\\w.]+\\s*,\\s*"[^"]+"\\s*,\\s*"${NAME}"`, "g"),
    new RegExp(`\\b(?:callDb|db)\\(\\s*\\w+\\s*,\\s*"${NAME}"`, "g"),
    new RegExp(`fn:\\s*"${NAME}"`, "g"),
  ];
  for (const text of texts) {
    for (const pattern of patterns) for (const match of text.matchAll(pattern)) names.add(match[1]);
    // READ_RPCS = { "/crypto/api/...": "crypto_x", ... }
    for (const block of text.matchAll(/const READ_RPCS = \{([\s\S]*?)\};/g)) {
      for (const match of block[1].matchAll(/:\s*"([a-z][a-z0-9_]+)"/g)) names.add(match[1]);
    }
    // APP_ADMIN_READ_RPCS / APP_ADMIN_WRITE_RPCS = { name: [...], ... }
    for (const block of text.matchAll(/export const APP_ADMIN_(?:READ|WRITE)_RPCS = \{([\s\S]*?)\n\};/g)) {
      for (const match of block[1].matchAll(/^\s*([a-z][a-z0-9_]+):\s*\[/gm)) names.add(match[1]);
    }
  }
  return [...names].sort();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const names = workerRpcNames();
  if (process.argv.includes("--sql")) {
    console.log(names.map(name => `  ('${name}')`).join(",\n"));
  } else {
    console.log(names.join("\n"));
  }
}
