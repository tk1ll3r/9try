import { useSyncExternalStore } from "react";
import { holdReload } from "../../../kernel/inFlight";
import { errorMessage } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";

/**
 * Photos on their way to the server. Posting closes the form at once and the photo goes up in the
 * background, so the person is back on the screen they came from while it is sent; a small pill at the
 * top says how it is going, and offers to try again when it did not go through.
 */
export interface MomentUpload {
  id: string;
  /** A local address of the picture, for the thumbnail in the pill. */
  preview: string;
  state: "sending" | "done" | "failed";
  problem: string;
}

type Entry = MomentUpload & { send(): Promise<void> };

/** Told on window when a photo starts on its way; the shell (AppShell) knows it by this name. */
export const momentUploadEvent = "gnouht:moment-upload";

let entries: readonly Entry[] = [];
const listeners = new Set<() => void>();
const doneShownMs = 1800;

function publish(next: readonly Entry[]) {
  entries = next;
  for (const listener of listeners) listener();
}
function patch(id: string, change: Partial<Entry>) {
  publish(entries.map(entry => entry.id === id ? { ...entry, ...change } : entry));
}
function drop(id: string) {
  const gone = entries.find(entry => entry.id === id);
  if (gone) URL.revokeObjectURL(gone.preview);
  publish(entries.filter(entry => entry.id !== id));
}

async function attempt(id: string) {
  const entry = entries.find(item => item.id === id);
  if (!entry) return;
  patch(id, { state: "sending", problem: "" });
  // A new version of the app waits for the photo to be up (inFlight.ts).
  const release = holdReload();
  try {
    await entry.send();
    patch(id, { state: "done" });
    window.setTimeout(() => drop(id), doneShownMs);
  } catch (cause) {
    patch(id, { state: "failed", problem: errorMessage(cause, t("Ảnh chưa đăng được. Hãy thử lại.")) });
  } finally {
    release();
  }
}

/** Starts sending a photo. `send` does the whole post and may be called again by "Thử lại", so it must be safe to repeat. */
export function queueMomentUpload(preview: string, send: () => Promise<void>): void {
  const id = crypto.randomUUID();
  publish([...entries, { id, preview, state: "sending", problem: "", send }]);
  // The shell draws the pill only once there is something to show: it loads it on this event.
  window.dispatchEvent(new Event(momentUploadEvent));
  void attempt(id);
}

export const retryMomentUpload = (id: string) => void attempt(id);
export const dismissMomentUpload = (id: string) => drop(id);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
const read = () => entries as readonly MomentUpload[];

/** The photos being sent, newest last. */
export function useMomentUploads(): readonly MomentUpload[] {
  return useSyncExternalStore(subscribe, read, read);
}
