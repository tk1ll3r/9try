import { afterEach, expect, test, vi } from "vitest";
import { handleGanRequest, handleSiemRequest } from "./siem.js";

afterEach(() => vi.unstubAllGlobals());

test("SIEM search uses Worker-compatible manual redirect handling", async () => {
  const fetchMock = vi.fn(async (_url, init) => {
    expect(init.redirect).toBe("manual");
    return new Response(JSON.stringify({ hits: { total: { value: 0 }, hits: [] }, aggregations: {} }), {
      headers: { "Content-Type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);

  const result = await handleSiemRequest(
    new URL("http://worker.local/crypto/api/siem/datasets"),
    { CRYPTO_SIEM_URL: "http://127.0.0.1:9200" },
  );

  expect(result.total).toBe(0);
  expect(fetchMock).toHaveBeenCalledOnce();
});

test("dataset list forwards the GAN utility report to the CryptoTrust UI", async () => {
  const utility = { status: "evaluated", synthetic_train: { macro_f1: 0.72 } };
  const fetchMock = vi.fn(async (_url, init) => {
    const body = JSON.parse(init.body);
    expect(body._source).toContain("utility");
    return new Response(JSON.stringify({ hits: { total: { value: 1 }, hits: [{
      sort: ["2026-10-24T00:00:00Z", "gan-test"],
      _source: { dataset_id: "gan-test", run_id: "gan-test", created_at: "2026-10-24T00:00:00Z", utility },
    }] } }), { headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);

  const result = await handleSiemRequest(
    new URL("http://worker.local/crypto/api/siem/datasets"),
    { CRYPTO_SIEM_URL: "http://127.0.0.1:9200" },
  );

  expect(result.items[0].utility).toEqual(utility);
});

test("GAN does not follow an upstream redirect", async () => {
  const fetchMock = vi.fn(async (_url, init) => {
    expect(init.redirect).toBe("manual");
    return new Response(null, { status: 302, headers: { Location: "http://169.254.169.254/" } });
  });
  vi.stubGlobal("fetch", fetchMock);

  await expect(handleGanRequest(
    new Request("http://worker.local/crypto/api/siem/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sample_count: 100, seed: 7, condition: "mixed" }),
    }),
    new URL("http://worker.local/crypto/api/siem/generate"),
    { CRYPTO_GAN_URL: "http://127.0.0.1:8090", CRYPTO_GAN_API_KEY: "test-token" },
  )).rejects.toMatchObject({ status: 502, code: "gan_upstream_redirect" });
  expect(fetchMock).toHaveBeenCalledOnce();
});
