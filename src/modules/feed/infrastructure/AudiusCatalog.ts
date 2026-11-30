import { type FreeCatalog, type FreeTrack } from "../domain/music";

const audiusId = /^[A-Za-z0-9]{4,16}$/;
const cidInArt = /\/content\/(Qm[1-9A-HJ-NP-Za-km-z]{44})\/\d+x\d+\.jpg$/;

/**
 * The cover Audius named, rebuilt on Audius's own content node. A picture on any other server is dropped:
 * the stored post must not be able to load an image from wherever a search result points.
 */
export function coverOnAudius(artwork: unknown): string | null {
  if (!artwork || typeof artwork !== "object") return null;
  const raw = (artwork as Record<string, unknown>)["480x480"];
  const cid = typeof raw === "string" ? cidInArt.exec(raw)?.[1] : undefined;
  return cid ? `https://creatornode.audius.co/content/${cid}/480x480.jpg` : null;
}

/**
 * Free, streamable tracks for a few words. Audius's public catalog needs no key. A track that cannot
 * be streamed, or whose id is not an id, is left out. Rejects when the catalog does not answer.
 */
export async function searchFreeTracks(query: string, ask: typeof fetch = fetch): Promise<FreeTrack[]> {
  const words = query.trim().slice(0, 80);
  if (words.length < 2) return [];
  const answer = await ask(`https://discoveryprovider.audius.co/v1/tracks/search?query=${encodeURIComponent(words)}&limit=12&app_name=gnouht`, {
    credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(8_000),
  });
  if (!answer.ok) throw new Error("audius unavailable");
  const body = await answer.json() as { data?: unknown };
  const rows = Array.isArray(body.data) ? body.data : [];
  const found: FreeTrack[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    if (item.is_streamable !== true || item.is_stream_gated === true) continue;
    if (typeof item.id !== "string" || !audiusId.test(item.id)) continue;
    const title = typeof item.title === "string" ? item.title.trim().slice(0, 200) : "";
    if (!title) continue;
    const user = item.user as Record<string, unknown> | undefined;
    const artist = typeof user?.name === "string" ? user.name.trim().slice(0, 200) : "";
    found.push({ provider: "audius", id: item.id, title, artist, cover: coverOnAudius(item.artwork) });
    if (found.length === 8) break;
  }
  return found;
}

/** The public Audius catalog. The screen asks this through the module, never the network itself. */
export class AudiusCatalog implements FreeCatalog {
  constructor(private readonly ask: typeof fetch = fetch) {}
  search(query: string): Promise<FreeTrack[]> { return searchFreeTracks(query, this.ask); }
}
