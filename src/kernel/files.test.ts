import { describe, expect, it, vi, beforeEach } from "vitest";
import { SignedFiles } from "./files";

describe("SignedFiles", () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
      clear: () => { store.clear(); },
    });
  });

  it("fetches and caches signed addresses for files", async () => {
    const mockCreateSignedUrls = vi.fn().mockResolvedValue({
      data: [
        { path: "user1/photo1.webp", signedUrl: "https://jqmkfgmfisjmqizqyyct.supabase.co/storage/v1/object/sign/moments/user1/photo1.webp?token=xyz" },
        { path: "user1/photo2.webp", signedUrl: "https://jqmkfgmfisjmqizqyyct.supabase.co/storage/v1/object/sign/moments/user1/photo2.webp?token=abc" }
      ],
      error: null
    });

    const mockDb = {
      storage: {
        from: () => ({
          createSignedUrls: mockCreateSignedUrls,
          upload: vi.fn(),
          remove: vi.fn()
        })
      }
    } as any;

    const files = new SignedFiles(mockDb, "moments");
    const result = await files.addresses(["user1/photo1.webp", "user1/photo2.webp"]);

    expect(result.size).toBe(2);
    expect(mockCreateSignedUrls).toHaveBeenCalledTimes(1);

    // Second call should hit the in-memory cache without calling Supabase again
    const cachedResult = await files.addresses(["user1/photo1.webp"]);
    expect(cachedResult.size).toBe(1);
    expect(mockCreateSignedUrls).toHaveBeenCalledTimes(1);
  });

  it("uploads with correct webp content type", async () => {
    const mockUpload = vi.fn().mockResolvedValue({ error: null });
    const mockDb = {
      storage: {
        from: () => ({
          createSignedUrls: vi.fn(),
          upload: mockUpload,
          remove: vi.fn()
        })
      }
    } as any;

    const files = new SignedFiles(mockDb, "moments");
    const blob = new Blob(["fake-image-bytes"], { type: "image/webp" });
    await files.put("user1/test.webp", blob, 31536000);

    expect(mockUpload).toHaveBeenCalledWith("user1/test.webp", blob, {
      contentType: "image/webp",
      cacheControl: "31536000"
    });
  });

  it("clears cached addresses upon removal", async () => {
    const mockRemove = vi.fn().mockResolvedValue({ error: null });
    const mockDb = {
      storage: {
        from: () => ({
          createSignedUrls: vi.fn(),
          upload: vi.fn(),
          remove: mockRemove
        })
      }
    } as any;

    const files = new SignedFiles(mockDb, "moments");
    await files.remove(["user1/photo1.webp"]);
    expect(mockRemove).toHaveBeenCalledWith(["user1/photo1.webp"]);
    expect(localStorage.getItem("gnouht-file:moments:user1/photo1.webp")).toBeNull();
  });

  it("uploads, batch-signs, downloads, and removes directly via Cloudflare R2 API when directR2 is enabled", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/media/upload/moments/")) {
        expect(init?.method).toBe("PUT");
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url === "/api/media/sign") {
        return new Response(JSON.stringify({
          urls: { "u1/p1.jpg": "/media/moments/u1/p1.jpg?exp=9999999999&sig=abc" },
          expiresAt: Date.now() + 86_400_000,
        }), { status: 200 });
      }
      if (url.startsWith("/media/moments/u1/p1.jpg")) {
        return new Response(new Blob(["r2-bytes"], { type: "image/webp" }), { status: 200 });
      }
      if (url === "/api/media/delete") {
        return new Response(JSON.stringify({ ok: true, deleted: ["u1/p1.jpg"] }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const mockStorage = { createSignedUrls: vi.fn(), upload: vi.fn(), remove: vi.fn(), download: vi.fn() };
    const mockDb = {
      auth: { getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: "jwt-1" } } }) },
      storage: { from: () => mockStorage },
    } as any;

    const files = new SignedFiles(mockDb, "moments", { directR2: true });
    await files.put("u1/p1.jpg", new Blob(["img"], { type: "image/webp" }), 86_400);
    const urls = await files.addresses(["u1/p1.jpg"]);
    expect(urls.get("u1/p1.jpg")).toBe("/media/moments/u1/p1.jpg?exp=9999999999&sig=abc");

    const downloaded = await files.download("u1/p1.jpg");
    expect(await downloaded.text()).toBe("r2-bytes");

    await files.remove(["u1/p1.jpg"]);
    // Supabase Storage was never called at all!
    expect(mockStorage.upload).not.toHaveBeenCalled();
    expect(mockStorage.createSignedUrls).not.toHaveBeenCalled();
    expect(mockStorage.download).not.toHaveBeenCalled();
    expect(mockStorage.remove).not.toHaveBeenCalled();
  });

  it("falls back transparently to Supabase Storage if Worker returns 503 r2_not_configured", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "r2_not_configured" }), { status: 503 })));
    const mockUpload = vi.fn().mockResolvedValue({ error: null });
    const mockDb = {
      auth: { getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: "jwt-1" } } }) },
      storage: { from: () => ({ upload: mockUpload, createSignedUrls: vi.fn(), remove: vi.fn() }) },
    } as any;

    const files = new SignedFiles(mockDb, "feed", { directR2: true });
    const blob = new Blob(["img"], { type: "image/webp" });
    await files.put("u1/p2.jpg", blob, 31_536_000);
    expect(mockUpload).toHaveBeenCalledTimes(1);
  });
});
