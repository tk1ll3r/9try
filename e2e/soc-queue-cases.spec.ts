import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { mockCryptoGateway } from "./cryptoFixtures";
import { signIn, user } from "./signedIn";

const axeRules = [
  "color-contrast",
  "button-name",
  "link-name",
  "label",
  "aria-allowed-attr",
  "aria-required-attr",
  "aria-valid-attr",
  "aria-valid-attr-value",
  "aria-roles",
  "heading-order",
  "image-alt",
  "duplicate-id-aria",
];

const FORBIDDEN_ACADEMIC = /topic\s*0?9|nt219|t9-sr/i;
const profile = { id: user.id, display_name: "Vy Trần", username: "tk1ll3r", bio: "", timezone: "Asia/Ho_Chi_Minh", birthday: null };

async function setupConsole(page: Parameters<typeof signIn>[0]) {
  await signIn(page);
  await page.route("**/rest/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/rpc/my_features")) return route.fulfill({ json: ["app_admin", "crypto_admin"] });
    if (path.endsWith("/profiles")) return route.fulfill({ json: profile });
    return route.fulfill({ json: [] });
  });
  await mockCryptoGateway(page);
}

test("P5.1 Alert Queue: SLA breach clocks, assignee, triage->investigate->close->reopen, Light & Dark WCAG AA", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await setupConsole(page);

  await page.goto("/crypto/queue");
  await expect(page).toHaveURL(/\/crypto\/detections$/);

  // KPI strip & overdue critical H6 alert SLA breach badge
  await expect(page.getByText("Vi phạm Ack SLA")).toBeVisible();
  await expect(page.getByText(/Ack SLA: quá hạn/)).toBeVisible();
  await expect(page.getByText("Chênh lệch đầu chuỗi Audit SHA-256 trên nút sao lưu")).toBeVisible();

  // Zero forbidden academic terminology in rendered DOM
  const bodyText = await page.locator("main").innerText();
  expect(bodyText).not.toMatch(FORBIDDEN_ACADEMIC);

  // Axe WCAG AA in Light & Dark modes
  expect((await new AxeBuilder({ page }).withRules(axeRules).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Chuyển sang giao diện Tối" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.waitForTimeout(150);
  expect((await new AxeBuilder({ page }).withRules(axeRules).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Chuyển sang giao diện Sáng" }).click();

  // Assign H6 alert (#101) to Kha Lê, triage, investigate, close with TP disposition, then reopen
  await page.getByLabel("Phân công cảnh báo #101").selectOption("22222222-2222-4222-8222-222222222222");
  const h6Card = page.locator("li", { hasText: "Chênh lệch đầu chuỗi Audit SHA-256 trên nút sao lưu" });
  await h6Card.getByRole("button", { name: "Sàng lọc" }).click();
  await expect(h6Card.getByText("Đã sàng lọc")).toBeVisible();

  await h6Card.getByRole("button", { name: "Điều tra" }).click();
  await expect(h6Card.getByText("Đang điều tra")).toBeVisible();

  await h6Card.getByRole("button", { name: "Xử lý / Đóng…" }).click();
  await h6Card.getByLabel("Trạng thái đích").selectOption("closed");
  await h6Card.getByLabel("Phân loại kết luận").selectOption("true_positive");
  await h6Card.getByLabel("Ghi chú xử lý").fill("Đã cô lập nút sao lưu và niêm phong STH mới");
  await h6Card.getByRole("button", { name: "Đóng cảnh báo" }).click();

  // Switch to Closed tab and reopen alert
  const statusTabs = page.getByRole("tablist", { name: "Trạng thái cảnh báo" });
  await statusTabs.getByRole("tab", { name: /Đã đóng/ }).click();
  const closedCard = page.locator("li", { hasText: "Chênh lệch đầu chuỗi Audit SHA-256 trên nút sao lưu" });
  await expect(closedCard.getByText("Dương tính thật (TP)")).toBeVisible();
  await closedCard.getByRole("button", { name: "Mở lại" }).click();

  await statusTabs.getByRole("tab", { name: /Đang điều tra/ }).click();
  await expect(page.locator("li", { hasText: "Chênh lệch đầu chuỗi Audit SHA-256 trên nút sao lưu" }).getByText("Mở lại 1 lần")).toBeVisible();

  // Click CS-0001 pill on alert #102 to jump directly into Cases tab
  await page.getByRole("button", { name: "CS-0001" }).first().click();
  await expect(page).toHaveURL(/\/crypto\/detections\?tab=cases&case=1$/);
  await expect(page.getByRole("list", { name: "Dòng thời gian sự cố" })).toBeVisible();
});

test("P5.1 Case View: /crypto/cases alias, keyboard tablist, create case, notes, link/unlink alert, close & reopen, Light & Dark WCAG AA", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await setupConsole(page);

  await page.goto("/crypto/cases");
  await expect(page).toHaveURL(/\/crypto\/detections\?tab=cases$/);

  // Auto-grouped CS-0001 is selected with timeline and 2 linked alerts
  await expect(page.getByText("CS-0001").first()).toBeVisible();
  await expect(page.getByText("Cảnh báo liên kết (2)")).toBeVisible();
  await expect(page.getByRole("list", { name: "Dòng thời gian sự cố" })).toBeVisible();

  // Keyboard navigation on WAI-ARIA tablist (ArrowLeft -> Hàng đợi, ArrowRight -> Hồ sơ sự cố)
  const pageTabs = page.getByRole("tablist", { name: "Chế độ phát hiện và chặn" });
  const casesTab = pageTabs.getByRole("tab", { name: /Hồ sơ sự cố/ });
  await casesTab.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(pageTabs.getByRole("tab", { name: /Hàng đợi/ })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowRight");
  await expect(casesTab).toHaveAttribute("aria-selected", "true");

  // Create a new manual case CS-0002
  await page.getByRole("button", { name: "Tạo hồ sơ mới" }).click();
  await page.getByLabel("Tiêu đề hồ sơ").fill("Điều tra bất thường chuỗi Audit");
  await page.getByLabel("Mức độ nghiêm trọng").selectOption("critical");
  await page.getByLabel("Tóm tắt ban đầu").fill("Kiểm tra đồng bộ STH giữa nút chính và bản sao lưu.");
  await page.getByRole("button", { name: "Mở hồ sơ" }).click();
  await expect(page.getByText("CS-0002").first()).toBeVisible();

  // Link alert #101 to CS-0002 and verify linked count updates
  await page.getByLabel("Chọn cảnh báo để gắn vào hồ sơ").selectOption("101");
  await page.getByRole("button", { name: "Gắn", exact: true }).click();
  await expect(page.getByText("Cảnh báo liên kết (1)")).toBeVisible();

  // Add an analyst note and verify it appears in Timeline
  await page.getByLabel(/Thêm ghi chú phân tích/).fill("Đã xác nhận chữ ký Ed25519 biên nhận khớp gốc Merkle.");
  await page.getByRole("button", { name: "Thêm ghi chú" }).click();
  await expect(page.getByRole("list", { name: "Dòng thời gian sự cố" }).getByText("Đã xác nhận chữ ký Ed25519 biên nhận khớp gốc Merkle.")).toBeVisible();

  // Axe WCAG AA in Light & Dark modes on Cases view
  expect((await new AxeBuilder({ page }).withRules(axeRules).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Chuyển sang giao diện Tối" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.waitForTimeout(150);
  expect((await new AxeBuilder({ page }).withRules(axeRules).analyze()).violations).toEqual([]);

  // Close case CS-0002 with true_positive disposition and reopen
  await page.getByRole("button", { name: "Xử lý / Đóng hồ sơ…" }).click();
  await page.getByLabel("Phân loại kết luận").selectOption("true_positive");
  await page.getByLabel("Tóm tắt kết luận").fill("Hoàn tất cô lập và xác minh toàn vẹn");
  await page.getByRole("button", { name: "Đóng hồ sơ" }).click();

  const caseStatusTabs = page.getByRole("tablist", { name: "Trạng thái hồ sơ sự cố" });
  await caseStatusTabs.getByRole("tab", { name: /Đã đóng/ }).click();
  await page.getByRole("button", { name: /CS-0002/ }).click();
  await page.getByRole("button", { name: "Mở lại hồ sơ" }).click();

  await caseStatusTabs.getByRole("tab", { name: /Đang điều tra/ }).click();
  await page.getByRole("button", { name: /CS-0002/ }).click();
  await expect(page.getByText("Mở lại 1 lần")).toBeVisible();
});

test("P5.1 visual screenshots for Alert Queue & Cases (Desktop 1440x900 & Mobile 390x844, Light & Dark) when SHOTS_DIR is set", async ({ page }) => {
  const dir = process.env.SHOTS_DIR;
  test.skip(!dir, "Set SHOTS_DIR to capture P5.1 visual review screenshots");
  mkdirSync(dir!, { recursive: true });
  await setupConsole(page);

  // Desktop 1440x900 — Alert Queue Light & Dark
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/crypto/detections");
  await expect(page.getByText(/Ack SLA: quá hạn/)).toBeVisible();
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(dir!, "p51-queue-desktop-light.png"), fullPage: true });

  await page.getByRole("button", { name: "Chuyển sang giao diện Tối" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(dir!, "p51-queue-desktop-dark.png"), fullPage: true });

  // Desktop 1440x900 — Cases Dark & Light
  await page.goto("/crypto/detections?tab=cases");
  await expect(page.getByRole("list", { name: "Dòng thời gian sự cố" })).toBeVisible();
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(dir!, "p51-cases-desktop-dark.png"), fullPage: true });

  await page.getByRole("button", { name: "Chuyển sang giao diện Sáng" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(dir!, "p51-cases-desktop-light.png"), fullPage: true });

  // Mobile 390x844 — Queue Light & Cases Dark (verify zero horizontal overflow!)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/crypto/detections");
  await expect(page.getByText(/Ack SLA: quá hạn/)).toBeVisible();
  await page.waitForTimeout(250);
  const queueOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(queueOverflow, "Mobile 390px Alert Queue overflowed horizontally").toBeLessThanOrEqual(2);
  await page.screenshot({ path: join(dir!, "p51-queue-mobile-light.png"), fullPage: true });

  await page.getByRole("button", { name: "Chuyển sang giao diện Tối" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.goto("/crypto/detections?tab=cases");
  await expect(page.getByRole("list", { name: "Dòng thời gian sự cố" })).toBeVisible();
  await page.waitForTimeout(250);
  const casesOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(casesOverflow, "Mobile 390px Cases view overflowed horizontally").toBeLessThanOrEqual(2);
  await page.screenshot({ path: join(dir!, "p51-cases-mobile-dark.png"), fullPage: true });
});
