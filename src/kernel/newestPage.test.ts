import { describe, expect, it } from "vitest";
import { withNewestPage, type NewestPageRule } from "./newestPage";

interface Item { id: string; repostId?: string; at: number; pending?: boolean }
const item = (id: string, at: number, extra: Partial<Item> = {}): Item => ({ id, at, ...extra });
const rule: NewestPageRule<Item> = {
  pageSize: 3,
  keyOf: post => `${post.repostId ?? "post"}-${post.id}`,
  timeOf: post => new Date(Date.UTC(2026, 10, 24, 8, post.at)).toISOString(),
  waiting: post => !!post.pending,
};
const names = (pages: Item[][] | null) => pages?.map(page => page.map(post => `${post.repostId ? "share:" : ""}${post.id}`).join(" "));

describe("the newest page of a list put in place", () => {
  it("keeps a post on its way at the top until the new page has it", () => {
    const pages = [[item("new", 99, { pending: true }), item("c", 3), item("b", 2), item("a", 1)]];
    expect(names(withNewestPage(pages, [item("d", 4), item("c", 3), item("b", 2)], rule))).toEqual(["new d c b a"]);
    expect(names(withNewestPage(pages, [item("new", 5), item("c", 3), item("b", 2)], rule))).toEqual(["new c b a"]);
  });
  it("tells a post from its share, which carry the same id", () => {
    const pages = [[item("p", 3, { repostId: "r1" }), item("q", 2), item("p", 1)], [item("o", 0)]];
    const merged = withNewestPage(pages, [item("z", 4), item("p", 3, { repostId: "r1" }), item("q", 2)], rule);
    expect(names(merged)).toEqual(["z share:p q p", "o"]);
  });
  it("reads every page again when nothing of the old first page is in the new one", () => {
    expect(withNewestPage([[item("c", 3), item("b", 2), item("a", 1)]], [item("f", 6), item("e", 5), item("d", 4)], rule)).toBeNull();
  });
});
