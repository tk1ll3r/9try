import { describe, expect, it } from "vitest";

const raw = import.meta.glob<string>(["/public/_headers", "/index.html"], { query: "?raw", import: "default", eager: true });
const headers = raw["/public/_headers"]!;
const html = raw["/index.html"]!;
const policy = headers.match(/Content-Security-Policy(?:-Report-Only)?: (.+)/)?.[1] ?? "";
const directive = (name: string) => policy.split(";").map((part: string) => part.trim()).find((part: string) => part.startsWith(`${name} `)) ?? "";
const sha256 = async (text: string) => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))));

describe("the security headers in public/_headers", () => {
  it("allow exactly the inline scripts of index.html, by their hash: changing one means changing the other", async () => {
    const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]!).filter(body => body.trim());
    expect(inline.length).toBeGreaterThan(0);
    for (const body of inline) expect(directive("script-src")).toContain(`'sha256-${await sha256(body)}'`);
    expect(directive("script-src")).not.toContain("unsafe-inline");
  });
  it("keep the app out of other sites' frames, report what they block, and ask for HTTPS", () => {
    expect(directive("frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(directive("object-src")).toBe("object-src 'none'");
    expect(policy).toContain("report-uri /api/csp-report");
    expect(headers).toMatch(/Strict-Transport-Security: max-age=\d{8,}/);
  });
});
