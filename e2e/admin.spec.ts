import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { kha, signIn } from "./signedIn";

const days = Array.from({ length: 14 }, (_, index) => ({ day: `2026-11-${String(17 + index).padStart(2, "0")}`, active: 10 + index }));

async function server(page: Page, admin: boolean) {
  const calls: { name: string; body: Record<string, unknown> }[] = [];
  await page.route("**/rest/v1/**", route => {
    const request = route.request();
    const name = new URL(request.url()).pathname.split("/rpc/")[1];
    if (name) calls.push({ name, body: request.postDataJSON() ?? {} });
    if (name === "my_features") return route.fulfill({ json: admin ? ["app_admin"] : [] });
    if (name === "admin_health") return route.fulfill({ json: {
      users: 61, new_7d: 14, dau: 17, wau: 33, mau: 43, daily: days, push_users: 13, push_services: { "Apple (iPhone, Mac)": 8, "Google (Chrome, Android)": 5 },
      with_username: 47, with_avatar: 33, with_name: 51, open_reports: 1, unread_feedback: 11, errors_24h: 4, error_kinds_24h: 2,
      database_bytes: 51_140_000, media_files: 1921, media_today: 40 } });
    if (name === "admin_list_reports") return route.fulfill({ json: [{ target_kind: "message", target_id: "m1", reports: 2, reasons: ["spam"], note: "Quảng cáo",
      excerpt: "Mua hàng giá rẻ", first_at: "2026-11-30T08:00:00Z", last_at: "2026-11-30T09:00:00Z", owner_id: kha, owner_name: "Kha", muted_until: null, status: "open" }] });
    if (name === "admin_list_client_errors") return route.fulfill({ json: [{ kind: "error", message: "TypeError: x is undefined", stack: "at a (/assets/index.js:1:2)", path: "/chat/1",
      release: "2026-11-30T10:00", agent: "Safari · iOS", count: 3, first_seen: "2026-11-30T08:00:00Z", last_seen: "2026-11-30T09:00:00Z" }] });
    return route.fulfill({ json: [] });
  });
  return calls;
}

test("the admin page: how the app is doing, a report removed with its writer muted, errors, and a challenge opened", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Quản trị", level: 1 })).toBeVisible();
  const health = page.locator("section").filter({ has: page.getByRole("heading", { name: "Sức khỏe" }) });
  await expect(health).toContainText("61");
  await expect(health).toContainText("40%"); // 17 of 43
  await expect(health).toContainText("21%"); // 13 of 61 with push
  await expect(health.getByRole("figure", { name: "Người mở ứng dụng mỗi ngày, 14 ngày qua" }).locator(".hours-bar")).toHaveCount(14);

  const report = page.getByRole("listitem").filter({ hasText: "Mua hàng giá rẻ" });
  await expect(report).toContainText("Người viết: Kha");
  await report.getByLabel("Tắt tiếng người viết ở Kênh chung 24 giờ").check();
  await report.getByRole("button", { name: "Gỡ nội dung" }).click();
  await expect.poll(() => calls.find(call => call.name === "admin_resolve_report")?.body).toEqual({ p_kind: "message", p_id: "m1", p_action: "remove", p_mute_minutes: 1440 });

  await expect(page.getByText("TypeError: x is undefined")).toBeVisible();
  await page.getByLabel("Ngày bắt đầu").fill("2026-12-07");
  await page.getByRole("button", { name: "Mở mùa thử thách" }).click();
  await expect.poll(() => calls.find(call => call.name === "admin_start_challenge")?.body).toEqual({ p_starts_on: "2026-12-07", p_title: "Thử thách 7 ngày" });
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const axe = await new AxeBuilder({ page }).include("main").analyze();
  expect(axe.violations.map(violation => violation.id)).toEqual([]);
});

test("someone who is not an admin is told the page is not for them, and nothing is asked of the server", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, false);
  await page.goto("/admin");
  await expect(page.getByText("Trang này chỉ dành cho quản trị viên.")).toBeVisible();
  expect(calls.filter(call => call.name.startsWith("admin_"))).toEqual([]);
});
