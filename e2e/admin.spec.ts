import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { kha, signIn } from "./signedIn";

const lan = "33333333-2222-4222-8222-222222222222";
const dayOf = (offset: number) => { const day = new Date(2026, 10, 2 + offset); return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`; };
const figures = (scale: number) => ({ dau: 17 * scale, wau: 33 * scale, mau: 43 * scale, active: 40 * scale, new_members: 14 * scale, activated: 9 * scale, d1: 8 * scale,
  d1_base: 13 * scale, d7: 7 * scale, d7_base: 10 * scale, actions: 900 * scale, minutes: 400 * scale, views: 300 * scale, reports: 2 });
const dashboard = (days: number) => ({
  days, from: dayOf(0), to: dayOf(days - 1), known: dayOf(0), views_from: dayOf(days - 1), current: figures(1), previous: figures(0.8), push_reach: 13, errors: 4,
  open_reports: 1, unread_feedback: 11,
  series: Array.from({ length: days }, (_, index) => ({ day: dayOf(index), dau: 10 + (index % 9), wau: 30, mau: 43, signups: index % 3, members: 50 + index, views: index === days - 1 ? 12 : null,
    moments: 20 + index % 5, chat: 300, channel: 40, posts: 4, comments: 6, reactions: 50, wishes: 2, events: 1, games: 0, minutes: 120, reports: 0 })),
});

async function server(page: Page, admin: boolean) {
  const calls: { name: string; body: Record<string, unknown> }[] = [];
  await page.route("**/functions/v1/admin-delete-account", route => {
    calls.push({ name: "admin-delete-account", body: route.request().postDataJSON() ?? {} });
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("**/rest/v1/**", route => {
    const request = route.request();
    const name = new URL(request.url()).pathname.split("/rpc/")[1];
    const body = request.postDataJSON() ?? {};
    if (name) calls.push({ name, body });
    if (name === "my_features") return route.fulfill({ json: admin ? ["app_admin"] : [] });
    if (name === "admin_health") return route.fulfill({ json: { users: 61, open_reports: 1, error_kinds_24h: 2, daily: [], push_services: {} } });
    if (name === "admin_dashboard") return route.fulfill({ json: dashboard(Number(body.p_days) || 30) });
    if (name === "admin_analytics") return route.fulfill({ json: {
      days: body.p_days, active: 40, funnel: { joined: 14, username: 11, avatar: 8, friend: 9, made: 7, push: 5, returned: 8, active7: 6 },
      reach: { mode: 30, moments: 25, chat: 33, channel: 12, feed: 9, reactions: 20, meditation: 15, wishes: 6, calendar: 4, groups: 3, games: 1 },
      hours: [{ dow: 1, hour: 20, n: 45 }, { dow: 6, hour: 9, n: 12 }],
      friends: { none: 4, few: 10, some: 12, many: 9, lots: 5, average: 5.2, groups: 7, group_median: 4 },
      notifications: [{ category: "chat_message", inbox: 120, read: 30, pushed: 300, failed: 2, turned_off: 1 }, { category: "public_chat", inbox: 80, read: 50, pushed: 40, failed: 0, turned_off: 6 }],
      top: [{ id: kha, name: "Kha", username: "kha", avatar_url: null, actions: 140, moments: 12, messages: 110, posts: 3, minutes: 95, last_active: dayOf(29) }],
      invites: { since: dayOf(29), friend: 3, group: 1, newcomers: 2, inviters: [{ id: kha, name: "Kha", n: 3 }] } } });
    if (name === "admin_cohorts") return route.fulfill({ json: { known: dayOf(0), weeks: 4, cohorts: [
      { start: dayOf(0), size: 10, weeks: [10, 6, 5, 4] }, { start: dayOf(7), size: 8, weeks: [8, 5, 4, null] }] } });
    if (name === "admin_list_members") return route.fulfill({ json: [
      { user_id: kha, name: "Kha", username: "kha", email: "kha@example.test", avatar_url: null, joined_at: "2026-11-01T08:00:00Z", last_active: dayOf(28), friends: 9, push_devices: 1,
        reports: 2, actions_30d: 140, muted_until: null, suspended_until: null, admin: false, bot: false, test: false, total: 2 },
      { user_id: lan, name: "Lan", username: "crowd_lan", email: null, avatar_url: null, joined_at: "2026-11-20T08:00:00Z", last_active: null, friends: 0, push_devices: 0,
        reports: 0, actions_30d: 0, muted_until: null, suspended_until: null, admin: false, bot: true, test: false, total: 2 }] });
    if (name === "admin_member") return route.fulfill({ json: {
      id: kha, name: "Kha", display_name: "Kha", username: "kha", bio: "", email: "kha@example.test", last_sign_in_at: "2026-11-30T08:00:00Z", avatar_url: null,
      joined_at: "2026-11-01T08:00:00Z", time_zone: "Asia/Ho_Chi_Minh", admin: false, crypto_admin: false, bot: false, test: false, suspended_until: null, muted_until: null,
      mute_reason: null, last_active: dayOf(28), active_days: [dayOf(27), dayOf(28)], friends: 9, groups: 2, actions_30d: 140,
      last30: { moments: 12, messages: 340, posts: 3, practice_minutes: 95, wishes: 1 }, devices: [{ service: "apple", since: "2026-11-02T08:00:00Z" }],
      reports: [{ kind: "message", reason: "spam", status: "open", created_at: "2026-11-30T09:00:00Z", excerpt: "Mua hàng giá rẻ" }], features: [],
      history: [{ action: "mute.set", detail: { reason: "spam" }, created_at: "2026-11-29T09:00:00Z", admin_name: "Vy" }] } });
    if (name === "admin_account_action") return route.fulfill({ json: { ok: true, action: body.p_action, before: {}, after: { sessions_ended: 2, messages: 3, wishes: 1 } } });
    if (name === "admin_list_reports") return route.fulfill({ json: [{ target_kind: "message", target_id: "m1", reports: 2, reasons: ["spam"], note: "Quảng cáo",
      excerpt: "Mua hàng giá rẻ", first_at: "2026-11-30T08:00:00Z", last_at: "2026-11-30T09:00:00Z", owner_id: kha, owner_name: "Kha", muted_until: null, status: "open" }] });
    if (name === "admin_recent_public") return route.fulfill({ json: body.p_kind === "message"
      ? [{ id: "m2", author_id: kha, author_name: "Kha", author_avatar: null, body: "Ai bán sách cũ không?", detail: "text", anonymous: false, reports: 0, created_at: "2026-11-30T10:00:00Z" }]
      : [{ id: "w1", author_id: lan, author_name: "Lan", author_avatar: null, body: "Mong cả lớp đỗ", detail: "red", anonymous: true, reports: 1, created_at: "2026-11-30T10:00:00Z" }] });
    if (name === "admin_push_stats") return route.fulfill({ json: {
      day: { delivered: 120, failed: 2, canceled: 30, waiting: 1 }, week: { delivered: 800, failed: 9, canceled: 200, waiting: 1 }, late: 0,
      delay: { p50: 1.4, p90: 3.2 }, errors: [{ error: "410 Gone", count: 4 }], devices: 15, people: 13, members: 61, new_devices_7d: 3, services: { apple: 8, google: 7 } } });
    if (name === "admin_broadcast") return route.fulfill({ json: 12 });
    if (name === "admin_system") return route.fulfill({ json: {
      jobs: [{ name: "push-due", schedule: "5 seconds", runs: 17000, failed: 0, last_run: "2026-11-30T10:00:00Z", last_status: "succeeded", avg_ms: 4, last_error: null }],
      tables: [{ name: "public.messages", bytes: 9_000_000, rows: 50_000 }], database_bytes: 51_140_000,
      media_daily: Array.from({ length: 14 }, (_, index) => ({ day: dayOf(16 + index), moments: 20, chat: 5, feed: 2, avatars: 1 })) } });
    if (name === "admin_list_client_errors") return route.fulfill({ json: [{ fingerprint: "f1", kind: "error", message: "TypeError: x is undefined", stack: "at a (/assets/index.js:1:2)",
      path: "/chat/1", release: "2026-11-30T10:00", agent: "Safari · iOS", count: 3, first_seen: "2026-11-30T08:00:00Z", last_seen: "2026-11-30T09:00:00Z", resolved_at: null }] });
    if (name === "admin_list_challenges") return route.fulfill({ json: [
      { id: "s2", title: "Thử thách tháng 12", starts_on: "2026-12-07", days: 7, state: "upcoming", participants: 0, finished: 0, badges: 0, created_at: "2026-11-30T08:00:00Z" }] });
    if (name === "admin_list_actions") return route.fulfill({ json: [
      { id: 3, admin_id: kha, admin_name: "Vy", action: "account.suspend", target_kind: "user", target_id: kha, target_name: "Kha", detail: { reason: "spam" }, created_at: "2026-11-30T10:00:00Z" },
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
const last = (calls: { name: string; body: Record<string, unknown> }[], name: string) => calls.findLast(call => call.name === name)?.body;

test("the overview: key figures against the period before, active users over time, and a period of 7 days", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Quản trị", level: 1 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Các mục quản trị" }).getByRole("link")).toHaveCount(8);
  const figuresRow = page.getByRole("region", { name: "Chỉ số chính" });
  await expect(figuresRow.getByText("Người dùng mỗi ngày")).toBeVisible();
  await expect(figuresRow).toContainText("+25% so với kỳ trước"); // 17 against 13.6
  await expect(page.getByRole("figure", { name: "Người mở app mỗi ngày và trung bình 7 ngày" })).toBeVisible();
  await expect.poll(() => last(calls, "admin_dashboard")).toEqual({ p_days: 30 });
  await page.getByRole("radio", { name: "7 ngày" }).click();
  await expect.poll(() => last(calls, "admin_dashboard")).toEqual({ p_days: 7 });
  await expect(page).toHaveURL(/days=7/);
  await noSideScroll(page);
  await axe(page);
});

test("analytics: the funnel, weekly cohorts, features, hours, the most active (opened in a drawer) and a CSV", async ({ page }) => {
  await signIn(page);
  await server(page, true);
  await page.goto("/admin/analytics?days=30");
  await expect(page.getByRole("list", { name: "Phễu kích hoạt" })).toContainText("Có ít nhất một bạn");
  await expect(page.getByRole("table", { name: "Giữ chân theo tuần tham gia" })).toContainText("60%");
  await expect(page.getByRole("list", { name: "Tính năng được dùng" })).toContainText("Nhắn riêng và nhóm");
  await expect(page.getByRole("figure", { name: "Hành động theo thứ và giờ" })).toBeVisible();
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Tải CSV: Phễu kích hoạt" }).click();
  expect((await saved).suggestedFilename()).toBe("pheu-30-ngay.csv");
  await page.getByRole("button", { name: "Mở Kha" }).click();
  await expect(page.getByRole("dialog", { name: "Kha" })).toContainText("340");
  await expect(page).toHaveURL(/user=/);
  await axe(page);
});

test("members: sorted by activity, opened, suspended for a day with a reason, edited, made an admin, cleared", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, true);
  await page.goto("/admin/members");
  await expect(page.getByRole("table", { name: "Danh sách thành viên" })).toContainText("kha@example.test");
  await page.getByRole("button", { name: "Hoạt động 30 ngày" }).click();
  await expect.poll(() => last(calls, "admin_list_members")).toMatchObject({ p_sort: "activity" });
  await page.getByRole("button", { name: "Mở Kha" }).click();
  const drawer = page.getByRole("dialog", { name: "Kha" });
  await expect(drawer).toContainText("Apple (iPhone, Mac)");

  await drawer.getByRole("button", { name: "Khóa tài khoản" }).click();
  const suspend = page.getByRole("dialog", { name: "Khóa Kha?" });
  await expect(suspend.getByRole("button", { name: "Khóa tài khoản" })).toBeDisabled();
  await suspend.getByLabel("Lý do (bắt buộc, ghi vào nhật ký)").fill("quảng cáo nhiều lần");
  await suspend.getByRole("button", { name: "Khóa tài khoản" }).click();
  await expect.poll(() => last(calls, "admin_account_action")).toEqual({ p_user: kha, p_action: "account.suspend", p_args: { hours: 24 }, p_reason: "quảng cáo nhiều lần" });
  await expect(page.getByText("Đã khóa Kha.")).toBeVisible();

  await drawer.getByRole("button", { name: "Sửa hồ sơ" }).click();
  const edit = page.getByRole("dialog", { name: "Sửa hồ sơ của Kha" });
  await edit.getByLabel("@username").fill("kha_moi");
  await edit.getByLabel("Lý do (bắt buộc, ghi vào nhật ký)").fill("tên vi phạm");
  await edit.getByRole("button", { name: "Lưu hồ sơ" }).click();
  await expect.poll(() => last(calls, "admin_account_action")).toMatchObject({ p_action: "profile.update", p_args: { username: "kha_moi", display_name: "Kha", bio: "" } });

  await drawer.getByRole("button", { name: "Cấp quyền Admin phụ" }).click();
  const grant = page.getByRole("dialog", { name: "Cấp Admin phụ cho Kha?" });
  await grant.getByLabel("Lý do (bắt buộc, ghi vào nhật ký)").fill("cùng quản lý");
  await grant.getByRole("button", { name: "Cấp quyền" }).click();
  await expect.poll(() => last(calls, "admin_account_action")).toMatchObject({ p_action: "feature.grant", p_args: { feature: "app_admin" } });

  await drawer.getByRole("button", { name: "Dọn nội dung công khai" }).click();
  const purge = page.getByRole("dialog", { name: "Dọn nội dung công khai của Kha?" });
  await purge.getByLabel("Trong khoảng").selectOption("30");
  await purge.getByLabel("Lý do (bắt buộc, ghi vào nhật ký)").fill("spam Kênh chung");
  await purge.getByRole("button", { name: "Gỡ hết" }).click();
  await expect.poll(() => last(calls, "admin_account_action")).toMatchObject({ p_action: "content.purge_public", p_args: { days: 30 } });
  await expect(page.getByText("Đã gỡ 3 tin và 1 điều ước.")).toBeVisible();
});

test("an account is deleted only once its @username is typed back", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, true);
  await page.goto(`/admin/members?user=${kha}`);
  const drawer = page.getByRole("dialog", { name: "Kha" });
  await drawer.getByRole("button", { name: "Xóa hẳn tài khoản" }).click();
  const confirm = page.getByRole("dialog", { name: "Xóa hẳn tài khoản Kha?" });
  await confirm.getByLabel("Lý do (bắt buộc, ghi vào nhật ký)").fill("tài khoản rác");
  await confirm.getByLabel("Gõ @kha để xác nhận").fill("kh");
  await expect(confirm.getByRole("button", { name: "Xóa hẳn tài khoản" })).toBeDisabled();
  await confirm.getByLabel("Gõ @kha để xác nhận").fill("@kha");
  await confirm.getByRole("button", { name: "Xóa hẳn tài khoản" }).click();
  await expect.poll(() => last(calls, "admin-delete-account")).toEqual({ user: kha, confirm: "@kha", reason: "tài khoản rác" });
  await expect(page.getByText("Đã xóa tài khoản Kha.")).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Kha" })).toHaveCount(0);
});

test("moderation: a report taken down with its writer muted, and a message of Kênh chung taken down from the list", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, true);
  await page.goto("/admin/content");
  await expect(page).toHaveURL(/\/admin\/moderation/);
  const report = page.getByRole("listitem").filter({ hasText: "Mua hàng giá rẻ" });
  await report.getByLabel("Tắt tiếng người viết ở Kênh chung 24 giờ").check();
  await report.getByRole("button", { name: "Gỡ nội dung" }).click();
  await expect.poll(() => last(calls, "admin_resolve_report")).toEqual({ p_kind: "message", p_id: "m1", p_action: "remove", p_mute_minutes: 1440 });
  await page.getByRole("button", { name: "Kênh chung", exact: true }).click();
  await page.getByRole("listitem").filter({ hasText: "Ai bán sách cũ không?" }).getByRole("button", { name: "Gỡ" }).click();
  await page.getByRole("dialog", { name: "Gỡ tin nhắn này?" }).getByRole("button", { name: "Gỡ" }).click();
  await expect.poll(() => last(calls, "admin_remove_content")).toEqual({ p_kind: "message", p_id: "m2", p_reason: "" });
  await expect(page.getByText("Đã gỡ tin nhắn.")).toBeVisible();
  await axe(page);
});

test("push, the system, the challenge and the log", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, true);
  await page.goto("/admin/push");
  await page.getByLabel("Tiêu đề").fill("Thử thách bắt đầu thứ Hai");
  await page.getByLabel("Chạm vào thì mở").fill("/meditate");
  await page.getByRole("button", { name: "Gửi" }).click();
  await page.getByRole("dialog", { name: "Gửi thông báo này?" }).getByRole("button", { name: "Gửi" }).click();
  await expect.poll(() => last(calls, "admin_broadcast")).toMatchObject({ p_title: "Thử thách bắt đầu thứ Hai", p_path: "/meditate" });
  await expect(page.getByText("Đã gửi tới 12 người.")).toBeVisible();

  await page.getByRole("link", { name: /Hệ thống/ }).click();
  await expect(page.getByRole("row", { name: /push-due/ })).toBeVisible();
  await page.getByText("TypeError: x is undefined").click();
  await page.getByRole("button", { name: "Đã xử lý" }).last().click();
  await expect.poll(() => last(calls, "admin_resolve_error")).toEqual({ p_fingerprint: "f1", p_resolved: true });

  await page.getByRole("link", { name: "Thử thách" }).click();
  await page.getByRole("listitem").filter({ hasText: "Thử thách tháng 12" }).getByRole("button", { name: "Hủy mùa" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Hủy mùa" }).click();
  await expect.poll(() => last(calls, "admin_cancel_challenge")).toEqual({ p_id: "s2" });

  await page.getByRole("link", { name: "Nhật ký" }).click();
  await expect(page.getByText("Vy khóa tài khoản Kha")).toBeVisible();
  await page.getByRole("button", { name: "Thông báo chung" }).click();
  await expect(page.getByText("Vy gửi “Chào cả nhà” tới 40 người")).toBeVisible();
  await expect(page.getByText("Vy khóa tài khoản Kha")).toHaveCount(0);
});

test("someone who is not an admin is told the page is not for them, and nothing is asked of the server", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, false);
  await page.goto("/admin/members");
  await expect(page.getByText("Trang này chỉ dành cho quản trị viên.")).toBeVisible();
  expect(calls.filter(call => call.name.startsWith("admin_"))).toEqual([]);
});
