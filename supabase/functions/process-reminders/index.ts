import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { sweepMedia } from "../_shared/mediaSweep.ts";
import { runQueue, type QueueStore } from "../_shared/pushQueue.ts";
import { configureWebPush, queueStore, send } from "../_shared/webPush.ts";

// The push worker. The database calls it when a notification is written and every five minutes
// (supabase/migrations/0035_push_delivery.sql, 0058), with the secret that is compared here. It takes the
// queue entries that are due, sends each to the devices the database lists for it, and reports what
// every device answered. Deploy with JWT verification off (see supabase/config.toml).
//
// It answers as soon as the pushes are out. The database calls it through pg_net, and pg_net sends no other
// request while one is waiting for its answer, then none for a second after that answer (both measured on
// 2026-11-28, pg_net 0.20; scripts/local-push-check.mjs). So:
//  - the files of photos that are over (its second job, supabase/migrations/0040_moments.sql: it is the one
//    thing that runs often with the service key) are removed after the answer, and never stop a push;
//  - after the answer it looks at the queue again every `lingerEvery` ms for `lingerFor` ms, and pushes what
//    came in: a message written in pg_net's quiet second goes out within that much, not a second later.
const lingerFor = 1_200;
const lingerEvery = 150;

/** Work that does not hold up the answer. Supabase's runtime keeps the function alive for it; plain Deno runs on anyway. */
function afterAnswer(task: Promise<unknown>): void {
  (globalThis as { EdgeRuntime?: { waitUntil(task: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(task);
}

/** Looks at the queue a few more times after an answer; what was written meanwhile goes out at once. */
async function linger(queue: QueueStore, period: number): Promise<void> {
  const until = performance.now() + period;
  while (performance.now() + lingerEvery <= until) {
    await new Promise(resolve => setTimeout(resolve, lingerEvery));
    await runQueue(queue, send, 1).catch(cause => console.error("push worker: a later look at the queue failed:", String((cause as Error).message ?? cause)));
  }
}

Deno.serve(async (request) => {
  const secret = Deno.env.get("CRON_SECRET");
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return new Response("unauthorized", { status: 401 });

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return new Response("server not configured", { status: 500 });
  const queue = queueStore(url, serviceKey);
  // How many files were removed, or why none could be.
  const sweep = () => sweepMedia(queue.db).catch(cause => String((cause as Error).message ?? cause));
  // Without the keys nothing can be sent. The queue is left as it is: an entry that waited a week is dropped by the database.
  if (!configureWebPush()) return Response.json({ error: "push not configured", swept: await sweep() }, { status: 503 });

  const started = performance.now();
  // A test can shorten or turn off the later looks (PUSH_LINGER_MS); the function deployed has the default.
  const period = Number(Deno.env.get("PUSH_LINGER_MS") ?? lingerFor);
  const later = async () => {
    const swept = await sweep();
    if (typeof swept === "string") console.error("push worker: the files of photos that are over were not removed:", swept);
    if (period > 0) await linger(queue, period);
  };
  try {
    const pushed = await runQueue(queue, send);
    afterAnswer(later());
    // How long the pushes took, in the answer that pg_net keeps (net._http_response).
    return Response.json({ ok: true, ...pushed, ms: Math.round(performance.now() - started) });
  } catch (cause) {
    afterAnswer(later());
    return Response.json({ error: String((cause as Error).message ?? cause) }, { status: 500 });
  }
});
