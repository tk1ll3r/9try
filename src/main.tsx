import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { loadLanguage } from "./kernel/i18n";
import "./kernel/theme";
import "./styles.css";

// The words of the chosen language are there before any screen is loaded. The screens come later, in their own files.
await loadLanguage();
// After a release the files of the previous build are gone. A screen of an older open tab that asks for one
// would fail, so the page reloads once and gets the new build; a second failure in a row is shown as it is.
window.addEventListener("vite:preloadError", event => {
  try {
    if (sessionStorage.getItem("gnouht-reloaded-for-update")) return;
    sessionStorage.setItem("gnouht-reloaded-for-update", "1");
  } catch { return; }
  event.preventDefault();
  location.reload();
});
window.addEventListener("load", () => { window.setTimeout(() => { try { sessionStorage.removeItem("gnouht-reloaded-for-update"); } catch { /* nothing kept */ } }, 10_000); });
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
