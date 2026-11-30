import { useEffect } from "react";
import { useModule } from "../../../kernel/session";
import { identityModule } from "../identity.module";

/**
 * Someone who chose a picture before notifications carried faces gets its small copy made once, when the device
 * has nothing else to do, so the people they write to see their face on the notification. Draws nothing.
 */
export function AvatarThumbSync() {
  const profiles = useModule(identityModule);
  useEffect(() => {
    const run = () => void profiles.ensureAvatarThumb().catch(() => undefined);
    if (typeof window.requestIdleCallback === "function") {
      const idle = window.requestIdleCallback(run, { timeout: 10_000 });
      return () => window.cancelIdleCallback(idle);
    }
    const timer = window.setTimeout(run, 5_000);
    return () => window.clearTimeout(timer);
  }, [profiles]);
  return null;
}
