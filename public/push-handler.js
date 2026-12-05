// The part of the service worker that receives a push and opens the app from it. vite.config.ts adds it to
// the generated worker. A push is text from a server, so the link in it is followed only when it is a plain
// path of this app; the worker that sends it (supabase/functions/_shared/notificationTexts.ts) has the same rule.
const inApp = (url) => typeof url === "string" && /^\/[A-Za-z0-9_\-/]*$/.test(url) && !url.includes("//") ? url : "/notifications";

/** How long after one ring a new message of the same conversation stays quiet. */
const quietMs = 30_000;
/** Safari (iPhone, iPad, Mac), whose push must always show something. */
const safari = () => /Safari\//.test(self.navigator.userAgent) && !/(Chrome|Chromium|CriOS|Edg|Android)\//.test(self.navigator.userAgent);
/** Whether a window of the app is in front, on this path. */
const readingNow = async (path) => {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  return windows.some((client) => client.focused && client.visibilityState === "visible" && new URL(client.url).pathname === path);
};

self.addEventListener("push", (event) => {
  let payload = { title: "Gnouht Together", body: "Bạn có thông báo mới.", url: "/notifications" };
  try {
    if (event.data) payload = { ...payload, ...event.data.json() };
  } catch {
    if (event.data) payload.body = event.data.text();
  }

  const tag = typeof payload.tag === "string" ? payload.tag : undefined;
  // A message is about someone: their face, when the push carries it (a small picture inside the text; 0107). Phones
  // that do not show a page's own icon (iPhone) show the app's, as before.
  const face = typeof payload.icon === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(payload.icon) ? payload.icon : null;
  const message = payload.kind === "chat_message" || payload.kind === "chat_mention";
  const url = inApp(payload.url);
  event.waitUntil((async () => {
    // Someone reading that very conversation on screen is not rung about it, as on Messenger. Not on Safari: WebKit
    // wants a notification for every push and may take push away from a site that shows none.
    if (message && !safari() && await readingNow(url)) return;
    // A burst of messages in one conversation rings once: within 30 seconds of the last ring the notification is
    // brought up to date quietly. (The time of the last ring is the shown notification's own.)
    const shown = tag && message ? await self.registration.getNotifications({ tag }).catch(() => []) : [];
    const rangLately = shown.some((item) => Date.now() - (item.timestamp || 0) < quietMs);
    await self.registration.showNotification(String(payload.title || "Gnouht Together"), {
      body: String(payload.body ?? ""),
      icon: face ?? "/icon-192.png",
      badge: "/icon-192.png",
      data: { url },
      // A later push about the same thing replaces the earlier one instead of stacking under it; a new message in
      // the same conversation still sounds, as on Messenger, where an update of anything else stays quiet.
      tag,
      renotify: Boolean(tag && message && !rangLately),
      // Kept from the last ring while quiet, so a long conversation rings again once the 30 seconds are over.
      timestamp: rangLately ? Math.max(...shown.map((item) => item.timestamp || 0)) : Date.now(),
    });
  })());
});

/**
 * Asks an open window of the app to go to `url` itself (src/app/OpenFromPush.tsx): a screen change inside the app,
 * not a new load of the whole app. True once the app says it did; false after `wait` ms (an app from before this
 * one, which does not listen).
 */
const askToOpen = (client, url, wait = 500) => new Promise((resolve) => {
  if (typeof MessageChannel !== "function") { resolve(false); return; }
  const channel = new MessageChannel();
  const timer = setTimeout(() => resolve(false), wait);
  channel.port1.onmessage = () => { clearTimeout(timer); resolve(true); };
  try { client.postMessage({ type: "gnouht:open", url }, [channel.port2]); } catch { clearTimeout(timer); resolve(false); }
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = inApp(event.notification.data?.url);
  const target = new URL(path, self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (clients) => {
      // A window of the app that is already open is brought to the front (first: a browser lets the worker do that only
      // while it handles the tap) and taken to the screen by the app itself; reloading it took a second or more and
      // lost the kept tabs. Only an app that does not answer is loaded again at the address.
      const open = clients.find((client) => client.url === target) ?? clients.find((client) => new URL(client.url).origin === self.location.origin);
      if (!open) return self.clients.openWindow(target);
      const front = "focus" in open ? (await open.focus().catch(() => null)) ?? open : open;
      if (open.url === target) return front;
      if (!(await askToOpen(front, path)) && "navigate" in open) await open.navigate(target).catch(() => undefined);
      return front;
    }),
  );
});

// Remove older static runtime caches whose entries could contain SPA HTML fallbacks cached under stale chunk URLs.
const staleStaticCaches = ["gnouht-static-v1", "gnouht-static-v2"];
self.addEventListener("activate", (event) => {
  if (!self.caches || typeof self.caches.delete !== "function") return;
  event.waitUntil(Promise.all(staleStaticCaches.map((name) => self.caches.delete(name).catch(() => false))));
});
