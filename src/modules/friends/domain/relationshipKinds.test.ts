import { describe, expect, it } from "vitest";
import { daysSince, relationshipKindColor, relationshipName } from "./relationshipKinds";

describe("relationship kinds", () => {
  it("names a kind in the app's language, keeps a name of its own, and falls back to the stored word", () => {
    expect(relationshipName("close_friend", null)).toBe("Bạn thân");
    expect(relationshipName("custom", "Bạn cùng phòng")).toBe("Bạn cùng phòng");
    expect(relationshipName(undefined, null, "Tình yêu")).toBe("Tình yêu");
    expect(relationshipKindColor("babe")).toBe("var(--relationship-love)");
  });
  it("counts whole days since a relationship began", () => {
    expect(daysSince("2026-11-01T00:00:00Z", Date.parse("2026-11-07T12:00:00Z"))).toBe(6);
  });
});
