import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";
import { loadProgress, subscribeDemo } from "../application/demoProgress";
import type { CryptoConsoleApi, SweepResult } from "../domain/CryptoGateway";
import { key } from "./ui";

// Live state the console frame and several sections share: a ticking clock, the demonstration
// progress, and the detection sweep that runs while the console is open.

/** The current time, updated every `everyMs` while the document is visible. */
export function useNow(everyMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const stop = () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };
    const start = () => {
      stop();
      if (typeof document !== "undefined" && document.hidden) return;
      timer = setInterval(() => {
        if (typeof document !== "undefined" && document.hidden) return;
        setNow(Date.now());
      }, everyMs);
    };
    start();
    const onVisibility = () => {
      if (document.hidden) {
        stop();
      } else {
        setNow(Date.now());
        start();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [everyMs]);
  return now;
}

export function useDemoProgress() {
  return useSyncExternalStore(subscribeDemo, loadProgress, loadProgress);
}

export const SWEEP_EVERY_MS = 60_000;

/** After a sweep found or sealed something, the views that show it read again. */
export function refreshAfterSweep(client: ReturnType<typeof useQueryClient>, result: SweepResult) {
  if (result.inserted > 0 || result.updated > 0) void client.invalidateQueries({ queryKey: key("detections") });
  if (result.sealed > 0) void client.invalidateQueries({ queryKey: key("audit") });
  if (result.inserted > 0 || result.sealed > 0) void client.invalidateQueries({ queryKey: key("overview") });
}

/**
 * The detection sweep: once when the console opens, then every minute while it stays open. It is
 * idempotent (fingerprints), so running it again only finds what is new.
 */
export function useSweep(api: CryptoConsoleApi, enabled = true) {
  const client = useQueryClient();
  const sweep = useQuery({
    queryKey: key("sweep"),
    queryFn: () => api.sweepDetections(),
    enabled,
    refetchInterval: SWEEP_EVERY_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    staleTime: SWEEP_EVERY_MS - 5_000,
    retry: false,
  });
  useEffect(() => {
    if (sweep.data) refreshAfterSweep(client, sweep.data);
  }, [client, sweep.data]);
  return sweep;
}
