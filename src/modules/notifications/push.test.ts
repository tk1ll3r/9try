import { beforeEach, describe, expect, it, vi } from "vitest";
import { deviceLabel } from "./domain/Push";
import { PushData } from "./infrastructure/PushData";

describe("the name of a device in the list of devices", () => {
  it("is the browser and the system, as the browser tells them", () => {
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36")).toBe("Chrome · Android");
    expect(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1")).toBe("Safari · iPhone");
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36 Edg/129.0.0.0")).toBe("Edge · Windows");
    expect(deviceLabel("Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0")).toBe("Firefox · Linux");
  });
  it("tells an iPad that says it is a Mac by its touch screen", () => {
    const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";
    expect(deviceLabel(mac, 0)).toBe("Safari · Mac");
    expect(deviceLabel(mac, 5)).toBe("Safari · iPad");
  });
  it("is empty for a browser it does not know, so the list says so instead of guessing", () => {
    expect(deviceLabel("SomethingNew/1.0")).toBe("");
  });
});

describe("PushData automatic sync after app update", () => {
  const store = new Map<string, string>();
  const oldKeyBytes = new Uint8Array([1, 2, 3, 4]).buffer;
  const newKey = "AQIDBQ"; // base64url([1, 2, 3, 5])

  function makeSub(endpoint: string, keyBytes: ArrayBuffer | null) {
    return {
      endpoint,
      options: { applicationServerKey: keyBytes },
      unsubscribe: vi.fn().mockResolvedValue(true),
      toJSON: () => ({ endpoint, keys: { p256dh: "p256dh-val", auth: "auth-val" } }),
    } as unknown as PushSubscription;
  }

  function stubBrowser(existing: PushSubscription | null, fresh: PushSubscription, permission: NotificationPermission = "granted") {
    const subscribe = vi.fn().mockResolvedValue(fresh);
    const getSubscription = vi.fn().mockResolvedValue(existing);
    const registration = { pushManager: { getSubscription, subscribe } } as unknown as ServiceWorkerRegistration;
    vi.stubGlobal("Notification", { permission });
    vi.stubGlobal("PushManager", function PushManager() {});
    vi.stubGlobal("window", { PushManager: function PushManager() {}, Notification: { permission } });
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/129.0.0.0 Mobile Safari/537.36",
      maxTouchPoints: 5,
      serviceWorker: {
        getRegistration: vi.fn().mockResolvedValue(registration),
        ready: Promise.resolve(registration),
      },
    });
    return { subscribe, getSubscription };
  }

  function makeDb(pushEnabled = true) {
    const upsert = vi.fn().mockResolvedValue({ error: null });
    const savePrefs = vi.fn().mockResolvedValue({ error: null });
    const delEq = vi.fn().mockResolvedValue({ error: null });
    const db = {
      from: (table: string) => {
        if (table === "notification_preferences") {
          return {
            select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { push_enabled: pushEnabled }, error: null }) }) }),
            upsert: savePrefs,
          };
        }
        return {
          upsert,
          delete: () => ({ eq: delEq }),
        };
      },
    } as any;
    return { db, upsert, delEq, savePrefs };
  }

  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });
  });

  it("silently rotates an existing subscription when the build VAPID key changed", async () => {
    const oldSub = makeSub("https://fcm.googleapis.com/fcm/send/old", oldKeyBytes);
    const freshSub = makeSub("https://fcm.googleapis.com/fcm/send/new", new Uint8Array([1, 2, 3, 5]).buffer);
    const { subscribe } = stubBrowser(oldSub, freshSub);
    const { db, upsert, delEq } = makeDb(true);

    const push = new PushData(db, "user-1", newKey);
    expect(await push.sync()).toBe(true);

    expect(delEq).toHaveBeenCalledWith("endpoint", "https://fcm.googleapis.com/fcm/send/old");
    expect(oldSub.unsubscribe).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ endpoint: "https://fcm.googleapis.com/fcm/send/new" }), { onConflict: "endpoint" });
  });

  it("rotates on Safari when applicationServerKey is null and localStorage does not match the new VAPID key", async () => {
    const safariOldSub = makeSub("https://web.push.apple.com/old", null);
    const freshSub = makeSub("https://web.push.apple.com/new", null);
    const { subscribe } = stubBrowser(safariOldSub, freshSub);
    const { db, upsert } = makeDb(true);

    const push = new PushData(db, "user-1", newKey);
    expect(await push.sync()).toBe(true);

    expect(safariOldSub.unsubscribe).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ endpoint: "https://web.push.apple.com/new" }), { onConflict: "endpoint" });
    expect(store.get("gnouht-push-vapid")).toBe(newKey);
  });

  it("silently re-subscribes when browser subscription was cleared (e.g. sign-out/update) but permission is granted and push is enabled", async () => {
    const freshSub = makeSub("https://fcm.googleapis.com/fcm/send/restored", new Uint8Array([1, 2, 3, 5]).buffer);
    const { subscribe } = stubBrowser(null, freshSub, "granted");
    const { db, upsert } = makeDb(true);

    const push = new PushData(db, "user-1", newKey);
    expect(await push.sync()).toBe(true);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ endpoint: "https://fcm.googleapis.com/fcm/send/restored" }), { onConflict: "endpoint" });
  });

  it("signs up a browser that already allows notifications even when the account's switch is off, and turns the switch on", async () => {
    // A new device, or an app installed from the same browser: permission is there, nobody needs to be asked.
    const freshSub = makeSub("https://fcm.googleapis.com/fcm/send/installed", new Uint8Array([1, 2, 3, 5]).buffer);
    const { subscribe } = stubBrowser(null, freshSub, "granted");
    const { db, upsert, savePrefs } = makeDb(false);

    const push = new PushData(db, "user-1", newKey);
    expect(await push.sync()).toBe(true);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ endpoint: "https://fcm.googleapis.com/fcm/send/installed" }), { onConflict: "endpoint" });
    expect(savePrefs).toHaveBeenCalledWith(expect.objectContaining({ user_id: "user-1", push_enabled: true }));
    // Once done, a second run does nothing more.
    expect(await push.sync()).toBe(true);
    expect(subscribe).toHaveBeenCalledTimes(1);
  });

  it("asks nothing and signs up nothing where the browser has not been asked yet: that takes the person's tap", async () => {
    const { subscribe } = stubBrowser(null, makeSub("https://fcm.googleapis.com/fcm/send/x", null), "default");
    const { db, upsert } = makeDb(true);
    expect(await new PushData(db, "user-1", newKey).sync()).toBe(false);
    expect(subscribe).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });

  it("says in its setup whether the person turned push off on this device", async () => {
    stubBrowser(null, makeSub("https://fcm.googleapis.com/fcm/send/x", null), "granted");
    const { db } = makeDb(true);
    expect((await new PushData(db, "user-1", newKey).setup()).optedOut).toBe(false);
    store.set("gnouht-push-opted-out", "1");
    expect((await new PushData(db, "user-1", newKey).setup()).optedOut).toBe(true);
  });

  it("respects explicit opt-out on this device and does not re-subscribe after disable()", async () => {
    store.set("gnouht-push-opted-out", "1");
    const freshSub = makeSub("https://fcm.googleapis.com/fcm/send/should-not-run", null);
    const { subscribe } = stubBrowser(null, freshSub, "granted");
    const { db, upsert } = makeDb(true);

    const push = new PushData(db, "user-1", newKey);
    expect(await push.sync()).toBe(false);
    expect(subscribe).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });
});
