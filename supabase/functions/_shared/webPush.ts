// Web Push for the two functions that send it: the queue worker and the test push.
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import type { PushItem, PushResult, QueueStore, Sender } from "./pushQueue.ts";
import { isPushServiceEndpoint } from "./pushEndpoint.ts";

/** The keys last given to web-push, so a warm function does not set them again on every call. */
let keysInUse = "";

/** Sets the keys every push is signed with. False when the function was deployed without them. */
export function configureWebPush(): boolean {
  const publicKey = Deno.env.get("WEB_PUSH_VAPID_PUBLIC_KEY");
  const privateKey = Deno.env.get("WEB_PUSH_VAPID_PRIVATE_KEY");
  const contact = Deno.env.get("WEB_PUSH_CONTACT");
  if (!publicKey || !privateKey || !contact) return false;
  const keys = `${contact} ${publicKey} ${privateKey}`;
  if (keys !== keysInUse) {
    webpush.setVapidDetails(contact, publicKey, privateKey);
    keysInUse = keys;
  }
  return true;
}

/**
 * Sends one push. A push that nobody picked up within an hour is no longer worth delivering; a push service that does
 * not answer within 10 s is counted as not reached (status 0), and tried once more. web-push keeps the connection to
 * the push service open between pushes while the function is warm (measured 2026-11-28: the first push ~0.7–1 s, the
 * next ones ~0.3 s from Vietnam to Windows' push service, the same as through Deno's own fetch).
 */
export const send: Sender = async (device, payload, options = {}) => {
  // An address that is not a browser's push service is never called; "gone" removes the device.
  if (!isPushServiceEndpoint(device.endpoint)) return { status: 410, error: "not a push service" };
  try {
    const answer = await webpush.sendNotification({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, payload,
      { TTL: 3600, urgency: options.urgency ?? "normal", timeout: 10_000 });
    return { status: answer.statusCode };
  } catch (cause) {
    // The push service's own text is not kept: the status says enough, and it is shown to the device's owner.
    const status = Number((cause as { statusCode?: number }).statusCode ?? 0);
    // A connection that could not be opened comes with a code ("ETIMEDOUT") and sometimes without any message.
    const { message, code, name } = cause as { message?: string; code?: string; name?: string };
    return { status, error: status ? `HTTP ${status}` : String(message || code || name || cause).slice(0, 200) };
  }
};

/** One database client per function instance: a warm function does not build and start a new one for every call. */
const clients = new Map<string, SupabaseClient>();

/** The queue in the database, reached with the service key. `db` is the same client, for what else a function reads. */
export function queueStore(url: string, serviceKey: string) {
  const key = `${url} ${serviceKey}`;
  // A service key needs no session: nothing is kept or refreshed.
  const db = clients.get(key) ?? createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  clients.set(key, db);
  const store: QueueStore = {
    async claim(limit) {
      const { data, error } = await db.rpc("claim_push_batch", { p_limit: limit });
      if (error) throw error;
      return (data ?? []) as PushItem[];
    },
    async finish(id: string | null, results: PushResult[]) {
      const { error } = await db.rpc("finish_push", { p_id: id, p_results: results });
      if (error) throw error;
    },
  };
  return { ...store, db };
}
