import { supabase } from "./supabase";

/**
 * Errors the app meets on people's devices, told to the server (public.report_client_error) so the admin page
 * can show what breaks where, on which browser. Nothing a person wrote goes with it: query strings, e-mail
 * addresses and anything that looks like a key are cut out. At most five reports per opening of the app, and the
 * same error once.
 */
const limit = 5;
const told = new Set<string>();
let sent = 0;

/** A text with what could be private taken out. */
export function scrub(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "<email>")
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, "<token>")
    .replace(/\b[a-f0-9]{32,}\b/gi, "<key>")
    .replace(/\?[^\s)"']*/g, "");
}

/** "Safari · iPhone": enough to know where it breaks, no version or device id. */
export function browserOf(agent: string): string {
  const browser = /Edg\//.test(agent) ? "Edge" : /Firefox\//.test(agent) ? "Firefox" : /CriOS|Chrome\//.test(agent) ? "Chrome" : /Safari\//.test(agent) ? "Safari" : "Other";
  const system = /iPhone|iPad/.test(agent) ? "iOS" : /Android/.test(agent) ? "Android" : /Windows/.test(agent) ? "Windows" : /Mac OS X/.test(agent) ? "Mac" : /Linux/.test(agent) ? "Linux" : "";
  return [browser, system].filter(Boolean).join(" · ");
}

export function reportError(kind: "error" | "rejection" | "boundary", error: unknown): void {
  if (!supabase || sent >= limit) return;
  const message = scrub(error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? "")).slice(0, 300);
  // A browser extension's errors and the browser's own noise are not the app's.
  if (!message || /ResizeObserver loop|Script error\.?$|extension:\/\//i.test(message)) return;
  const stack = error instanceof Error && error.stack ? scrub(error.stack).slice(0, 2000) : null;
  const print = `${kind}|${message}|${stack?.slice(0, 200) ?? ""}`;
  if (told.has(print)) return;
  told.add(print);
  sent++;
  void Promise.resolve(supabase.rpc("report_client_error", {
    p_kind: kind, p_message: message, p_stack: stack, p_path: location.pathname,
    p_release: import.meta.env.VITE_BUILD_ID ?? null, p_agent: browserOf(navigator.userAgent),
  })).catch(() => undefined);
}

let installed = false;
export function installErrorReports(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", event => reportError("error", event.error ?? event.message));
  window.addEventListener("unhandledrejection", event => reportError("rejection", event.reason));
}
