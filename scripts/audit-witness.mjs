// Fetches the current Signed Tree Head from a CryptoTrust gateway, checks its signature against
// /.well-known/soc-keys.json and its consistency against the last witnessed head, and appends it to
// docs/evidence/sth-witness.jsonl (git history becomes an external witness anchor).
//
// Usage:
//   node scripts/audit-witness.mjs [--url https://9try.gnouht.space] [--file docs/evidence/sth-witness.jsonl]

import { existsSync, mkdirSync, readFileSync, appendFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyConsistency, verifyTreeHead } from "../worker/crypto/transparency.js";

function argValue(args, flag, fallback) {
  const index = args.indexOf(flag);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback;
}

async function fetchJson(url) {
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { text }; }
  if (!response.ok) throw new Error(`${url} → ${response.status} ${JSON.stringify(body)}`);
  return body;
}

export async function witnessTreeHead({ baseUrl, filePath }) {
  const base = baseUrl.replace(/\/+$/, "");
  const [sth, keyDoc] = await Promise.all([
    fetchJson(`${base}/crypto/api/audit/ct/v1/get-sth`),
    fetchJson(`${base}/crypto/api/.well-known/soc-keys.json`),
  ]);

  const key = (keyDoc.keys ?? []).find(item => item.kid === sth.kid);
  if (!key) throw new Error(`signing key ${sth.kid} not published at /.well-known/soc-keys.json`);

  const sigOk = await verifyTreeHead({
    timestamp: sth.timestamp,
    treeSize: sth.tree_size,
    rootHash: sth.sha256_root_hash,
    signature: sth.tree_head_signature,
  }, key);
  if (!sigOk) throw new Error(`STH signature verification failed for tree_size=${sth.tree_size} kid=${sth.kid}`);

  const lines = existsSync(filePath)
    ? readFileSync(filePath, "utf8").split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => JSON.parse(line))
    : [];
  const prev = lines.at(-1) ?? null;

  if (prev) {
    if (sth.tree_size < prev.tree_size) {
      throw new Error(`tree shrank from ${prev.tree_size} to ${sth.tree_size}`);
    }
    if (sth.tree_size === prev.tree_size) {
      if (sth.sha256_root_hash !== prev.sha256_root_hash) {
        throw new Error(`split view detected at tree_size=${sth.tree_size}: witnessed ${prev.sha256_root_hash}, got ${sth.sha256_root_hash}`);
      }
      return { appended: false, unchanged: true, sth };
    }
    const { consistency } = await fetchJson(`${base}/crypto/api/audit/ct/v1/get-sth-consistency?first=${prev.tree_size}&second=${sth.tree_size}`);
    const consistent = await verifyConsistency({
      first: prev.tree_size,
      second: sth.tree_size,
      firstRoot: prev.sha256_root_hash,
      secondRoot: sth.sha256_root_hash,
      proof: consistency ?? [],
    });
    if (!consistent) {
      throw new Error(`consistency proof failed between witnessed size ${prev.tree_size} and ${sth.tree_size}`);
    }
  }

  const record = {
    witnessed_at: new Date().toISOString(),
    url: base,
    tree_size: sth.tree_size,
    timestamp: sth.timestamp,
    sha256_root_hash: sth.sha256_root_hash,
    tree_head_signature: sth.tree_head_signature,
    kid: sth.kid,
    alg: sth.alg,
  };
  mkdirSync(dirname(filePath), { recursive: true });
  appendFileSync(filePath, `${JSON.stringify(record)}\n`, "utf8");
  return { appended: true, unchanged: false, sth: record, previous_size: prev?.tree_size ?? null };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const baseUrl = argValue(args, "--url", "https://9try.gnouht.space");
  const filePath = resolve(argValue(args, "--file", "docs/evidence/sth-witness.jsonl"));
  const result = await witnessTreeHead({ baseUrl, filePath });
  console.log(JSON.stringify(result, null, 2));
}
