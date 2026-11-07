import { describe, expect, it, vi } from "vitest";
import { lazyService } from "./lazyService";

describe("lazyService", () => {
  it("loads once, on the first call, and runs each method on the real service", async () => {
    const load = vi.fn(async () => ({ base: 2, double(this: { base: number }, value: number) { return Promise.resolve(value * this.base); } }));
    const service = lazyService(load);
    expect(load).not.toHaveBeenCalled();
    await expect(service.double(3)).resolves.toBe(6);
    await expect(service.double(4)).resolves.toBe(8);
    expect(load).toHaveBeenCalledTimes(1);
  });
  it("is not taken for a promise, and has no dispose of its own", async () => {
    const service = lazyService(async () => ({ ping: async () => "pong" }));
    await expect(Promise.resolve(service)).resolves.toBe(service);
    expect((service as { dispose?: unknown }).dispose).toBeUndefined();
  });
});
