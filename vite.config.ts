import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { handleMusic } from "./worker/music.js";

const coreLucideIcons = new Set([
  "beer", "bell", "bell-off", "bike", "book-open", "book-open-text", "briefcase", "bus",
  "calendar-check-2", "calendar-days", "calendar-plus", "calendar-search", "camera", "car-front",
  "chart-no-axes-column", "chevron-left", "chevron-right", "circle-dot", "circle-user-round",
  "clapperboard", "coffee", "crown", "download", "dumbbell", "ellipsis", "face-slightly-smiling",
  "flower-2", "gamepad-2", "gift", "graduation-cap", "headphones", "heart", "heart-handshake",
  "home", "house", "images", "laptop", "layout-grid", "leaf", "list-checks", "log-out",
  "message-circle", "message-square-text", "messages-square", "monitor", "moon", "more-horizontal",
  "network", "newspaper", "palette", "party-popper", "paw-print", "pizza", "plane", "plus",
  "radio", "repeat-2", "search", "settings", "share-2", "shield-check", "shopping-bag",
  "shuffle", "smile", "sparkles", "star", "sun", "trophy", "user-plus", "users", "users-round",
  "utensils", "wallet", "wifi-off", "x", "zap",
]);

export default defineConfig({
  // Which build an error report came from (src/kernel/errorReport.ts): the minute it was built.
  define: { "import.meta.env.VITE_BUILD_ID": JSON.stringify(new Date().toISOString().slice(0, 16)) },
  // scripts/bundle-budget.mjs reads the manifest to count what each stage of the boot downloads.
  build: {
    manifest: true,
    rolldownOptions: {
      output: {
        chunkFileNames: chunk => {
          const isCrypto = (chunk.isDynamicEntry && chunk.facadeModuleId?.includes("/src/modules/crypto/"))
            || chunk.moduleIds?.some(id => id.includes("/src/modules/crypto/") || id.includes("/node_modules/jose/"));
          return isCrypto ? "assets/crypto/[name]-[hash].js" : "assets/[name]-[hash].js";
        },
        // Keep shell & Home icons in one compact chunk (loaded at signed-in, never on entry), while
        // secondary route icons stay in a separate lazy chunk so neither entry nor HTTP file count bloats.
        manualChunks(id) {
          const match = /\/node_modules\/lucide-react\/dist\/esm\/icons\/([^/]+)\.(?:m?js|js)$/.exec(id);
          if (!match) return;
          return coreLucideIcons.has(match[1]) ? "lucide-core" : "lucide-extra";
        },
      },
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    {
      // Deezer does not send a browser CORS header. The same route the Worker serves in production.
      name: "deezer-music",
      configureServer(server) {
        server.middlewares.use(async (req: { url?: string; method?: string }, res, next) => {
          if (!req.url?.startsWith("/api/music/")) return next();
          try {
            const answer = await handleMusic(new Request(new URL(req.url, "http://127.0.0.1"), { method: req.method ?? "GET" }));
            res.statusCode = answer.status;
            answer.headers.forEach((value, key) => res.setHeader(key, value));
            const bytes = new Uint8Array(await answer.arrayBuffer());
            res.end(bytes);
          } catch {
            res.statusCode = 502;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ error: "unavailable" }));
          }
        });
      },
    },
    VitePWA({
      registerType: "prompt",
      includeAssets: ["icon.svg", "apple-touch-icon.png"],
      manifest: {
        name: "Gnouht Together",
        short_name: "Gnouht",
        description: "Lên lịch, gặp gỡ và giữ kết nối với những người thân thiết.",
        lang: "vi",
        theme_color: "#e11d48",
        background_color: "#fff1f2",
        display: "standalone",
        start_url: "/",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
          { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
        ],
        shortcuts: [
          { name: "Mode", url: "/" },
          { name: "Mọi người", url: "/mode" },
          { name: "Lịch", url: "/calendar" },
          { name: "Thiền", url: "/meditate" },
          { name: "Thông báo", url: "/notifications" },
        ],
      },
      workbox: {
        cleanupOutdatedCaches: true,
        navigateFallback: "/index.html",
        // Precache only the core offline shell, icons and workbox-window (5 kB) at SW install so mobile users don't
        // download ~2 MB of secondary routes upfront while UpdatePrompt can always activate a new SW after a deploy;
        // visited lazy chunks & fonts are cached on first use by `gnouht-static-v3` below.
        globPatterns: ["index.html", "manifest.webmanifest", "icon*.png", "icon.svg", "apple-touch-icon.png", "assets/index-*.{js,css}", "assets/workbox-window*.js"],
        globIgnores: ["**/assets/crypto/**", "**/CryptoConsole-*.css"],
        importScripts: ["push-handler.js"],
        runtimeCaching: [
          {
            urlPattern: ({ request, url }) => url.origin === self.location.origin
              && !url.pathname.startsWith("/auth/") && !url.pathname.startsWith("/rest/")
              && !url.pathname.startsWith("/media/")
              && ["style", "script", "font", "image"].includes(request.destination),
            handler: "CacheFirst",
            options: {
              cacheName: "gnouht-static-v3",
              expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 30 },
              plugins: [
                {
                  // Never cache Cloudflare's SPA HTML fallback (200 text/html) under a stale JS/CSS chunk URL.
                  cacheWillUpdate: async ({ response }) => {
                    if (!response || response.status !== 200) return null;
                    const contentType = response.headers.get("content-type") || "";
                    if (/\btext\/html\b/i.test(contentType)) return null;
                    return response;
                  },
                },
              ],
            },
          },
          // Immutable versioned R2 avatars get their own dedicated CacheFirst bucket so heavy feed/moment
          // browsing never evicts profile or group pictures. Still matches /^gnouht-photos/ for sign-out cleanup.
          {
            urlPattern: ({ url }) => url.origin === self.location.origin && url.pathname.startsWith("/media/avatars/"),
            handler: "CacheFirst",
            options: {
              cacheName: "gnouht-photos-avatars-v1",
              expiration: { maxEntries: 500, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          // Photos served directly from Cloudflare R2 (HMAC-signed) or the legacy media proxy on the same origin.
          // ignoreSearch keeps one cache entry per file across token renewals.
          {
            urlPattern: ({ url }) => url.origin === self.location.origin && url.pathname.startsWith("/media/"),
            handler: "CacheFirst",
            options: {
              cacheName: "gnouht-photos-v2",
              expiration: { maxEntries: 1500, maxAgeSeconds: 60 * 60 * 24 * 180 },
              cacheableResponse: { statuses: [0, 200] },
              matchOptions: { ignoreSearch: true },
            },
          },
          // Private photos. The query string is the signed token; ignoreSearch keeps one entry per file.
          {
            urlPattern: ({ url }) => url.hostname.endsWith(".supabase.co") && url.pathname.includes("/storage/v1/object/"),
            handler: "CacheFirst",
            options: {
              cacheName: "gnouht-photos-v1",
              expiration: { maxEntries: 1500, maxAgeSeconds: 60 * 60 * 24 * 180 },
              cacheableResponse: { statuses: [0, 200] },
              matchOptions: { ignoreSearch: true },
            },
          },
        ],
      },
    }),
  ],
  server: {
    // The CryptoTrust gateway is a Worker. In local development Vite serves the app on 5173 and
    // forwards only its API to `wrangler dev` on 8787, keeping the browser origin and DPoP htu stable.
    proxy: {
      "/crypto/api": { target: "http://127.0.0.1:8787", changeOrigin: false },
    },
  },
});
