import { replaceEqualDeep } from "@tanstack/react-query";

interface Paged<T> { pages: T[][]; pageParams: unknown[] }
type Keyed = { id: string };

/**
 * A list's pages after a reload (a chat thread, the feed), with every item that did not change kept as the very object
 * it was, found by its key (its id unless told otherwise). The query's own sharing compares by place in the list, and
 * a new item on top moves every other one by one place: each came back as a new object and every card was drawn again
 * (memo never held). The same idea as Litho's and ComponentKit's keyed reuse: what did not change is neither rebuilt
 * nor redrawn. A wrong key only costs that reuse: an item is kept only when it is deeply equal to the old one.
 */
export function shareById<T extends Keyed>(old: Paged<T> | undefined, next: Paged<T>, keyOf: (item: T) => string = item => item.id): Paged<T> {
  if (!old) return next;
  const before = new Map<string, T>();
  for (const page of old.pages) for (const item of page) before.set(keyOf(item), item);
  let changed = old.pages.length !== next.pages.length || old.pageParams.length !== next.pageParams.length
    || next.pageParams.some((param, index) => param !== old.pageParams[index]);
  const pages = next.pages.map((page, index) => {
    const made = page.map(item => { const prior = before.get(keyOf(item)); return prior ? replaceEqualDeep(prior, item) : item; });
    const was = old.pages[index];
    if (was && was.length === made.length && made.every((item, at) => item === was[at])) return was;
    changed = true;
    return made;
  });
  return changed ? { pageParams: next.pageParams, pages } : old;
}
