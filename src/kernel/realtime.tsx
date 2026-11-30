import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { supabase } from "./supabase";

const realtimeRoots = new Set(["calendar", "chat", "expenses", "features", "feed", "friends", "groups", "meditation", "moments", "tournaments", "notifications", "presence", "relationship-streaks"]);
/** Ephemeral events delivered straight to live listeners without invalidating cached queries. */
const directRealtimeEvents = new Set(["meditation-bell"]);

/** How often a screen asks again after realtime missed an event. A change still arrives at once. */
export const missedEventMs = 900_000;
/**
 * Off screen this long, the app may have missed events: a phone freezes a page in the background, and its realtime
 * line is only found dead (and joined again) a while after the page comes back. Reconnecting already reloads active
 * queries, so short background switches under two minutes do not trigger a full multi-module refetch storm.
 */
export const resumeAfterMs = 120_000;

/** `refetchType: "none"` marks the queries old without loading them: a screen loads what it shows its own way (onRealtimeEvent). */
export interface RealtimeRefresh { queryKey: readonly unknown[]; exact?: boolean; refetchType?: "none" }

type RealtimeListener = (payload?: Record<string, unknown>) => void;
const listeners = new Map<string, Set<RealtimeListener>>();
/**
 * Lets a screen load what an event changed its own way, as an open conversation does with its newest page (one
 * request) instead of every page it holds. Returns what stops it.
 */
export function onRealtimeEvent(event: string, listener: RealtimeListener): () => void {
  let heard = listeners.get(event);
  if (!heard) listeners.set(event, heard = new Set());
  heard.add(listener);
  return () => { heard.delete(listener); };
}
/** What the realtime bridge does for an event, done by a line of its own (the public channel's): the screens listening for it are told. */
export function realtimeEventHeard(event: string, payload?: Record<string, unknown>) {
  for (const listener of listeners.get(event) ?? []) listener(payload);
}

/**
 * Which cached queries a database event must reload. A photo address stays: the file did not change,
 * and a new file arrives under a new name, so it is a new query.
 */
export function queriesForRealtimeEvent(event: string): RealtimeRefresh[] {
  switch (event) {
    case "moments":
      return [{ queryKey: ["moments"], exact: true }, { queryKey: ["moments", "streaks"] }, { queryKey: ["moments", "archive"] }, { queryKey: ["moments", "group"] }];
    case "feed":
      // The posts are marked old; the screen holding the feed reads its newest page itself (useFeedPages).
      return [{ queryKey: ["feed", "posts"], refetchType: "none" }, { queryKey: ["feed", "post"] }, { queryKey: ["feed", "comments"] }, { queryKey: ["feed", "reactors"] }];
    case "chat":
      // The messages of every conversation are marked old; the one on screen reads its newest page itself (Thread).
      return [{ queryKey: ["chat", "conversations"] }, { queryKey: ["chat", "messages"], refetchType: "none" }, { queryKey: ["chat", "reads"] }, { queryKey: ["chat", "pins"] }, { queryKey: ["chat", "nicknames"] }, { queryKey: ["chat", "people"] }];
    case "chat-read":
      // The reader read a conversation on another screen (0110): only the unread counts change here.
      return [{ queryKey: ["chat", "conversations"] }];
    case "relationship-streaks":
      return [{ queryKey: ["friends", "shared-relationships"], exact: true }];
    case "presence":
      return [{ queryKey: ["presence"] }, { queryKey: ["meditation", "sanctuary"] }];
    default:
      return realtimeRoots.has(event) ? [{ queryKey: [event] }] : [];
  }
}

/**
 * Listens on the signed-in user's private realtime topic. The database names each event after
 * the data that changed ("notifications", "friends", "chat"), and every query whose key starts
 * with that name is reloaded. Events can be missed while offline, so a reconnect reloads everything.
 */
export function RealtimeBridge({ userId }: { userId: string }) {
  const queries = useQueryClient();
  useEffect(() => {
    if (!supabase) return;
    const client = supabase;
    let active = true;
    let connectedBefore = false;
    const pending = new Set<string>();
    let flushTimer: number | undefined;
    const flush = () => {
      flushTimer = undefined;
      const roots = [...pending];
      pending.clear();
      for (const event of roots) {
        for (const refresh of queriesForRealtimeEvent(event)) void queries.invalidateQueries(refresh);
        realtimeEventHeard(event);
      }
    };
    const hear = (event: string) => {
      pending.add(event);
      if (flushTimer === undefined) flushTimer = window.setTimeout(flush, 50);
    };
    const channel = client.channel(`user:${userId}`, { config: { private: true } })
      .on("broadcast", { event: "*" }, ({ event, payload }) => {
        if (typeof event !== "string") return;
        if (directRealtimeEvents.has(event)) {
          realtimeEventHeard(event, payload && typeof payload === "object" ? payload as Record<string, unknown> : undefined);
          return;
        }
        if (queriesForRealtimeEvent(event).length === 0) return;
        hear(event);
      });
    // Back on screen after a while, or back online: whatever may have been missed is read as if its event had come
    // (an open conversation and the feed read their newest page, the counts their number), without waiting for the
    // realtime line to be found dead and joined again. Opened from a push, the new message is there at once.
    let hiddenAt = document.visibilityState === "hidden" ? Date.now() : 0;
    const catchUp = () => { for (const event of realtimeRoots) hear(event); hear("relationship-streaks"); };
    const shown = () => {
      if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
      const away = hiddenAt ? Date.now() - hiddenAt : 0;
      hiddenAt = 0;
      if (away >= resumeAfterMs) catchUp();
    };
    document.addEventListener("visibilitychange", shown);
    window.addEventListener("online", catchUp);
    void client.realtime.setAuth().then(() => {
      if (!active) return;
      channel.subscribe(status => {
        if (status !== "SUBSCRIBED") return;
        if (connectedBefore) void queries.invalidateQueries({ refetchType: "active" });
        connectedBefore = true;
      });
    });
    return () => {
      active = false; window.clearTimeout(flushTimer); pending.clear(); void client.removeChannel(channel);
      document.removeEventListener("visibilitychange", shown);
      window.removeEventListener("online", catchUp);
    };
  }, [userId, queries]);
  return null;
}
