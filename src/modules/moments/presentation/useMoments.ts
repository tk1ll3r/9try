import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import { errorMessage } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";
import { useModule, useUserId } from "../../../kernel/session";
import { missedEventMs } from "../../../kernel/realtime";
import { useMinuteClock } from "../../../kernel/useMinuteClock";
import { warmImages } from "../../../kernel/warmImages";
import { byPerson, openingMoment, type Moment, type MomentArchiveCursor } from "../domain/Moment";
import { momentsModule } from "../moments.module";

export const momentsKey = ["moments"] as const;
export const momentStreakKey = [...momentsKey, "streaks"] as const;
const none = new Map<string, string>();
const noStreaks = new Map<string, number>();

/** The photos the person may see. The realtime "moments" event reloads them at once; the timer covers a missed event. */
export function useMoments() {
  const repository = useModule(momentsModule);
  return useQuery({ queryKey: momentsKey, queryFn: () => repository.list(), refetchInterval: missedEventMs, staleTime: missedEventMs });
}

/** The current flame badges for the caller and friends. A streak expires after a missed local day. */
export function useMomentStreaks(enabled = true): Map<string, number> {
  const repository = useModule(momentsModule);
  return useQuery({ queryKey: momentStreakKey, queryFn: () => repository.streakBadges(), enabled, refetchInterval: missedEventMs, staleTime: missedEventMs }).data ?? noStreaks;
}

/** Archived photos load in small cursor pages so an account's history never expands the live feed query. */
export function useMomentArchive(ownerId?: string | null) {
  const repository = useModule(momentsModule);
  return useInfiniteQuery({
    queryKey: [...momentsKey, "archive", ownerId ?? "all"],
    queryFn: ({ pageParam }) => repository.archive(pageParam, ownerId ?? undefined),
    initialPageParam: undefined as MomentArchiveCursor | undefined,
    getNextPageParam: page => page.next ?? undefined,
    staleTime: missedEventMs,
  });
}

/** All photographers in the archive, including people whose older photos are beyond the first page. */
export function useMomentArchivePeople() {
  const repository = useModule(momentsModule);
  return useQuery({ queryKey: [...momentsKey, "archive", "people"], queryFn: () => repository.archivePeople(), staleTime: missedEventMs });
}

/** Where to load these photos from, by the name of the file. Empty until the server has answered. */
export function usePhotoAddresses(paths: readonly string[]): Map<string, string> {
  return usePhotoAddressQuery(paths).data ?? none;
}

/** The same, with whether the server has answered yet (a photo not in the answer may not be seen). */
export function usePhotoAddressQuery(paths: readonly string[]) {
  const repository = useModule(momentsModule);
  const key = [...paths].sort().join();
  return useQuery({
    queryKey: [...momentsKey, "addresses", key], queryFn: () => repository.addresses(paths), enabled: paths.length > 0,
    // An address works for a week; the repository signs again only what is about to stop working.
    staleTime: 6 * 60 * 60_000, placeholderData: keepPreviousData,
  });
}

/** The same addresses, and the files themselves started in the background so the next photo is already here. */
export function useWarmedAddresses(paths: readonly string[]): Map<string, string> {
  const addresses = usePhotoAddresses(paths);
  const ready = paths.map(path => addresses.get(path) ?? "").join("\n");
  useEffect(() => {
    warmImages(ready.split("\n"));
  }, [ready]);
  return addresses;
}

/** The time, looked at twice a minute via the app's shared clock: a photo ends by the clock and pauses when hidden. */
export function useNow(): number {
  return useMinuteClock();
}

/** Tells the server that the person looked at a photo, a moment after it came on screen. Their own photos are not counted. */
export function useSeen(moment: Moment | undefined) {
  const repository = useModule(momentsModule);
  const queries = useQueryClient();
  const due = moment && !moment.mine && !moment.seen ? moment.id : undefined;
  useEffect(() => {
    if (!due) return;
    const timer = window.setTimeout(() => {
      void repository.see(due).then(() => Promise.all([
        queries.invalidateQueries({ queryKey: momentsKey, exact: true }),
        queries.invalidateQueries({ queryKey: momentStreakKey }),
        queries.invalidateQueries({ queryKey: ["notifications"] }),
      ])).catch(() => undefined);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [due]);
}

/** Shares a friend's photo again, or takes that share off. The slide shows before the server answers. */
export function useRepostMoment() {
  const repository = useModule(momentsModule);
  const queries = useQueryClient();
  const me = useUserId();
  const lock = useRef(false);
  const sharing = useMutation({
    mutationFn: ({ moment, id, on }: { moment: Moment; id: string; on: boolean }) => on ? repository.repost(id, moment.id) : repository.unrepost(moment.id),
    onMutate: async ({ moment, id, on }) => {
      await queries.cancelQueries({ queryKey: momentsKey, exact: true });
      const previous = queries.getQueryData<Moment[]>(momentsKey);
      queries.setQueryData<Moment[]>(momentsKey, items => {
        if (!items) return items;
        if (!on) {
          return items
            .filter(item => !(item.id === moment.id && item.reposterId === me))
            .map(item => item.id === moment.id ? { ...item, mineRepost: false } : item);
        }
        const marked = items.map(item => item.id === moment.id ? { ...item, mineRepost: true } : item);
        if (marked.some(item => item.id === moment.id && item.reposterId === me)) return marked;
        const banner: Moment = { ...moment, repostId: id, reposterId: me, reposterName: "", mineRepost: true, createdAt: new Date().toISOString(), seen: true };
        return [banner, ...marked];
      });
      return { previous };
    },
    onError: (_cause, _vars, context) => { if (context?.previous) queries.setQueryData(momentsKey, context.previous); },
    onSettled: () => queries.invalidateQueries({ queryKey: momentsKey, exact: true }),
  });
  return {
    toggle: (moment: Moment) => {
      if (moment.mine || lock.current) return;
      lock.current = true;
      sharing.mutate({ moment, id: crypto.randomUUID(), on: !moment.mineRepost }, { onSettled: () => { lock.current = false; } });
    },
    error: sharing.isError ? errorMessage(sharing.error, t("Thao tác chưa thành công. Hãy thử lại.")) : "",
  };
}

/** Who has a photo of the day, for the mark on a friend's face: "new" while the person has not looked at all of them. */
export function useMomentPeople(): Map<string, { state: "new" | "seen"; momentId: string }> {
  const moments = useMoments().data;
  const now = useNow();
  return useMemo(() => new Map(byPerson(moments ?? [], now).filter(person => !person.mine).map(person => [
    person.ownerId, { state: person.unseen ? "new" : "seen", momentId: openingMoment(person).id },
  ] as const)), [moments, now]);
}
