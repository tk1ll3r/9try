const reloadAtKey = "gnouht-sw-reloaded-at";
/** Minimum gap between automatic update/chunk-recovery reloads so a phone can never enter a reload loop. */
export const AUTO_RELOAD_COOLDOWN_MS = 30_000;

let reloadInFlight = false;

/** True when no automatic reload happened within `cooldownMs`. Falls back to `onStorageError` when storage is blocked. */
export function canAutoReload(
  now = Date.now(),
  cooldownMs = AUTO_RELOAD_COOLDOWN_MS,
  onStorageError = false,
): boolean {
  try {
    const raw = sessionStorage.getItem(reloadAtKey);
    if (!raw) return true;
    const previous = Number(raw);
    if (!Number.isFinite(previous)) return true;
    return now < previous || now - previous >= cooldownMs;
  } catch {
    return onStorageError;
  }
}

/** Records that an automatic reload was triggered now. */
export function markAutoReload(now = Date.now()): void {
  try {
    sessionStorage.setItem(reloadAtKey, String(now));
  } catch {
    /* Storage unavailable — callers handle fallback explicitly. */
  }
}

/** Resets the cooldown guard (used when the user explicitly clicks a manual retry button). */
export function clearAutoReloadGuard(): void {
  try {
    sessionStorage.removeItem(reloadAtKey);
  } catch {
    /* ignore */
  }
}

/** Resets module-level in-flight state for unit tests. */
export function resetReloadStateForTests(): void {
  reloadInFlight = false;
}

function reloadPage(): void {
  window.location.reload();
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => { window.setTimeout(resolve, ms); });
}

/**
 * Nudges any waiting Service Worker to take over (`SKIP_WAITING`) before reloading the page once.
 * Prevents stale-chunk recovery (`vite:preloadError`, `ErrorBoundary`) from reloading back into the old SW cache
 * and enforces the shared cooldown guard so automatic reloads can never loop.
 */
export async function activateWaitingAndReload(options: {
  force?: boolean;
  waitMs?: number;
  cooldownMs?: number;
  reload?: () => void;
} = {}): Promise<boolean> {
  const { force = false, waitMs = 1_500, cooldownMs = AUTO_RELOAD_COOLDOWN_MS, reload = reloadPage } = options;
  if (reloadInFlight) return false;
  if (!force && !canAutoReload(Date.now(), cooldownMs, false)) return false;

  reloadInFlight = true;
  markAutoReload();

  const sw = typeof navigator !== "undefined" ? navigator.serviceWorker : undefined;
  if (!sw || typeof sw.getRegistration !== "function") {
    reload();
    return true;
  }

  try {
    const registration = await sw.getRegistration();
    let waiting = registration?.waiting ?? null;
    if (!waiting && registration && typeof registration.update === "function") {
      await Promise.race([registration.update().catch(() => undefined), sleep(800)]);
      waiting = registration.waiting ?? null;
    }

    if (waiting) {
      await new Promise<void>(resolve => {
        let done = false;
        let timer = 0;
        const finish = () => {
          if (done) return;
          done = true;
          window.clearTimeout(timer);
          sw.removeEventListener?.("controllerchange", finish);
          resolve();
        };
        sw.addEventListener?.("controllerchange", finish, { once: true });
        timer = window.setTimeout(finish, waitMs);
        try {
          waiting.postMessage({ type: "SKIP_WAITING" });
        } catch {
          finish();
        }
      });
    }
  } catch {
    /* Fall through to a single guarded reload. */
  }

  reload();
  return true;
}
