import { CryptoGuard, CryptoKeyStore, CryptoTelemetry, handleCryptoRequest } from "./crypto/gateway.js";
import { runSocCronTick } from "./crypto/jobs.js";
import { handleMedia, handleMediaApi, sweepOrphanR2Media } from "./media.js";
import { handleMusic } from "./music.js";
import { handleCspReport } from "./reports.js";

export { CryptoGuard, CryptoKeyStore, CryptoTelemetry, handleMedia, handleMediaApi };

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // CryptoTrust admin gateway. It has its own DPoP and audit plane; the public app is unchanged.
    if (url.pathname.startsWith("/crypto/api/")) {
      return handleCryptoRequest(request, env, ctx);
    }

    // Authenticated direct Cloudflare R2 upload, batch signing, and deletion API.
    if (url.pathname.startsWith("/api/media/")) {
      return handleMediaApi(request, env, ctx);
    }

    // Direct R2 + Edge Cache media delivery (avatars, HMAC-signed private photos, legacy proxy fallback).
    if (url.pathname.startsWith("/media/") && request.method === "GET") {
      return handleMedia(request, env, ctx);
    }

    // Chart songs. Deezer has no browser CORS header, so the page asks this host and this host asks Deezer.
    if (url.pathname.startsWith("/api/music/")) {
      return handleMusic(request, fetch, { cache: caches.default, waitUntil: promise => ctx.waitUntil(promise) });
    }

    // Content-Security-Policy violations, from the header in public/_headers.
    if (url.pathname === "/api/csp-report") {
      return handleCspReport(request, env, promise => ctx.waitUntil(promise));
    }

    // Static files are served by Cloudflare before this Worker runs (run_worker_first lists only the
    // dynamic paths); this is the fallback for anything else under those paths.
    return env.ASSETS.fetch(request);
  },

  async scheduled(controller, env, ctx) {
    if (controller?.cron === "* * * * *") {
      ctx.waitUntil(runSocCronTick(env).catch(() => undefined));
      return;
    }
    ctx.waitUntil(sweepOrphanR2Media(env).catch(() => undefined));
  }
};
