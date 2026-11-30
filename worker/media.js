// Direct Cloudflare R2 media engine + Edge Cache API + backward-compatible legacy proxy.
//
// Routes:
//   PUT  /api/media/upload/<bucket>/<key>   Authenticated upload directly to R2 (registers in public.media_objects)
//   POST /api/media/sign                    Batch-authorizes private reads via Supabase RPC and returns HMAC-signed R2 URLs
//   POST /api/media/delete                  Deletes caller-owned objects from public.media_objects, R2, and Edge Cache
//   GET  /media/avatars/<key>               Public immutable versioned avatar served directly from Edge Cache / R2
//   GET  /media/<bucket>/<key>?exp=&sig=    Private photo verified locally via HMAC-SHA256, served from Edge Cache / R2 (0 Supabase calls)
//   GET  /media/<bucket>/<key>?origin=      Legacy Supabase Storage proxy fallback (HEAD-verified on R2 hit)

const PRIVATE_BUCKETS = new Set(["moments", "chat", "feed"]);
const ALL_BUCKETS = new Set(["moments", "chat", "feed", "avatars"]);
const ALLOWED_CONTENT_TYPES = new Set(["image/webp", "image/jpeg", "image/png"]);
const BUCKET_MAX_BYTES = {
  moments: 550 * 1024,
  feed: 550 * 1024,
  chat: 450 * 1024,
  avatars: 120 * 1024,
};
const SIGN_TTL_SECONDS = 7 * 24 * 3600;
const AVATAR_KEY_RE = /^(users|groups)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|jpeg|png)$/;
const SAFE_KEY_RE = /^[A-Za-z0-9/_.-]+$/;

const STATIC_ALLOWED_ORIGIN_HOSTS = [
  "jqmkfgmfisjmqizqyyct.supabase.co",
  "nyyqzldznzcmihjwhueb.supabase.co",
  "ighesmnxyzxpnyaxrpdf.supabase.co",
];

const encoder = new TextEncoder();
let cachedSignKey = null;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function getEdgeCache() {
  return typeof caches !== "undefined" && caches?.default ? caches.default : null;
}

function edgeCacheRequest(origin, bucket, key) {
  // Cloudflare Cache API (`caches.default`) only persists entries whose URL belongs to this Worker's zone.
  return new Request(`${origin}/__r2_edge_cache/${bucket}/${key}`, { method: "GET" });
}

function isSafeKey(key) {
  if (!key || key.length < 3 || key.length > 300) return false;
  if (key.startsWith("/") || key.endsWith("/") || key.includes("..") || key.includes("//")) return false;
  return SAFE_KEY_RE.test(key);
}

function allowedOriginHosts(env) {
  const hosts = new Set(STATIC_ALLOWED_ORIGIN_HOSTS);
  if (env?.SUPABASE_URL) {
    try {
      hosts.add(new URL(env.SUPABASE_URL).hostname);
    } catch { /* ignore invalid env URL */ }
  }
  return hosts;
}

function signingSecret(env) {
  return env?.MEDIA_SIGNING_SECRET || env?.CRYPTO_DB_GATEWAY_SECRET || "";
}

function base64urlEncode(buffer) {
  let binary = "";
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64urlDecode(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function hmacKeyFor(secret) {
  if (cachedSignKey?.secret === secret) return cachedSignKey.key;
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
  cachedSignKey = { secret, key };
  return key;
}

export async function signMediaToken(secret, bucket, key, exp) {
  const cryptoKey = await hmacKeyFor(secret);
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(`v1:${bucket}:${key}:${exp}`));
  return base64urlEncode(sig);
}

export async function verifyMediaToken(secret, bucket, key, expStr, sigStr, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!secret || !expStr || !sigStr) return false;
  if (!/^\d{10,12}$/.test(expStr)) return false;
  const exp = Number(expStr);
  if (!Number.isSafeInteger(exp) || exp <= nowSeconds) return false;
  const sigBytes = base64urlDecode(sigStr);
  if (!sigBytes || sigBytes.byteLength !== 32) return false;
  const cryptoKey = await hmacKeyFor(secret);
  return crypto.subtle.verify("HMAC", cryptoKey, sigBytes, encoder.encode(`v1:${bucket}:${key}:${exp}`));
}

function extractBearer(request) {
  const auth = request.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return "";
  return auth.slice(7).trim();
}

function checkSameSite(request) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;
  return true;
}

async function supabaseRpc(env, token, name, args) {
  if (!env?.SUPABASE_URL || !env?.SUPABASE_PUBLISHABLE_KEY) {
    return { ok: false, status: 503, error: "supabase_not_configured" };
  }
  let res;
  try {
    res = await fetch(`${env.SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(args),
    });
  } catch {
    return { ok: false, status: 502, error: "database_unavailable" };
  }

  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }

  if (!res.ok) {
    const message = String(data?.message ?? data?.error_description ?? "rpc_failed");
    const status = res.status === 401 ? 401 : /daily upload limit/i.test(message) ? 429 : res.status === 403 || /not allowed|not authenticated|permission denied/i.test(message) ? 403 : res.status === 400 || /invalid/i.test(message) ? 400 : 502;
    return { ok: false, status, error: message };
  }
  return { ok: true, status: 200, data };
}

function buildClientHeaders(contentType, { isPublic, cacheStatus }) {
  return {
    "Content-Type": contentType || "image/webp",
    "Cache-Control": isPublic ? "public, max-age=31536000, immutable" : "private, max-age=604800, immutable",
    "X-Cache": cacheStatus,
    "X-Content-Type-Options": "nosniff",
  };
}

async function serveFromR2WithEdgeCache(origin, bucket, key, env, ctx, { isPublic }) {
  const edgeCache = getEdgeCache();
  const cacheReq = edgeCacheRequest(origin, bucket, key);

  if (edgeCache) {
    try {
      const hit = await edgeCache.match(cacheReq);
      if (hit) {
        const contentType = hit.headers.get("Content-Type") || "image/webp";
        return new Response(hit.body, {
          status: 200,
          headers: buildClientHeaders(contentType, { isPublic, cacheStatus: "EDGE-HIT" }),
        });
      }
    } catch { /* edge cache unavailable; continue to R2 */ }
  }

  if (!env?.MEDIA) return json({ error: "r2_not_configured" }, 503);

  let object = null;
  try {
    object = await env.MEDIA.get(`${bucket}/${key}`);
  } catch {
    return json({ error: "media_storage_error" }, 502);
  }
  if (!object) return json({ error: "Not found" }, 404);

  const meta = new Headers();
  if (typeof object.writeHttpMetadata === "function") object.writeHttpMetadata(meta);
  const contentType = meta.get("Content-Type") || "image/webp";

  let clientBody = object.body;
  if (edgeCache && object.body && typeof object.body.tee === "function") {
    const [forClient, forEdge] = object.body.tee();
    clientBody = forClient;
    const edgeResponse = new Response(forEdge, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": isPublic ? "public, max-age=31536000, immutable" : "public, max-age=604800, immutable",
      },
    });
    ctx.waitUntil(edgeCache.put(cacheReq, edgeResponse).catch(() => undefined));
  }

  return new Response(clientBody, {
    status: 200,
    headers: buildClientHeaders(contentType, { isPublic, cacheStatus: "R2-HIT" }),
  });
}

/** Handles `/api/media/*` authenticated upload, batch signing, and deletion against Cloudflare R2. */
export async function handleMediaApi(request, env, ctx) {
  if (!checkSameSite(request)) return json({ error: "cross_site_forbidden" }, 403);

  const url = new URL(request.url);
  const sub = url.pathname.slice("/api/media/".length);

  if (!env?.MEDIA) return json({ error: "r2_not_configured" }, 503);

  const token = extractBearer(request);
  if (!token) return json({ error: "unauthorized" }, 401);

  // 1. Direct upload: PUT /api/media/upload/<bucket>/<key>
  if (request.method === "PUT" && sub.startsWith("upload/")) {
    const rest = sub.slice("upload/".length);
    const slash = rest.indexOf("/");
    if (slash < 1) return json({ error: "bad_media_path" }, 400);
    const bucket = rest.slice(0, slash);
    const key = rest.slice(slash + 1);

    if (!ALL_BUCKETS.has(bucket) || !isSafeKey(key)) {
      return json({ error: "invalid_media_path" }, 400);
    }
    if (bucket === "avatars" && !AVATAR_KEY_RE.test(key)) {
      return json({ error: "invalid_avatar_path" }, 400);
    }

    const contentType = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
      return json({ error: "unsupported_media_type" }, 415);
    }

    const maxBytes = BUCKET_MAX_BYTES[bucket];
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (declaredLength > maxBytes) return json({ error: "file_too_large" }, 413);

    const bytes = await request.arrayBuffer();
    if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) {
      return json({ error: bytes.byteLength === 0 ? "empty_file" : "file_too_large" }, bytes.byteLength === 0 ? 400 : 413);
    }

    // Authorize & register metadata in Postgres before writing to R2 (1 tiny RPC).
    const registered = await supabaseRpc(env, token, "register_media_object", {
      p_bucket: bucket,
      p_path: key,
    });
    if (!registered.ok) return json({ error: registered.error }, registered.status);

    try {
      await env.MEDIA.put(`${bucket}/${key}`, bytes, {
        httpMetadata: {
          contentType,
          cacheControl: "public, max-age=31536000, immutable",
        },
      });
    } catch {
      // Roll back metadata row if R2 write fails.
      ctx.waitUntil(
        supabaseRpc(env, token, "delete_media_objects", { p_bucket: bucket, p_paths: [key] }).catch(() => undefined),
      );
      return json({ error: "r2_write_failed" }, 502);
    }

    return json({
      ok: true,
      bucket,
      path: key,
      url: bucket === "avatars" ? `/media/avatars/${key}` : null,
    });
  }

  // 2. Batch sign private read URLs: POST /api/media/sign
  if (request.method === "POST" && sub === "sign") {
    const secret = signingSecret(env);
    if (!secret) return json({ error: "media_signing_not_configured" }, 503);

    let body;
    try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
    const bucket = body?.bucket;
    const rawPaths = Array.isArray(body?.paths) ? body.paths : null;
    if (!PRIVATE_BUCKETS.has(bucket) || !rawPaths) return json({ error: "invalid_request" }, 400);

    const paths = [...new Set(rawPaths.filter(p => typeof p === "string" && isSafeKey(p)).slice(0, 200))];
    if (!paths.length) return json({ urls: {}, expiresAt: Date.now() + SIGN_TTL_SECONDS * 1000 });

    const authz = await supabaseRpc(env, token, "authorize_media_reads", {
      p_bucket: bucket,
      p_paths: paths,
    });
    if (!authz.ok) return json({ error: authz.error }, authz.status);

    const allowed = Array.isArray(authz.data) ? authz.data : [];
    const exp = Math.floor(Date.now() / 1000) + SIGN_TTL_SECONDS;
    const urls = {};
    for (const path of allowed) {
      if (typeof path !== "string" || !isSafeKey(path)) continue;
      const sig = await signMediaToken(secret, bucket, path, exp);
      urls[path] = `/media/${bucket}/${path}?exp=${exp}&sig=${sig}`;
    }

    return json({ urls, expiresAt: exp * 1000 });
  }

  // 3. Delete caller-owned media: POST /api/media/delete
  if (request.method === "POST" && sub === "delete") {
    let body;
    try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
    const bucket = body?.bucket;
    const rawPaths = Array.isArray(body?.paths) ? body.paths : null;
    if (!ALL_BUCKETS.has(bucket) || !rawPaths) return json({ error: "invalid_request" }, 400);

    const paths = [...new Set(rawPaths.filter(p => typeof p === "string" && isSafeKey(p)).slice(0, 100))];
    if (!paths.length) return json({ ok: true, deleted: [] });

    const authz = await supabaseRpc(env, token, "delete_media_objects", {
      p_bucket: bucket,
      p_paths: paths,
    });
    if (!authz.ok) return json({ error: authz.error }, authz.status);

    const deleted = Array.isArray(authz.data) ? authz.data.filter(p => typeof p === "string" && isSafeKey(p)) : [];
    if (deleted.length) {
      const r2Keys = deleted.map(path => `${bucket}/${path}`);
      if (typeof env.MEDIA.delete === "function") {
        await env.MEDIA.delete(r2Keys).catch(() => undefined);
      }
      const edgeCache = getEdgeCache();
      if (edgeCache) {
        ctx.waitUntil(
          Promise.all(deleted.map(path => edgeCache.delete(edgeCacheRequest(url.origin, bucket, path)).catch(() => undefined))),
        );
      }
    }

    return json({ ok: true, deleted });
  }

  return json({ error: "Not found" }, 404);
}

/**
 * Handles `GET /media/<bucket>/<key>`:
 * 1. `/media/avatars/<key>`: immutable versioned avatars straight from Edge Cache / R2 (0 Supabase calls).
 * 2. `/media/<bucket>/<key>?exp=<ts>&sig=<hmac>`: direct R2 private photos verified locally via HMAC (0 Supabase calls).
 * 3. `/media/<bucket>/<key>?origin=<supabase_signed_url>`: legacy proxy fallback with R2 + Edge Cache.
 */
export async function handleMedia(request, env, ctx) {
  const url = new URL(request.url);
  const rest = url.pathname.slice("/media/".length);
  const slash = rest.indexOf("/");
  if (slash < 1) return json({ error: "Bad media path" }, 400);

  const bucket = rest.slice(0, slash);
  const key = rest.slice(slash + 1);
  if (!key || !ALL_BUCKETS.has(bucket) || !isSafeKey(key)) {
    return json({ error: "Invalid media bucket or path" }, 400);
  }

  // Mode 1: Immutable versioned avatars (0 Supabase calls, 1-year Edge + Browser cache).
  if (bucket === "avatars") {
    if (!AVATAR_KEY_RE.test(key)) return json({ error: "Invalid media bucket or path" }, 400);
    return serveFromR2WithEdgeCache(url.origin, bucket, key, env, ctx, { isPublic: true });
  }

  // Mode 2: Direct R2 HMAC-signed private media (0 Supabase calls on every read!).
  const exp = url.searchParams.get("exp");
  const sig = url.searchParams.get("sig");
  if (exp !== null || sig !== null) {
    const secret = signingSecret(env);
    const valid = await verifyMediaToken(secret, bucket, key, exp, sig);
    if (!valid) return json({ error: "Unauthorized media access" }, 403);
    return serveFromR2WithEdgeCache(url.origin, bucket, key, env, ctx, { isPublic: false });
  }

  // Mode 3: Legacy Supabase signed-URL proxy fallback (backward compatible).
  const origin = url.searchParams.get("origin");
  if (!origin) return json({ error: "Missing origin parameter" }, 400);

  let originUrl;
  try {
    originUrl = new URL(origin);
  } catch {
    return json({ error: "Invalid origin URL" }, 400);
  }

  if (originUrl.protocol !== "https:" || !allowedOriginHosts(env).has(originUrl.hostname)) {
    return json({ error: "Untrusted origin host" }, 403);
  }

  const expectedPath = `/storage/v1/object/sign/${bucket}/${key}`;
  if (originUrl.pathname !== expectedPath || !originUrl.searchParams.get("token")) {
    return json({ error: "Origin path or token mismatch" }, 403);
  }

  const r2Key = `${bucket}/${key}`;
  const edgeCache = getEdgeCache();
  const cacheReq = edgeCacheRequest(url.origin, bucket, key);

  // 3a. Try R2 cache first, then Edge Cache, verifying signature via lightweight HEAD (~200 B).
  let cached = null;
  if (env?.MEDIA) {
    try { cached = await env.MEDIA.get(r2Key); } catch { cached = null; }
  }
  let edgeHit = null;
  if (!cached && edgeCache) {
    try { edgeHit = await edgeCache.match(cacheReq); } catch { edgeHit = null; }
  }

  if (cached || edgeHit) {
    try {
      const authCheck = await fetch(origin, { method: "HEAD" });
      if (!authCheck.ok) return json({ error: "Unauthorized media access" }, 403);
    } catch {
      return json({ error: "Authorization verification failed" }, 502);
    }

    if (cached) {
      const headers = new Headers();
      if (typeof cached.writeHttpMetadata === "function") cached.writeHttpMetadata(headers);
      headers.set("Cache-Control", "private, max-age=604800, immutable");
      headers.set("X-Cache", "HIT");
      headers.set("X-Content-Type-Options", "nosniff");
      return new Response(cached.body, { headers });
    }

    const contentType = edgeHit.headers.get("Content-Type") || "image/webp";
    return new Response(edgeHit.body, {
      status: 200,
      headers: buildClientHeaders(contentType, { isPublic: false, cacheStatus: "EDGE-HIT" }),
    });
  }

  // 3b. Cache miss — fetch from Supabase Storage signed URL, then backfill R2 / Edge Cache.
  let upstream;
  try {
    upstream = await fetch(origin);
  } catch {
    return json({ error: "Upstream fetch failed" }, 502);
  }

  if (!upstream.ok) {
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        "Content-Type": upstream.headers.get("Content-Type") || "application/json",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const contentType = upstream.headers.get("Content-Type") || "image/jpeg";
  let forClient = upstream.body;

  if (env?.MEDIA && upstream.body && typeof upstream.body.tee === "function") {
    const [clientStream, r2Stream] = upstream.body.tee();
    forClient = clientStream;
    ctx.waitUntil(
      env.MEDIA.put(r2Key, r2Stream, { httpMetadata: { contentType } }).catch(() => undefined),
    );
  } else if (edgeCache && upstream.body && typeof upstream.body.tee === "function") {
    const [clientStream, edgeStream] = upstream.body.tee();
    forClient = clientStream;
    ctx.waitUntil(
      edgeCache.put(
        cacheReq,
        new Response(edgeStream, {
          status: 200,
          headers: { "Content-Type": contentType, "Cache-Control": "public, max-age=604800, immutable" },
        }),
      ).catch(() => undefined),
    );
  }

  return new Response(forClient, {
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "private, max-age=604800, immutable",
      "X-Cache": "MISS",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** Background cron sweeper: deletes stale/unreferenced R2 objects reported by `orphan_r2_media_files`. */
export async function sweepOrphanR2Media(env) {
  if (!env?.MEDIA || !env?.SUPABASE_URL || !env?.SUPABASE_SERVICE_ROLE_KEY) return 0;
  const base = env.SUPABASE_URL.replace(/\/+$/, "");
  const headers = {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  const res = await fetch(`${base}/rest/v1/rpc/orphan_r2_media_files`, {
    method: "POST",
    headers,
    body: JSON.stringify({ p_limit: 200 }),
  });
  if (!res.ok) return 0;
  const rows = await res.json();
  if (!Array.isArray(rows) || !rows.length) return 0;

  const byBucket = new Map();
  for (const row of rows) {
    if (!ALL_BUCKETS.has(row?.bucket) || !isSafeKey(row?.path)) continue;
    const list = byBucket.get(row.bucket) ?? [];
    list.push(row.path);
    byBucket.set(row.bucket, list);
  }

  let removed = 0;
  for (const [bucket, paths] of byBucket) {
    if (typeof env.MEDIA.delete === "function") {
      await env.MEDIA.delete(paths.map(path => `${bucket}/${path}`));
    }
    await fetch(`${base}/rest/v1/rpc/delete_r2_media_object_rows`, {
      method: "POST",
      headers,
      body: JSON.stringify({ p_bucket: bucket, p_paths: paths }),
    });
    removed += paths.length;
  }
  return removed;
}
