import { appendFile, chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { generateEd25519Keypair, importPrivateKeyPem } from "./signer.mjs";

// Persistent per-source state under `.lab-data/soc/<keyid>/`:
//   - key.pkcs8.pem (0600) + public.jwk.json (never overwrites existing key)
//   - state.json ({ seq, prev_batch_digest, updated_at }) written atomically
//   - receipts.jsonl (append-only log of verified soc-receipt+jwt strings)
//   - spool.jsonl (unsent batches awaiting backoff retry)

export function normalizeSourceSlug(raw) {
  const clean = String(raw ?? "default").trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return clean.slice(0, 32) || "default";
}

export class SourceStateStore {
  constructor(baseDir, { keyidPrefix = "lab" } = {}) {
    this.baseDir = baseDir;
    this.keyidPrefix = keyidPrefix;
    this.sources = new Map();
  }

  keyidFor(sourceName) {
    const slug = normalizeSourceSlug(sourceName);
    const full = `${this.keyidPrefix}-${slug}`;
    return full.slice(0, 64);
  }

  dirFor(keyid) {
    return join(this.baseDir, keyid);
  }

  async ensureSource(sourceName) {
    const keyid = this.keyidFor(sourceName);
    if (this.sources.has(keyid)) return this.sources.get(keyid);

    const dir = this.dirFor(keyid);
    await mkdir(dir, { recursive: true, mode: 0o700 });

    const pemPath = join(dir, "key.pkcs8.pem");
    const pubPath = join(dir, "public.jwk.json");
    let privateKey;
    let publicJwk;

    try {
      const pem = await readFile(pemPath, "utf8");
      const imported = await importPrivateKeyPem(pem, "ed25519");
      privateKey = imported.privateKey;
      publicJwk = imported.publicJwk;
    } catch {
      const created = await generateEd25519Keypair();
      privateKey = created.privateKey;
      publicJwk = created.publicJwk;
      await writeFile(pemPath, created.privatePem, { mode: 0o600 });
      await chmod(pemPath, 0o600).catch(() => {});
      await writeFile(pubPath, `${JSON.stringify({ keyid, alg: "ed25519", public_jwk: publicJwk }, null, 2)}\n`, { mode: 0o644 });
    }

    let state = { seq: 0, prev_batch_digest: "", updated_at: null };
    try {
      const loaded = JSON.parse(await readFile(join(dir, "state.json"), "utf8"));
      if (Number.isSafeInteger(loaded.seq) && loaded.seq >= 0 && typeof loaded.prev_batch_digest === "string") {
        state = loaded;
      }
    } catch { /* fresh source */ }

    let spool = [];
    try {
      const raw = await readFile(join(dir, "spool.jsonl"), "utf8");
      spool = raw.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
    } catch { /* no spool */ }

    const entry = {
      keyid,
      source: normalizeSourceSlug(sourceName),
      alg: "ed25519",
      privateKey,
      publicJwk,
      state,
      buffer: [],
      spool,
      backoffMs: 0,
      nextRetryAt: 0,
      stats: { received: 0, sampled_out: 0, sent_batches: 0, accepted_events: 0, rejected_events: 0, failed_attempts: 0 },
    };
    this.sources.set(keyid, entry);
    return entry;
  }

  async saveState(entry) {
    const dir = this.dirFor(entry.keyid);
    const tmp = join(dir, `state.json.${process.pid}.${Date.now()}.tmp`);
    const target = join(dir, "state.json");
    await writeFile(tmp, `${JSON.stringify(entry.state, null, 2)}\n`, { mode: 0o600 });
    await rename(tmp, target);
  }

  async appendReceipt(entry, record) {
    const dir = this.dirFor(entry.keyid);
    await appendFile(join(dir, "receipts.jsonl"), `${JSON.stringify(record)}\n`, { mode: 0o600 });
  }

  async saveSpool(entry) {
    const dir = this.dirFor(entry.keyid);
    const tmp = join(dir, `spool.jsonl.${process.pid}.${Date.now()}.tmp`);
    const target = join(dir, "spool.jsonl");
    const content = entry.spool.map(item => JSON.stringify(item)).join("\n") + (entry.spool.length ? "\n" : "");
    await writeFile(tmp, content, { mode: 0o600 });
    await rename(tmp, target);
  }
}
