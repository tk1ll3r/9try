import { describe, expect, it, vi } from "vitest";
import { deezerPreviewUrl, deezerTrack, handleMusic } from "../../worker/music.js";

const cover = "https://cdn-images.dzcdn.net/images/cover/fee004942feff253f7bbca63740ab519/250x250-000000-80-0-0.jpg";
const raw = { id: 3881984701, title: " Coming Up Roses ", artist: { name: " Harry Styles " }, album: { cover_medium: "https://cdn-images.dzcdn.net/images/cover/fee004942feff253f7bbca63740ab519/56x56-000000-80-0-0.jpg" } };

describe("the music route", () => {
  it("keeps a chart track on Deezer's own cover host", () => {
    expect(deezerTrack(raw)).toEqual({ id: "3881984701", title: "Coming Up Roses", artist: "Harry Styles", cover });
    expect(deezerTrack({ id: "x", title: "nope" })).toBeNull();
    expect(deezerPreviewUrl("https://cdnt-preview.dzcdn.net/api/1/1/a.mp3?hdnea=exp=1")).toBe("https://cdnt-preview.dzcdn.net/api/1/1/a.mp3?hdnea=exp=1");
    expect(deezerPreviewUrl("https://evil.example/api/1/a.mp3")).toBeNull();
  });

  it("asks Deezer's TikTok playlist and nothing the caller names", async () => {
    const ask = vi.fn(async (_url: URL | RequestInfo) => new Response(JSON.stringify({ data: [raw, { id: "nope", title: "x" }] }), { status: 200 }));
    const response = await handleMusic(new Request("https://9try.gnouht.space/api/music/hot"), ask);
    expect(ask.mock.calls[0][0]).toBe("https://api.deezer.com/playlist/4403076402/tracks?limit=24");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ tracks: [{ id: "3881984701", title: "Coming Up Roses", artist: "Harry Styles", cover }] });
  });

  it("does not call out for a one-letter search, and refuses a preview on another host", async () => {
    const ask = vi.fn();
    const empty = await handleMusic(new Request("https://9try.gnouht.space/api/music/search?q=a"), ask);
    expect(ask).not.toHaveBeenCalled();
    expect(await empty.json()).toEqual({ tracks: [] });
    const preview = vi.fn(async (_url: URL | RequestInfo) => new Response(JSON.stringify({ preview: "https://evil.example/a.mp3" }), { status: 200 }));
    const refused = await handleMusic(new Request("https://9try.gnouht.space/api/music/preview?id=3881984701"), preview);
    expect(refused.status).toBe(502);
    expect(preview.mock.calls[0][0]).toBe("https://api.deezer.com/track/3881984701");
  });

  it("says the catalog is unavailable when Deezer cannot be reached, answers with an error of its own, or not in JSON", async () => {
    const down = vi.fn(async (_url: URL | RequestInfo): Promise<Response> => { throw new TypeError("network"); });
    expect((await handleMusic(new Request("https://9try.gnouht.space/api/music/hot"), down)).status).toBe(502);
    // Deezer reports a used-up quota with status 200. That is not "no song matches".
    const quota = vi.fn(async (_url: URL | RequestInfo) => new Response(JSON.stringify({ error: { type: "Exception", message: "Quota limit exceeded", code: 4 } }), { status: 200 }));
    const search = await handleMusic(new Request("https://9try.gnouht.space/api/music/search?q=son%20tung"), quota);
    expect(search.status).toBe(502);
    expect(await search.json()).toEqual({ error: "unavailable" });
    const page = vi.fn(async (_url: URL | RequestInfo) => new Response("<html>busy</html>", { status: 200 }));
    expect((await handleMusic(new Request("https://9try.gnouht.space/api/music/preview?id=1"), page)).status).toBe(502);
  });

  it("answers the app's own pages only", async () => {
    const ask = vi.fn(async (_url: URL | RequestInfo) => new Response(JSON.stringify({ data: [raw] }), { status: 200 }));
    const from = (site: string) => handleMusic(new Request("https://9try.gnouht.space/api/music/hot", { headers: { "Sec-Fetch-Site": site } }), ask);
    expect((await from("cross-site")).status).toBe(403);
    expect((await from("same-site")).status).toBe(403);
    expect(ask).not.toHaveBeenCalled();
    expect((await from("same-origin")).status).toBe(200);
    expect((await from("none")).status).toBe(200);
  });

  it("keeps the shelf and a search at the edge, under one address per search whatever its letter case, and never keeps a failure or a preview", async () => {
    const store = new Map<string, Response>();
    const waited: Promise<unknown>[] = [];
    const context = {
      cache: { match: async (key: string) => store.get(key)?.clone(), put: async (key: string, response: Response) => { store.set(key, response); } },
      waitUntil: (promise: Promise<unknown>) => { waited.push(promise); },
    };
    const ask = vi.fn(async (_url: URL | RequestInfo) => new Response(JSON.stringify({ data: [raw], preview: "https://cdnt-preview.dzcdn.net/api/1/1/a.mp3?hdnea=exp=1" }), { status: 200 }));
    const get = (path: string) => handleMusic(new Request(`https://9try.gnouht.space/api/music/${path}`), ask, context);

    const first = await get("hot");
    await Promise.all(waited);
    const second = await get("hot");
    expect(ask).toHaveBeenCalledTimes(1);
    expect(first.headers.get("Cache-Control")).toBe("public, max-age=1800");
    expect(await second.json()).toEqual(await first.json());

    await get("search?q=Son%20Tung");
    await Promise.all(waited);
    const again = await get("search?q=son%20tung");
    expect(ask).toHaveBeenCalledTimes(2);
    expect(again.headers.get("Cache-Control")).toBe("public, max-age=300");

    await get("preview?id=3881984701");
    await get("preview?id=3881984701");
    expect(ask).toHaveBeenCalledTimes(4);

    const failing = vi.fn(async (_url: URL | RequestInfo) => new Response("{}", { status: 500 }));
    const empty = new Map<string, Response>();
    await handleMusic(new Request("https://9try.gnouht.space/api/music/hot"), failing, { cache: { match: async key => empty.get(key), put: async (key, response) => { empty.set(key, response); } } });
    expect(empty.size).toBe(0);
  });
});
