import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PushSetup } from "./domain/Push";
import { askAllowed, askKey, askLater, askLimit, askPause, pushAskState, readAsk } from "./domain/pushAsk";

const fresh: PushSetup = { supported: true, configured: true, permission: "default", subscribed: false, optedOut: false };
const phone = { ios: false, installed: false };

describe("what the app offers about push on a device", () => {
  it("offers one tap where the browser has not been asked yet", () => {
    expect(pushAskState(fresh, phone)).toBe("enable");
    // The same for an app installed on an iPhone: there push works, after one tap.
    expect(pushAskState(fresh, { ios: true, installed: true })).toBe("enable");
  });
  it("offers nothing where push is already on, or where the browser already allows it (the app signs it up by itself)", () => {
    expect(pushAskState({ ...fresh, subscribed: true }, phone)).toBe("hidden");
    expect(pushAskState({ ...fresh, permission: "granted" }, phone)).toBe("hidden");
  });
  it("offers nothing where a tap cannot help: blocked, turned off here by the person, a build without the key, no push at all", () => {
    expect(pushAskState({ ...fresh, permission: "denied" }, phone)).toBe("hidden");
    expect(pushAskState({ ...fresh, optedOut: true }, phone)).toBe("hidden");
    expect(pushAskState({ ...fresh, configured: false }, phone)).toBe("hidden");
    expect(pushAskState({ ...fresh, supported: false }, phone)).toBe("hidden");
  });
  it("shows an iPhone in Safari the way to the Home Screen, since only an installed app gets pushes there", () => {
    expect(pushAskState({ ...fresh, supported: false }, { ios: true, installed: false })).toBe("install-ios");
  });
});

describe("how often the card asks", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
    });
  });

  it("asks at first, comes back three days after each 'later', and stops after the second", () => {
    const now = Date.UTC(2026, 10, 30, 9);
    expect(askAllowed(readAsk("u1"), now)).toBe(true);
    askLater("u1", now);
    expect(askAllowed(readAsk("u1"), now + askPause - 1)).toBe(false);
    expect(askAllowed(readAsk("u1"), now + askPause)).toBe(true);
    askLater("u1", now + askPause);
    expect(readAsk("u1").later).toBe(askLimit);
    expect(askAllowed(readAsk("u1"), now + 10 * askPause)).toBe(false);
  });
  it("is kept per account on the device, and a broken value counts as nothing", () => {
    askLater("u1", 0);
    expect(readAsk("u2")).toEqual({ later: 0, until: 0 });
    store.set(askKey("u3"), "{not json");
    expect(readAsk("u3")).toEqual({ later: 0, until: 0 });
  });
});
