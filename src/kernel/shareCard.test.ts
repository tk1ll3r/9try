import { describe, expect, it } from "vitest";
import { wrap } from "./shareCard";

// Ten units a letter: a line of 100 holds ten letters.
const measure = (text: string) => text.length * 10;

describe("the words on a share card", () => {
  it("break between words to fit the width", () => {
    expect(wrap(measure, "Tuần qua của tôi thật vui", 100, 3)).toEqual(["Tuần qua", "của tôi", "thật vui"]);
  });
  it("stop at the last line allowed and say there was more", () => {
    expect(wrap(measure, "một hai ba bốn năm sáu bảy tám chín mười", 100, 2)).toEqual(["một hai ba", "bốn năm…"]);
  });
  it("keep a word longer than a line whole, on its own line", () => {
    expect(wrap(measure, "Supercalifragilistic ok", 100, 3)).toEqual(["Supercalifragilistic", "ok"]);
  });
});
