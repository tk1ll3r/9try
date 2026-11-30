import type { PushSetup } from "./Push";

/**
 * What to offer a person about push on this device:
 * - `enable`: one tap turns it on (the browser has not been asked yet);
 * - `install-ios`: an iPhone or iPad in Safari, where only an app on the Home Screen gets pushes;
 * - `hidden`: nothing to offer, because it is on, it is blocked, the person turned it off here, or the browser cannot.
 * A browser that already allows notifications gets none of this: the app signs it up by itself (PushData.sync).
 */
export type PushAsk = "hidden" | "enable" | "install-ios";

export function pushAskState(setup: PushSetup, device: { ios: boolean; installed: boolean }): PushAsk {
  if (device.ios && !device.installed && !setup.supported) return "install-ios";
  if (!setup.supported || !setup.configured || setup.optedOut || setup.subscribed) return "hidden";
  return setup.permission === "default" ? "enable" : "hidden";
}

/** How often the card that asks may come back after "Để sau": three days later, twice at most. */
export const askPause = 3 * 24 * 60 * 60 * 1000;
export const askLimit = 2;

/** On this device, per account: how many times the person said "later", and until when the card stays away. */
export interface AskMemo { later: number; until: number }

export const askKey = (userId: string) => `gnouht-push-ask:${userId}`;

export function readAsk(userId: string): AskMemo {
  try {
    const value = JSON.parse(localStorage.getItem(askKey(userId)) ?? "null") as Partial<AskMemo> | null;
    return { later: Number(value?.later) || 0, until: Number(value?.until) || 0 };
  } catch { return { later: 0, until: 0 }; }
}

export function askAllowed(memo: AskMemo, now: number): boolean {
  return memo.later < askLimit && now >= memo.until;
}

/** The person put the card away: it comes back after the pause, until the limit. */
export function askLater(userId: string, now: number): AskMemo {
  const memo = readAsk(userId);
  const next = { later: memo.later + 1, until: now + askPause };
  try { localStorage.setItem(askKey(userId), JSON.stringify(next)); } catch { /* Without storage it asks again next opening. */ }
  return next;
}
