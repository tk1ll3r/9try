import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activateWaitingAndReload,
  AUTO_RELOAD_COOLDOWN_MS,
  canAutoReload,
  clearAutoReloadGuard,
  markAutoReload,
  resetReloadStateForTests,
} from "./swUpdate";

function installFakeStorage() {
  const store = new Map<string, string>();
  const fake = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
    clear: () => { store.clear(); },
  };
  vi.stubGlobal("sessionStorage", fake);
  return { store, fake };
}

describe("swUpdate reload guard & waiting worker activation", () => {
  beforeEach(() => {
    installFakeStorage();
    resetReloadStateForTests();
    if (typeof globalThis.window === "undefined") {
      vi.stubGlobal("window", globalThis);
    }
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("allows one automatic reload, blocks repeats during the 30s cooldown, and allows again after cooldown or clear", () => {
    const t0 = 1_000_000;
    expect(canAutoReload(t0)).toBe(true);
    markAutoReload(t0);
    expect(canAutoReload(t0 + 5_000)).toBe(false);
    expect(canAutoReload(t0 + AUTO_RELOAD_COOLDOWN_MS - 1)).toBe(false);
    expect(canAutoReload(t0 + AUTO_RELOAD_COOLDOWN_MS)).toBe(true);
    // Clock moving backwards should not lock out updates forever.
    expect(canAutoReload(t0 - 1_000)).toBe(true);

    markAutoReload(t0);
    expect(canAutoReload(t0 + 1_000)).toBe(false);
    clearAutoReloadGuard();
    expect(canAutoReload(t0 + 1_000)).toBe(true);
  });

  it("handles blocked sessionStorage according to caller fallback", () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
      removeItem: () => { throw new Error("blocked"); },
    });
    expect(canAutoReload(Date.now(), AUTO_RELOAD_COOLDOWN_MS, false)).toBe(false);
    expect(canAutoReload(Date.now(), AUTO_RELOAD_COOLDOWN_MS, true)).toBe(true);
  });

  it("posts SKIP_WAITING to a waiting service worker and reloads once on controllerchange", async () => {
    const listeners = new Map<string, Set<() => void>>();
    const posted: unknown[] = [];
    const sw = {
      getRegistration: vi.fn().mockResolvedValue({
        waiting: {
          postMessage: (msg: unknown) => {
            posted.push(msg);
            // Simulate browser activating the new SW and emitting controllerchange.
            setTimeout(() => {
              for (const fn of [...(listeners.get("controllerchange") ?? [])]) fn();
            }, 10);
          },
        },
        update: vi.fn().mockResolvedValue(undefined),
      }),
      addEventListener: (type: string, fn: () => void) => {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener: (type: string, fn: () => void) => {
        listeners.get(type)?.delete(fn);
      },
    };
    vi.stubGlobal("navigator", { serviceWorker: sw });

    const reload = vi.fn();
    const didReload = await activateWaitingAndReload({ waitMs: 500, reload });
    expect(didReload).toBe(true);
    expect(posted).toEqual([{ type: "SKIP_WAITING" }]);
    expect(reload).toHaveBeenCalledTimes(1);

    // Even after resetting in-flight (simulating the reloaded page), cooldown blocks another automatic reload.
    resetReloadStateForTests();
    const second = await activateWaitingAndReload({ waitMs: 500, reload });
    expect(second).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);

    // Explicit manual retry (`force: true`) still activates waiting SW and reloads.
    const forced = await activateWaitingAndReload({ force: true, waitMs: 500, reload });
    expect(forced).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("deduplicates concurrent reload calls", async () => {
    vi.stubGlobal("navigator", {});
    const reload = vi.fn();
    const [a, b] = await Promise.all([
      activateWaitingAndReload({ reload }),
      activateWaitingAndReload({ reload }),
    ]);
    expect(a).toBe(true);
    expect(b).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
