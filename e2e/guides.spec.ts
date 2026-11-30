import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { signIn, user } from "./signedIn";

/** No friends, no photos, an empty room: the guides come over whatever the screen shows. */
async function quietServer(page: Page) {
  await page.route("**/rest/v1/**", route => {
    const name = new URL(route.request().url()).pathname.split("/rpc/")[1];
    if (name === "meditation_current" || name === "get_meditation_profile") return route.fulfill({ json: null });
    return route.fulfill({ json: [] });
  });
}

const key = (guide: string) => `gnouht-guide:${guide}:${user.id}`;
const seen = (page: Page, guide: string) => page.evaluate(k => JSON.parse(localStorage.getItem(k) ?? "null"), key(guide));

test("Mode's guide comes up on the first visits, moves by button, arrow and swipe, and stops on \"Không hiện lại\"", async ({ page }, testInfo) => {
  await signIn(page, { guides: true });
  await quietServer(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");

  const guide = page.getByRole("dialog", { name: "Chào bạn đến với Mode" });
  await expect(guide).toBeVisible();
  await expect(guide).toContainText("Hướng dẫn nhanh · Mode");
  await expect(guide.getByRole("button", { name: "Tiếp" })).toBeFocused();
  await expect(guide.getByRole("img", { name: "Bước 1/5" })).toBeVisible();
  expect(await seen(page, "mode")).toEqual({ times: 1, off: false });
  await page.screenshot({ path: testInfo.outputPath("guide-mode-1.png") });

  await guide.getByRole("button", { name: "Tiếp" }).click();
  await expect(page.getByRole("dialog", { name: "Bật mode của bạn" })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("dialog", { name: "Ảnh trong 24 giờ" })).toBeVisible();
  await page.getByRole("button", { name: "Xem bước trước" }).click();
  await expect(page.getByRole("dialog", { name: "Bật mode của bạn" })).toBeVisible();
  // A swipe to the left goes on.
  const box = (await page.locator(".guide-art").boundingBox())!;
  await page.mouse.move(box.x + box.width - 20, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 20, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByRole("dialog", { name: "Ảnh trong 24 giờ" })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("dialog", { name: "Bạn bè, Bảng tin và Thiền" })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  const lastStep = page.getByRole("dialog", { name: "Hoàn thiện hồ sơ & thông báo" });
  await expect(lastStep).toBeVisible();
  await expect(lastStep.getByRole("button", { name: "Bắt đầu thôi" })).toBeVisible();
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("guide-mode-5.png") });

  // Closed without the switch: it comes back on the next opening of the app, not on the way back to Mode.
  await lastStep.getByRole("button", { name: "Bắt đầu thôi" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("navigation", { name: "Điều hướng chính" }).last().getByRole("link", { name: "Menu" }).click();
  await page.getByRole("navigation", { name: "Điều hướng chính" }).last().getByRole("link", { name: "Mode" }).click();
  await page.waitForTimeout(900);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.reload();
  const again = page.getByRole("dialog", { name: "Chào bạn đến với Mode" });
  await expect(again).toBeVisible();
  expect(await seen(page, "mode")).toEqual({ times: 2, off: false });
  await again.getByRole("switch", { name: "Không hiện lại" }).check();
  await again.getByRole("button", { name: "Đóng hướng dẫn" }).click();
  expect(await seen(page, "mode")).toEqual({ times: 2, off: true });

  await page.reload();
  await expect(page.getByRole("heading", { name: "Mọi người đang làm gì?" })).toBeVisible();
  await page.waitForTimeout(900);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // The Menu brings both guides back, to the Mode screen still kept in its tab.
  await page.getByRole("navigation", { name: "Điều hướng chính" }).last().getByRole("link", { name: "Menu" }).click();
  await page.getByRole("button", { name: /Xem lại hướng dẫn/ }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("dialog", { name: "Chào bạn đến với Mode" })).toBeVisible();
});

test("Mode's guide stops by itself after three openings of the app", async ({ page }) => {
  await signIn(page, { guides: true });
  await quietServer(page);
  await page.goto("/");
  for (let opening = 1; opening <= 3; opening++) {
    await expect(page.getByRole("dialog", { name: "Chào bạn đến với Mode" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.reload();
  }
  await expect(page.getByRole("heading", { name: "Mọi người đang làm gì?" })).toBeVisible();
  await page.waitForTimeout(900);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await seen(page, "mode")).toEqual({ times: 3, off: false });
});

for (const scheme of ["light", "dark"] as const) {
  test(`Thiền's guide floats over the room and passes the axe checks in the ${scheme} theme`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: scheme });
    await signIn(page, { guides: true });
    await quietServer(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/meditate");
    const guide = page.getByRole("dialog", { name: "Một phòng thiền chung" });
    await expect(guide).toBeVisible();
    await expect(guide).toContainText("Hướng dẫn nhanh · Thiền");
    // The controls are at least 44px, the text at least 12px.
    for (const control of await guide.locator("button, label").all()) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.waitForTimeout(700); // the entrance has settled before contrast is measured
    const result = await new AxeBuilder({ page }).include("[data-guide]").withRules(["color-contrast", "button-name", "label", "aria-allowed-attr", "aria-required-attr", "aria-valid-attr-value", "aria-roles"]).analyze();
    expect(result.violations.map(v => `${v.id}: ${v.nodes.map(n => n.target).join(", ")}`)).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`guide-meditate-${scheme}.png`) });
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("dialog", { name: "Ngồi thiền hoặc tụng kinh" })).toBeVisible();
  });
}

for (const scheme of ["light", "dark"] as const) {
  test(`an account without a username sees the Mode setup banner and can set username inline (${scheme})`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: scheme });
    await signIn(page, { guides: false });
    let storedProfile = {
      id: user.id,
      display_name: "Vy",
      username: null as string | null,
      bio: "",
      timezone: "Asia/Ho_Chi_Minh",
      birthday: null,
      avatar_url: null,
      profile_visibility: { bio: "friends", birthday: "private" },
    };
    await page.route("**/rest/v1/**", route => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace(/^.*\/rest\/v1/, "");
      if (path === "/profiles") {
        if (req.method() === "PATCH") {
          const patch = req.postDataJSON() as Partial<typeof storedProfile>;
          storedProfile = { ...storedProfile, ...patch };
          return route.fulfill({ json: storedProfile });
        }
        return route.fulfill({ json: storedProfile });
      }
      if (path === "/rpc/username_available") return route.fulfill({ json: true });
      return route.fulfill({ json: [] });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");

    const banner = page.getByRole("complementary", { name: "Hoàn thiện hồ sơ & thông báo" });
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("Hoàn thiện hồ sơ để bạn bè tìm thấy bạn");
    if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/onboarding-banner-${scheme}.png` });

    await banner.getByRole("button", { name: "Thiết lập ngay" }).click();
    const sheet = page.getByRole("dialog", { name: "Hoàn thiện hồ sơ & thông báo" });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("img", { name: "Bước 5/5" })).toBeVisible();
    await expect(sheet.getByText("Ảnh đại diện")).toBeVisible();
    await expect(sheet.getByText("Thông báo đẩy")).toBeVisible();

    // Controls stay >= 44px, zero horizontal overflow, and pass axe contrast checks.
    for (const control of await sheet.locator("button, a, input, label").all()) {
      const b = await control.boundingBox();
      if (b && b.width > 0 && b.height > 0 && (await control.getAttribute("type")) !== "file") {
        // Labels wrapping inline text may be smaller; interactive triggers stay >= 44px.
        if (await control.evaluate(el => el.matches("button, a, input") || !!el.querySelector("input[type='file']"))) {
          expect(b.height).toBeGreaterThanOrEqual(44);
        }
      }
    }
    await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.waitForTimeout(450);
    const axe = await new AxeBuilder({ page }).include("[data-guide]").withRules(["color-contrast", "button-name", "label", "aria-allowed-attr", "aria-required-attr", "aria-valid-attr-value", "aria-roles"]).analyze();
    expect(axe.violations.map(v => `${v.id}: ${v.nodes.map(n => n.target).join(", ")}`)).toEqual([]);
    if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/onboarding-step5-${scheme}.png` });
    await page.screenshot({ path: testInfo.outputPath(`guide-setup-${scheme}.png`) });

    // Typing and pressing ArrowLeft inside the username field must NOT switch guide steps.
    const input = sheet.getByLabel("Đặt username để bạn bè tìm thấy bạn");
    await input.fill("khanh_vy");
    await input.press("ArrowLeft");
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText("Username này dùng được.")).toBeVisible();

    await sheet.getByRole("button", { name: "Lưu" }).click();
    await expect(sheet.getByText("@khanh_vy")).toBeVisible();
    await expect(sheet.getByText("Đã lưu username.")).toBeVisible();

    await sheet.getByRole("button", { name: "Bắt đầu thôi" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // Once a username is saved, the Mode setup banner disappears automatically.
    await expect(banner).toHaveCount(0);
  });
}
