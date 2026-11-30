import { describe, expect, it, vi } from "vitest";
import { reactionSummary, withReaction } from "../../kernel/reactions";
import { canPublish, newPostCount, nextCursor, pageSize, postTime, threadOrder, type Post } from "./domain/Feed";
import { musicFrom, musicOf, parseSpotifyLink, playerHeight, safeCover, safeDeezerCover, safeDeezerPreview, spotifyPlayer, spotifyShortLink } from "./domain/music";
import { SpotifyLookup } from "./infrastructure/SpotifyLookup";
import { SupabaseFeedRepository } from "./infrastructure/SupabaseFeedRepository";

const id = "4cOdK2wGLETKBW3PvgPWqT";
const cover = "https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e02baf89eb11ec7c657805d2da0";

describe("a Spotify link", () => {
  it("is read from the address the app shares, with or without a language part or a tracking tail", () => {
    expect(parseSpotifyLink(`https://open.spotify.com/track/${id}?si=abc123`)).toEqual({ kind: "track", id });
    expect(parseSpotifyLink(`nghe đi https://open.spotify.com/intl-vi/album/${id} hay lắm`)).toEqual({ kind: "album", id });
    expect(parseSpotifyLink(`https://open.spotify.com/embed/playlist/${id}`)).toEqual({ kind: "playlist", id });
    expect(parseSpotifyLink(`spotify:episode:${id}`)).toEqual({ kind: "episode", id });
  });
  it("is nothing when it names no kind the feed carries, has a wrong id, or is on another site", () => {
    for (const text of ["", "https://open.spotify.com/user/someone", `https://open.spotify.com/track/short`, `https://evil.example/track/${id}`,
      `https://open.spotify.com.evil.example/track/${id}`, `https://open.spotify.com/track/${id}extra`, "spotify:track:../../x"]) expect(parseSpotifyLink(text)).toBeNull();
  });
  it("knows a shortened share link, which only Spotify can resolve", () => {
    expect(spotifyShortLink("xem https://spotify.link/AbC123xyz nhé")).toBe("https://spotify.link/AbC123xyz");
    expect(spotifyShortLink("https://spotify.link.evil.example/x")).toBeNull();
  });
  it("builds the player's address from the kind and the id alone", () => {
    expect(spotifyPlayer({ kind: "track", id })).toBe(`https://open.spotify.com/embed/track/${id}?utm_source=generator`);
    expect(playerHeight("track")).toBeLessThan(playerHeight("playlist"));
  });
});

describe("stored music", () => {
  it("is read with the same care as when it was written", () => {
    expect(musicFrom({ provider: "spotify", kind: "track", id, title: "Never Gonna Give You Up", cover })).toEqual({ provider: "spotify", kind: "track", id, title: "Never Gonna Give You Up", cover });
    expect(musicFrom({ provider: "spotify", kind: "track", id, cover: "https://evil.example/x.jpg" })).toEqual({ provider: "spotify", kind: "track", id, title: "", cover: null });
    const audiusCover = "https://creatornode.audius.co/content/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG/480x480.jpg";
    expect(musicFrom({ provider: "audius", kind: "track", id: "D7KyD", title: " Lo-fi ", artist: " An ", cover: audiusCover })).toEqual({ provider: "audius", kind: "track", id: "D7KyD", title: "Lo-fi", artist: "An", cover: audiusCover });
    expect(musicFrom({ provider: "audius", kind: "track", id: "D7KyD", title: "Lo-fi", artist: "  ", cover: "https://evil.example/x.jpg" })).toEqual({ provider: "audius", kind: "track", id: "D7KyD", title: "Lo-fi", cover: null });
    expect(musicFrom({ provider: "audius", kind: "album", id: "D7KyD", title: "x" })).toBeNull();
    const deezerCover = "https://cdn-images.dzcdn.net/images/cover/fee004942feff253f7bbca63740ab519/250x250-000000-80-0-0.jpg";
    expect(musicFrom({ provider: "deezer", kind: "track", id: "3881984701", title: " Coming Up Roses ", artist: " Harry Styles ", cover: deezerCover })).toEqual({ provider: "deezer", kind: "track", id: "3881984701", title: "Coming Up Roses", artist: "Harry Styles", cover: deezerCover });
    expect(musicFrom({ provider: "deezer", kind: "track", id: "3881984701", title: "Coming Up Roses", cover: "https://evil.example/x.jpg" })).toEqual({ provider: "deezer", kind: "track", id: "3881984701", title: "Coming Up Roses", cover: null });
    expect(musicFrom({ provider: "deezer", kind: "track", id: "nope", title: "x" })).toBeNull();
    expect(musicOf({ provider: "deezer", id: "3881984701", title: "Coming Up Roses", artist: "Harry Styles", cover: deezerCover }).provider).toBe("deezer");
    for (const bad of [null, "x", {}, { provider: "youtube", kind: "track", id }, { provider: "spotify", kind: "video", id }, { provider: "spotify", kind: "track", id: "../embed" }]) expect(musicFrom(bad)).toBeNull();
  });
  it("loads a cover from Spotify's image servers only", () => {
    expect(safeCover(cover)).toBe(cover);
    expect(safeCover("https://i.scdn.co/image/ab67616d0000b273")).toBe("https://i.scdn.co/image/ab67616d0000b273");
    for (const bad of ["http://i.scdn.co/image/x", "https://scdn.co.evil.example/x", "https://i.scdn.co/image/x?next=javascript:alert(1)", "javascript:alert(1)", 5, null]) expect(safeCover(bad)).toBeNull();
  });
  it("rebuilds a Deezer cover from its hash and keeps a preview on Deezer's host only", () => {
    const cover = "https://cdn-images.dzcdn.net/images/cover/fee004942feff253f7bbca63740ab519/250x250-000000-80-0-0.jpg";
    expect(safeDeezerCover("https://cdn-images.dzcdn.net/images/cover/fee004942feff253f7bbca63740ab519/56x56-000000-80-0-0.jpg")).toBe(cover);
    expect(safeDeezerCover("https://evil.example/images/cover/fee004942feff253f7bbca63740ab519/250x250.jpg")).toBe(cover);
    expect(safeDeezerCover("https://evil.example/x.jpg")).toBeNull();
    const preview = "https://cdnt-preview.dzcdn.net/api/1/1/5/1/1/0/51121e8437adc.mp3?hdnea=exp=1";
    expect(safeDeezerPreview(preview)).toBe(preview);
    expect(safeDeezerPreview("https://evil.example/api/1/x.mp3")).toBeNull();
    expect(safeDeezerPreview("https://cdnt-preview.dzcdn.net/other/x.mp3")).toBeNull();
  });
});

describe("looking a link up", () => {
  const answer = (body: unknown, ok = true) => vi.fn(async () => ({ ok, json: async () => body }) as Response);
  it("asks Spotify's public description, without cookies or the page's address, and keeps the title and a safe cover", async () => {
    const ask = answer({ title: "  Never Gonna Give You Up ", thumbnail_url: cover, iframe_url: `https://open.spotify.com/embed/track/${id}?utm_source=oembed` });
    await expect(new SpotifyLookup(ask).find(`https://open.spotify.com/intl-vi/track/${id}?si=x`)).resolves.toEqual({ provider: "spotify", kind: "track", id, title: "Never Gonna Give You Up", cover });
    const [address, options] = ask.mock.calls[0] as unknown as [string, RequestInit];
    expect(address).toBe(`https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/track/${id}`)}`);
    expect(options).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
  });
  it("resolves a shortened link from the player address in the answer, and drops a cover from elsewhere", async () => {
    const ask = answer({ title: "Mix", thumbnail_url: "https://evil.example/x.jpg", iframe_url: `https://open.spotify.com/embed/playlist/${id}` });
    await expect(new SpotifyLookup(ask).find("https://spotify.link/AbC123")).resolves.toEqual({ provider: "spotify", kind: "playlist", id, title: "Mix", cover: null });
  });
  it("refuses a text that is no Spotify link without asking anyone, and a link Spotify does not know", async () => {
    const ask = answer({}, false);
    await expect(new SpotifyLookup(ask).find("https://example.com/track/x")).rejects.toThrow();
    expect(ask).not.toHaveBeenCalled();
    await expect(new SpotifyLookup(ask).find(`https://open.spotify.com/track/${id}`)).rejects.toThrow();
  });
});

describe("a post", () => {
  const post = (extra: Partial<Post>): Post => ({ id: "p", authorId: "a", authorName: "An", body: "", photo: null, music: null, createdAt: "2026-11-11T10:00:00Z", postedAt: "2026-11-11T10:00:00Z", editedAt: null, mine: false, reactions: {}, myReaction: null, commentCount: 0, repostId: null, reposterId: null, reposterName: null, mineRepost: false, ...extra });
  it("needs words, a photo or music", () => {
    expect(canPublish({ body: "   ", photo: null, music: null })).toBe(false);
    expect(canPublish({ body: " chào ", photo: null, music: null })).toBe(true);
    expect(canPublish({ body: "", photo: null, music: { provider: "spotify", kind: "track", id, title: "", cover: null } })).toBe(true);
  });
  it("says when it was written the way people say it", () => {
    const now = Date.parse("2026-11-11T12:00:00Z");
    expect(postTime("2026-11-11T11:59:40Z", now, "vi-VN")).toBe("vừa xong");
    expect(postTime("2026-11-11T11:48:00Z", now, "vi-VN")).toBe("12 phút trước");
    expect(postTime("2026-11-11T09:00:00Z", now, "vi-VN")).toBe("3 giờ trước");
    expect(postTime("2026-11-10T09:00:00Z", now, "vi-VN")).toBe("Hôm qua");
    expect(postTime("2026-10-01T09:00:00Z", now, "vi-VN")).toMatch(/1.*10/);
  });
  it("asks for another page only after a full one", () => {
    const full = Array.from({ length: pageSize }, (_, index) => post({ id: `p${index}`, createdAt: `2026-11-11T10:00:${String(59 - index).padStart(2, "0")}Z` }));
    expect(nextCursor(full)).toEqual({ createdAt: full[pageSize - 1].createdAt, id: full[pageSize - 1].id });
    const shared = post({ id: "p-shared", repostId: "r9", createdAt: "2026-11-11T08:00:00Z" });
    expect(nextCursor([...full.slice(0, -1), shared])).toEqual({ createdAt: shared.createdAt, id: "r9" });
    expect(nextCursor(full.slice(1))).toBeUndefined();
    expect(nextCursor([])).toBeUndefined();
  });
  it("counts as news what other people posted or shared since the last look, never one's own or one still on its way", () => {
    const seenAt = Date.parse("2026-11-11T10:00:00Z");
    const posts = [
      post({ id: "new", createdAt: "2026-11-11T10:05:00Z" }),
      post({ id: "old", createdAt: "2026-11-11T09:00:00Z" }),
      post({ id: "mine", mine: true, createdAt: "2026-11-11T10:06:00Z" }),
      post({ id: "sending", pending: true, createdAt: "2026-11-11T10:07:00Z" }),
      // A friend shared my post: that is news. My own share of a friend's post is not.
      post({ id: "mine", mine: true, repostId: "r1", reposterId: "friend", createdAt: "2026-11-11T10:08:00Z" }),
      post({ id: "new", repostId: "r2", reposterId: "me", createdAt: "2026-11-11T10:09:00Z" }),
    ];
    expect(newPostCount(posts, seenAt, "me")).toBe(2);
    expect(newPostCount(posts, Date.parse("2026-11-11T11:00:00Z"), "me")).toBe(0);
  });
});

describe("comments", () => {
  const comment = (id: string, replyTo: string | null = null) => ({ id, replyTo });
  const order = (...comments: { id: string; replyTo: string | null }[]) => threadOrder(comments).map(item => item.id).join();
  it("are read with each answer under the comment it answers, the rest in the order they were written", () => {
    expect(order(comment("a"), comment("b"), comment("a1", "a"), comment("c"), comment("a2", "a"))).toBe("a,a1,a2,b,c");
  });
  it("keep an answer to an answer in the same thread", () => {
    expect(order(comment("a"), comment("b"), comment("a1", "a"), comment("a1x", "a1"))).toBe("a,a1,a1x,b");
  });
  it("let an answer stand on its own when its comment is gone, and survive answers that point at each other", () => {
    expect(order(comment("a"), comment("lost", "gone"), comment("b"))).toBe("a,lost,b");
    expect(threadOrder([comment("x", "y"), comment("y", "x")])).toHaveLength(2);
  });
});

describe("reactions", () => {
  it("show a tap before the server answers: one per person, moved or taken back", () => {
    expect(withReaction({}, null, "heart")).toEqual({ heart: 1 });
    expect(withReaction({ heart: 2, like: 1 }, "heart", "laugh")).toEqual({ heart: 1, like: 1, laugh: 1 });
    expect(withReaction({ heart: 1 }, "heart", null)).toEqual({});
  });
  it("are summed up as the signs given, most used first", () => {
    expect(reactionSummary({ like: 1, heart: 3, sad: 2 })).toEqual({ signs: ["❤️", "😢", "👍"], total: 6 });
    expect(reactionSummary({})).toEqual({ signs: [], total: 0 });
  });
});

describe("the feed in Supabase", () => {
  function fake(answers: Record<string, unknown>) {
    const calls: [string, Record<string, unknown>][] = [];
    const removed: string[][] = [];
    const uploaded: string[] = [];
    const db = {
      rpc: async (name: string, args: Record<string, unknown>) => {
        calls.push([name, args]);
        const answer = answers[name];
        return answer instanceof Error ? { data: null, error: Object.assign(answer, { code: "P0001" }) } : { data: answer ?? null, error: null };
      },
      storage: { from: () => ({
        upload: async (path: string) => { uploaded.push(path); return { error: null }; },
        remove: async (paths: string[]) => { removed.push(paths); return { error: null }; },
        createSignedUrls: async () => ({ data: [], error: null }),
      }) },
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { repository: new SupabaseFeedRepository(db as any, "me"), calls, removed, uploaded };
  }
  const row = { id: "p1", author_id: "me", author_name: "Vy", body: "chào", photo_path: "me/p1.jpg", photo_width: 1080, photo_height: 1350,
    music: { provider: "spotify", kind: "track", id, title: "x", cover: "https://evil.example/c.jpg" }, created_at: "2026-11-11T10:00:00Z", reactions: { heart: 2 }, my_reaction: "heart", comment_count: 3 };

  it("reads a page with a cursor and turns rows into posts, dropping what is not safe to show", async () => {
    const { repository, calls } = fake({ list_feed: [row] });
    const [post] = await repository.page({ createdAt: "2026-11-11T11:00:00Z", id: "p0" });
    expect(calls[0]).toEqual(["list_feed", { p_before_created_at: "2026-11-11T11:00:00Z", p_before_id: "p0", p_limit: pageSize }]);
    expect(post).toMatchObject({ id: "p1", mine: true, photo: { path: "me/p1.jpg", width: 1080, height: 1350 }, reactions: { heart: 2 }, myReaction: "heart", commentCount: 3, repostId: null, reposterId: null, reposterName: null, mineRepost: false });
    // A server that does not send the newer columns yet: the post's own time is the row's time, and it was never edited.
    expect(post).toMatchObject({ postedAt: "2026-11-11T10:00:00Z", editedAt: null });
    expect(post.music).toEqual({ provider: "spotify", kind: "track", id, title: "x", cover: null });
  });
  it("reads a repost as the same post, with who shared it", async () => {
    const { repository } = fake({ list_feed: [{ ...row, author_id: "them", repost_id: "r1", reposter_id: "me", reposter_name: "Vy", mine_repost: true, created_at: "2026-11-11T12:00:00Z", posted_at: "2026-11-10T08:00:00Z", edited_at: "2026-11-10T09:00:00Z" }] });
    const [post] = await repository.page();
    expect(post).toMatchObject({ id: "p1", mine: false, repostId: "r1", reposterId: "me", reposterName: "Vy", mineRepost: true, createdAt: "2026-11-11T12:00:00Z" });
    // The row sorts by the time of the share; the post still says when it was written and that it was edited.
    expect(post).toMatchObject({ postedAt: "2026-11-10T08:00:00Z", editedAt: "2026-11-10T09:00:00Z" });
  });
  it("corrects a post's words, and reads who reacted", async () => {
    const { repository, calls } = fake({ list_feed_reactions: [{ user_id: "u1", name: "Lan", reaction: "wow" }] });
    await repository.edit("p1", "chữ mới");
    expect(await repository.reactors("p1")).toEqual([{ userId: "u1", name: "Lan", reaction: "wow" }]);
    expect(calls).toEqual([["edit_feed_post", { p_id: "p1", p_body: "chữ mới" }], ["list_feed_reactions", { p_id: "p1" }]]);
  });
  it("shares a post again, and takes that share back", async () => {
    const { repository, calls } = fake({});
    await repository.repost("r1", "p1");
    await repository.unrepost("p1");
    expect(calls).toEqual([
      ["repost_feed_post", { p_id: "r1", p_post_id: "p1" }],
      ["unrepost_feed_post", { p_post_id: "p1" }],
    ]);
  });
  it("uploads a post's photo under the person's id before posting, and takes the file back when the server refuses", async () => {
    const photo = { blob: new Blob(["x"], { type: "image/webp" }), width: 10, height: 20 };
    const posted = fake({});
    await posted.repository.publish({ id: "p2", body: "ảnh", photo, music: null });
    expect(posted.uploaded).toEqual(["me/p2.jpg"]);
    expect(posted.calls[0]).toEqual(["post_to_feed", { p_id: "p2", p_body: "ảnh", p_photo_width: 10, p_photo_height: 20, p_music: null }]);
    const refused = fake({ post_to_feed: new Error("too many posts") });
    await expect(refused.repository.publish({ id: "p3", body: "", photo, music: null })).rejects.toThrow("too many posts");
    expect(refused.removed).toEqual([["me/p3.jpg"]]);
  });
  it("removes the file of a deleted post that had a photo", async () => {
    const withPhoto = fake({ delete_feed_post: "me/p1.jpg" });
    await withPhoto.repository.remove("p1");
    expect(withPhoto.removed).toEqual([["me/p1.jpg"]]);
    const words = fake({ delete_feed_post: null });
    await words.repository.remove("p9");
    expect(words.removed).toEqual([]);
  });
});
