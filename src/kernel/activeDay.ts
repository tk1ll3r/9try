import { useEffect } from "react";
import { supabase } from "./supabase";

/** Today in Vietnam, where the admin reads the days: "2026-11-30". */
export const vietnamDay = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(now);

const keyOf = (userId: string) => `gnouht-active-day:${userId}`;

/**
 * Tells the server, once a day on this device, that the person opened the app (public.touch_active_day): who is
 * around for the public channel's alerts, and the admin's daily numbers. Again when the app comes back on screen
 * on a new day.
 */
export function useActiveDay(userId: string) {
  useEffect(() => {
    const touch = () => {
      if (document.visibilityState !== "visible" || !supabase) return;
      const today = vietnamDay();
      try { if (localStorage.getItem(keyOf(userId)) === today) return; } catch { /* Told again: the server keeps one line a day. */ }
      void supabase.rpc("touch_active_day").then(({ error }) => {
        if (!error) try { localStorage.setItem(keyOf(userId), today); } catch { /* nothing to keep */ }
      });
    };
    touch();
    document.addEventListener("visibilitychange", touch);
    return () => document.removeEventListener("visibilitychange", touch);
  }, [userId]);
}
