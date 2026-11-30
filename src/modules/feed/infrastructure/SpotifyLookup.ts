import { parseSpotifyLink, safeCover, spotifyPage, spotifyShortLink, type Music, type MusicLookup } from "../domain/music";

/**
 * Asks Spotify's public oEmbed address what a link names. It needs no key and no account, and tells
 * Spotify nothing but the link itself: the request goes without cookies and without the page's address.
 * A shortened share link is resolved the same way, from the player address in Spotify's answer.
 */
export class SpotifyLookup implements MusicLookup {
  constructor(private readonly ask: typeof fetch = (input, init) => fetch(input, init)) {}

  async find(link: string): Promise<Music> {
    const named = parseSpotifyLink(link);
    const address = named ? spotifyPage(named) : spotifyShortLink(link);
    if (!address) throw new Error("not a Spotify link");
    const answer = await this.ask(`https://open.spotify.com/oembed?url=${encodeURIComponent(address)}`, { credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(8_000) });
    if (!answer.ok) throw new Error("Spotify does not know this link");
    const told = await answer.json() as { title?: unknown; thumbnail_url?: unknown; iframe_url?: unknown };
    const found = named ?? (typeof told.iframe_url === "string" ? parseSpotifyLink(told.iframe_url) : null);
    if (!found) throw new Error("Spotify does not know this link");
    return { provider: "spotify", ...found, title: typeof told.title === "string" ? told.title.trim().slice(0, 200) : "", cover: safeCover(told.thumbnail_url) };
  }
}
