import { describe, expect, it, vi } from "vitest";
import handler from "../../public/push-handler.js?raw";

/** The service worker's push part (public/push-handler.js), run in a stand-in for a worker's global scope. */
function worker(userAgent: string, windows: { url: string; focused: boolean; visibilityState: string }[] = []) {
  const listeners: Record<string, (event: unknown) => void> = {};
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const deletedCaches: string[] = [];
  const self = {
    navigator: { userAgent },
    location: { origin: "https://9try.gnouht.space" },
    addEventListener: (type: string, listener: (event: unknown) => void) => { listeners[type] = listener; },
    caches: { delete: async (name: string) => { deletedCaches.push(name); return true; } },
    registration: {
      showNotification: async (title: string, options: Record<string, unknown>) => { shown.push({ title, options }); },
      // The notifications on screen: the last one shown with each tag, as a browser keeps them.
      getNotifications: async ({ tag }: { tag: string }) => {
        const last = [...shown].reverse().find(item => item.options.tag === tag);
        return last ? [{ tag, timestamp: last.options.timestamp }] : [];
      },
    },
    clients: { matchAll: async () => windows, openWindow: async (url: string) => { opened.push(url); } },
  };
  // The worker's `self` is this stand-in; nothing else of the page is in reach of the script.
  new Function("self", "URL", handler)(self, URL);
  const push = async (payload: object) => {
    let work: Promise<unknown> = Promise.resolve();
    listeners.push({ data: { json: () => payload, text: () => JSON.stringify(payload) }, waitUntil: (promise: Promise<unknown>) => { work = promise; } });
    await work;
  };
  const tap = async (url: string) => {
    let work: Promise<unknown> = Promise.resolve();
    listeners.notificationclick({ notification: { close() {}, data: { url } }, waitUntil: (promise: Promise<unknown>) => { work = promise; } });
    await work;
  };
  const activate = async () => {
    let work: Promise<unknown> = Promise.resolve();
    listeners.activate?.({ waitUntil: (promise: Promise<unknown>) => { work = promise; } });
    await work;
  };
  return { push, shown, tap, opened, activate, deletedCaches };
}

/** An open window of the app: it records being focused, asked and reloaded; `answers` says whether it is a build that changes screen itself. */
function appWindow(url: string, answers: boolean) {
  const seen = { focused: 0, asked: [] as unknown[], navigated: [] as string[] };
  const client = {
    url, focused: false, visibilityState: "hidden",
    focus: async () => { seen.focused += 1; return client; },
    postMessage: (data: unknown, ports: MessagePort[]) => { seen.asked.push(data); if (answers) ports[0].postMessage("opened"); },
    navigate: async (to: string) => { seen.navigated.push(to); return client; },
  };
  return { client, seen };
}
const chrome = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const face = "data:image/jpeg;base64,QUJD";
const message = { title: "Kha", body: "Tối nay đi không?", url: "/chat/c1", tag: "chat:c1:u2", kind: "chat_message", icon: face };

describe("the push handler", () => {
  it("shows a message with the sender's face, and sounds again for a new one in the same conversation", async () => {
    const { push, shown } = worker(chrome);
    await push(message);
    expect(shown[0].title).toBe("Kha");
    expect(shown[0].options).toMatchObject({ body: "Tối nay đi không?", icon: face, tag: "chat:c1:u2", renotify: true, data: { url: "/chat/c1" } });
  });

  it("rings once for a burst of messages in one conversation, then quietly brings the notification up to date, and rings again after 30 seconds", async () => {
    const { push, shown } = worker(chrome);
    const now = vi.spyOn(Date, "now");
    now.mockReturnValue(1_000_000);
    await push(message);
    now.mockReturnValue(1_010_000);
    await push({ ...message, body: "Đi đâu?" });
    now.mockReturnValue(1_045_000);
    await push({ ...message, body: "Trả lời đi" });
    now.mockRestore();
    expect(shown.map(item => item.options.renotify)).toEqual([true, false, true]);
    expect(shown.map(item => item.options.body)).toEqual(["Tối nay đi không?", "Đi đâu?", "Trả lời đi"]);
  });

  it("keeps the app's icon for anything that is not a small picture, and stays quiet for an update of anything else", async () => {
    const { push, shown } = worker(chrome);
    await push({ ...message, icon: "https://example.com/a.png" });
    await push({ title: "Lời mời kết bạn", body: "", url: "/me/friends", tag: "friend:1", kind: "friend_request" });
    expect(shown[0].options.icon).toBe("/icon-192.png");
    expect(shown[1].options.renotify).toBe(false);
  });

  it("does not ring someone who is reading that very conversation, but does for another one or a window behind", async () => {
    const reading = worker(chrome, [{ url: "https://9try.gnouht.space/chat/c1", focused: true, visibilityState: "visible" }]);
    await reading.push(message);
    await reading.push({ ...message, url: "/chat/c2", tag: "chat:c2:u2" });
    expect(reading.shown.map(item => item.options.tag)).toEqual(["chat:c2:u2"]);
    const behind = worker(chrome, [{ url: "https://9try.gnouht.space/chat/c1", focused: false, visibilityState: "hidden" }]);
    await behind.push(message);
    expect(behind.shown).toHaveLength(1);
  });

  it("always shows something on Safari, which may take push away from a site that shows nothing", async () => {
    const { push, shown } = worker(iphone, [{ url: "https://9try.gnouht.space/chat/c1", focused: true, visibilityState: "visible" }]);
    await push(message);
    expect(shown).toHaveLength(1);
  });

  it("brings an open app to the front and lets it change screen itself, without loading it again", async () => {
    const { client, seen } = appWindow("https://9try.gnouht.space/calendar", true);
    const { tap, opened } = worker(chrome, [client]);
    await tap("/chat/c1");
    expect(seen).toEqual({ focused: 1, asked: [{ type: "gnouht:open", url: "/chat/c1" }], navigated: [] });
    expect(opened).toEqual([]);
  });
  it("loads the address in an open app that does not answer (a build from before), and opens a window when none is open", async () => {
    const { client, seen } = appWindow("https://9try.gnouht.space/calendar", false);
    const { tap } = worker(chrome, [client]);
    await tap("/chat/c1");
    expect(seen.navigated).toEqual(["https://9try.gnouht.space/chat/c1"]);
    const none = worker(chrome, []);
    await none.tap("https://evil.example/x");
    expect(none.opened).toEqual(["https://9try.gnouht.space/notifications"]);
  });
  it("follows only a plain path inside the app", async () => {
    const { push, shown } = worker(chrome);
    await push({ ...message, url: "https://evil.example/x" });
    expect(shown[0].options.data).toEqual({ url: "/notifications" });
  });
  it("purges legacy static caches on activate without touching current caches", async () => {
    const { activate, deletedCaches } = worker(chrome);
    await activate();
    expect(deletedCaches).toEqual(["gnouht-static-v1", "gnouht-static-v2"]);
  });
});
