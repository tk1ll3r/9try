import { useEffect } from "react";
import { useNavigate } from "react-router-dom";

/** A path inside the app, as the push worker and the server allow it (public/push-handler.js). */
const inApp = (url: unknown): url is string => typeof url === "string" && /^\/[A-Za-z0-9_\-/]*$/.test(url) && !url.includes("//");

/**
 * A notification tapped while the app is open: the service worker asks the app to go to its screen, and the app does
 * it as any screen change, without loading itself again (push-handler.js `askToOpen`). It answers on the port it was
 * given, so that the worker loads the address itself only when no app answers.
 */
export function OpenFromPush() {
  const navigate = useNavigate();
  useEffect(() => {
    const worker = typeof navigator !== "undefined" ? navigator.serviceWorker : undefined;
    if (!worker) return;
    const heard = (event: MessageEvent) => {
      if (event.data?.type !== "gnouht:open" || !inApp(event.data.url)) return;
      navigate(event.data.url);
      event.ports[0]?.postMessage("opened");
    };
    worker.addEventListener("message", heard);
    return () => worker.removeEventListener("message", heard);
  }, [navigate]);
  return null;
}
