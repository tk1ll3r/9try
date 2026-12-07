import { createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { sanitizeForIngest, shouldKeepEvent, signIngestBatch, verifyReceiptJws } from "./signer.mjs";
import { SourceStateStore } from "./state.mjs";

// Topic 09 Lab Signed Log Forwarder (Org 2 -> CryptoTrust SOC, Spec §B).
//
// Receives NDJSON / JSON events from Vector on POST /ingest, maintains ONE independent Ed25519 key
// per source, enforces allow-sampling (100% deny kept) to fit Cloudflare/Supabase Free tier, signs
// each batch with RFC 9421 + RFC 9530 (tag="soc-ingest-v1"), verifies the returned soc-receipt+jwt
// against /.well-known/soc-keys.json, persists seq/digest/receipts in `.lab-data/soc/`, and retries
// transient errors with bounded exponential backoff.
//
// This is the ONLY component in labs/topic09/ permitted to talk to a non-loopback production URL.

const MAX_BATCH_EVENTS = 200;
const MAX_BATCH_BYTES = 56 * 1024; // Safety margin under 64 KiB server limit
const MAX_SPOOL_BATCHES = 500;
const BASE_BACKOFF_MS = 2_000;
const MAX_BACKOFF_MS = 300_000;

export function createForwarder({
  stateDir,
  ingestUrl,
  socKeysUrl = null,
  ingestToken = "topic09-local-forwarder-token",
  keyidPrefix = "lab",
  allowSampleRate = 0.2,
  flushIntervalMs = 120_000,
  fetchImpl = globalThis.fetch,
  random = Math.random,
} = {}) {
  const store = new SourceStateStore(stateDir, { keyidPrefix });
  let cachedJwks = null;
  let jwksFetchedAt = 0;

  async function loadSocJwks() {
    if (!socKeysUrl) return null;
    if (cachedJwks && Date.now() - jwksFetchedAt < 5 * 60_000) return cachedJwks;
    const res = await fetchImpl(socKeysUrl, { headers: { accept: "application/json" } });
    if (!res.ok) return cachedJwks;
    cachedJwks = await res.json();
    jwksFetchedAt = Date.now();
    return cachedJwks;
  }

  async function enqueueEvents(rawEvents) {
    let accepted = 0;
    let sampledOut = 0;
    const touched = new Set();

    for (const raw of rawEvents) {
      if (!raw || typeof raw !== "object") continue;
      const sourceName = raw.source || "lab";
      const entry = await store.ensureSource(sourceName);
      entry.stats.received += 1;

      const clean = sanitizeForIngest(raw, entry.source);
      if (!shouldKeepEvent(clean, { allowSampleRate, random })) {
        entry.stats.sampled_out += 1;
        sampledOut += 1;
        continue;
      }
      entry.buffer.push(clean);
      accepted += 1;
      touched.add(entry);
    }

    // Immediate flush if any source hit the max batch size cap
    for (const entry of touched) {
      if (entry.buffer.length >= MAX_BATCH_EVENTS) {
        await flushSource(entry);
      }
    }

    return { accepted, sampled_out: sampledOut };
  }

  function sliceNextBatch(events) {
    const batch = [];
    let approxBytes = 256;
    while (events.length > 0 && batch.length < MAX_BATCH_EVENTS) {
      const next = events[0];
      const size = Buffer.byteLength(JSON.stringify(next), "utf8") + 2;
      if (batch.length > 0 && approxBytes + size > MAX_BATCH_BYTES) break;
      batch.push(events.shift());
      approxBytes += size;
    }
    return batch;
  }

  async function sendBatch(entry, events, { allowResync = true } = {}) {
    if (!ingestUrl) {
      // Offline/local-only mode: spool safely without failing
      entry.spool.push({ events, queued_at: new Date().toISOString() });
      if (entry.spool.length > MAX_SPOOL_BATCHES) entry.spool.shift();
      await store.saveSpool(entry);
      return { ok: false, reason: "ingest_url_unconfigured" };
    }

    const seq = entry.state.seq + 1;
    const prevDigest = entry.state.prev_batch_digest;
    const signed = await signIngestBatch({
      url: ingestUrl,
      keyid: entry.keyid,
      privateKey: entry.privateKey,
      alg: entry.alg,
      seq,
      prevBatchDigest: prevDigest,
      events,
    });

    let res;
    let body = null;
    try {
      res = await fetchImpl(signed.url, {
        method: "POST",
        headers: signed.headers,
        body: signed.rawBody,
        signal: AbortSignal.timeout(10_000),
      });
      body = await res.json().catch(() => null);
    } catch (err) {
      entry.stats.failed_attempts += 1;
      return { ok: false, retryable: true, reason: `network:${err?.message ?? "error"}` };
    }

    if (res.status === 202 && body) {
      let receiptVerified = null;
      if (socKeysUrl && body.receipt) {
        const jwks = await loadSocJwks();
        if (jwks) {
          const check = verifyReceiptJws(body.receipt, jwks, {
            expectedKeyid: entry.keyid,
            expectedSeq: seq,
            expectedBatchDigest: signed.batchDigest,
          });
          receiptVerified = check.ok;
          if (!check.ok) {
            process.stderr.write(`forwarder_receipt_invalid keyid=${entry.keyid} seq=${seq} reason=${check.reason}\n`);
          }
        }
      }

      entry.state = {
        seq,
        prev_batch_digest: signed.batchDigest,
        updated_at: new Date().toISOString(),
        last_receipt_verified: receiptVerified,
      };
      entry.backoffMs = 0;
      entry.nextRetryAt = 0;
      entry.stats.sent_batches += 1;
      entry.stats.accepted_events += Number(body.accepted ?? events.length);
      entry.stats.rejected_events += Array.isArray(body.rejected) ? body.rejected.length : 0;

      await store.saveState(entry);
      await store.appendReceipt(entry, {
        received_at: new Date().toISOString(),
        keyid: entry.keyid,
        seq,
        batch_digest: signed.batchDigest,
        accepted: body.accepted ?? events.length,
        rejected: body.rejected ?? [],
        receipt: body.receipt ?? null,
        receipt_verified: receiptVerified,
      });
      return { ok: true, seq, body, receipt_verified: receiptVerified };
    }

    // 409 seq_mismatch / prev_digest_mismatch: resync from authoritative server hint and retry once
    if (res.status === 409 && allowResync && Number.isSafeInteger(body?.expected_seq) && body.expected_seq >= 1) {
      entry.state = {
        seq: body.expected_seq - 1,
        prev_batch_digest: typeof body.expected_prev_digest === "string" ? body.expected_prev_digest : "",
        updated_at: new Date().toISOString(),
      };
      await store.saveState(entry);
      return sendBatch(entry, events, { allowResync: false });
    }

    entry.stats.failed_attempts += 1;
    const retryable = res.status === 429 || res.status >= 500;
    return { ok: false, retryable, status: res.status, error: body?.error ?? `http_${res.status}` };
  }

  async function flushSource(entry, { force = false } = {}) {
    if (!force && entry.nextRetryAt && Date.now() < entry.nextRetryAt) {
      return { skipped: "backoff" };
    }

    // Drain spooled batches first (oldest first)
    while (entry.spool.length > 0) {
      const oldest = entry.spool[0];
      const result = await sendBatch(entry, oldest.events);
      if (result.ok) {
        entry.spool.shift();
        await store.saveSpool(entry);
      } else {
        if (result.retryable) {
          entry.backoffMs = Math.min(entry.backoffMs ? entry.backoffMs * 2 : BASE_BACKOFF_MS, MAX_BACKOFF_MS);
          entry.nextRetryAt = Date.now() + entry.backoffMs;
        }
        return result;
      }
    }

    // Drain live buffer
    let sent = 0;
    while (entry.buffer.length > 0) {
      const batch = sliceNextBatch(entry.buffer);
      const result = await sendBatch(entry, batch);
      if (result.ok) {
        sent += 1;
      } else {
        if (result.retryable) {
          entry.spool.push({ events: batch, queued_at: new Date().toISOString() });
          if (entry.spool.length > MAX_SPOOL_BATCHES) entry.spool.shift();
          await store.saveSpool(entry);
          entry.backoffMs = Math.min(entry.backoffMs ? entry.backoffMs * 2 : BASE_BACKOFF_MS, MAX_BACKOFF_MS);
          entry.nextRetryAt = Date.now() + entry.backoffMs;
        }
        return { ok: false, sent, ...result };
      }
    }
    return { ok: true, sent };
  }

  async function flushAll({ force = false } = {}) {
    const results = {};
    for (const entry of store.sources.values()) {
      results[entry.keyid] = await flushSource(entry, { force });
    }
    return results;
  }

  function health() {
    const sources = {};
    for (const entry of store.sources.values()) {
      sources[entry.keyid] = {
        source: entry.source,
        alg: entry.alg,
        public_jwk: entry.publicJwk,
        seq: entry.state.seq,
        buffered: entry.buffer.length,
        spooled: entry.spool.length,
        stats: entry.stats,
      };
    }
    return { ok: true, ingest_url: ingestUrl ?? null, allow_sample_rate: allowSampleRate, flush_interval_ms: flushIntervalMs, sources };
  }

  function parseBody(raw) {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[")) {
      const arr = JSON.parse(trimmed);
      return Array.isArray(arr) ? arr : [arr];
    }
    // NDJSON (one JSON object per line) or single JSON object
    if (trimmed.includes("\n")) {
      return trimmed.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
    }
    return [JSON.parse(trimmed)];
  }

  function createHttpServer() {
    let timer = null;
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://forwarder.local");
      const send = (status, data) => {
        res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
        res.end(JSON.stringify(data));
      };

      if (req.method === "GET" && url.pathname === "/health") {
        return send(200, health());
      }

      const auth = req.headers.authorization ?? "";
      if (ingestToken && auth !== `Bearer ${ingestToken}`) {
        return send(401, { error: "unauthorized" });
      }

      if (req.method === "POST" && url.pathname === "/flush") {
        const results = await flushAll({ force: true });
        return send(200, { ok: true, results });
      }

      if (req.method === "POST" && url.pathname === "/ingest") {
        const chunks = [];
        let total = 0;
        for await (const chunk of req) {
          total += chunk.length;
          if (total > 2 * 1024 * 1024) return send(413, { error: "payload_too_large" });
          chunks.push(chunk);
        }
        try {
          const events = parseBody(Buffer.concat(chunks).toString("utf8"));
          const resIngest = await enqueueEvents(events);
          return send(202, resIngest);
        } catch {
          return send(400, { error: "invalid_ndjson" });
        }
      }

      return send(404, { error: "not_found" });
    });

    server.on("listening", () => {
      if (flushIntervalMs > 0) {
        timer = setInterval(() => {
          void flushAll().catch(err => process.stderr.write(`forwarder_flush_error=${err?.message}\n`));
        }, flushIntervalMs);
        timer.unref?.();
      }
    });
    server.on("close", () => {
      if (timer) clearInterval(timer);
    });
    return server;
  }

  return { store, enqueueEvents, flushSource, flushAll, health, createHttpServer };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 9100);
  const stateDir = resolve(process.env.SOC_STATE_DIR ?? "/lab-data/soc");
  const ingestUrl = process.env.SOC_INGEST_URL || null;
  const socKeysUrl = process.env.SOC_KEYS_URL || (ingestUrl ? `${new URL(ingestUrl).origin}/crypto/api/.well-known/soc-keys.json` : null);
  const allowSampleRate = Number(process.env.ALLOW_SAMPLE_RATE ?? 0.2);
  const flushIntervalMs = Number(process.env.FLUSH_INTERVAL_SECONDS ?? 120) * 1000;
  const keyidPrefix = process.env.SOC_KEYID_PREFIX ?? "lab";
  const ingestToken = process.env.FORWARDER_TOKEN ?? "topic09-local-forwarder-token";

  const fwd = createForwarder({ stateDir, ingestUrl, socKeysUrl, ingestToken, keyidPrefix, allowSampleRate, flushIntervalMs });
  const server = fwd.createHttpServer();
  server.listen(port, "0.0.0.0", () => {
    process.stdout.write(`Topic 09 signed log forwarder listening on ${port} (ingest=${ingestUrl ?? "spool-only"})\n`);
  });
}
