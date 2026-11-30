/** The kinds of thing on Spotify that a post can carry. */
export const musicKinds = ["track", "album", "playlist", "episode", "show", "artist"] as const;
export type MusicKind = typeof musicKinds[number];

/**
 * A piece of music on a post: a reference, never a file. Spotify is named by a pasted link. A free
 * track comes from Audius; its player is built from `id` alone. A chart song is a Deezer id: the
 * cover stays on Deezer's image host, and the 30-second preview is fetched when someone presses play.
 */
export interface Music {
  provider: "spotify" | "audius" | "deezer";
  kind: MusicKind;
  id: string;
  title: string;
  /** The address of the cover, on an allowlisted image server, or null. */
  cover: string | null;
  /** Who performs it. Spotify leaves this out. */
  artist?: string;
}

const idShape = /^[A-Za-z0-9]{22}$/;
const audiusIdShape = /^[A-Za-z0-9]{4,16}$/;
const deezerIdShape = /^\d{1,12}$/;
const coverShape = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.(scdn\.co|spotifycdn\.com)\/[A-Za-z0-9/_.-]+$/;
/** A cover we build ourselves on Audius's content node, never an address a search result handed over. */
const audiusCoverShape = /^https:\/\/creatornode\.audius\.co\/content\/Qm[1-9A-HJ-NP-Za-km-z]{44}\/480x480\.jpg$/;
const deezerCoverShape = /^https:\/\/cdn-images\.dzcdn\.net\/images\/cover\/[0-9a-f]{32}\/250x250-000000-80-0-0\.jpg$/;
const deezerCoverHash = /\/images\/cover\/([0-9a-f]{32})\//;
const isKind = (value: unknown): value is MusicKind => musicKinds.includes(value as MusicKind);

/** A cover address that is on Spotify's image servers, or null. Nothing else is ever loaded as a cover. */
export const safeCover = (address: unknown): string | null =>
  typeof address === "string" && address.length <= 300 && coverShape.test(address) ? address : null;

/** A cover on Audius's own content node, or null. */
export const safeAudiusCover = (address: unknown): string | null =>
  typeof address === "string" && audiusCoverShape.test(address) ? address : null;

/** A cover on Deezer's image host, rebuilt from the hash so the stored address cannot wander. */
export const safeDeezerCover = (address: unknown): string | null => {
  if (typeof address !== "string") return null;
  if (deezerCoverShape.test(address)) return address;
  const hash = deezerCoverHash.exec(address)?.[1];
  return hash ? `https://cdn-images.dzcdn.net/images/cover/${hash}/250x250-000000-80-0-0.jpg` : null;
};

/** A 30-second preview on Deezer's preview host, or null. */
export const safeDeezerPreview = (address: unknown): string | null => {
  if (typeof address !== "string" || address.length > 600) return null;
  try {
    const url = new URL(address);
    if (url.protocol !== "https:" || url.hostname !== "cdnt-preview.dzcdn.net" || !url.pathname.startsWith("/api/1/")) return null;
    return url.toString();
  } catch {
    return null;
  }
};

/** The player for a free track. Built from the id alone, so a stored value cannot point anywhere else. */
export const audiusStream = (id: string) => audiusIdShape.test(id) ? `https://discoveryprovider.audius.co/v1/tracks/${id}/stream?app_name=gnouht` : null;

/** The preview for a chart song, asked for at play time. Null when Deezer has none or names another host. */
export async function deezerPreview(id: string, ask: typeof fetch = fetch): Promise<string | null> {
  if (!deezerIdShape.test(id)) return null;
  const answer = await ask(`/api/music/preview?id=${id}`, { credentials: "same-origin", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(8_000) });
  if (!answer.ok) return null;
  const body = await answer.json() as { url?: unknown };
  return safeDeezerPreview(body.url);
}

/**
 * What a pasted text names on Spotify: a link ("https://open.spotify.com/track/…", with or without a
 * language prefix such as "/intl-vi/"), an embed address, or a "spotify:track:…" name. Null for anything else.
 */
export function parseSpotifyLink(text: string): { kind: MusicKind; id: string } | null {
  const uri = /(?:^|\s)spotify:(track|album|playlist|episode|show|artist):([A-Za-z0-9]{22})(?=$|\s)/.exec(text);
  if (uri && isKind(uri[1])) return { kind: uri[1], id: uri[2] };
  const link = /https?:\/\/open\.spotify\.com\/(?:intl-[a-z]{2,3}(?:-[a-z]{2})?\/)?(?:embed\/)?(track|album|playlist|episode|show|artist)\/([A-Za-z0-9]{22})(?=$|[/?#\s])/i.exec(text);
  const kind = link?.[1].toLowerCase();
  return link && isKind(kind) ? { kind, id: link[2] } : null;
}

/** A shortened share link ("https://spotify.link/…", "https://spotify.app.link/…"), which only Spotify can resolve. */
export const spotifyShortLink = (text: string): string | null => /https:\/\/spotify(?:\.app)?\.link\/[A-Za-z0-9]+/.exec(text)?.[0] ?? null;

/** The page on Spotify, for "Mở trong Spotify". */
export const spotifyPage = (music: Pick<Music, "kind" | "id">) => `https://open.spotify.com/${music.kind}/${music.id}`;
/** The address of Spotify's player for it. Built from the kind and the id alone. */
export const spotifyPlayer = (music: Pick<Music, "kind" | "id">) => `https://open.spotify.com/embed/${music.kind}/${music.id}?utm_source=generator`;
/** A song or an episode plays in a short player; a collection shows its first lines. */
export const playerHeight = (kind: MusicKind) => kind === "track" || kind === "episode" ? 152 : 352;

/** What the database holds as music, read with the same care as when it was written. Null when it is not music. */
export function musicFrom(value: unknown): Music | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const title = typeof row.title === "string" ? row.title.trim().slice(0, 200) : "";
  if (row.provider === "audius" || row.provider === "deezer") {
    const idOk = row.provider === "audius" ? typeof row.id === "string" && audiusIdShape.test(row.id) : typeof row.id === "string" && deezerIdShape.test(row.id);
    if (row.kind !== "track" || !idOk || !title) return null;
    const artist = typeof row.artist === "string" ? row.artist.trim().slice(0, 200) : "";
    const cover = row.provider === "audius" ? safeAudiusCover(row.cover) : safeDeezerCover(row.cover);
    return { provider: row.provider, kind: "track", id: row.id as string, title, cover, ...(artist ? { artist } : {}) };
  }
  if (row.provider !== "spotify" || !isKind(row.kind) || typeof row.id !== "string" || !idShape.test(row.id)) return null;
  return { provider: "spotify", kind: row.kind, id: row.id, title, cover: safeCover(row.cover) };
}

/** Looks up what a link names: Spotify's public description of it. Rejects for a link Spotify does not know. */
export interface MusicLookup {
  find(link: string): Promise<Music>;
}

/** One track a person can attach. The id and cover are already safe to store. */
export interface FreeTrack {
  provider: "audius" | "deezer";
  id: string;
  title: string;
  artist: string;
  cover: string | null;
}

/** A catalog of tracks. `hot` is the shelf shown before a search. Rejects when the catalog does not answer. */
export interface FreeCatalog {
  search(query: string): Promise<FreeTrack[]>;
  hot?(): Promise<FreeTrack[]>;
}

/** The music a chosen track becomes on a post. */
export const musicOf = (track: FreeTrack): Music => ({
  provider: track.provider, kind: "track", id: track.id, title: track.title, cover: track.cover, ...(track.artist ? { artist: track.artist } : {}),
});
