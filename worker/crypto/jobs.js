import { block, unblock } from "./guard.js";
import { HttpError, serviceRpc, sha256Hex } from "./http.js";
import { keystore, keystoreEnabled } from "./keystore.js";
import { query as telemetryQuery } from "./telemetry.js";
import { ISSUER } from "./tokens.js";

// Continuous SOC minute tick (P2, migration 0136).
//
// Designed for Cloudflare Workers Free & Supabase Free:
//   - Guarded by env.CRYPTO_SOC_CRON === "on" (default off for safe rollout & instant rollback).
//   - Hard caps: <= 500 edge events flushed per tick, <= 15 subrequests per tick (Free limit is 50).
//   - Never holds a Supabase service_role key: every DB call goes through public.gw(text) as
//     principal `svc:cron` with the service HMAC key.
//   - Each edge batch is additionally signed by CryptoKeyStore (`edge-batch` purpose) so even a
//     leaked HMAC key cannot forge a batch past re-verification.

export const MAX_EVENTS_PER_TICK = 500;
export const MAX_SUBREQUESTS_PER_TICK = 15;
const EDGE_SOURCE_ID = "cf-edge";

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  return Number.isInteger(n) ? Math.min(Math.max(n, min), max) : fallback;
}

export async function edgeBatchDigest(items) {
  const lines = items.map(row => `${row.seq}:${row.prev_hash ?? ""}:${row.row_hash ?? ""}`).join("\n");
  return sha256Hex(lines);
}

/**
 * One minute SOC cron tick:
 *   1. Flush <= 500 chained edge rows -> sign with CryptoKeyStore -> soc_svc_edge_ingest -> /ack
 *   2. Check & sign RFC 6962 STH (refuse & report sth_conflict on fork/shrink -> DB raises H6)
 *   3. Execute pending platform actions within remaining subrequest budget
 *   4. Record worker-cron heartbeat (always reserves 1 subrequest)
 */
export async function runSocCronTick(env, options = {}) {
  const enabled = options.force === true || env?.CRYPTO_SOC_CRON === "on";
  if (!enabled) {
    return { skipped: true, reason: "disabled", subrequests: 0 };
  }

  const startedAt = Date.now();
  const now = Number.isFinite(options.now) ? options.now : startedAt;
  const maxEvents = clampInt(options.maxEvents ?? env?.CRYPTO_SOC_BATCH_LIMIT, MAX_EVENTS_PER_TICK, 1, MAX_EVENTS_PER_TICK);
  const maxSubrequests = clampInt(options.maxSubrequests, MAX_SUBREQUESTS_PER_TICK, 2, MAX_SUBREQUESTS_PER_TICK);
  const requestId = `cron-${startedAt.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  let subrequests = 0;
  const remaining = () => Math.max(0, maxSubrequests - subrequests);
  const track = async (fn, reserveAfter = 1) => {
    if (subrequests + 1 + reserveAfter > maxSubrequests) {
      throw new HttpError(429, "cron_subrequest_budget_exhausted");
    }
    subrequests += 1;
    return fn();
  };

  let flushed = 0;
  let ackedUpto = null;
  let edgeGap = false;
  let sthSigned = false;
  let sthConflict = null;
  let actionsDone = 0;
  let actionsFailed = 0;
  const errors = [];

  // ---- 1. Flush <= 500 chained edge telemetry rows --------------------------------------------------------
  if (env.CRYPTO_TELEMETRY && env.CRYPTO_TELEMETRY_ENABLED !== "false" && remaining() >= 5) {
    try {
      const batch = await track(() => telemetryQuery(env, "/flush", { limit: maxEvents }));
      const items = Array.isArray(batch?.items) ? batch.items.slice(0, maxEvents) : [];
      if (items.length > 0) {
        const digest = await edgeBatchDigest(items);
        let signature = null;
        let kid = null;
        let alg = null;
        if (keystoreEnabled(env) && remaining() >= 4) {
          const signed = await track(() => keystore.sign(env, "edge-batch", {
            iss: ISSUER,
            sub: "edge-batch",
            source_id: EDGE_SOURCE_ID,
            from_seq: items[0].seq,
            to_seq: items.at(-1).seq,
            count: items.length,
            first_prev_hash: items[0].prev_hash ?? "",
            last_hash: items.at(-1).row_hash ?? "",
            digest,
          }));
          signature = signed.jws;
          kid = signed.kid;
          alg = signed.alg;
        }
        const ingested = await track(() => serviceRpc(env, "svc:cron", "soc_svc_edge_ingest", {
          p_source_id: EDGE_SOURCE_ID,
          p_events: items,
          p_batch_digest: digest,
          p_signature: signature,
          p_kid: kid,
          p_alg: alg,
        }, { requestId }));
        flushed = items.length;
        edgeGap = Boolean(ingested?.gap_detected);
        const toSeq = Number(items.at(-1).seq);
        await track(() => telemetryQuery(env, "/ack", { upto_seq: toSeq }));
        ackedUpto = toSeq;
      }
    } catch (error) {
      errors.push(`edge_flush:${error?.code ?? error?.message ?? "error"}`);
    }
  }

  // ---- 2. Sign RFC 6962 Signed Tree Head (STH) ------------------------------------------------------------
  if (keystoreEnabled(env) && remaining() >= 5) {
    try {
      const lastResp = await track(() => keystore.lastSth(env));
      const last = lastResp?.sth ?? null;
      const head = await track(() => serviceRpc(env, "svc:cron", "soc_svc_merkle_head", {
        p_since: last?.tree_size ?? null,
      }, { requestId }));
      const treeSize = Number(head?.tree_size ?? 0);
      if (treeSize > 0 && head?.root_hash && (!last || last.tree_size !== treeSize || last.root_hash !== head.root_hash)) {
        let consistency = Array.isArray(head.consistency) ? head.consistency : [];
        if (last && treeSize > last.tree_size && consistency.length === 0 && remaining() >= 4) {
          const proofResp = await track(() => serviceRpc(env, "svc:cron", "soc_svc_merkle_consistency", {
            p_first: last.tree_size,
            p_second: treeSize,
          }, { requestId }));
          consistency = Array.isArray(proofResp?.consistency) ? proofResp.consistency : [];
        }
        try {
          const signed = await track(() => keystore.signSth(env, {
            tree_size: treeSize,
            root_hash: head.root_hash,
            timestamp_ms: now,
            consistency,
          }));
          await track(() => serviceRpc(env, "svc:cron", "soc_svc_record_sth", {
            p_tree_size: signed.tree_size,
            p_root_hash: signed.sha256_root_hash,
            p_timestamp_ms: signed.timestamp,
            p_signature: signed.tree_head_signature,
            p_kid: signed.kid,
            p_alg: signed.alg,
          }, { requestId }));
          sthSigned = true;
        } catch (error) {
          if (error instanceof HttpError && error.status === 409 && ["tree_shrunk", "root_conflict", "consistency_failed"].includes(error.code)) {
            sthConflict = {
              reason: error.code,
              last_tree_size: last?.tree_size ?? null,
              last_root_hash: last?.root_hash ?? null,
              observed_tree_size: treeSize,
              observed_root_hash: head.root_hash,
            };
          } else {
            throw error;
          }
        }
      }
    } catch (error) {
      errors.push(`sth:${error?.code ?? error?.message ?? "error"}`);
    }
  }

  // ---- 3. Execute pending platform actions within remaining subrequest budget -----------------------------
  // Each action uses 2 subrequests (DO execute + DB result), plus 1 to list pending and 1 reserved for heartbeat.
  const actionCapacity = Math.min(3, Math.floor((remaining() - 2) / 2));
  if (actionCapacity >= 1) {
    try {
      const pending = await track(() => serviceRpc(env, "svc:cron", "soc_svc_pending_platform_actions", {
        p_limit: actionCapacity,
      }, { requestId }));
      const actions = Array.isArray(pending?.items) ? pending.items : [];
      for (const item of actions) {
        if (remaining() < 3) break;
        let ok = false;
        let result = {};
        let errText = null;
        try {
          if (item.action === "guard_block") {
            result = await track(() => block(
              env,
              String(item.target),
              Number(item.params?.seconds ?? 900),
              String(item.params?.reason ?? "soc_platform_action"),
              "soc-cron",
            ));
            ok = Boolean(result?.ok !== false);
          } else if (item.action === "guard_unblock") {
            result = await track(() => unblock(env, String(item.target)));
            ok = Boolean(result?.ok !== false);
          } else {
            errText = `unsupported_action:${item.action}`;
          }
        } catch (error) {
          errText = String(error?.code ?? error?.message ?? "action_failed").slice(0, 200);
        }
        await track(() => serviceRpc(env, "svc:cron", "soc_svc_action_result", {
          p_action_id: item.id,
          p_ok: ok,
          p_result: result ?? {},
          p_error: errText,
        }, { requestId }));
        if (ok) actionsDone += 1;
        else actionsFailed += 1;
      }
    } catch (error) {
      errors.push(`actions:${error?.code ?? error?.message ?? "error"}`);
    }
  }

  // ---- 4. Heartbeat (always executes using the reserved final subrequest) ---------------------------------
  const durationMs = Math.max(0, Date.now() - startedAt);
  const ok = errors.length === 0 && !sthConflict;
  const meta = {
    flushed,
    acked_upto: ackedUpto,
    edge_gap: edgeGap,
    sth_signed: sthSigned,
    actions_done: actionsDone,
    actions_failed: actionsFailed,
    subrequests: subrequests + 1,
    ...(sthConflict ? { sth_conflict: sthConflict } : {}),
  };

  if (remaining() >= 1) {
    try {
      await track(() => serviceRpc(env, "svc:cron", "soc_svc_heartbeat", {
        p_job: "worker-cron",
        p_ok: ok,
        p_duration_ms: durationMs,
        p_meta: meta,
        p_error: errors.length ? errors.join("; ").slice(0, 300) : (sthConflict ? `sth_conflict:${sthConflict.reason}` : null),
      }, { requestId }), 0);
    } catch (error) {
      errors.push(`heartbeat:${error?.code ?? error?.message ?? "error"}`);
    }
  }

  return {
    ok,
    subrequests,
    flushed,
    acked_upto: ackedUpto,
    edge_gap: edgeGap,
    sth_signed: sthSigned,
    sth_conflict: sthConflict,
    actions_done: actionsDone,
    actions_failed: actionsFailed,
    duration_ms: durationMs,
    errors,
  };
}
