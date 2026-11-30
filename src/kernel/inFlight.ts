/**
 * Work a reload would cut short: a message or a post on its way, a photo being uploaded. A new version of the app
 * (src/app/UpdatePrompt.tsx) waits until there is none. Kept outside React: the update sits above the signed-in app.
 * A piece of work holds it for two minutes at most: a request that never answers (a network gone quiet) must not
 * keep the app on an old version for the rest of the visit.
 */
const longest = 120_000;
const held = new Map<symbol, number>();
const settled = new Set<() => void>();

/** Marks work as started; the function returned marks it done (once, however often it is called). */
export function holdReload(): () => void {
  const work = Symbol("work");
  held.set(work, Date.now());
  return () => {
    if (!held.delete(work)) return;
    if (held.size === 0) for (const listener of [...settled]) listener();
  };
}

/** Whether some work started less than two minutes ago is still on its way. */
export const reloadHeld = (): boolean => [...held.values()].some(started => Date.now() - started < longest);

/** Called each time the last piece of work is done. Returns the way to stop listening. */
export function whenSettled(listener: () => void): () => void {
  settled.add(listener);
  return () => { settled.delete(listener); };
}
