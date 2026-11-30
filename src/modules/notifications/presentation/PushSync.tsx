import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { isInstalled, isIos } from "../../../kernel/install";
import { useModule, useUserId } from "../../../kernel/session";
import { askAllowed, pushAskState, readAsk } from "../domain/pushAsk";
import { notificationsModule } from "../notifications.module";

const PushPrompt = lazy(() => import("./PushPrompt"));

/** How long after the app is on screen the card may ask, and how often it looks again while something is in the way. */
const firstLook = 2500;
const lookAgain = 3000;
// Screens that have their own way to turn push on; the card waits until the person leaves them.
const ownScreens = ["/me/settings", "/notifications"];
// At most once per opening of the app, even when a kept tab or a new sign-in mounts this again.
let askedThisRun = false;

/**
 * Keeps this browser's Web Push sign-up in step with the build's key, on sign-in, when the app comes back on
 * screen, after an update and back online. Where the browser already allows notifications that is all push
 * needs. Where it has not been asked yet, a card asks once, a moment after the app opens (see pushAsk.ts).
 */
export function PushSync() {
  const { push } = useModule(notificationsModule);
  const userId = useUserId();
  const { pathname } = useLocation();
  const [ask, setAsk] = useState<"enable" | "install-ios" | null>(null);

  useEffect(() => {
    const run = () => { void push.sync().catch(() => undefined); };
    run();
    const onVisible = () => { if (document.visibilityState === "visible") run(); };
    const sw = typeof navigator !== "undefined" ? navigator.serviceWorker : undefined;
    sw?.addEventListener?.("controllerchange", run);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", run);
    return () => {
      sw?.removeEventListener?.("controllerchange", run);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", run);
    };
  }, [push]);

  // Read by the timer, not a dependency: moving between screens must not restart the wait.
  const where = useRef(pathname);
  useEffect(() => { where.current = pathname; }, [pathname]);
  useEffect(() => {
    if (askedThisRun || !askAllowed(readAsk(userId), Date.now())) return;
    let stopped = false;
    let timer = 0;
    const look = async () => {
      if (stopped || askedThisRun) return;
      const busy = document.visibilityState !== "visible"
        || ownScreens.some(path => where.current.startsWith(path))
        || document.querySelector("[role='dialog'], [role='alertdialog']") !== null;
      if (busy) { timer = window.setTimeout(look, lookAgain); return; }
      try {
        const state = pushAskState(await push.setup(), { ios: isIos(), installed: isInstalled() });
        if (state === "hidden" || stopped || askedThisRun) return;
        askedThisRun = true;
        setAsk(state);
      } catch { /* Asked again at the next opening. */ }
    };
    timer = window.setTimeout(look, firstLook);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [push, userId]);

  return ask ? <Suspense fallback={null}><PushPrompt variant={ask} onClose={() => setAsk(null)} /></Suspense> : null;
}
