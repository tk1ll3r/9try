import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { installErrorReports } from "./kernel/errorReport";
import { loadLanguage } from "./kernel/i18n";
import { activateWaitingAndReload, canAutoReload } from "./kernel/swUpdate";
import "./kernel/theme";
import "./styles.css";

// The words of the chosen language are loaded BEFORE any screen or preload runs so module-level `t()`
// constants in English never lock into Vietnamese on a cold boot. Vietnamese resolves in a microtask.
installErrorReports();
await loadLanguage();

// Collapse serial boot waterfalls without poisoning React.lazy: warm the next stage chunks in parallel
// while the current stage parses and checks the stored Supabase session.
function hasStoredSession(): boolean {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith("sb-") && k.endsWith("-auth-token")) {
        const raw = localStorage.getItem(k);
        if (raw && raw.includes("access_token")) return true;
      }
    }
  } catch { /* storage unavailable */ }
  return false;
}
void import("./app/AuthenticatedApp").catch(() => undefined);
if (hasStoredSession()) {
  void import("./app/SignedInApp").catch(() => undefined);
  if (location.pathname === "/") void import("./modules/home/presentation/HomePage").catch(() => undefined);
}
// After a release the files of the previous build are gone. A screen of an older open tab that asks for one
// would fail, so activate any waiting service worker and reload once (cooldown-guarded in swUpdate.ts);
// a second failure within the cooldown is left alone so ErrorBoundary can show the recovery card.
window.addEventListener("vite:preloadError", event => {
  if (!canAutoReload()) return;
  event.preventDefault();
  void activateWaitingAndReload();
});
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
