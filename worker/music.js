// Hot songs for the Home composer. Deezer's public catalog needs no key and gives a 30-second
// preview, which is the piece a browser may play. The playlist is Deezer's own "TikTok Hits World".
// Nothing here accepts an address from the caller: search words and a numeric id only.

const TIKTOK_PLAYLIST = "4403076402";
const coverHash = /\/images\/cover\/([0-9a-f]{32})\//;

function json(data, status = 200, cache = "no-store") {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": cache },
  });
}

/** One track, rebuilt so a catalog answer cannot point the app at another host. */
export function deezerTrack(row) {
  if (!row || typeof row !== "object") return null;
  const id = typeof row.id === "number" ? String(row.id) : typeof row.id === "string" ? row.id : "";
  if (!/^\d{1,12}$/.test(id)) return null;
  const title = typeof row.title === "string" ? row.title.trim().slice(0, 200) : "";
  if (!title) return null;
  const named = row.artist && typeof row.artist === "object" ? row.artist.name : row.artist;
  const artist = typeof named === "string" ? named.trim().slice(0, 200) : "";
  const album = row.album && typeof row.album === "object" ? row.album : null;
  const raw = album?.cover_medium || album?.cover || row.cover;
  const hash = typeof raw === "string" ? coverHash.exec(raw)?.[1] : undefined;
  return {
    id, title, artist,
    cover: hash ? `https://cdn-images.dzcdn.net/images/cover/${hash}/250x250-000000-80-0-0.jpg` : null,
  };
}

/** A preview address on Deezer's own preview host, or null. */
export function deezerPreviewUrl(value) {
  if (typeof value !== "string" || value.length > 600) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.hostname !== "cdnt-preview.dzcdn.net" || !url.pathname.startsWith("/api/1/")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function tracksFrom(body, limit) {
  const rows = body && Array.isArray(body.data) ? body.data : [];
  const found = [];
  for (const row of rows) {
    const track = deezerTrack(row);
    if (!track) continue;
    found.push(track);
    if (found.length === limit) break;
  }
  return found;
}

/**
 * Deezer's answer to `address`, or null when it cannot be reached, does not answer in JSON, or reports an
 * error of its own. Deezer says "quota exceeded" and "no such track" with status 200 and an `error` object,
 * which must not be read as an empty list.
 */
async function deezer(ask, address) {
  try {
    const answer = await ask(address, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(6_000) });
    if (!answer.ok) return null;
    const body = await answer.json();
    return body && typeof body === "object" && !body.error ? body : null;
  } catch {
    return null;
  }
}

/**
 * An answer kept at the edge for as long as its Cache-Control says, so that many phones asking for the same
 * shelf are one question to Deezer. `key` is the address the answer is kept under. Without a cache (a test,
 * a local run) the answer is made every time. Only a good answer is kept.
 */
async function kept(context, key, make) {
  const cache = context?.cache;
  if (cache) {
    try {
      const hit = await cache.match(key);
      if (hit) return hit;
    } catch { /* A cache that does not answer is no reason to fail. */ }
  }
  const response = await make();
  if (cache && response.status === 200) {
    const stored = cache.put(key, response.clone()).catch(() => undefined);
    if (context.waitUntil) context.waitUntil(stored); else await stored;
  }
  return response;
}

/**
 * GET /api/music/hot, /api/music/search?q=, /api/music/preview?id=
 * `ask` is fetch. The handler never follows a caller-supplied host. `context` may carry the edge cache
 * and the request's `waitUntil`.
 */
export async function handleMusic(request, ask = fetch, context = undefined) {
  const url = new URL(request.url);
  if (request.method !== "GET") return json({ error: "Not found" }, 404);
  // The route is for the app's own pages. A browser on another site says so in this header; the app's page
  // says "same-origin" and an address typed by hand "none".
  const site = request.headers.get("Sec-Fetch-Site");
  if (site && site !== "same-origin" && site !== "none") return json({ error: "Forbidden" }, 403);
  const kind = url.pathname.slice("/api/music/".length);
  if (kind === "hot") {
    return kept(context, `${url.origin}/api/music/hot`, async () => {
      const body = await deezer(ask, `https://api.deezer.com/playlist/${TIKTOK_PLAYLIST}/tracks?limit=24`);
      if (!body) return json({ error: "unavailable" }, 502);
      return json({ tracks: tracksFrom(body, 18) }, 200, "public, max-age=1800");
    });
  }
  if (kind === "search") {
    const words = (url.searchParams.get("q") ?? "").trim().slice(0, 80);
    if (words.length < 2) return json({ tracks: [] });
    return kept(context, `${url.origin}/api/music/search?q=${encodeURIComponent(words.toLowerCase())}`, async () => {
      const body = await deezer(ask, `https://api.deezer.com/search/track?q=${encodeURIComponent(words)}&limit=12`);
      if (!body) return json({ error: "unavailable" }, 502);
      return json({ tracks: tracksFrom(body, 8) }, 200, "public, max-age=300");
    });
  }
  if (kind === "preview") {
    const id = url.searchParams.get("id") ?? "";
    if (!/^\d{1,12}$/.test(id)) return json({ error: "Not found" }, 404);
    // Never kept: a preview's address stops working after a while.
    const body = await deezer(ask, `https://api.deezer.com/track/${id}`);
    const preview = deezerPreviewUrl(body && body.preview);
    if (!preview) return json({ error: "unavailable" }, 502);
    return json({ url: preview });
  }
  return json({ error: "Not found" }, 404);
}
