import { describe, expect, it, vi } from "vitest";
import { blockedSource, handleCspReport, summarizeCspReport } from "./reports.js";

const env = { SUPABASE_URL: "https://project.supabase.co/", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x" };

describe("a CSP violation report", () => {
  it("keeps what was blocked and by which rule, never a path or a query that could carry something private", () => {
    expect(summarizeCspReport({ "csp-report": {
      "document-uri": "https://9try.gnouht.space/chat/123?token=secret",
      "effective-directive": "img-src",
      "blocked-uri": "https://evil.example/pixel.gif?u=me@example.com",
      "source-file": "https://9try.gnouht.space/assets/index-abc.js",
      "line-number": 12,
    } })).toEqual({
      p_kind: "csp", p_message: "img-src https://evil.example", p_stack: "https://9try.gnouht.space/assets/index-abc.js:12",
      p_path: "/chat/123", p_release: null, p_agent: null,
    });
  });
  it("reads the Reporting API's list too, and keywords stay keywords", () => {
    expect(summarizeCspReport([{ type: "csp-violation", body: { documentURL: "https://9try.gnouht.space/", effectiveDirective: "script-src-elem", blockedURL: "inline" } }]))
      .toMatchObject({ p_message: "script-src-elem inline", p_path: "/" });
    expect(blockedSource("data")).toBe("data");
    expect(blockedSource("blob:https://9try.gnouht.space/abc")).toBe("blob");
    expect(summarizeCspReport({ nothing: true })).toBeNull();
  });
  it("is passed on to the database in the background and answered with 204, also when it is junk or too big", async () => {
    const send = vi.fn(async () => new Response(null, { status: 204 }));
    const later = [];
    const ok = await handleCspReport(new Request("https://9try.gnouht.space/api/csp-report", { method: "POST", body: JSON.stringify({ "csp-report": { "effective-directive": "frame-src", "blocked-uri": "https://x.example/a" } }) }), env, promise => later.push(promise), send);
    expect(ok.status).toBe(204);
    await Promise.all(later);
    expect(send).toHaveBeenCalledWith("https://project.supabase.co/rest/v1/rpc/report_client_error", expect.objectContaining({ method: "POST" }));
    expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({ p_kind: "csp", p_message: "frame-src https://x.example" });

    const junk = await handleCspReport(new Request("https://9try.gnouht.space/api/csp-report", { method: "POST", body: "not json" }), env, promise => later.push(promise), send);
    const big = await handleCspReport(new Request("https://9try.gnouht.space/api/csp-report", { method: "POST", body: "x".repeat(20_000) }), env, promise => later.push(promise), send);
    expect([junk.status, big.status]).toEqual([204, 204]);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await handleCspReport(new Request("https://9try.gnouht.space/api/csp-report"), env, () => undefined, send)).status).toBe(405);
  });
});
