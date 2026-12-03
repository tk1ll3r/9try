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
  // The routing and console chrome are the subject of this test; gateway authorization has its own checks.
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
  await expect(page.getByRole("heading", { name: /CryptoTrust Gateway/, level: 1 })).toBeVisible();

  await page.getByRole("group", { name: "Chuyển vai trò" }).first().getByRole("button", { name: "User" }).click();
  await expect(page).toHaveURL(/\/calendar$/);

  await page.getByLabel("Tài khoản và cài đặt").click();
  const socLink = page.getByRole("link", { name: "Mở CryptoTrust SOC" });
  await expect(socLink).toBeVisible();
  await socLink.click();
  await expect(page).toHaveURL(/\/crypto$/);
  await expect(page.getByRole("heading", { name: /CryptoTrust Gateway/, level: 1 })).toBeVisible();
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
  await expect(page.getByRole("heading", { name: /CryptoTrust Gateway/ })).toHaveCount(0);
});

test("all legacy routes redirect into the 7 unified workspaces and sidebar exposes exactly 7 links", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockAccount(page, ["crypto_admin"]);

  await page.goto("/crypto/accounts");
  await expect(page).toHaveURL(/\/crypto$/);

  // Check sidebar exposes exactly 7 unified workspace links across 3 always-open groups
  await expect(page.getByRole("navigation", { name: "CryptoTrust sections" }).getByRole("link")).toHaveCount(7);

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

test("CryptoTrust SOC 7-workspace showcase: interactive PEP, 6-step bar, 10-layer blueprint, evidence logger, zero academic terms, Light & Dark WCAG AA", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockAccount(page, ["app_admin", "crypto_admin"]);
  await mockCryptoGateway(page);
  await page.goto("/crypto");

  // 1. Overview shows Threat Posture, Interactive 6-Stage PEP, 6-Step Guided Showcase, Hacker Radar, and Admin Trail
  await expect(page.getByRole("region", { name: "Trạng thái an ninh trực tiếp" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Đường ống kiểm soát 6 tầng PEP xếp theo chi phí mật mã" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Lộ trình Kiểm chứng Trực tiếp (6 bước)" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Radar Giám sát Hacker & Lạm quyền (H1–H13)" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Theo dõi Thao tác Đặc quyền (Admin Trail)" })).toBeVisible();

  // WCAG AA passes in Light mode AND after switching to Dark mode
  expect((await new AxeBuilder({ page }).withRules(axeRules).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Chuyển sang giao diện Tối" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.waitForTimeout(200);
  expect((await new AxeBuilder({ page }).withRules(axeRules).analyze()).violations).toEqual([]);

  // 2. Ctrl+K Command Palette navigates to Detections & Guard
  await page.keyboard.press("Control+k");
  const cmdk = page.getByRole("dialog", { name: "Tìm nhanh trong CryptoTrust SOC" });
  await expect(cmdk).toBeVisible();
  await cmdk.getByRole("searchbox").fill("Phát hiện");
  await cmdk.getByRole("option", { name: /Phát hiện & Chặn nguồn/ }).click();
  await expect(page).toHaveURL(/\/crypto\/detections/);
  await expect(page.getByRole("group", { name: "Nhóm hành vi tấn công" })).toBeVisible();
  await page.getByRole("button", { name: /Đánh cắp \/ Giả mạo Token/ }).click();
  await expect(page).toHaveURL(/lane=token/);

  // 3. Trust map expands on demand and passes WCAG AA
  await page.goto("/crypto");
  const mapToggle = page.getByRole("button", { name: "Bản đồ tin cậy" });
  await expect(mapToggle).toHaveAttribute("aria-expanded", "false");
  await mapToggle.click();
  await expect(page.getByRole("button", { name: "Ẩn bản đồ" })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("img", { name: "Cryptographic Trust Mesh" })).toBeVisible();
  expect((await new AxeBuilder({ page }).withRules(axeRules).analyze()).violations).toEqual([]);

  // 4. 10-Layer Zero-Trust Blueprint in /crypto/verify + clicking SR-04 filters the Control Matrix cleanly
  await page.goto("/crypto/verify");
  await expect(page.getByRole("heading", { name: /Kiến trúc Bảo mật Mật mã 10 Lớp/ })).toBeVisible();
  await page.getByRole("button", { name: "05" }).click();
  await expect(page.getByText(/LỚP 05\/10/)).toBeVisible();
  await page.getByRole("link", { name: "SR-04" }).first().click();
  await expect(page).toHaveURL(/\/crypto\/verify\?tab=matrix&requirement=SR-04$/);
  await expect(page.getByText(/Đang lọc tiêu chuẩn kiểm soát/)).toBeVisible();
  expect((await new AxeBuilder({ page }).withRules(axeRules).analyze()).violations).toEqual([]);

  // 5. Header quick action opens Evidence Logger & Verifier directly
  await page.locator("header").filter({ hasText: "CryptoTrust Gateway" }).getByRole("link", { name: "Ghi bằng chứng" }).click();
  await expect(page).toHaveURL(/\/crypto\/verify\?tab=record$/);
  await expect(page.getByRole("heading", { name: "Ghi nhận bằng chứng & Neo SHA-256" })).toBeVisible();
  expect((await new AxeBuilder({ page }).withRules(axeRules).analyze()).violations).toEqual([]);

  // Switch to Mode 2 (Field observation / test log), record in chain, and verify event #413.
  await page.getByRole("button", { name: "2 · Ghi chú kiểm thử thực địa" }).click();
  await page.getByLabel("Tiêu đề ghi nhận").fill("k6 DPoP replay check");
  await page.getByLabel("Tóm tắt kết quả quan sát").fill("Observed 401 dpop_replayed on second replay attempt.");
  await page.getByRole("button", { name: "Băm & Neo vào chuỗi Audit" }).click();
  await expect(page.getByText(/Đã neo vào chuỗi Audit băm liên kết · sự kiện #413/)).toBeVisible();

  // Instant file verifier matches an existing SHA-256 digest in the ledger.
  await page.getByLabel("Hoặc dán mã băm SHA-256 (64 ký tự)").fill("e".repeat(64));
  await expect(page.getByText("Đã xác minh khớp trong sổ cái bằng chứng")).toBeVisible();

  // 6. Zero academic/course branding anywhere across all 7 rendered workspaces!
  for (const route of [
    "/crypto",
    "/crypto/requests",
    "/crypto/requests?tab=ddos",
    "/crypto/detections",
    "/crypto/detections?tab=guard",
    "/crypto/telemetry",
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

test("visual screenshots for CryptoTrust SOC Showcase v2 when SHOTS_DIR is set", async ({ page }) => {
  test.setTimeout(90_000);
  const dir = process.env.SHOTS_DIR;
  test.skip(!dir, "set SHOTS_DIR to capture CryptoTrust SOC showcase screenshots");
  mkdirSync(dir!, { recursive: true });
  await mockAccount(page, ["app_admin", "crypto_admin"]);
  await mockCryptoGateway(page);

  await page.setViewportSize({ width: 1440, height: 900 });

  // Light mode captures
  await page.goto("/crypto");
  await expect(page.getByRole("heading", { name: "Lộ trình Kiểm chứng Trực tiếp (6 bước)" })).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(dir!, "01-overview-light.png"), fullPage: true });

  await page.goto("/crypto/verify");
  await expect(page.getByRole("heading", { name: /Kiến trúc Bảo mật Mật mã 10 Lớp/ })).toBeVisible();
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(dir!, "02-verify-architecture-light.png"), fullPage: true });

  await page.goto("/crypto/verify?tab=matrix");
  await expect(page.getByRole("heading", { name: /Ma trận Mối đe dọa/ })).toBeVisible();
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(dir!, "03-verify-matrix-light.png"), fullPage: true });

  // Switch to Dark mode
  await page.goto("/crypto");
  await page.getByRole("button", { name: "Chuyển sang giao diện Tối" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(dir!, "04-overview-dark.png"), fullPage: true });

  await page.goto("/crypto/requests");
  await expect(page.getByRole("heading", { name: /Bấm thử nhanh/ })).toBeVisible();
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(dir!, "05-requests-pep-dark.png"), fullPage: true });

  await page.goto("/crypto/requests?tab=ddos");
  await expect(page.getByRole("heading", { name: /Chọn kịch bản tràn lưu lượng/ })).toBeVisible();
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(dir!, "06-requests-ddos-dark.png"), fullPage: true });

  await page.goto("/crypto/keys");
  await expect(page.getByRole("heading", { name: /Danh mục khóa ký Token/ })).toBeVisible();
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(dir!, "07-keys-jwks-dark.png"), fullPage: true });

  await page.goto("/crypto/audit");
  await expect(page.getByRole("heading", { name: /Niêm phong lô Merkle/ }).first()).toBeVisible();
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(dir!, "08-audit-merkle-dark.png"), fullPage: true });

  await page.goto("/crypto/verify");
  await expect(page.getByRole("heading", { name: /Kiến trúc Bảo mật Mật mã 10 Lớp/ })).toBeVisible();
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(dir!, "09-verify-architecture-dark.png"), fullPage: true });

  await page.goto("/crypto/verify?tab=benchmarks");
  await expect(page.getByRole("heading", { name: /Chạy bộ đo & Xuất gói bằng chứng ZIP/ })).toBeVisible();
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(dir!, "10-verify-benchmarks-dark.png"), fullPage: true });

  // Mobile 390px Overview Dark
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/crypto");
  await expect(page.getByRole("heading", { name: "Lộ trình Kiểm chứng Trực tiếp (6 bước)" })).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(dir!, "11-overview-mobile-dark.png"), fullPage: true });
});
