import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { useRegisterSW } from "virtual:pwa-register/react";
import { reloadHeld, whenSettled } from "../kernel/inFlight";

const checkEvery = 30 * 60_000;
/** The first seconds after the app opens: nothing has been done yet, so a new version is taken at once. */
const openingWindow = 10_000;
const loadedAt = Date.now();

/** Someone is writing, or in the middle of something a reload would cut short. */
export function busy(pathname: string) {
  // A message, a post or a photo on its way (inFlight.ts).
  if (reloadHeld()) return true;
  if (pathname.startsWith("/meditate/session")) return true;
  // Words written and not sent, in a box that does not keep them (a post, a comment): a reload would lose them, even
  // when the box has lost the focus. The chat's box keeps its words on the device and says so.
  if ([...document.querySelectorAll("textarea")].some(box => box.value.trim() !== "" && !box.hasAttribute("data-keeps-draft"))) return true;
  // A dialog open is something being done (a photo chosen, an event being made): it would be gone after a reload.
  if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) return true;
  const field = document.activeElement;
  return !!field?.matches("input, textarea, [contenteditable]:not([contenteditable=\"false\"])")
    && !!((field as HTMLInputElement).value ?? field.textContent);
}

/**
 * Keeps the app on the newest version without asking. The service worker is checked when the app opens, when it
 * comes back on screen and every 30 minutes; a new version is taken (the page reloads) at a moment nobody loses
 * anything: in the first seconds after opening, when the app goes off screen, or on the way to another screen,
 * never while something is being written or a meditation is running.
 */
export function UpdatePrompt() {
  const registration = useRef<ServiceWorkerRegistration | undefined>(undefined);
  const { needRefresh: [needRefresh], updateServiceWorker } = useRegisterSW({
    onRegisteredSW(_url, found) { registration.current = found; },
  });
  const { pathname } = useLocation();
  const path = useRef(pathname);
  const applying = useRef(false);
  const apply = (where: string) => {
    if (applying.current || busy(where)) return;
    applying.current = true;
    void updateServiceWorker(true);
    // The reload comes when the new version takes the page over; a page it never had (the very first visit) is reloaded here.
    window.setTimeout(() => window.location.reload(), 3_000);
  };

  // Looks for a new version now and then, and when the app comes back on screen (a phone keeps a PWA open for days).
  useEffect(() => {
    const check = () => { if (navigator.onLine) void registration.current?.update().catch(() => undefined); };
    const timer = window.setInterval(check, checkEvery);
    const shown = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", shown);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", shown); };
  }, []);

  // A new version is ready: right away if the app has only just opened or is off screen, otherwise when it goes off screen.
  // Off screen with something still on its way, it is taken the moment that is done.
  useEffect(() => {
    if (!needRefresh) return;
    if (Date.now() - loadedAt < openingWindow || document.visibilityState === "hidden") apply(path.current);
    const hidden = () => { if (document.visibilityState === "hidden") apply(path.current); };
    document.addEventListener("visibilitychange", hidden);
    const stop = whenSettled(hidden);
    return () => { document.removeEventListener("visibilitychange", hidden); stop(); };
  }, [needRefresh]);

  // Or on the way to another screen: the page changes anyway.
  useEffect(() => {
    if (path.current === pathname) return;
    path.current = pathname;
    if (needRefresh) apply(pathname);
  }, [pathname]);

  return null;
}
