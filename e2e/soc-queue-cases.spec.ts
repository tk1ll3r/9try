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

test("P5.1 Alert Queue Split-View: SLA progress cards, 1-click acknowledge, lifecycle stepper, 1-tap disposition, Light & Dark WCAG AA", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await setupConsole(page);

  await page.goto("/crypto/queue");
  await expect(page).toHaveURL(/\/crypto\/detections$/);

  const queuePane = page.getByRole("region", { name: "Danh sách hàng đợi cảnh báo" });
  const inspector = page.getByRole("region", { name: "Chi tiết và xử lý cảnh báo" });

  // KPI strip, compact SLA badge, and sticky Inspector with localized Vietnamese rule summary
  await expect(page.getByText("Quá hạn Ack SLA")).toBeVisible();
  await expect(queuePane.getByText(/Ack: Quá hạn/)).toBeVisible();
  await expect(inspector.getByRole("heading", { name: "Chênh lệch đầu chuỗi Audit SHA-256 trên nút sao lưu" })).toBeVisible();
  await expect(inspector.getByText("Hạn tiếp nhận (Ack SLA)")).toBeVisible();
  await expect(inspector.getByText("Hạn xử lý (Resolve SLA)")).toBeVisible();

  // Zero forbidden academic terminology and zero raw English "Fires on" descriptions
  const bodyText = await page.locator("main").innerText();
  expect(bodyText).not.toMatch(FORBIDDEN_ACADEMIC);
  expect(bodyText).not.toMatch(/Fires on\s/i);

  // Axe WCAG AA in Light & Dark modes
  expect((await new AxeBuilder({ page }).withRules(axeRules).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Chuyển sang giao diện Tối" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.waitForTimeout(150);
  expect((await new AxeBuilder({ page }).withRules(axeRules).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Chuyển sang giao diện Sáng" }).click();

  // Progressive disclosure: expand technical details (Fingerprint & JSON)
  await inspector.getByText("Chi tiết kỹ thuật (Fingerprint & JSON)").click();
  await expect(inspector.getByText("H6|chain|head-mismatch|1795003200")).toBeVisible();

  // 1-click "Tiếp nhận" on #101 moves it to Triaged and shows feedback banner
  const h6Row = queuePane.locator("li", { hasText: "Chênh lệch đầu chuỗi Audit SHA-256 trên nút sao lưu" });
  await h6Row.getByRole("button", { name: "Tiếp nhận" }).click();
  await expect(inspector.getByText("Đã sàng lọc").first()).toBeVisible();
  await expect(page.getByRole("status")).toContainText("#101");

  // Re-assign #101 to Kha Lê, advance via 4-step lifecycle stepper -> Investigate -> Close with 1-tap disposition
  await inspector.getByLabel("Phân công cảnh báo #101").selectOption("22222222-2222-4222-8222-222222222222");
  const stepper = inspector.getByRole("group", { name: "Chuyển bước xử lý cảnh báo" });
  await stepper.getByRole("button", { name: /3\. Điều tra/ }).click();
  await expect(inspector.getByText("Đang điều tra").first()).toBeVisible();

  await stepper.getByRole("button", { name: /4\. Kết thúc/ }).click();
  await inspector.getByRole("button", { name: "Dương tính thật" }).click();
  await inspector.getByLabel("Ghi chú xử lý").fill("Đã cô lập nút sao lưu và niêm phong STH mới");
  await inspector.getByRole("button", { name: "Đóng cảnh báo" }).click();

  // Switch to Closed tab and reopen alert
  const statusTabs = page.getByRole("tablist", { name: "Trạng thái cảnh báo" });
  await statusTabs.getByRole("tab", { name: /Đã đóng/ }).click();
  await expect(inspector.getByText("Dương tính thật")).toBeVisible();
  await inspector.getByRole("button", { name: "Mở lại điều tra" }).click();

  await statusTabs.getByRole("tab", { name: /Đang điều tra/ }).click();
  await queuePane.getByRole("button", { name: /Chênh lệch đầu chuỗi Audit SHA-256 trên nút sao lưu/ }).click();
  await expect(inspector.getByText("Mở lại 1 lần")).toBeVisible();

  // Select #102 in queue and click "Mở hồ sơ CS-0001" in Inspector to jump directly into Cases tab
  await queuePane.getByRole("button", { name: /4 lần dùng token quản trị kèm khóa DPoP không khớp/ }).click();
  await inspector.getByRole("button", { name: /Mở hồ sơ CS-0001/ }).click();
  await expect(page).toHaveURL(/\/crypto\/detections\?tab=cases&case=1$/);
  await expect(page.getByRole("list", { name: "Dòng thời gian sự cố" })).toBeVisible();
});

test("P5.1 Case View: /crypto/cases alias, 5-step stepper, clean title & deduplicated timeline, notes, link/unlink, close & reopen, Light & Dark WCAG AA", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await setupConsole(page);

  await page.goto("/crypto/cases");
  await expect(page).toHaveURL(/\/crypto\/detections\?tab=cases$/);

  const detail = page.getByRole("region", { name: "Chi tiết hồ sơ sự cố" });

  // Auto-grouped CS-0001 selected, redundant [Tự động] prefix stripped from heading, 2 linked alerts & deduplicated timeline
  await expect(page.getByText("CS-0001").first()).toBeVisible();
  await expect(detail.getByRole("heading", { name: /^H1: Cụm lạm dụng token DPoP/ })).toBeVisible();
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

  // Advance CS-0002 via 5-step interactive case lifecycle stepper -> Contained
  const caseStepper = detail.getByRole("group", { name: "Chuyển bước xử lý hồ sơ" });
  await caseStepper.getByRole("button", { name: /3\. Cô lập/ }).click();
  await expect(detail.getByText("Đã cô lập").first()).toBeVisible();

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

  // Close case CS-0002 with 1-tap true_positive disposition and reopen
  await detail.getByRole("button", { name: "Xử lý / Đóng hồ sơ…" }).click();
  await detail.getByRole("button", { name: "Dương tính thật" }).click();
  await detail.getByLabel("Tóm tắt kết luận").fill("Hoàn tất cô lập và xác minh toàn vẹn");
  await detail.getByRole("button", { name: "Đóng hồ sơ" }).click();

  const caseStatusTabs = page.getByRole("tablist", { name: "Trạng thái hồ sơ sự cố" });
  await caseStatusTabs.getByRole("tab", { name: /Đã đóng/ }).click();
  await page.getByRole("button", { name: /CS-0002/ }).click();
  await detail.getByRole("button", { name: "Mở lại hồ sơ" }).click();

  await caseStatusTabs.getByRole("tab", { name: /Đang điều tra/ }).click();
  await page.getByRole("button", { name: /CS-0002/ }).click();
  await expect(detail.getByText("Mở lại 1 lần")).toBeVisible();
});

test("P5.1 visual screenshots for Alert Queue & Cases (Desktop 1440x900 & Mobile 390x844, Light & Dark) when SHOTS_DIR is set", async ({ page }) => {
  const dir = process.env.SHOTS_DIR;
  test.skip(!dir, "Set SHOTS_DIR to capture P5.1 visual review screenshots");
  mkdirSync(dir!, { recursive: true });
  await setupConsole(page);

  // Desktop 1440x900 — Alert Queue Split-View Light & Dark
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/crypto/detections");
  await expect(page.getByText(/Ack: Quá hạn/)).toBeVisible();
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
  await expect(page.getByText(/Ack: Quá hạn/)).toBeVisible();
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
