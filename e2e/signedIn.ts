import type { Page } from "@playwright/test";

export const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
export const kha = "22222222-2222-4222-8222-222222222222";

/**
 * Opens every page as a signed-in person. No request reaches an Auth server; the data requests are for the test to answer.
 * The first-visit guides of Mode and Thiền, and the card that asks to turn push on, are put away, as for someone
 * who has seen them, unless `guides` or `pushAsk` asks for them.
 */
export async function signIn(page: Page, { guides = false, pushAsk = false } = {}) {
  await page.addInitScript(({ account, guides, pushAsk }) => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
    if (!guides) for (const guide of ["mode", "meditation"]) localStorage.setItem(`gnouht-guide:${guide}:${account.id}`, JSON.stringify({ times: 0, off: true }));
    if (!pushAsk) localStorage.setItem(`gnouht-push-ask:${account.id}`, JSON.stringify({ later: 2, until: 0 }));
  }, { account: user, guides, pushAsk });
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
}
