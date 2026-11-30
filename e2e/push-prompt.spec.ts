import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { signIn, user } from "./signedIn";

// Safari on an iPhone, in a tab: no Web Push there, only for an app on the Home Screen.
const iphoneSafari = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

async function asIphoneInSafari(page: Page) {
  await page.addInitScript(() => { delete (window as { PushManager?: unknown }).PushManager; });
  await page.route("**/rest/v1/**", route => {
    const name = new URL(route.request().url()).pathname.split("/rpc/")[1];
    if (name === "meditation_current" || name === "get_meditation_profile") return route.fulfill({ json: null });
    return route.fulfill({ json: [] });
  });
}

const memo = (page: Page) => page.evaluate(id => JSON.parse(localStorage.getItem(`gnouht-push-ask:${id}`) ?? "null"), user.id);

test.describe("the card that asks to turn push on", () => {
  test.use({ userAgent: iphoneSafari, viewport: { width: 390, height: 844 }, hasTouch: true });

  test("on an iPhone in Safari it shows the way to the Home Screen once per opening, and 'Đã hiểu' puts it away for days", async ({ page }, testInfo) => {
    await signIn(page, { pushAsk: true });
    await asIphoneInSafari(page);
    await page.goto("/");

    const card = page.getByRole("dialog", { name: "Nhận thông báo trên iPhone" });
    await expect(card).toBeVisible({ timeout: 8000 });
    await expect(card.getByRole("listitem")).toHaveCount(3);
    await expect(card).toContainText("Thêm vào Màn hình chính");
    await expect(card.getByRole("button", { name: "Đã hiểu" })).toBeFocused();
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      const axe = await new AxeBuilder({ page }).include("[data-push-prompt]").analyze();
      expect(axe.violations.map(violation => violation.id)).toEqual([]);
    }
    await page.screenshot({ path: testInfo.outputPath("push-card-ios.png") });

    await card.getByRole("button", { name: "Đã hiểu" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const after = await memo(page);
    expect(after.later).toBe(1);
    expect(after.until).toBeGreaterThan(Date.now() + 2.9 * 24 * 3600 * 1000);

    // The next opening of the app: put away for three days, so nothing comes up.
    await page.reload();
    await page.waitForTimeout(4000);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("waits while the first-visit guide is open, then asks", async ({ page }) => {
    await signIn(page, { guides: true, pushAsk: true });
    await asIphoneInSafari(page);
    await page.goto("/");

    const guide = page.getByRole("dialog", { name: "Chào bạn đến với Mode" });
    await expect(guide).toBeVisible();
    await page.waitForTimeout(3500);
    await expect(page.getByRole("dialog", { name: "Nhận thông báo trên iPhone" })).toHaveCount(0);
    await guide.getByRole("button", { name: "Đóng hướng dẫn" }).click();
    await expect(page.getByRole("dialog", { name: "Nhận thông báo trên iPhone" })).toBeVisible({ timeout: 8000 });
  });

  test("the inbox keeps a strip with the way to turn push on, whatever the card was told", async ({ page }) => {
    await signIn(page);
    await asIphoneInSafari(page);
    await page.goto("/notifications");
    await expect(page.getByText("Thêm Gnouht vào Màn hình chính (Chia sẻ → Thêm vào Màn hình chính) để nhận thông báo trên iPhone.")).toBeVisible();
    // The inbox has its own way, so the card does not come over it.
    await page.waitForTimeout(3500);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});

test("Settings: one button, and what stands in the way folded under a question that opens by itself when something blocks", async ({ page }) => {
  await signIn(page);
  await page.route("**/rest/v1/**", route => route.fulfill({ json: [] }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/me/settings");
  const card = page.locator("section").filter({ has: page.getByRole("heading", { name: "Thông báo đẩy" }) });
  // This test build has no push key: blocked, so the reasons are open.
  const why = card.locator("details").filter({ hasText: "Vì sao chưa nhận được thông báo?" });
  await expect(why).toHaveAttribute("open", "");
  await expect(card.getByRole("button", { name: "Bật thông báo đẩy" })).toBeDisabled();
});
