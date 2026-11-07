/** The app's look: the device's own setting, or a choice kept on this device. */
export type Theme = "system" | "light" | "dark";

// index.html reads the same key before the first paint, so the page never shows the other look first.
const key = "gnouht-theme";
const listeners = new Set<() => void>();
// Unit tests load this file outside a browser.
const deviceDark = typeof window === "undefined" ? undefined : window.matchMedia("(prefers-color-scheme: dark)");

function kept(): Theme {
  try {
    const value = localStorage.getItem(key);
    return value === "light" || value === "dark" ? value : "system";
  } catch { return "system"; }
}

let current: Theme = deviceDark ? kept() : "system";

/** The look that is on the screen: the choice, or the device's own setting when none was made. */
const look = (): "light" | "dark" => current === "system" ? (deviceDark?.matches ? "dark" : "light") : current;

function apply() {
  document.documentElement.dataset.theme = look();
  listeners.forEach(listener => listener());
}

if (deviceDark) {
  apply();
  // A device that turns dark in the evening takes the app with it, unless a look was chosen.
  deviceDark.addEventListener("change", apply);
}

export const theme = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  get: () => current,
  look,
  set(next: Theme) {
    current = next;
    try {
      if (next === "system") localStorage.removeItem(key); else localStorage.setItem(key, next);
    } catch { /* Storage may be blocked; the choice then lasts for this visit. */ }
    apply();
  },
};

const tintKey = "gnouht-aurora";
/**
 * The lights behind every screen take the color of the person's current Mode (null: the app's pink). Kept on
 * the device, so the next visit starts in the same color; index.html applies it before the first paint.
 */
export function setAuroraTint(color: string | null) {
  const value = color && /^#[0-9a-f]{6}$/i.test(color) ? color : null;
  if (value) document.documentElement.style.setProperty("--aurora-tint", value);
  else document.documentElement.style.removeProperty("--aurora-tint");
  try { if (value) localStorage.setItem(tintKey, value); else localStorage.removeItem(tintKey); } catch { /* kept for this visit */ }
}
