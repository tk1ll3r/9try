import { clearDpopKeyPair } from "./dpopKeyStore";

/**
 * What this device keeps of the signed-in person that the next person on it must not see: photos in the
 * service worker's caches, signed photo addresses, chat drafts, recent event names, the friends a photo was
 * last for. Removed when the person signs out (or the session ends). Choices that say nothing about them
 * (the theme, the calendar's view, a dismissed hint) stay.
 */
const privatePrefixes = ["gnouht-file:", "gnouht-chat-draft:", "gnouht-chat-outbox:", "gnouht-feed-seen:", "gnouht-thumb-checked:"];
const privateKeys = new Set(["gnouht-moment-viewers", "gnouht-event-recent", "gnouht-mode-recent", "gnouht-mode-minutes", "gnouht-expense-book", "gnouht-meditation"]);
const privateCaches = /^gnouht-photos/;

interface Store { readonly length: number; key(index: number): string | null; removeItem(key: string): void }
interface Caches { keys(): Promise<string[]>; delete(name: string): Promise<boolean> }

/** The keys of `store` that hold the person's own things. */
export function privateStoreKeys(store: Store): string[] {
  const found: string[] = [];
  for (let index = 0; index < store.length; index++) {
    const key = store.key(index);
    if (key && (privateKeys.has(key) || privatePrefixes.some(prefix => key.startsWith(prefix)))) found.push(key);
  }
  return found;
}

/**
 * This browser stops receiving the person's pushes, which carry the words of their messages (0107): what it is
 * signed up with is taken off the person's devices (`forget`, while still signed in) and given up at the push service,
 * which then refuses any push to it. Only when the person signs out: a session that merely ran out keeps its pushes.
 */
export async function stopPushHere(forget: (endpoint: string) => Promise<unknown>): Promise<void> {
  try {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    if (!subscription) return;
    await forget(subscription.endpoint).catch(() => undefined);
    await subscription.unsubscribe();
    try { localStorage.removeItem("gnouht-push-vapid"); } catch { /* ignore */ }
  } catch { /* No push on this browser. */ }
}

export async function forgetPrivateData(
  store: Store | undefined = typeof localStorage === "undefined" ? undefined : localStorage,
  cacheStorage: Caches | undefined = typeof caches === "undefined" ? undefined : caches,
): Promise<void> {
  try { if (store) for (const key of privateStoreKeys(store)) store.removeItem(key); }
  catch { /* A blocked store holds nothing. */ }
  try { if (cacheStorage) for (const name of await cacheStorage.keys()) if (privateCaches.test(name)) await cacheStorage.delete(name); }
  catch { /* No caches on this browser. */ }
  try { await clearDpopKeyPair(); }
  catch { /* No IndexedDB on this runtime. */ }
}
