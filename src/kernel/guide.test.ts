import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
const fresh = async () => {
  vi.resetModules();
  return import("./guide");
};

describe("first-visit guides", () => {
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); }, removeItem: (key: string) => { store.delete(key); } });
  });

  it("shows on the first openings of the app, once per opening, then stops by itself", async () => {
    let guide = await fresh();
    for (let opening = 1; opening <= guide.guideVisits; opening++) {
      expect(guide.guideDue("mode", "vy")).toBe(true);
      guide.markGuideShown("mode", "vy");
      // Back on the screen in the same opening: not again.
      expect(guide.guideDue("mode", "vy")).toBe(false);
      guide = await fresh(); // the app opened again
    }
    expect(guide.guideDue("mode", "vy")).toBe(false);
    // Another guide, and another account on the same device, keep their own count.
    expect(guide.guideDue("meditation", "vy")).toBe(true);
    expect(guide.guideDue("mode", "kha")).toBe(true);
  });

  it("stops for good on \"Không hiện lại\", goes on when closed without it, and starts over from the Menu", async () => {
    let guide = await fresh();
    guide.markGuideShown("meditation", "vy");
    guide.closeGuide("meditation", "vy", false);
    guide = await fresh();
    expect(guide.guideDue("meditation", "vy")).toBe(true);
    guide.markGuideShown("meditation", "vy");
    guide.closeGuide("meditation", "vy", true);
    guide = await fresh();
    expect(guide.guideDue("meditation", "vy")).toBe(false);

    guide.resetGuides("vy");
    expect(guide.guideDue("meditation", "vy")).toBe(true);
    expect(guide.guideDue("mode", "vy")).toBe(true);
  });

  it("still works when storage is broken", async () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } });
    const guide = await fresh();
    expect(guide.guideDue("mode", "vy")).toBe(true);
    guide.markGuideShown("mode", "vy");
    guide.closeGuide("mode", "vy", true);
    expect(guide.guideDue("mode", "vy")).toBe(false);
  });
});
