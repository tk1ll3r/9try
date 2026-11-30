import { describe, expect, it } from "vitest";
import { shareById } from "./shareById";

const post = (id: string, repostId: string | null, body = id) => ({ id, repostId, body });

const message = (id: string, body = id) => ({ id, body, reactions: { "❤️": 1 } });

describe("shareById", () => {
  it("keeps every message that did not change as the same object when a new one moves them all down", () => {
    const a = message("a"), b = message("b");
    const old = { pages: [[b, a]], pageParams: [undefined] };
    const next = { pages: [[message("c"), message("b"), message("a")]], pageParams: [undefined] };
    const shared = shareById(old, next);
    expect(shared.pages[0][1]).toBe(b);
    expect(shared.pages[0][2]).toBe(a);
    expect(shared.pages[0][0]).toEqual(message("c"));
  });

  it("tells apart two entries of one id by their key (a post and its repost)", () => {
    const original = post("p", null), repost = post("p", "r1");
    const old = { pages: [[repost, original]], pageParams: [undefined] };
    const shared = shareById(old, { pages: [[post("n", null), post("p", "r1"), post("p", null)]], pageParams: [undefined] }, item => `${item.repostId ?? "post"}-${item.id}`);
    expect(shared.pages[0][1]).toBe(repost);
    expect(shared.pages[0][2]).toBe(original);
  });

  it("gives a changed message a new object, and keeps all as they were when nothing changed", () => {
    const a = message("a"), b = message("b");
    const old = { pages: [[b, a]], pageParams: [undefined] };
    const edited = shareById(old, { pages: [[message("b", "đã sửa"), message("a")]], pageParams: [undefined] });
    expect(edited.pages[0][0]).not.toBe(b);
    expect(edited.pages[0][1]).toBe(a);
    expect(shareById(old, { pages: [[message("b"), message("a")]], pageParams: [undefined] })).toBe(old);
  });
});
