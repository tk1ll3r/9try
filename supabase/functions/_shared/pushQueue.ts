// The push worker without Deno in it, so that it can be run and tested on Node as well.
//
// The database decides what is due and who may be pushed to (`claim_push_batch`) and what a
// device's answer means (`finish_push`), in supabase/migrations/0035_push_delivery.sql. This file
// only carries each claimed entry to its devices and reports what they answered.
import { pushText, safeUrl, type Language } from "./notificationTexts.ts";

export interface PushDevice {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  language: Language;
}

/** One queue entry as `claim_push_batch` hands it out. `devices` is empty when the person is not to be pushed to. */
export interface PushItem {
  id: string;
  /** The kind of notification (0035). A message's own words are never translated (notificationTexts.ts). */
  category?: string;
  title: string;
  body: string;
  url: string;
  tag: string;
  private: boolean;
  /** The face of who it is about, a small picture inside the text (0107); none with a private preview. */
  icon?: string | null;
  devices: PushDevice[];
}

/** What one device answered. A status of 0 means the push service could not be reached. */
export interface PushResult {
  device: string;
  status: number;
  error: string | null;
}

export interface QueueStore {
  claim(limit: number): Promise<PushItem[]>;
  /** Without an id only the devices' records are updated, as after a test push. */
  finish(id: string | null, results: PushResult[]): Promise<void>;
}

/**
 * How soon the push service hands a push to the device (Web Push's "Urgency"). "high" reaches a phone that sleeps at
 * once (Android's Doze, iOS's power saving); "normal" may wait for the phone to wake up.
 */
export type Urgency = "normal" | "high";
/** Sends one message to one device and resolves with the push service's status. It does not throw. */
export type Sender = (device: PushDevice, payload: string, options?: { urgency?: Urgency }) => Promise<{ status: number; error?: string }>;

/**
 * Everything is handed over at once, a phone that sleeps included: a message, a comment, a photo, an event that was
 * shared, changed or is about to start. Only what goes to every friend and nobody waits for may wait for the phone to
 * wake up (it still arrives at once on a phone that is in use): a friend's new post, the board of the meditation room.
 */
const unhurriedKinds = new Set(["feed_post", "meditation", "public_chat"]);
export const urgencyOf = (category: string | undefined): Urgency => category && unhurriedKinds.has(category) ? "normal" : "high";

type Pushed = Pick<PushItem, "title" | "body" | "url" | "tag" | "private" | "category" | "icon">;
/** A face that may go into a push: a small picture inside the text, as the database checks it. */
const faceShape = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
/**
 * The most a push may carry before it is encrypted. Push services take 4096 bytes after encryption, which
 * adds about 100; what is left is kept for the words. Above this the face is left out, never the push.
 */
export const payloadLimit = 3800;

/** What the service worker receives: the text in the device's language, a link that cannot leave the app, and a face when it fits. */
export function payloadFor(item: Pushed, language: Language): string {
  const plain = { ...pushText(item, language), url: safeUrl(item.url), tag: item.tag, kind: item.category };
  const face = !item.private && typeof item.icon === "string" && faceShape.test(item.icon) ? item.icon : null;
  if (face) {
    const withFace = JSON.stringify({ ...plain, icon: face });
    if (new TextEncoder().encode(withFace).length <= payloadLimit) return withFace;
  }
  return JSON.stringify(plain);
}

export async function sendToDevices(item: Pushed, devices: PushDevice[], send: Sender): Promise<PushResult[]> {
  const urgency = urgencyOf(item.category);
  return Promise.all(devices.map(async device => {
    const payload = payloadFor(item, device.language);
    const once = () => send(device, payload, { urgency }).catch(cause => ({ status: 0, error: String(cause?.message ?? cause) }));
    let answer = await once();
    // Status 0: the push service was not reached, as when opening the connection times out. That
    // passes; one more try at once is better than the queue's own, which is two minutes away. Had
    // the first try arrived after all, the second replaces it on the device: they carry one tag.
    if (!answer.status) answer = await once();
    return { device: device.id, status: answer.status, error: answer.error ?? null };
  }));
}

/** How many entries of a batch are on their way at the same time (a message to a group is one entry per member). */
export const lanes = 8;
/** How many entries are asked for at once. */
export const batchSize = 50;

/**
 * Works the queue until it is empty, or until `maxBatches` batches were taken; what is left waits
 * for the next call. The entries of a batch go out side by side, `lanes` at a time, each closed as soon as its
 * devices answered: the last member of a group is not kept waiting for the first. Another batch is asked for only
 * after a full one: a short batch was all there was. An entry that could not be closed stays "being worked on",
 * and the database hands it out again ten minutes later.
 */
export async function runQueue(store: QueueStore, send: Sender, maxBatches = 5): Promise<{ claimed: number; sent: number; refused: number }> {
  const total = { claimed: 0, sent: 0, refused: 0 };
  for (let batch = 0; batch < maxBatches; batch++) {
    const items = await store.claim(batchSize);
    if (!items.length) break;
    total.claimed += items.length;
    let next = 0;
    const lane = async () => {
      while (next < items.length) {
        const item = items[next++];
        const results = await sendToDevices(item, item.devices, send);
        total.sent += results.filter(result => result.status >= 200 && result.status < 300).length;
        total.refused += results.filter(result => result.status < 200 || result.status >= 300).length;
        await store.finish(item.id, results).catch(() => undefined);
      }
    };
    await Promise.all(Array.from({ length: Math.min(lanes, items.length) }, lane));
    if (items.length < batchSize) break;
  }
  return total;
}
