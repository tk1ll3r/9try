import { describe, expect, it } from "vitest";
import { browserOf, scrub } from "./errorReport";

describe("an error report", () => {
  it("leaves out what could be private: e-mail addresses, tokens, keys, query strings", () => {
    expect(scrub("Failed for vy@example.com at https://9try.gnouht.space/chat/1?token=abc&x=1")).toBe("Failed for <email> at https://9try.gnouht.space/chat/1");
    expect(scrub("Bearer eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl")).toBe("Bearer <token>");
    expect(scrub("key 0123456789abcdef0123456789abcdef")).toBe("key <key>");
  });
  it("names the browser and the system, nothing more", () => {
    expect(browserOf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1")).toBe("Safari · iOS");
    expect(browserOf("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36")).toBe("Chrome · Android");
  });
});
