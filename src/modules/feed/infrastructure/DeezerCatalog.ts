import { safeDeezerCover, type FreeCatalog, type FreeTrack } from "../domain/music";

const deezerId = /^\d{1,12}$/;

/** A track the music shelf returned, checked again before it can be stored on a post. */
export function trackFromShelf(row: unknown): FreeTrack | null {
  if (!row || typeof row !== "object") return null;
  const item = row as Record<string, unknown>;
  const id = typeof item.id === "number" ? String(item.id) : typeof item.id === "string" ? item.id : "";
  if (!deezerId.test(id)) return null;
  const title = typeof item.title === "string" ? item.title.trim().slice(0, 200) : "";
  if (!title) return null;
  const artist = typeof item.artist === "string" ? item.artist.trim().slice(0, 200) : "";
  return { provider: "deezer", id, title, artist, cover: safeDeezerCover(item.cover) };
}

async function readShelf(path: string, ask: typeof fetch): Promise<FreeTrack[]> {
  const answer = await ask(path, { credentials: "same-origin", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(8_000) });
  if (!answer.ok) throw new Error("music unavailable");
  const body = await answer.json() as { tracks?: unknown };
  const rows = Array.isArray(body.tracks) ? body.tracks : [];
  const found: FreeTrack[] = [];
  for (const row of rows) {
    const track = trackFromShelf(row);
    if (track) found.push(track);
  }
  return found;
}

/** TikTok's current hits, and a search of the same catalog, through the app's own music route. */
export class DeezerCatalog implements FreeCatalog {
  constructor(private readonly ask: typeof fetch = fetch) {}
  hot(): Promise<FreeTrack[]> { return readShelf("/api/music/hot", this.ask); }
  search(query: string): Promise<FreeTrack[]> {
    const words = query.trim().slice(0, 80);
    if (words.length < 2) return Promise.resolve([]);
    return readShelf(`/api/music/search?q=${encodeURIComponent(words)}`, this.ask);
  }
}
