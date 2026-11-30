import { useSyncExternalStore } from "react";

const intervalMs = 30_000;
let current = Date.now();
let timer: number | null = null;
const listeners = new Set<() => void>();

function notify() {
  current = Date.now();
  listeners.forEach(listener => listener());
}

function start() {
  if (typeof window === "undefined" || timer !== null || document.hidden) return;
  timer = window.setInterval(notify, intervalMs);
}

function stop() {
  if (timer !== null) {
    window.clearInterval(timer);
    timer = null;
  }
}

function onVisibility() {
  if (typeof document === "undefined") return;
  if (document.hidden) {
    stop();
  } else {
    notify();
    start();
  }
}

function subscribe(listener: () => void) {
  const first = listeners.size === 0;
  listeners.add(listener);
  if (first && typeof document !== "undefined") {
    current = Date.now();
    start();
    document.addEventListener("visibilitychange", onVisibility);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof document !== "undefined") {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    }
  };
}

const snapshot = () => current;

/**
 * Shared 30-second clock for relative timestamps ("5 phút trước", mode countdowns, story expiry).
 * Consolidates multiple independent timers on Home/Mode/Moments into one timer that pauses off-screen.
 */
export function useMinuteClock(): number {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
