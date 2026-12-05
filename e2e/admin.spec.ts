import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { kha, signIn } from "./signedIn";

const lan = "33333333-2222-4222-8222-222222222222";
const dayOf = (offset: number) => { const day = new Date(2026, 10, 2 + offset); return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`; };
const figures = (scale: number) => ({
  dau: 17 * scale, wau: 33 * scale, mau: 43 * scale, active: 40 * scale, new_members: 14 * scale, activated: 9 * scale, d1: 8 * scale,
  d1_base: 13 * scale, d7: 7 * scale, d7_base: 10 * scale, actions: 900 * scale, minutes: 400 * scale, views: 300 * scale, reports: 2,
});
const dashboard = (days: number) => ({
  days, from: dayOf(0), to: dayOf(days - 1), known: dayOf(0), views_from: dayOf(days - 1), current: figures(1), previous: figures(0.8), push_reach: 13, errors: 4,
  open_reports: 1, unread_feedback: 11,
  series: Array.from({ length: days }, (_, index) => ({
    day: dayOf(index), dau: 10 + (index % 9), wau: 30, mau: 43, signups: index % 3, members: 50 + index, views: index === days - 1 ? 12 : null,
    moments: 20 + index % 5, chat: 300, channel: 40, posts: 4, comments: 6, reactions: 50, wishes: 2, events: 1, games: 0, minutes: 120, reports: 0,
  })),
});

function adminRpcPayload(name: string, body: Record<string, unknown>): unknown {
  if (name === "admin_update_runtime_config") return {
    banner_enabled: Boolean((body.p_patch as Record<string, unknown>)?.banner_enabled),
    banner_tone: (body.p_patch as Record<string, unknown>)?.banner_tone ?? "info",
    banner_title: (body.p_patch as Record<string, unknown>)?.banner_title ?? "",
    banner_body: (body.p_patch as Record<string, unknown>)?.banner_body ?? "",
    banner_path: (body.p_patch as Record<string, unknown>)?.banner_path ?? "",
    public_chat_mode: (body.p_patch as Record<string, unknown>)?.public_chat_mode ?? "open",
    public_chat_slow_seconds: Number((body.p_patch as Record<string, unknown>)?.public_chat_slow_seconds ?? 0),
    public_welcome_enabled: (body.p_patch as Record<string, unknown>)?.public_welcome_enabled ?? true,
    updated_at: "2026-11-30T11:00:00Z", updated_by_name: "Vy",
  };
  if (name === "admin_health") return {
    users: 61, open_reports: 1, unread_feedback: 11, error_kinds_24h: 2, admins_count: 2, crypto_admins_count: 1,
    runtime: { public_chat_mode: "open", public_chat_slow_seconds: 0, banner_enabled: false, banner_title: "" },
    daily: [], push_services: {},
  };
  if (name === "admin_dashboard") return dashboard(Number(body.p_days) || 30);
  if (name === "admin_analytics") return {
    days: body.p_days, active: 40, funnel: { joined: 14, username: 11, avatar: 8, friend: 9, made: 7, push: 5, returned: 8, active7: 6 },
    reach: { mode: 30, moments: 25, chat: 33, channel: 12, feed: 9, reactions: 20, meditation: 15, wishes: 6, calendar: 4, groups: 3, games: 1 },
    hours: [{ dow: 1, hour: 20, n: 45 }, { dow: 6, hour: 9, n: 12 }],
    friends: { none: 4, few: 10, some: 12, many: 9, lots: 5, average: 5.2, groups: 7, group_median: 4 },
    notifications: [{ category: "chat_message", inbox: 120, read: 30, pushed: 300, failed: 2, turned_off: 1 }, { category: "public_chat", inbox: 80, read: 50, pushed: 40, failed: 0, turned_off: 6 }],
    top: [{ id: kha, name: "Kha", username: "kha", avatar_url: null, actions: 140, moments: 12, messages: 110, posts: 3, minutes: 95, last_active: dayOf(29) }],
    invites: { since: dayOf(29), friend: 3, group: 1, newcomers: 2, inviters: [{ id: kha, name: "Kha", n: 3 }] },
  };
  if (name === "admin_cohorts") return {
    known: dayOf(0), weeks: 4, cohorts: [{ start: dayOf(0), size: 10, weeks: [10, 6, 5, 4] }, { start: dayOf(7), size: 8, weeks: [8, 5, 4, null] }],
  };
  if (name === "admin_list_members") return [
    { user_id: kha, name: "Kha", username: "kha", email: "kha@example.test", avatar_url: null, joined_at: "2026-11-01T08:00:00Z", last_active: dayOf(28), friends: 9, push_devices: 1,
      reports: 2, actions_30d: 140, muted_until: null, suspended_until: null, admin: false, bot: false, test: false, total: 2 },
    { user_id: lan, name: "Lan", username: null, email: null, avatar_url: null, joined_at: "2026-11-20T08:00:00Z", last_active: null, friends: 0, push_devices: 0,
      reports: 0, actions_30d: 0, muted_until: null, suspended_until: null, admin: false, bot: true, test: false, total: 2 },
  ];
  if (name === "admin_member") return {
    id: kha, name: "Kha", display_name: "Kha", username: "kha", bio: "", email: "kha@example.test", last_sign_in_at: "2026-11-30T08:00:00Z",
    auth_sessions: 2, auth_providers: ["email"], avatar_url: null,
    joined_at: "2026-11-01T08:00:00Z", time_zone: "Asia/Ho_Chi_Minh", admin: false, crypto_admin: false, bot: false, test: false, suspended_until: null, muted_until: null,
    mute_reason: null, last_active: dayOf(28), active_days: [dayOf(27), dayOf(28)], friends: 9, groups: 2, actions_30d: 140,
    last30: { moments: 12, messages: 340, posts: 3, practice_minutes: 95, wishes: 1 }, devices: [{ service: "apple", since: "2026-11-02T08:00:00Z" }],
    reports: [{ kind: "message", reason: "spam", status: "open", created_at: "2026-11-30T09:00:00Z", excerpt: "Mua hàng giá rẻ" }],
    features: [], roles: [],
    friends_list: [{ id: lan, name: "Lan", username: "lan", avatar_url: null, status: "accepted", direction: "sent", since: "2026-11-10T08:00:00Z", relationship: "Bạn thân" }],
    blocks_list: [],
    groups_list: [{ id: "g1", name: "Hội đọc sách tối", role: "owner", joined_at: "2026-10-15T08:00:00Z", archived: false }],
    posts: [{ id: "p1", body: "Bài viết mẫu của Kha", has_photo: false, music: null, created_at: "2026-11-29T10:00:00Z", reactions: 4, comments: 2, pinned_everyone: false }],
    comments: [{ id: "cm1", post_id: "p1", post_author: "Kha", body: "Bình luận mẫu", created_at: "2026-11-29T11:00:00Z" }],
    moments: [{ id: "mo1", caption: "Cà phê sáng", created_at: "2026-11-30T07:00:00Z", expires_at: "2026-12-01T07:00:00Z", expired: false }],
    history: [{ action: "mute.set", detail: { reason: "spam", before: { muted_until: null }, after: { muted_until: "2026-12-01T09:00:00Z" } }, created_at: "2026-11-29T09:00:00Z", admin_name: "Vy" }],
  };
  if (name === "admin_account_action") return { ok: true, action: body.p_action, before: {}, after: { sessions_ended: 2, messages: 3, wishes: 1 } };
  if (name === "admin_bulk_action") return { ok: true, affected: Array.isArray(body.p_users) ? body.p_users.length : 1 };
  if (name === "admin_list_reports") return [{
    target_kind: "message", target_id: "m1", reports: 2, reasons: ["spam"], note: "Quảng cáo",
    excerpt: "Mua hàng giá rẻ", first_at: "2026-11-30T08:00:00Z", last_at: "2026-11-30T09:00:00Z", owner_id: kha, owner_name: "Kha", muted_until: null, status: "open",
  }];
  if (name === "admin_recent_feed_posts") return [
    { id: "fp1", author_id: kha, author_name: "Kha", author_avatar: null, body: "Lịch sinh hoạt CLB tối thứ 6 tuần này!", has_photo: false, music_title: null, reactions: 8, comments: 3, reports: 0, pinned_everyone: false, created_at: "2026-11-30T09:30:00Z" },
  ];
  if (name === "admin_recent_public") return body.p_kind === "message"
    ? [{ id: "m2", author_id: kha, author_name: "Kha", author_avatar: null, body: "Ai bán sách cũ không?", detail: "text", anonymous: false, reports: 0, created_at: "2026-11-30T10:00:00Z" }]
    : [{ id: "w1", author_id: lan, author_name: "Lan", author_avatar: null, body: "Mong cả lớp đỗ", detail: "red", anonymous: true, reports: 1, created_at: "2026-11-30T10:00:00Z" }];
  if (name === "admin_pin_content") return { ok: true };
  if (name === "admin_post_public_message") return "pub-msg-new";
  if (name === "admin_list_feedback") return [
    { id: "fb1", sender_id: kha, sender_name: "Kha", sender_username: "kha", sender_avatar: null, message: "Mong app thêm chế độ tối cho lịch!", created_at: "2026-11-30T09:15:00Z", read_at: null },
  ];
  if (name === "admin_mark_feedback") return 1;
  if (name === "admin_reply_feedback") return { ok: true };
  if (name === "admin_list_groups") return [
    { id: "g1", name: "Hội đọc sách tối", description: "Cùng đọc 20 trang mỗi tối", avatar_url: null, owner_id: kha, owner_name: "Kha",
      member_count: 6, message_count: 142, moment_count: 18, active_days: 12, badge_tier: "gold", archived_at: null, created_at: "2026-10-15T08:00:00Z" },
  ];
  if (name === "admin_archive_group") return { ok: true };
  if (name === "admin_list_pins") return [
    { kind: "channel_message", id: "pm1", conversation_id: "pub1", author_id: kha, author_name: "Kha", excerpt: "Chào mừng thành viên mới tuần này!", pinned_by_name: "Vy", pinned_at: "2026-11-29T10:00:00Z" },
  ];
  if (name === "admin_unpin_content") return { ok: true };
  if (name === "admin_push_stats") return {
    day: { delivered: 120, failed: 2, canceled: 30, waiting: 1 }, week: { delivered: 800, failed: 9, canceled: 200, waiting: 1 }, late: 0,
    delay: { p50: 1.4, p90: 3.2 }, errors: [{ error: "410 Gone", count: 4 }], devices: 15, people: 13, members: 61, new_devices_7d: 3, services: { apple: 8, google: 7 },
  };
  if (name === "admin_broadcast") return 12;
  if (name === "admin_system") return {
    jobs: [{ name: "push-due", schedule: "5 seconds", runs: 17000, failed: 0, last_run: "2026-11-30T10:00:00Z", last_status: "succeeded", avg_ms: 4, last_error: null }],
    tables: [{ name: "public.messages", bytes: 9_000_000, rows: 50_000 }], database_bytes: 51_140_000,
    media_daily: Array.from({ length: 14 }, (_, index) => ({ day: dayOf(16 + index), moments: 20, chat: 5, feed: 2, avatars: 1 })),
  };
  if (name === "admin_list_client_errors") return [{
    fingerprint: "f1", kind: "error", message: "TypeError: x is undefined", stack: "at a (/assets/index.js:1:2)",
    path: "/chat/1", release: "2026-11-30T10:00", agent: "Safari · iOS", count: 3, first_seen: "2026-11-30T08:00:00Z", last_seen: "2026-11-30T09:00:00Z", resolved_at: null,
  }];
  if (name === "admin_list_challenges") return [
    { id: "s2", title: "Thử thách tháng 12", starts_on: "2026-12-07", days: 7, state: "upcoming", participants: 0, finished: 0, badges: 0, created_at: "2026-11-30T08:00:00Z" },
  ];
  if (name === "admin_list_actions") return [
    { id: 3, admin_id: kha, admin_name: "Vy", action: "account.suspend", target_kind: "user", target_id: kha, target_name: "Kha", detail: { reason: "spam" }, created_at: "2026-11-30T10:00:00Z" },
    { id: 2, admin_id: kha, admin_name: "Vy", action: "mute.set", target_kind: "user", target_id: kha, target_name: "Kha", detail: { minutes: 1440, reason: "spam" }, created_at: "2026-11-30T09:00:00Z" },
    { id: 1, admin_id: kha, admin_name: "Vy", action: "broadcast.send", target_kind: "broadcast", target_id: "b1", target_name: null, detail: { title: "Chào cả nhà", recipients: 40 }, created_at: "2026-11-30T08:00:00Z" },
  ];
  if (name === "admin_my_approvals") return {
    items: body.p_target === kha
      ? [
          {
            id: "appr-delete-kha",
            kind: "account_delete",
            target: kha,
            target_name: "Kha",
            target_username: "kha",
            args: {},
            reason: "tài khoản rác",
            status: "approved",
            requested_by: "11111111-1111-4111-8111-111111111111",
            requested_at: "2026-11-30T09:00:00Z",
            expires_at: new Date(Date.now() + 86_400_000).toISOString(),
            decided_by: lan,
            decider_name: "Lan",
            decided_at: "2026-11-30T09:10:00Z",
            decision_note: "đã xác minh",
            self_approved: false,
            execute_by: new Date(Date.now() + 3_600_000).toISOString(),
            executed_at: null,
          },
        ]
      : [],
  };
  if (name === "admin_request_approval") return {
    id: "appr-new-1",
    kind: body.p_kind,
    target: body.p_target,
    args: body.p_args ?? {},
    reason: body.p_reason ?? "",
    status: "pending",
    requested_by: "11111111-1111-4111-8111-111111111111",
    requested_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    decided_by: null,
    decided_at: null,
    decision_note: null,
    self_approved: false,
    execute_by: null,
    executed_at: null,
  };
  if (name === "admin_cancel_approval") return { id: body.p_id, status: "cancelled" };
  return [];
}

async function server(page: Page, admin: boolean, cryptoAdmin = admin) {
  const calls: { name: string; body: Record<string, unknown> }[] = [];
  const gwToken = "mock-app-admin-at-dpop";

  // Mint DPoP-bound gateway token
  await page.route("**/crypto/api/token", route => {
    const headers = route.request().headers();
    if (!headers.authorization?.startsWith("Bearer ") || !headers.dpop?.includes(".")) {
      return route.fulfill({ status: 401, json: { error: "dpop_required" } });
    }
    if (!admin) return route.fulfill({ status: 403, json: { error: "admin_role_required" } });
    return route.fulfill({
      json: {
        token: gwToken,
        token_type: "DPoP",
        expires_in: 300,
        session_id: "00000000-0000-4000-8000-00000000aaaa",
        scope: cryptoAdmin ? "crypto" : "app_admin",
        roles: [admin && "app_admin", cryptoAdmin && "crypto_admin"].filter(Boolean),
      },
    });
  });

  // Protected /admin commands MUST flow through /crypto/api/app-admin/* with DPoP + X-Supabase-Token
  await page.route("**/crypto/api/app-admin/delete-account", route => {
    const headers = route.request().headers();
    if (headers.authorization !== `DPoP ${gwToken}` || !headers.dpop?.includes(".") || !headers["x-supabase-token"]) {
      return route.fulfill({ status: 401, json: { error: "dpop_required" } });
    }
    calls.push({ name: "admin-delete-account", body: route.request().postDataJSON() ?? {} });
    return route.fulfill({ json: { ok: true } });
  });

  await page.route("**/crypto/api/app-admin/rpc/**", route => {
    const request = route.request();
    const headers = request.headers();
    if (headers.authorization !== `DPoP ${gwToken}` || !headers.dpop?.includes(".") || !headers["x-supabase-token"]) {
      return route.fulfill({ status: 401, json: { error: "dpop_required" } });
    }
    const name = decodeURIComponent(new URL(request.url()).pathname.split("/crypto/api/app-admin/rpc/")[1] ?? "");
    const body = request.postDataJSON() ?? {};
    calls.push({ name, body });
    return route.fulfill({ json: adminRpcPayload(name, body) });
  });

  // Direct Supabase calls are ONLY allowed for public/user-safe RPCs (my_features, get_app_runtime_config).
  await page.route("**/rest/v1/**", route => {
    const request = route.request();
    const name = new URL(request.url()).pathname.split("/rpc/")[1];
    if (name === "my_features") return route.fulfill({ json: [admin && "app_admin", cryptoAdmin && "crypto_admin"].filter(Boolean) });
    if (name === "get_app_runtime_config") return route.fulfill({ json: {
      banner_enabled: false, banner_tone: "info", banner_title: "", banner_body: "", banner_path: "",
      public_chat_mode: "open", public_chat_slow_seconds: 0, public_welcome_enabled: true,
      updated_at: "2026-11-30T08:00:00Z", updated_by_name: "Vy",
    } });
    if (name && (name.startsWith("admin_") || name === "mute_public_chat_user")) {
      return route.fulfill({ status: 403, json: { code: "42501", message: "not authorized: gateway attestation missing" } });
    }
    return route.fulfill({ json: [] });
  });
  return calls;
}

const noSideScroll = (page: Page) => expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
async function axe(page: Page) {
  await page.waitForTimeout(240);
  const result = await new AxeBuilder({ page }).include("[data-surface='admin']").analyze();
  expect(result.violations.map(violation => `${violation.id}: ${violation.nodes.map(n => n.target.join(" ")).join(", ")}`)).toEqual([]);
}
const last = (calls: { name: string; body: Record<string, unknown> }[], name: string) => calls.findLast(call => call.name === name)?.body;

test("overview: standalone shell, RoleSwitch, Operational Posture, 60s auto-refresh, Light & Dark WCAG AA", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: /Quản trị/, level: 1 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Các mục quản trị" }).getByRole("link")).toHaveCount(11);
  await expect(page.getByRole("group", { name: "Chuyển vai trò" }).first()).toBeVisible();
  await expect(page.getByRole("region", { name: "Trạng thái vận hành trực tiếp" })).toContainText("2 quản trị viên");

  // Toggle 60s auto-refresh button
  const autoRefresh = page.getByRole("button", { name: "60s" });
  await autoRefresh.click();
  await expect(page.getByRole("button", { name: "Tự cập nhật" })).toHaveAttribute("aria-pressed", "true");

  const figuresRow = page.getByRole("region", { name: "Chỉ số chính" });
  await expect(figuresRow.getByText("Người dùng mỗi ngày")).toBeVisible();
  await expect(figuresRow).toContainText("+25% so với kỳ trước");
  await expect(page.getByRole("figure", { name: "Người mở app mỗi ngày và trung bình 7 ngày" })).toBeVisible();
  await expect.poll(() => last(calls, "admin_dashboard")).toEqual({ p_days: 30 });
  await noSideScroll(page);
  await axe(page);

  // Switch to Dark mode via topbar toggle & verify WCAG AA contrast
  await page.getByRole("button", { name: "Chuyển sang giao diện Tối" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await axe(page);

  // Switch back to Light & verify 7d period + 390px mobile drawer
  await page.getByRole("button", { name: "Chuyển sang giao diện Sáng" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("radio", { name: "7 ngày", exact: true }).click();
  await expect.poll(() => last(calls, "admin_dashboard")).toEqual({ p_days: 7 });
  await expect(page).toHaveURL(/days=7/);
  await noSideScroll(page);
  await axe(page);
});

test("analytics: funnel with drop-off highlight, cohorts, heatmap, CSV and MemberDrawer jump", async ({ page }) => {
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

test("members: bulk action bar, URL-synced filters, 5-tab MemberDrawer (Content, Social, Roles & Actions, History)", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/members");
  await expect(page.getByRole("table", { name: "Danh sách thành viên" })).toContainText("kha@example.test");

  // Multi-select bulk reminder
  await page.getByLabel("Chọn Kha").check();
  await expect(page.getByText("Đã chọn 1")).toBeVisible();
  await page.getByRole("region", { name: "Thao tác hàng loạt" }).getByRole("button", { name: "Gửi nhắc nhở" }).click();
  const bulkDialog = page.getByRole("dialog", { name: "Gửi nhắc nhở tới 1 thành viên" });
  await bulkDialog.getByLabel("Tiêu đề").fill("Chào buổi sáng");
  await bulkDialog.getByLabel("Lý do (bắt buộc, ghi vào nhật ký)").fill("chăm sóc người mới");
  await bulkDialog.getByRole("button", { name: "Gửi hàng loạt" }).click();
  await expect.poll(() => last(calls, "admin_bulk_action")).toMatchObject({ p_users: [kha], p_action: "notify.send", p_reason: "chăm sóc người mới" });

  // Activation filter syncs ?filter= into URL
  await page.getByRole("button", { name: "Thiếu @username" }).click();
  await expect(page).toHaveURL(/filter=no_username/);
  await expect.poll(() => last(calls, "admin_list_members")).toMatchObject({ p_filter: "no_username" });

  // Open 5-tab MemberDrawer
  await page.getByRole("button", { name: "Mở Kha" }).click();
  const drawer = page.getByRole("dialog", { name: "Kha" });
  await expect(drawer).toContainText("Apple (iPhone, Mac)");
  await expect(drawer).toContainText("2 phiên");

  // Tab 2: Content — inspect posts, comments, moments & global pin
  await drawer.getByRole("radio", { name: /Nội dung/ }).click();
  await expect(drawer).toContainText("Bài viết mẫu của Kha");
  await expect(drawer).toContainText("Bình luận mẫu");
  await expect(drawer).toContainText("Cà phê sáng");
  await drawer.getByRole("button", { name: "Ghim cho mọi người" }).click();
  const pinPostDialog = page.getByRole("dialog", { name: "Ghim bài của Kha cho mọi người?" });
  await pinPostDialog.getByLabel("Lý do (bắt buộc, ghi vào nhật ký)").fill("bài nổi bật");
  await pinPostDialog.getByRole("button", { name: "Ghim cho mọi người" }).click();
  await expect.poll(() => last(calls, "admin_pin_content")).toEqual({ p_kind: "feed_post", p_id: "p1", p_pinned: true, p_reason: "bài nổi bật" });

  // Tab 3: Friends & Groups
  await drawer.getByRole("radio", { name: /Bạn bè/ }).click();
  await expect(drawer).toContainText("Lan");
  await expect(drawer).toContainText("Hội đọc sách tối");
  await drawer.getByRole("button", { name: "Gỡ nhãn" }).click();
  const relDialog = page.getByRole("dialog", { name: "Gỡ nhãn quan hệ với Lan?" });
  await relDialog.getByLabel("Lý do (bắt buộc, ghi vào nhật ký)").fill("theo yêu cầu");
  await relDialog.getByRole("button", { name: "Gỡ nhãn" }).click();
  await expect.poll(() => last(calls, "admin_account_action")).toMatchObject({ p_action: "relationship.remove", p_args: { other_id: lan } });

  // Tab 4: Roles & Account Actions (dual-control approval request for crypto_admin & app_admin, direct suspend/profile/purge)
  await drawer.getByRole("radio", { name: "Quyền & Thao tác" }).click();
  await drawer.getByRole("button", { name: "Cấp vai trò" }).first().click();
  const roleDialog = page.getByRole("dialog", { name: /Cấp Quản trị CryptoTrust/ });
  await roleDialog.getByLabel("Lý do (bắt buộc, ghi vào nhật ký)").fill("cùng trực SOC");
  await roleDialog.getByRole("button", { name: "Gửi yêu cầu duyệt" }).click();
  await expect.poll(() => last(calls, "admin_request_approval")).toMatchObject({ p_kind: "role_grant", p_target: kha, p_args: { role: "crypto_admin" } });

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
  await grant.getByRole("button", { name: "Gửi yêu cầu duyệt" }).click();
  await expect.poll(() => last(calls, "admin_request_approval")).toMatchObject({ p_kind: "role_grant", p_target: kha, p_args: { role: "app_admin" } });

  await drawer.getByRole("button", { name: "Dọn nội dung công khai" }).click();
  const purge = page.getByRole("dialog", { name: "Dọn nội dung công khai của Kha?" });
  await purge.getByLabel("Trong khoảng").selectOption("30");
  await purge.getByLabel("Lý do (bắt buộc, ghi vào nhật ký)").fill("spam Kênh chung");
  await purge.getByRole("button", { name: "Gỡ hết" }).click();
  await expect.poll(() => last(calls, "admin_account_action")).toMatchObject({ p_action: "content.purge_public", p_args: { days: 30 } });
  await expect(page.getByText("Đã gỡ 3 tin và 1 điều ước.")).toBeVisible();

  // Tab 5: History with before -> after diff
  await drawer.getByRole("radio", { name: /Lịch sử/ }).click();
  await expect(drawer.getByText("Xem trước → sau")).toBeVisible();
});

test("an account is deleted only after two-person approval and typing back its @username", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, true);
  await page.goto(`/admin/members?user=${kha}`);
  const drawer = page.getByRole("dialog", { name: "Kha" });
  await drawer.getByRole("radio", { name: "Quyền & Thao tác" }).click();
  // 1. Direct click submits a two-person approval request
  await drawer.getByRole("button", { name: "Xóa hẳn tài khoản" }).click();
  const reqDialog = page.getByRole("dialog", { name: "Xóa hẳn tài khoản Kha?" });
  await reqDialog.getByLabel("Lý do (bắt buộc, ghi vào nhật ký)").fill("tài khoản rác");
  await reqDialog.getByRole("button", { name: "Gửi yêu cầu duyệt" }).click();
  await expect.poll(() => last(calls, "admin_request_approval")).toMatchObject({ p_kind: "account_delete", p_target: kha });

  // 2. Approved request appears in "Yêu cầu duyệt hai người" -> click "Thực hiện" -> type @username
  await drawer.getByRole("region", { name: "Yêu cầu duyệt hai người" }).getByRole("button", { name: "Thực hiện" }).click();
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

test("moderation: reports, global Feed pinning/removal, and Public Channel official announcement + pin", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, true);
  await page.goto("/admin/content");
  await expect(page).toHaveURL(/\/admin\/moderation/);

  // 1. Report resolution with flexible mute duration
  const report = page.getByRole("listitem").filter({ hasText: "Mua hàng giá rẻ" });
  await report.getByLabel("Thời hạn tắt tiếng người viết ở Kênh chung").selectOption("1440");
  await report.getByRole("button", { name: "Gỡ nội dung" }).click();
  await expect.poll(() => last(calls, "admin_resolve_report")).toEqual({ p_kind: "message", p_id: "m1", p_action: "remove", p_mute_minutes: 1440 });

  // 2. Feed moderation: global pin + remove
  await page.getByRole("button", { name: "Bảng tin", exact: true }).click();
  const feedRow = page.getByRole("listitem").filter({ hasText: "Lịch sinh hoạt CLB tối thứ 6 tuần này!" });
  await feedRow.getByRole("button", { name: "Ghim cho mọi người" }).click();
  await page.getByRole("dialog", { name: "Ghim bài viết cho mọi người?" }).getByRole("button", { name: "Ghim cho mọi người" }).click();
  await expect.poll(() => last(calls, "admin_pin_content")).toEqual({ p_kind: "feed_post", p_id: "fp1", p_pinned: true, p_reason: "" });
  await expect(page.getByText("Đã ghim bài viết cho mọi người.")).toBeVisible();

  // 3. Public channel: official announcement composer + pin & message takedown
  await page.getByRole("button", { name: "Kênh chung", exact: true }).click();
  await page.getByLabel("Nội dung thông báo").fill("Nội quy mới tuần này: tôn trọng nhau!");
  await page.getByLabel("Ghim ngay lên đầu Kênh chung").check();
  await page.getByRole("button", { name: "Đăng vào Kênh chung" }).click();
  await expect.poll(() => last(calls, "admin_post_public_message")).toEqual({ p_body: "Nội quy mới tuần này: tôn trọng nhau!", p_pin: true, p_reason: "" });
  await expect(page.getByText("Đã đăng và ghim thông báo ở Kênh chung.")).toBeVisible();

  await page.getByRole("listitem").filter({ hasText: "Ai bán sách cũ không?" }).getByRole("button", { name: "Gỡ" }).click();
  await page.getByRole("dialog", { name: "Gỡ tin nhắn này?" }).getByRole("button", { name: "Gỡ" }).click();
  await expect.poll(() => last(calls, "admin_remove_content")).toEqual({ p_kind: "message", p_id: "m2", p_reason: "" });
  await expect(page.getByText("Đã gỡ tin nhắn.")).toBeVisible();
  await axe(page);
});

test("v2 operational sections: Feedback Inbox, Groups & Pins, Live Controls, and Ctrl+K Command Palette", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, true);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Feedback Inbox
  await page.goto("/admin/feedback");
  await expect(page.getByText("Mong app thêm chế độ tối cho lịch!")).toBeVisible();
  await page.getByRole("button", { name: "Phản hồi" }).click();
  const replyDialog = page.getByRole("dialog", { name: "Phản hồi Kha" });
  await replyDialog.getByLabel("Nội dung phản hồi").fill("Cảm ơn Kha, đội ngũ đã lên lịch bổ sung trong tuần tới!");
  await replyDialog.getByRole("button", { name: "Gửi phản hồi" }).click();
  await expect.poll(() => last(calls, "admin_reply_feedback")).toEqual({ p_feedback_id: "fb1", p_reply: "Cảm ơn Kha, đội ngũ đã lên lịch bổ sung trong tuần tới!" });
  await expect(replyDialog).toHaveCount(0);
  await axe(page);

  // Community: Groups & Pins
  await page.getByRole("link", { name: "Nhóm & Ghim" }).click();
  await expect(page.getByText("Hội đọc sách tối")).toBeVisible();
  await page.getByRole("button", { name: "Lưu trữ", exact: true }).click();
  await page.getByRole("dialog", { name: "Lưu trữ nhóm “Hội đọc sách tối”?" }).getByRole("button", { name: "Lưu trữ nhóm" }).click();
  await expect.poll(() => last(calls, "admin_archive_group")).toMatchObject({ p_group_id: "g1", p_archive: true });

  await page.getByRole("button", { name: "Nội dung đang ghim" }).click();
  await expect(page.getByText("Chào mừng thành viên mới tuần này!")).toBeVisible();
  await page.getByRole("button", { name: "Bỏ ghim" }).click();
  await page.getByRole("dialog", { name: "Bỏ ghim nội dung này?" }).getByRole("button", { name: "Bỏ ghim" }).click();
  await expect.poll(() => last(calls, "admin_unpin_content")).toMatchObject({ p_kind: "channel_message", p_id: "pm1" });
  await axe(page);

  // Ctrl+K Command Palette jump to Controls
  await page.keyboard.press("Control+k");
  const cmdk = page.getByRole("dialog", { name: "Tìm nhanh trong Quản trị" });
  await expect(cmdk).toBeVisible();
  await cmdk.getByRole("searchbox").fill("Điều khiển");
  await cmdk.getByRole("option", { name: /Điều khiển/ }).click();
  await expect(page).toHaveURL(/\/admin\/controls/);

  // Live Controls: enable banner + username_only + 30s slow mode
  await page.getByLabel("Bật banner thông báo toàn app").check();
  await page.getByLabel("Tiêu đề banner").fill("Bảo trì lúc 23:00");
  await page.getByLabel("Chỉ người có @username").check();
  await page.getByLabel("30 giây").check();
  await page.getByRole("button", { name: "Lưu cấu hình" }).click();
  const saveDialog = page.getByRole("dialog", { name: "Áp dụng cấu hình vận hành?" });
  await saveDialog.getByLabel("Lý do (ghi vào nhật ký)").fill("bảo trì ngắn");
  await saveDialog.getByRole("button", { name: "Áp dụng ngay" }).click();
  await expect.poll(() => last(calls, "admin_update_runtime_config")).toMatchObject({
    p_patch: { banner_enabled: true, banner_title: "Bảo trì lúc 23:00", public_chat_mode: "username_only", public_chat_slow_seconds: 30 },
    p_reason: "bảo trì ngắn",
  });
  await axe(page);
});

test("push, the system, the challenge and the log", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/push");
  await expect(page.getByRole("figure", { name: "Thiết bị theo dịch vụ thông báo" })).toBeVisible();
  await page.getByLabel("Tiêu đề").fill("Thử thách bắt đầu thứ Hai");
  await page.getByLabel("Chạm vào thì mở").fill("/meditate");
  await page.getByRole("button", { name: "Gửi", exact: true }).click();
  await page.getByRole("dialog", { name: "Gửi thông báo này?" }).getByRole("button", { name: "Gửi" }).click();
  await expect.poll(() => last(calls, "admin_broadcast")).toMatchObject({ p_title: "Thử thách bắt đầu thứ Hai", p_path: "/meditate" });
  await expect(page.getByText("Đã gửi tới 12 người.")).toBeVisible();
  await axe(page);

  await page.getByRole("link", { name: /Hệ thống/ }).click();
  await expect(page.getByRole("row", { name: /push-due/ })).toBeVisible();
  await page.getByText("TypeError: x is undefined").click();
  await page.getByRole("button", { name: "Đã xử lý" }).last().click();
  await expect.poll(() => last(calls, "admin_resolve_error")).toEqual({ p_fingerprint: "f1", p_resolved: true });
  await expect(page.getByText(/Đã đánh dấu đã xử lý/)).toBeVisible();
  await page.waitForTimeout(250);
  await axe(page);

  await page.getByRole("link", { name: "Thử thách" }).click();
  await page.getByRole("listitem").filter({ hasText: "Thử thách tháng 12" }).getByRole("button", { name: "Hủy mùa" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Hủy mùa" }).click();
  await expect.poll(() => last(calls, "admin_cancel_challenge")).toEqual({ p_id: "s2" });

  await page.getByRole("link", { name: "Nhật ký" }).click();
  await expect(page.getByText("Vy khóa tài khoản Kha")).toBeVisible();
  await page.getByRole("button", { name: "Thông báo chung" }).click();
  await expect(page.getByText("Vy gửi “Chào cả nhà” tới 40 người")).toBeVisible();
  await expect(page.getByText("Vy khóa tài khoản Kha")).toHaveCount(0);
  await axe(page);
});

test("someone who is not an admin is told the page is not for them, and nothing is asked of the server", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, false);
  await page.goto("/admin/members");
  await expect(page.getByText("Trang này chỉ dành cho quản trị viên.")).toBeVisible();
  expect(calls.filter(call => call.name.startsWith("admin_"))).toEqual([]);
});

test("visual screenshots for unified Admin Console when SHOTS_DIR is set", async ({ page }) => {
  const dir = process.env.SHOTS_DIR;
  test.skip(!dir, "set SHOTS_DIR to capture admin screenshots");
  mkdirSync(dir!, { recursive: true });
  await signIn(page);
  await server(page, true);

  const waitReady = async () => {
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator(".skeleton")).toHaveCount(0);
    await page.waitForTimeout(220);
  };

  await page.setViewportSize({ width: 1440, height: 900 });
  // 1. Unified Overview with Operational Posture + RoleSwitch + CryptoTrust pill
  await page.goto("/admin");
  await waitReady();
  await page.screenshot({ path: join(dir!, "admin-unified-overview-light.png"), fullPage: true });

  // 2. Unified Moderation -> Feed + Public Channel announcement composer
  await page.goto("/admin/moderation");
  await waitReady();
  await page.getByRole("button", { name: "Kênh chung", exact: true }).click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(dir!, "admin-unified-moderation-channel-light.png"), fullPage: true });

  // 3. 5-tab MemberDrawer -> Roles & Actions tab
  await page.goto(`/admin/members?user=${kha}`);
  await waitReady();
  const drawer = page.getByRole("dialog", { name: "Kha" });
  await drawer.getByRole("radio", { name: "Quyền & Thao tác" }).click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(dir!, "admin-unified-member-drawer-light.png") });

  // 4. Dark mode Overview
  await page.goto("/admin");
  await waitReady();
  await page.getByRole("button", { name: "Chuyển sang giao diện Tối" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.waitForTimeout(220);
  await page.screenshot({ path: join(dir!, "admin-unified-overview-dark.png"), fullPage: true });
});
