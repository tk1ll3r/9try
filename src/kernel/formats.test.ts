import { describe, expect, it } from "vitest";
import { dateFormat, dateTimeOptions } from "./formats";

describe("kept date formats", () => {
  it("writes exactly what toLocale…String writes, and keeps one format for each language and options", () => {
    const at = new Date(2026, 10, 21, 9, 5, 7);
    for (const locale of ["vi-VN", "en-GB", "en-US"]) {
      expect(dateFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(at)).toBe(at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }));
      expect(dateFormat(locale, { weekday: "short" }).format(at)).toBe(at.toLocaleDateString(locale, { weekday: "short" }));
      expect(dateFormat(locale, { day: "numeric", month: "numeric" }).format(at)).toBe(at.toLocaleDateString(locale, { day: "numeric", month: "numeric" }));
      expect(dateFormat(locale, dateTimeOptions).format(at)).toBe(at.toLocaleString(locale));
    }
    expect(dateFormat("vi-VN", { weekday: "short" })).toBe(dateFormat("vi-VN", { weekday: "short" }));
  });
});
