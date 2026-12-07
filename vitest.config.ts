import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
// The Edge Function tests run the function's handler on Node; see supabase/functions/calendar-feed/index.test.ts.
// The Worker's tests get a stand-in for `cloudflare:workers`; see worker/testing.
export default defineConfig({
  resolve: { alias: { "cloudflare:workers": fileURLToPath(new URL("./worker/testing/cloudflare-workers.js", import.meta.url)) } },
  test: { include: ["src/**/*.test.{ts,tsx}", "supabase/functions/**/*.test.ts", "worker/**/*.test.js", "labs/topic09/**/*.test.{js,mjs}"] },
});
