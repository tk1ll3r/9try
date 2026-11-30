import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { kha, signIn } from "./signedIn";

const days = Array.from({ length: 14 }, (_, index) => `2026-11-${String(17 + index).padStart(2, "0")}`);
const lan = "33333333-2222-4222-8222-222222222222";

async function server(page: Page, admin: boolean) {
  const calls: { name: string; body: Record<string, unknown> }[] = [];
  await page.route("**/rest/v1/**", route => {
    const request = route.request();
    const name = new URL(request.url()).pathname.split("/rpc/")[1];
    if (name) calls.push({ name, body: request.postDataJSON() ?? {} });
    if (name === "my_features") return route.fulfill({ json: admin ? ["app_admin"] : [] });
    if (name === "admin_health") return route.fulfill({ json: {
      users: 61, new_7d: 14, dau: 17, wau: 33, mau: 43, daily: days.map((day, index) => ({ day, active: 10 + index })), push_users: 13,
      push_services: { apple: 8, google: 5 }, with_username: 47, with_avatar: 33, with_name: 51, open_reports: 1, unread_feedback: 11, errors_24h: 4,
      error_kinds_24h: 2, database_bytes: 51_140_000, media_files: 1921, media_today: 40 } });
    if (name === "admin_trends") return route.fulfill({ json: {
      daily: days.map((day, index) => ({ day, signups: index % 3, moments: 20 + index, messages: 300 + index * 10, posts: 4, practice_minutes: 120, wishes: 2 })),
      retention: { cohort: 20, d1: 9, d7: 13 } } });
    if (name === "admin_list_reports") return route.fulfill({ json: [{ target_kind: "message", target_id: "m1", reports: 2, reasons: ["spam"], note: "Quảng cáo",
      excerpt: "Mua hàng giá rẻ", first_at: "2026-11-30T08:00:00Z", last_at: "2026-11-30T09:00:00Z", owner_id: kha, owner_name: "Kha", muted_until: null, status: "open" }] });
    if (name === "admin_list_members") return route.fulfill({ json: [
      { user_id: kha, name: "Kha", username: "kha", avatar_url: null, joined_at: "2026-11-01T08:00:00Z", last_active: "2026-11-30", friends: 9, push_devices: 1,
        reports: 2, muted_until: null, suspended_until: null, bot: false, test: false, total: 2 },
      { user_id: lan, name: "Lan", username: "crowd_lan", avatar_url: null, joined_at: "2026-11-20T08:00:00Z", last_active: null, friends: 0, push_devices: 0,
        reports: 0, muted_until: null, suspended_until: null, bot: true, test: false, total: 2 }] });
    if (name === "admin_member") return route.fulfill({ json: {
      id: kha, name: "Kha", username: "kha", avatar_url: null, joined_at: "2026-11-01T08:00:00Z", time_zone: "Asia/Ho_Chi_Minh", bot: false, test: false,
      suspended_until: null, muted_until: null, mute_reason: null, last_active: "2026-11-30", active_days: ["2026-11-29", "2026-11-30"], friends: 9, groups: 2,
      last30: { moments: 12, messages: 340, posts: 3, practice_minutes: 95, wishes: 1 }, devices: [{ service: "apple", since: "2026-11-02T08:00:00Z" }],
      reports: [{ kind: "message", reason: "spam", status: "open", created_at: "2026-11-30T09:00:00Z", excerpt: "Mua hàng giá rẻ" }], features: [] } });
    if (name === "admin_recent_public") return route.fulfill({ json: request.postDataJSON()?.p_kind === "message"
      ? [{ id: "m2", author_id: kha, author_name: "Kha", author_avatar: null, body: "Ai bán sách cũ không?", detail: "text", anonymous: false, reports: 0, created_at: "2026-11-30T10:00:00Z" }]
      : [{ id: "w1", author_id: lan, author_name: "Lan", author_avatar: null, body: "Mong cả lớp đỗ", detail: "red", anonymous: true, reports: 1, created_at: "2026-11-30T10:00:00Z" }] });
    if (name === "admin_push_stats") return route.fulfill({ json: {
      day: { delivered: 120, failed: 2, canceled: 30, waiting: 1 }, week: { delivered: 800, failed: 9, canceled: 200, waiting: 1 }, late: 0,
      delay: { p50: 1.4, p90: 3.2 }, errors: [{ error: "410 Gone", count: 4 }], devices: 15, people: 13, members: 61, new_devices_7d: 3, services: { apple: 8, google: 7 } } });
    if (name === "admin_broadcast") return route.fulfill({ json: 12 });
    if (name === "admin_system") return route.fulfill({ json: {
      jobs: [{ name: "push-due", schedule: "5 seconds", runs: 17000, failed: 0, last_run: "2026-11-30T10:00:00Z", last_status: "succeeded", avg_ms: 4, last_error: null }],
      tables: [{ name: "public.messages", bytes: 9_000_000, rows: 50_000 }], database_bytes: 51_140_000,
      media_daily: days.map(day => ({ day, moments: 20, chat: 5, feed: 2, avatars: 1 })) } });
    if (name === "admin_list_client_errors") return route.fulfill({ json: [{ fingerprint: "f1", kind: "error", message: "TypeError: x is undefined", stack: "at a (/assets/index.js:1:2)",
      path: "/chat/1", release: "2026-11-30T10:00", agent: "Safari · iOS", count: 3, first_seen: "2026-11-30T08:00:00Z", last_seen: "2026-11-30T09:00:00Z", resolved_at: null }] });
    if (name === "admin_list_challenges") return route.fulfill({ json: [
      { id: "s2", title: "Thử thách tháng 12", starts_on: "2026-12-07", days: 7, state: "upcoming", participants: 0, finished: 0, badges: 0, created_at: "2026-11-30T08:00:00Z" }] });
    if (name === "admin_list_actions") return route.fulfill({ json: [
      { id: 2, admin_id: kha, admin_name: "Vy", action: "mute.set", target_kind: "user", target_id: kha, target_name: "Kha", detail: { minutes: 1440, reason: "spam" }, created_at: "2026-11-30T09:00:00Z" },
      { id: 1, admin_id: kha, admin_name: "Vy", action: "broadcast.send", target_kind: "broadcast", target_id: "b1", target_name: null, detail: { title: "Chào cả nhà", recipients: 40 }, created_at: "2026-11-30T08:00:00Z" }] });
    return route.fulfill({ json: [] });
  });
  return calls;
}

const noSideScroll = (page: Page) => expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
async function axe(page: Page) {
  const result = await new AxeBuilder({ page }).include("main").analyze();
  expect(result.violations.map(violation => violation.id)).toEqual([]);
}

test("the overview: members, who came back, two weeks of activity, and what waits", async ({ page }) => {
  await signIn(page);
  await server(page, true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Quản trị", level: 1 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Các mục quản trị" }).getByRole("link")).toHaveCount(7);
  const people = page.locator("section").filter({ has: page.getByRole("heading", { name: "Người dùng" }) });
  await expect(people).toContainText("61");
  await expect(people).toContainText("40%"); // 17 of 43
  await expect(people).toContainText("45%"); // 9 of 20 came back the next day
  await expect(people.getByRole("figure", { name: "Người mở ứng dụng mỗi ngày, 14 ngày qua" }).locator(".hours-bar")).toHaveCount(14);
  await expect(page.getByRole("figure")).toHaveCount(7);
  await expect(page.getByRole("link", { name: /Báo cáo đang chờ/ })).toHaveAttribute("href", "/admin/content");
  await noSideScroll(page);
  await axe(page);
});

test("members: found, opened in counts, and muted in Kênh chung with a reason", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, true);
  await page.goto("/admin/members");
  await page.getByLabel("Tìm theo tên hoặc @username").fill("kha");
  await expect.poll(() => calls.findLast(call => call.name === "admin_list_members")?.body).toMatchObject({ p_query: "kha", p_filter: "all" });
  await page.getByRole("button", { name: "Bot và thử" }).click();
  await expect.poll(() => calls.findLast(call => call.name === "admin_list_members")?.body).toMatchObject({ p_filter: "bots" });
  await page.getByRole("button", { name: /^Kha/ }).click();
  const dialog = page.getByRole("dialog", { name: "Kha" });
  await expect(dialog).toContainText("340"); // messages in 30 days, a count only
  await expect(dialog).toContainText("Apple (iPhone, Mac)");
  await expect(dialog.getByRole("link", { name: "Quản lý trong console" })).toHaveCount(0); // not a crypto admin
  await dialog.getByRole("button", { name: "Tắt tiếng 24 giờ" }).click();
  const confirm = page.getByRole("dialog", { name: "Tắt tiếng Kha?" });
  await confirm.getByLabel("Lý do (ghi vào nhật ký)").fill("spam ở Kênh chung");
  await confirm.getByRole("button", { name: "Tắt tiếng 24 giờ" }).click();
  await expect.poll(() => calls.find(call => call.name === "mute_public_chat_user")?.body).toEqual({ p_user_id: kha, p_minutes: 1440, p_reason: "spam ở Kênh chung" });
  await expect(page).toHaveURL(/\/admin\/members\?user=/);
});

test("content: a report taken down with its writer muted, and a message of Kênh chung taken down from the list", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, true);
  await page.goto("/admin/content");
  const report = page.getByRole("listitem").filter({ hasText: "Mua hàng giá rẻ" });
  await expect(report).toContainText("Người viết: Kha");
  await report.getByLabel("Tắt tiếng người viết ở Kênh chung 24 giờ").check();
  await report.getByRole("button", { name: "Gỡ nội dung" }).click();
  await expect.poll(() => calls.find(call => call.name === "admin_resolve_report")?.body).toEqual({ p_kind: "message", p_id: "m1", p_action: "remove", p_mute_minutes: 1440 });

  await page.getByRole("button", { name: "Kênh chung", exact: true }).click();
  const line = page.getByRole("listitem").filter({ hasText: "Ai bán sách cũ không?" });
  await line.getByRole("button", { name: "Gỡ" }).click();
  await page.getByRole("dialog", { name: "Gỡ tin nhắn này?" }).getByRole("button", { name: "Gỡ" }).click();
  await expect.poll(() => calls.find(call => call.name === "admin_remove_content")?.body).toEqual({ p_kind: "message", p_id: "m2", p_reason: "" });
  await expect(page.getByRole("status").filter({ hasText: "Đã gỡ tin nhắn." })).toBeVisible();

  await page.getByRole("button", { name: "Cây Điều Ước" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Mong cả lớp đỗ" })).toContainText("Ẩn danh với mọi người");
  await axe(page);
});

test("push: the numbers, and a notice to everyone asked once more before it goes", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, true);
  await page.goto("/admin/push");
  await expect(page.getByText("120", { exact: true })).toBeVisible();
  await page.getByLabel("Tiêu đề").fill("Thử thách bắt đầu thứ Hai");
  await page.getByLabel("Nội dung").fill("Mỗi ngày một khoảnh khắc và 10 phút thiền.");
  await page.getByLabel("Chạm vào thì mở").fill("https://example.com");
  await expect(page.getByRole("button", { name: "Gửi" })).toBeDisabled();
  await page.getByLabel("Chạm vào thì mở").fill("/meditate");
  await page.getByLabel("Ai mở app trong 14 ngày").check();
  await expect(page.getByRole("group", { name: "Xem trước thông báo" })).toContainText("Thử thách bắt đầu thứ Hai");
  await page.getByRole("button", { name: "Gửi" }).click();
  await page.getByRole("dialog", { name: "Gửi thông báo này?" }).getByRole("button", { name: "Gửi" }).click();
  await expect.poll(() => calls.find(call => call.name === "admin_broadcast")?.body).toEqual({
    p_title: "Thử thách bắt đầu thứ Hai", p_body: "Mỗi ngày một khoảnh khắc và 10 phút thiền.", p_path: "/meditate", p_audience: "active14" });
  await expect(page.getByRole("status").filter({ hasText: "Đã gửi tới 12 người." })).toBeVisible();
  await axe(page);
});

test("the system, the challenge and the log", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, true);
  await page.goto("/admin/system");
  await expect(page.getByRole("row", { name: /push-due/ })).toBeVisible();
  await page.getByText("TypeError: x is undefined").click();
  await page.getByRole("button", { name: "Đã xử lý" }).last().click();
  await expect.poll(() => calls.find(call => call.name === "admin_resolve_error")?.body).toEqual({ p_fingerprint: "f1", p_resolved: true });
  await axe(page);

  await page.getByRole("link", { name: "Thử thách" }).click();
  await page.getByLabel("Ngày bắt đầu").fill("2026-12-14");
  await page.getByRole("button", { name: "Mở mùa thử thách" }).click();
  await expect.poll(() => calls.find(call => call.name === "admin_start_challenge")?.body).toEqual({ p_starts_on: "2026-12-14", p_title: "Thử thách 7 ngày" });
  await page.getByRole("listitem").filter({ hasText: "Thử thách tháng 12" }).getByRole("button", { name: "Hủy mùa" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Hủy mùa" }).click();
  await expect.poll(() => calls.find(call => call.name === "admin_cancel_challenge")?.body).toEqual({ p_id: "s2" });

  await page.getByRole("link", { name: "Nhật ký" }).click();
  await expect(page.getByText("Vy tắt tiếng Kha ở Kênh chung trong 1 ngày")).toBeVisible();
  await expect(page.getByText("Vy gửi “Chào cả nhà” tới 40 người")).toBeVisible();
});

test("someone who is not an admin is told the page is not for them, and nothing is asked of the server", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, false);
  await page.goto("/admin/members");
  await expect(page.getByText("Trang này chỉ dành cho quản trị viên.")).toBeVisible();
  expect(calls.filter(call => call.name.startsWith("admin_"))).toEqual([]);
});
