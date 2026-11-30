import { describe, expect, it } from "vitest";
import { coverCrop } from "./presentation/weekPoster";

describe("the photo on the week's picture", () => {
  it("fills its box, cut from a little above the middle of a tall photo", () => {
    expect(coverCrop(1080, 1350, 1080, 1080)).toEqual({ x: 0, y: 108, width: 1080, height: 1080 });
  });
  it("and from the middle of a wide one", () => {
    expect(coverCrop(4000, 3000, 1080, 1080)).toEqual({ x: 500, y: 0, width: 3000, height: 3000 });
  });
  it("a small photo is drawn larger, never with a gap", () => {
    const crop = coverCrop(540, 540, 1080, 1080);
    expect(crop).toEqual({ x: 0, y: 0, width: 540, height: 540 });
  });
});
