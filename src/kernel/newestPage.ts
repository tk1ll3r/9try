import { hashKey, type InfiniteData, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { shareById } from "./shareById";

export interface NewestPageRule<T> {
  pageSize: number;
  /** What tells two items apart (an id; a post and its share have the same id). */
  keyOf(item: T): string;
  /** When the item stands in the list, newest first. */
  timeOf(item: T): string;
  /** Items shown before the server has them (a post on its way): kept at the top until the new page has them. */
  waiting?(item: T): boolean;
}

/**
 * The pages of a list (newest first, each newest first) with its newest page, just read again, put in place of what
 * it covers: what comes in costs one request however far down the reader has gone, where every page was read again
 * before, one after another. The first page keeps what it had that is older than the new page; the older pages stay
 * as they were. `null` when that cannot be done exactly, and every page must be read again: the new page shares
 * nothing with the old first one (more than a page came in), or reaches into an older page (something went away).
 */
export function withNewestPage<T>(pages: readonly T[][], newest: T[], rule: NewestPageRule<T>): T[][] | null {
  const keys = new Set(newest.map(rule.keyOf));
  const [first = [], ...older] = pages;
  const waiting = rule.waiting ? first.filter(item => rule.waiting!(item) && !keys.has(rule.keyOf(item))) : [];
  // The whole list fits in one page: it is all there.
  if (newest.length < rule.pageSize) return [[...waiting, ...newest]];
  const settled = first.filter(item => !rule.waiting?.(item));
  if (!settled.some(item => keys.has(rule.keyOf(item)))) return null;
  const edge = Date.parse(rule.timeOf(newest[newest.length - 1]));
  if (older.some(page => page.some(item => keys.has(rule.keyOf(item)) || Date.parse(rule.timeOf(item)) >= edge))) return null;
  return [[...waiting, ...newest, ...settled.filter(item => !keys.has(rule.keyOf(item)) && Date.parse(rule.timeOf(item)) < edge)], ...older];
}

const refreshing = new WeakMap<QueryClient, Map<string, { again: boolean }>>();

/**
 * Reads the newest page of an infinite list again and puts it in place (withNewestPage). A call while one runs for the
 * same list makes it run once more after it, so the last one always sees the newest items. A load already on its way
 * (a page further down, every page again) goes first, and a list changed while the page was being read (a reaction
 * shown at once, a post being sent) is read again rather than covered with what the server said before the change.
 * When the pages cannot be put together exactly, every page is read again.
 */
export async function refreshNewestPage<T>(queries: QueryClient, queryKey: QueryKey, readNewest: () => Promise<T[]>, rule: NewestPageRule<T>): Promise<void> {
  let lists = refreshing.get(queries);
  if (!lists) refreshing.set(queries, lists = new Map());
  const id = hashKey(queryKey);
  const busy = lists.get(id);
  if (busy) { busy.again = true; return; }
  const state = { again: false };
  lists.set(id, state);
  const query = () => queries.getQueryCache().find<T[]>({ queryKey, exact: true });
  try {
    do {
      state.again = false;
      await query()?.promise?.catch(() => undefined);
      const before = query()?.state.dataUpdatedAt;
      const newest = await readNewest();
      const now = query();
      if (now?.state.fetchStatus === "fetching" || now?.state.dataUpdatedAt !== before) { state.again = true; continue; }
      const data = queries.getQueryData<InfiniteData<T[], unknown>>(queryKey);
      const pages = data ? withNewestPage(data.pages, newest, rule) : [newest];
      if (!pages) { await queries.refetchQueries({ queryKey, exact: true }); continue; }
      const next = { pages, pageParams: (data?.pageParams ?? [undefined]).slice(0, pages.length) };
      queries.setQueryData(queryKey, data ? shareById(data as never, next as never, rule.keyOf as never) : next);
    } while (state.again);
  } catch {
    // Out of reach for now: the next event, the screen coming back or the timer reads it again.
  } finally {
    lists.delete(id);
  }
}
