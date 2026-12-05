// The database functions only the CryptoTrust gateway may call: what the Worker calls (gateway-rpcs.mjs)
// minus what the browser or an Edge Function still calls with a user's token. Migration 0131 revokes
// direct EXECUTE on these from anon and authenticated; gw (0130) still reaches them.
//
//   node scripts/gateway-only-rpcs.mjs           → one name per line
//   node scripts/gateway-only-rpcs.mjs --direct  → the gateway functions still called directly, and where

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { workerRpcNames } from "./gateway-rpcs.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function files(dir, match) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path, match));
    else if (match.test(name) && !/\.test\./.test(name)) out.push(path);
  }
  return out;
}

/** name → files that call it with a Supabase client (`.rpc("name"`, or a repository `call("name"` over db.rpc). */
export function directCalls() {
  const calls = new Map();
  const add = (name, file) => calls.set(name, [...(calls.get(name) ?? []), relative(root, file)]);
  for (const file of [...files(join(root, "src"), /\.(ts|tsx)$/), ...files(join(root, "supabase/functions"), /\.ts$/)]) {
    const code = readFileSync(file, "utf8");
    // A Supabase client (db, supabase, adminClient, service, client), not the gateway client's own rpc().
    for (const match of code.matchAll(/\b(?:db|supabase|adminClient|service|client)\.rpc(?:<[^>(]*>)?\(\s*"([a-z_0-9]+)"/g)) add(match[1], file);
    // A repository whose own call() helper goes straight to db.rpc.
    if (/private async call[^{]*\{\s*const \{ data, error \} = await this\.db\.rpc\(/.test(code)) {
      for (const match of code.matchAll(/this\.call(?:<[^>(]*>)?\(\s*"([a-z_0-9]+)"/g)) add(match[1], file);
    }
  }
  return calls;
}

export function gatewayOnlyRpcs() {
  const direct = directCalls();
  // The deletion Edge Function forwards the gateway's signed gw call since 0130; its legacy branch ends with 0131.
  direct.delete("admin_prepare_account_deletion");
  return workerRpcNames().filter(name => !direct.has(name));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--direct")) {
    const direct = directCalls();
    for (const name of workerRpcNames()) if (direct.has(name)) console.log(`${name}\t${direct.get(name).join(", ")}`);
  } else {
    console.log(gatewayOnlyRpcs().join("\n"));
  }
}
