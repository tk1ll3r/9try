import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { mockCryptoGateway } from "./cryptoFixtures";
import { signIn, user } from "./signedIn";

const axeRules = ["color-contrast", "button-name", "link-name", "label", "aria-allowed-attr", "aria-required-attr", "aria-valid-attr", "aria-valid-attr-value", "aria-roles", "heading-order", "image-alt", "duplicate-id-aria"];

const profile = { id: user.id, display_name: "Vy Trần", username: "tk1ll3r", bio: "", timezone: "Asia/Ho_Chi_Minh", birthday: null };

const FORBIDDEN_ACADEMIC = /topic\s*0?9|nt219|t9-sr/i;

async function mockAccount(page: Parameters<typeof signIn>[0], features: string[]) {
  await signIn(page);
  await page.route("**/rest/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/rpc/my_features")) return route.fulfill({ json: features });
    if (path.endsWith("/profiles")) return route.fulfill({ json: profile });
    return route.fulfill({ json: [] });
  });
  await page.route("**/crypto/api/**", route => route.fulfill({ status: 503, json: { error: "test_gateway_unavailable" } }));
}

test("an admin switches between User and Admin roles via RoleSwitch and opens CryptoTrust SOC from the account menu", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockAccount(page, ["crypto_admin"]);
  await page.goto("/calendar");

  const roleSwitch = page.getByRole("group", { name: "Chuyển vai trò" }).first();
  await expect(roleSwitch).toBeVisible();
  await roleSwitch.getByRole("button", { name: "Admin" }).click();
  await expect(page).toHaveURL(/\/crypto$/);
  await expect(page.getByRole("heading", { name: /CryptoTrust SOC/, level: 1 })).toBeVisible();

  await page.getByRole("group", { name: "Chuyển vai trò" }).first().getByRole("button", { name: "User" }).click();
  await expect(page).toHaveURL(/\/calendar$/);

  await page.getByLabel("Tài khoản và cài đặt").click();
  const socLink = page.getByRole("link", { name: "Mở CryptoTrust SOC" });
  await expect(socLink).toBeVisible();
  await socLink.click();
  await expect(page).toHaveURL(/\/crypto$/);
  await expect(page.getByRole("heading", { name: /CryptoTrust SOC/, level: 1 })).toBeVisible();
});

test("an account without server-granted admin features does not see RoleSwitch or /crypto", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockAccount(page, []);
  await page.goto("/calendar");

  await expect(page.getByRole("group", { name: "Chuyển vai trò" })).toHaveCount(0);
  await page.getByLabel("Tài khoản và cài đặt").click();
  await expect(page.getByRole("group", { name: "Chuyển vai trò" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Mở CryptoTrust SOC" })).toHaveCount(0);

  await page.goto("/crypto/accounts");
  await expect(page).not.toHaveURL(/\/crypto/);
  await expect(page.getByRole("heading", { name: /CryptoTrust SOC/ })).toHaveCount(0);
});

test("all legacy routes redirect into the 8 unified workspaces and sidebar exposes exactly 8 links", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockAccount(page, ["crypto_admin"]);

  await page.goto("/crypto/accounts");
  await expect(page).toHaveURL(/\/crypto$/);

  // Sidebar exposes exactly 8 workspace links across 3 groups
  await expect(page.getByRole("navigation", { name: /Các mục CryptoTrust|CryptoTrust sections/ }).getByRole("link")).toHaveCount(8);

  // Gateway offline tile reflects 503 cleanly
  const status = page.getByRole("region", { name: "Trạng thái Gateway" });
  await expect(status.getByRole("link", { name: /^Gateway: mất kết nối/ })).toBeVisible();

  // Verify legacy redirects preserve target tabs and query params
  const redirects: [string, RegExp][] = [
    ["/crypto/guard", /\/crypto\/detections\?tab=guard$/],
    ["/crypto/shield", /\/crypto\/requests\?tab=ddos$/],
    ["/crypto/access", /\/crypto\/keys\?tab=sessions$/],
    ["/crypto/workflow", /\/crypto\/verify\?tab=architecture$/],
    ["/crypto/traceability", /\/crypto\/verify\?tab=matrix$/],
    ["/crypto/lab", /\/crypto\/verify\?tab=benchmarks$/],
    ["/crypto/datasets", /\/crypto\/verify\?tab=datasets$/],
    ["/crypto/evidence?tab=record", /\/crypto\/verify\?tab=record$/],
  ];
  for (const [legacy, expected] of redirects) {
    await page.goto(legacy);
    await expect(page).toHaveURL(expected);
  }
});

test("dual admin (/crypto/accounts) is redirected straight to unified /admin/members", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockAccount(page, ["app_admin", "crypto_admin"]);
  await page.goto("/crypto/accounts");
  await expect(page).toHaveURL(/\/admin\/members$/);
});

test("CryptoTrust SOC Quiet Signal: 1-screen Command Center (no scroll 1440x900 & 1280x800), 8 modules, 7-step demo drawer, WCAG AA Light & Dark, zero academic terms", async ({ page }) => {
  test.setTimeout(120_000);
  await mockAccount(page, ["app_admin", "crypto_admin"]);
  await mockCryptoGateway(page);

  // 1. 1-screen Command Center fits 1440x900 and 1280x800 without outer page scroll
  for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(size);
    await page.goto("/crypto");
    await expect(page.getByRole("region", { name: "Tóm tắt tình hình SOC" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Trạng thái Gateway" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Biến động 24 giờ so với nền 7 ngày" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Quyết định mới nhất" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Cần xử lý" })).toBeVisible();
    await page.waitForTimeout(150);
    const scrollCheck = await page.evaluate(() => ({
      scrollH: document.scrollingElement?.scrollHeight ?? 0,
      innerH: window.innerHeight,
    }));
    expect(scrollCheck.scrollH, `Command Center scrolled at ${size.width}x${size.height}`).toBeLessThanOrEqual(scrollCheck.innerH);
  }

  await page.setViewportSize({ width: 1280, height: 900 });

  // WCAG AA passes in Light mode AND Dark mode
  expect((await new AxeBuilder({ page }).withRules(axeRules).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Chuyển sang giao diện Tối" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.waitForTimeout(200);
  expect((await new AxeBuilder({ page }).withRules(axeRules).analyze()).violations).toEqual([]);

  // 2. Demo Drawer opens from topbar and displays all 7 steps
  await page.getByRole("button", { name: "Trình diễn" }).click();
  const demoDialog = page.getByRole("dialog", { name: "Trình diễn kiểm chứng (7 bước)" });
  await expect(demoDialog).toBeVisible();
  await expect(demoDialog.getByRole("link")).toHaveCount(7);
  await expect(demoDialog.getByText("7. Duyệt hai người")).toBeVisible();
  await demoDialog.getByRole("button", { name: "Đóng" }).click();

  // 3. Ctrl+K Command Palette navigates to Cảnh báo
  await page.keyboard.press("Control+k");
  const cmdk = page.getByRole("dialog", { name: "Tìm nhanh trong CryptoTrust SOC" });
  await expect(cmdk).toBeVisible();
  await cmdk.getByRole("combobox").fill("Cảnh báo");
  await cmdk.getByRole("option", { name: /Cảnh báo/ }).first().click();
  await expect(page).toHaveURL(/\/crypto\/detections/);
  await expect(page.getByRole("group", { name: "Nhóm hành vi tấn công" })).toBeVisible();
  await page.getByRole("button", { name: /Đánh cắp \/ Giả mạo Token/ }).click();
  await expect(page).toHaveURL(/lane=token/);

  // 4. 10-Layer Zero-Trust Blueprint & on-demand Trust Mesh in /crypto/verify
  await page.goto("/crypto/verify");
  await expect(page.getByRole("heading", { name: /Kiến trúc Bảo mật Mật mã 10 Lớp/ })).toBeVisible();
  const mapToggle = page.getByRole("button", { name: "Bản đồ tin cậy" });
  await expect(mapToggle).toHaveAttribute("aria-expanded", "false");
  await mapToggle.click();
  await expect(page.getByRole("button", { name: "Ẩn bản đồ tin cậy" })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("img", { name: "Cryptographic Trust Mesh" })).toBeVisible();
  expect((await new AxeBuilder({ page }).withRules(axeRules).analyze()).violations).toEqual([]);

  await page.getByRole("button", { name: "05" }).click();
  await expect(page.getByText(/LỚP 05\/10/)).toBeVisible();
  await page.getByRole("link", { name: "SR-04" }).first().click();
  await expect(page).toHaveURL(/\/crypto\/verify\?tab=matrix&requirement=SR-04$/);
  await expect(page.getByText(/Đang lọc tiêu chuẩn kiểm soát/)).toBeVisible();
  expect((await new AxeBuilder({ page }).withRules(axeRules).analyze()).violations).toEqual([]);

  // 5. Evidence Logger & Instant File Verifier
  await page.goto("/crypto/verify?tab=record");
  await expect(page.getByRole("heading", { name: "Ghi nhận bằng chứng & Neo SHA-256" })).toBeVisible();
  expect((await new AxeBuilder({ page }).withRules(axeRules).analyze()).violations).toEqual([]);

  await page.getByRole("button", { name: "2 · Ghi chú kiểm thử thực địa" }).click();
  await page.getByLabel("Tiêu đề ghi nhận").fill("k6 DPoP replay check");
  await page.getByLabel("Tóm tắt kết quả quan sát").fill("Observed 401 dpop_replayed on second replay attempt.");
  await page.getByRole("button", { name: "Băm & Neo vào chuỗi Audit" }).click();
  await expect(page.getByText(/Đã neo vào chuỗi Audit băm liên kết · sự kiện #413/)).toBeVisible();

  await page.getByLabel("Hoặc dán mã băm SHA-256 (64 ký tự)").fill("e".repeat(64));
  await expect(page.getByText("Đã xác minh khớp trong sổ cái bằng chứng")).toBeVisible();

  // 5b. Review module (/crypto/review): two-person approval, admin trail review, and content health
  await page.goto("/crypto/review");
  await expect(page.getByText("Bổ sung quản trị trực cuối tuần")).toBeVisible();
  await page.getByLabel(/Ghi chú quyết định cho/).fill("Đã xác nhận lịch trực cuối tuần");
  await page.getByRole("button", { name: "Duyệt", exact: true }).click();
  await expect(page.getByText(/Đã phê duyệt yêu cầu/)).toBeVisible();
  expect((await new AxeBuilder({ page }).withRules(axeRules).analyze()).violations).toEqual([]);

  await page.getByRole("tab", { name: /Thao tác quản trị/ }).click();
  await expect(page).toHaveURL(/\/crypto\/review\?tab=trail$/);
  await expect(page.getByText("spam liên tiếp ở Kênh chung")).toBeVisible();
  await page.getByRole("button", { name: "Đã soát", exact: true }).click();
  await expect(page.getByText(/Đã đánh dấu 1 thao tác là hợp lệ/)).toBeVisible();

  await page.getByRole("tab", { name: /Tài khoản & nội dung/ }).click();
  await expect(page).toHaveURL(/\/crypto\/review\?tab=content$/);
  await expect(page.getByText("Báo cáo nội dung mở")).toBeVisible();
  await expect(page.getByText("Tài khoản tạm khóa")).toBeVisible();

  // 6. Zero academic/course branding anywhere across all 8 rendered workspaces!
  for (const route of [
    "/crypto",
    "/crypto/detections",
    "/crypto/detections?tab=guard",
    "/crypto/review",
    "/crypto/review?tab=trail",
    "/crypto/review?tab=content",
    "/crypto/telemetry",
    "/crypto/requests",
    "/crypto/requests?tab=ddos",
    "/crypto/keys",
    "/crypto/keys?tab=sessions",
    "/crypto/audit",
    "/crypto/verify",
    "/crypto/verify?tab=matrix",
    "/crypto/verify?tab=benchmarks",
    "/crypto/verify?tab=files",
    "/crypto/verify?tab=datasets",
  ]) {
    await page.goto(route);
    await expect(page.getByRole("heading", { level: 2 }).first()).toBeVisible({ timeout: 10_000 });
    const bodyText = await page.evaluate(() => document.body.innerText);
    expect(bodyText, `Unexpected academic/course term found on ${route}`).not.toMatch(FORBIDDEN_ACADEMIC);
  }
});

test("visual screenshots for CryptoTrust SOC Quiet Signal when SHOTS_DIR is set", async ({ page }) => {
  test.setTimeout(90_000);
  const dir = process.env.SHOTS_DIR;
  test.skip(!dir, "set SHOTS_DIR to capture CryptoTrust SOC screenshots");
  mkdirSync(dir!, { recursive: true });
  await mockAccount(page, ["app_admin", "crypto_admin"]);
  await mockCryptoGateway(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/crypto");
  await expect(page.getByRole("region", { name: "Cần xử lý" })).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(dir!, "01-overview-1440-light.png") });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(dir!, "02-overview-1280-light.png") });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Chuyển sang giao diện Tối" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(dir!, "03-overview-1440-dark.png") });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/crypto");
  await expect(page.getByRole("region", { name: "Cần xử lý" })).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(dir!, "04-overview-mobile-dark.png"), fullPage: true });
});
