import { describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {},
}));

// @ts-expect-error worker is vanilla JS
import { handleMedia, handleMediaApi } from "../../worker/index.js";

describe("Worker handleMedia", () => {
  const dummyCtx = {
    waitUntil: vi.fn(),
  };

  it("rejects malformed media paths", async () => {
    const req = new Request("https://9try.gnouht.space/media/invalid");
    const res = await handleMedia(req, {}, dummyCtx);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Bad media path");
  });

  it("rejects unauthorized buckets", async () => {
    const req = new Request("https://9try.gnouht.space/media/vault/secret.key?origin=https://jqmkfgmfisjmqizqyyct.supabase.co/storage/v1/object/sign/vault/secret.key?token=123");
    const res = await handleMedia(req, {}, dummyCtx);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Invalid media bucket or path");
  });

  it("rejects missing origin parameter", async () => {
    const req = new Request("https://9try.gnouht.space/media/moments/photo.webp");
    const res = await handleMedia(req, {}, dummyCtx);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Missing origin parameter");
  });

  it("blocks SSRF to non-Supabase hosts", async () => {
    const req = new Request("https://9try.gnouht.space/media/moments/photo.webp?origin=https://attacker.com/storage/v1/object/sign/moments/photo.webp?token=abc");
    const res = await handleMedia(req, {}, dummyCtx);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe("Untrusted origin host");
  });

  it("blocks cross-tenant authorization bypass from other Supabase projects", async () => {
    const req = new Request("https://9try.gnouht.space/media/moments/photo.webp?origin=https://evil-project.supabase.co/storage/v1/object/sign/moments/photo.webp?token=abc");
    const res = await handleMedia(req, {}, dummyCtx);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe("Untrusted origin host");
  });

  it("blocks origin path mismatch with requested bucket or key", async () => {
    const req = new Request("https://9try.gnouht.space/media/moments/victim_photo.webp?origin=https://jqmkfgmfisjmqizqyyct.supabase.co/storage/v1/object/sign/moments/other_photo.webp?token=abc");
    const res = await handleMedia(req, {}, dummyCtx);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe("Origin path or token mismatch");
  });

  it("blocks origin URLs without a token", async () => {
    const req = new Request("https://9try.gnouht.space/media/moments/photo.webp?origin=https://jqmkfgmfisjmqizqyyct.supabase.co/storage/v1/object/sign/moments/photo.webp");
    const res = await handleMedia(req, {}, dummyCtx);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe("Origin path or token mismatch");
  });

  it("verifies user token authorization against Supabase on R2 cache hit", async () => {
    const r2Key = "moments/photo.webp";
    const origin = "https://jqmkfgmfisjmqizqyyct.supabase.co/storage/v1/object/sign/moments/photo.webp?token=expired_token";
    const mockR2 = {
      get: vi.fn().mockResolvedValue({
        body: new ReadableStream(),
        writeHttpMetadata: vi.fn(),
      }),
      put: vi.fn(),
    };

    // Simulate Supabase rejecting the expired token during HEAD check
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 403 })));

    const req = new Request(`https://9try.gnouht.space/media/${r2Key}?origin=${encodeURIComponent(origin)}`);
    const res = await handleMedia(req, { MEDIA: mockR2 }, dummyCtx);

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe("Unauthorized media access");
  });

  it("serves from R2 cache when token is valid and sets security headers", async () => {
    const r2Key = "moments/photo.webp";
    const origin = "https://jqmkfgmfisjmqizqyyct.supabase.co/storage/v1/object/sign/moments/photo.webp?token=valid_token";
    const mockR2 = {
      get: vi.fn().mockResolvedValue({
        body: "image-bytes",
        writeHttpMetadata: (headers: Headers) => {
          headers.set("Content-Type", "image/webp");
        },
      }),
      put: vi.fn(),
    };

    // Simulate Supabase accepting the token during HEAD check
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 200 })));

    const req = new Request(`https://9try.gnouht.space/media/${r2Key}?origin=${encodeURIComponent(origin)}`);
    const res = await handleMedia(req, { MEDIA: mockR2 }, dummyCtx);

    expect(res.status).toBe(200);
    expect(res.headers.get("X-Cache")).toBe("HIT");
    expect(res.headers.get("Cache-Control")).toContain("private");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("streams from Supabase and caches to R2 on cache miss", async () => {
    const r2Key = "chat/msg1/pic.webp";
    const origin = "https://jqmkfgmfisjmqizqyyct.supabase.co/storage/v1/object/sign/chat/msg1/pic.webp?token=valid_token";
    const mockR2 = {
      get: vi.fn().mockResolvedValue(null),
      put: vi.fn().mockResolvedValue({}),
    };

    const upstreamStream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("fresh-image-data"));
        controller.close();
      }
    });

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(upstreamStream, {
      status: 200,
      headers: { "Content-Type": "image/webp" }
    })));

    const req = new Request(`https://9try.gnouht.space/media/${r2Key}?origin=${encodeURIComponent(origin)}`);
    const res = await handleMedia(req, { MEDIA: mockR2 }, dummyCtx);

    expect(res.status).toBe(200);
    expect(res.headers.get("X-Cache")).toBe("MISS");
    expect(res.headers.get("Cache-Control")).toContain("private");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(dummyCtx.waitUntil).toHaveBeenCalled();
  });

  it("streams a feed photo from Supabase on a cache miss", async () => {
    const r2Key = "feed/user/photo.jpg";
    const origin = "https://jqmkfgmfisjmqizqyyct.supabase.co/storage/v1/object/sign/feed/user/photo.jpg?token=valid_token";
    const mockR2 = {
      get: vi.fn().mockResolvedValue(null),
      put: vi.fn().mockResolvedValue({}),
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("feed-photo", {
      status: 200,
      headers: { "Content-Type": "image/jpeg" },
    })));

    const req = new Request(`https://9try.gnouht.space/media/${r2Key}?origin=${encodeURIComponent(origin)}`);
    const res = await handleMedia(req, { MEDIA: mockR2 }, dummyCtx);

    expect(res.status).toBe(200);
    expect(res.headers.get("X-Cache")).toBe("MISS");
    expect(await res.text()).toBe("feed-photo");
  });
});

describe("Direct Cloudflare R2 Media API & HMAC delivery", () => {
  const dummyCtx = { waitUntil: vi.fn() };
  const secret = "test-media-signing-secret-0123456789abcdef";
  const baseEnv = {
    SUPABASE_URL: "https://ighesmnxyzxpnyaxrpdf.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
    MEDIA_SIGNING_SECRET: secret,
  };

  it("uploads directly to R2 after register_media_object RPC authorization", async () => {
    const put = vi.fn().mockResolvedValue({});
    const fetchMock = vi.fn().mockResolvedValue(new Response("true", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const req = new Request(
      "https://9try.gnouht.space/api/media/upload/avatars/users/00000000-0000-4000-8000-000000001701/00000000-0000-4000-8000-000000001741.webp",
      {
        method: "PUT",
        headers: {
          Authorization: "Bearer user-jwt",
          "Content-Type": "image/webp",
        },
        body: new Uint8Array([1, 2, 3, 4]),
      },
    );

    const res = await handleMediaApi(req, { ...baseEnv, MEDIA: { put } }, dummyCtx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      ok: true,
      bucket: "avatars",
      path: "users/00000000-0000-4000-8000-000000001701/00000000-0000-4000-8000-000000001741.webp",
      url: "/media/avatars/users/00000000-0000-4000-8000-000000001701/00000000-0000-4000-8000-000000001741.webp",
    });
    expect(put).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://ighesmnxyzxpnyaxrpdf.supabase.co/rest/v1/rpc/register_media_object",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("returns 503 r2_not_configured when MEDIA bucket is not bound yet", async () => {
    const req = new Request("https://9try.gnouht.space/api/media/sign", {
      method: "POST",
      headers: { Authorization: "Bearer user-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({ bucket: "moments", paths: ["a/b.jpg"] }),
    });
    const res = await handleMediaApi(req, baseEnv, dummyCtx);
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("r2_not_configured");
  });

  it("batch-signs authorized paths and serves HMAC-signed private R2 photos with zero Supabase calls", async () => {
    const path = "00000000-0000-4000-8000-000000001701/00000000-0000-4000-8000-000000001711.jpg";
    const rpcFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify([path]), { status: 200 }));
    vi.stubGlobal("fetch", rpcFetch);

    const mockR2 = {
      get: vi.fn().mockResolvedValue({
        body: "r2-private-photo",
        writeHttpMetadata: (headers: Headers) => headers.set("Content-Type", "image/webp"),
      }),
    };

    const signReq = new Request("https://9try.gnouht.space/api/media/sign", {
      method: "POST",
      headers: { Authorization: "Bearer user-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({ bucket: "moments", paths: [path, "other/forbidden.jpg"] }),
    });
    const signRes = await handleMediaApi(signReq, { ...baseEnv, MEDIA: mockR2 }, dummyCtx);
    expect(signRes.status).toBe(200);
    const { urls } = await signRes.json();
    expect(Object.keys(urls)).toEqual([path]);
    expect(urls[path]).toMatch(/^\/media\/moments\/.+\?exp=\d+&sig=[A-Za-z0-9_-]+$/);

    // Now fetch the signed photo — Supabase must NOT be called at all!
    const zeroFetch = vi.fn();
    vi.stubGlobal("fetch", zeroFetch);
    const getRes = await handleMedia(new Request(`https://9try.gnouht.space${urls[path]}`), { ...baseEnv, MEDIA: mockR2 }, dummyCtx);
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("X-Cache")).toBe("R2-HIT");
    expect(getRes.headers.get("Cache-Control")).toContain("private");
    expect(await getRes.text()).toBe("r2-private-photo");
    expect(zeroFetch).not.toHaveBeenCalled();

    // Tampering with signature or key must be refused.
    const tampered = await handleMedia(
      new Request(`https://9try.gnouht.space${urls[path]}X`),
      { ...baseEnv, MEDIA: mockR2 },
      dummyCtx,
    );
    expect(tampered.status).toBe(403);
  });

  it("serves immutable versioned avatars straight from R2 with zero Supabase calls", async () => {
    const zeroFetch = vi.fn();
    vi.stubGlobal("fetch", zeroFetch);
    const mockR2 = {
      get: vi.fn().mockResolvedValue({
        body: "avatar-bytes",
        writeHttpMetadata: (headers: Headers) => headers.set("Content-Type", "image/webp"),
      }),
    };
    const avatarUrl = "https://9try.gnouht.space/media/avatars/users/00000000-0000-4000-8000-000000001701/00000000-0000-4000-8000-000000001741.webp";
    const res = await handleMedia(new Request(avatarUrl), { ...baseEnv, MEDIA: mockR2 }, dummyCtx);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("public, max-age=31536000, immutable");
    expect(await res.text()).toBe("avatar-bytes");
    expect(zeroFetch).not.toHaveBeenCalled();
  });

  it("deletes only DB-authorized paths from R2", async () => {
    const del = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(["u1/p1.jpg"]), { status: 200 })));
    const req = new Request("https://9try.gnouht.space/api/media/delete", {
      method: "POST",
      headers: { Authorization: "Bearer user-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({ bucket: "feed", paths: ["u1/p1.jpg", "u2/other.jpg"] }),
    });
    const res = await handleMediaApi(req, { ...baseEnv, MEDIA: { delete: del } }, dummyCtx);
    expect(res.status).toBe(200);
    expect(del).toHaveBeenCalledWith(["feed/u1/p1.jpg"]);
  });
});
