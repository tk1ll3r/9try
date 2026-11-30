/**
 * The short guides a screen shows on a person's first visits (Mode, Thiền). A guide comes up on the first
 * `guideVisits` openings of the app that reach its screen, once per opening, until the person ticks
 * "Không hiện lại". What was seen stays on this device, per account. Menu → "Xem lại hướng dẫn" starts over.
 */
import { useMemo, useSyncExternalStore } from "react";

export const guideIds = ["mode", "meditation"] as const;
export type GuideId = typeof guideIds[number];

/** How many openings of the app show a guide before it stops by itself. */
export const guideVisits = 3;

interface Seen { times: number; off: boolean }

const keyOf = (guide: GuideId, userId: string) => `gnouht-guide:${guide}:${userId}`;
// Coming back to the screen in the same opening of the app does not show the guide again.
const shownThisRun = new Set<string>();
// Bumped by resetGuides, so a screen kept alive in its tab asks again.
let round = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

function read(key: string): Seen {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<Seen> | null;
    return { times: Number(value?.times) || 0, off: value?.off === true };
  } catch { return { times: 0, off: false }; }
}

function write(key: string, seen: Seen): void {
  try { localStorage.setItem(key, JSON.stringify(seen)); } catch { /* Without storage the guide counts for this visit only. */ }
}

/** Whether the guide should come up when its screen opens now. */
export function guideDue(guide: GuideId, userId: string): boolean {
  const key = keyOf(guide, userId);
  if (shownThisRun.has(key)) return false;
  const seen = read(key);
  return !seen.off && seen.times < guideVisits;
}

/** Counts one showing when the guide comes up; false when it already came up in this opening of the app. */
export function markGuideShown(guide: GuideId, userId: string): boolean {
  const key = keyOf(guide, userId);
  if (shownThisRun.has(key)) return false;
  shownThisRun.add(key);
  const seen = read(key);
  write(key, { ...seen, times: seen.times + 1 });
  return true;
}

/** The person closed the guide; `off` when they asked not to see it again. */
export function closeGuide(guide: GuideId, userId: string, off: boolean): void {
  if (!off) return;
  const key = keyOf(guide, userId);
  write(key, { ...read(key), off: true });
}

/** Every guide comes up again, from the next visit of its screen. */
export function resetGuides(userId: string): void {
  for (const guide of guideIds) {
    const key = keyOf(guide, userId);
    shownThisRun.delete(key);
    try { localStorage.removeItem(key); } catch { /* nothing kept to remove */ }
  }
  round++;
  for (const listener of listeners) listener();
}

/**
 * For a screen: a key to mount its guide under when the guide is due, or null. Decided once when the screen
 * opens (the guide stays while it is shown), and again after "Xem lại hướng dẫn"; the key then changes, so the
 * guide starts fresh at its first step.
 */
export function useGuideDue(guide: GuideId, userId: string): number | null {
  const current = useSyncExternalStore(subscribe, () => round);
  // `current` is not read by guideDue: it is what makes the screen ask again after a reset.
  return useMemo(() => guideDue(guide, userId) ? current : null, [guide, userId, current]);
}
