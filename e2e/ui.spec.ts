import { createHash } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { signIn } from "./signedIn";

// Tests here sign in on their own as this account; the first-visit guides are put away as signIn does.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    for (const guide of ["mode", "meditation"]) localStorage.setItem(`gnouht-guide:${guide}:11111111-1111-4111-8111-111111111111`, JSON.stringify({ times: 0, off: true }));
  });
});

async function loggedOut(page: Page) {
  // No local or cloud Auth requests are allowed to leave these UI tests.
  await page.route("**/auth/v1/**", route => route.fulfill({ json: {} }));
}

test("Google sign-in returns straight to the app, and Supabase gets the nonce behind the hash Google saw", async ({ page, baseURL }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: { provider: "google" }, user_metadata: { full_name: "Vy Trần" }, created_at: "2026-01-01T00:00:00Z" };
  let sent = new URLSearchParams(), exchanged: Record<string, string> = {};
  await page.route("https://accounts.google.com/**", route => {
    // What Google does once an account is chosen: back to the listed address, with an ID token in the fragment.
    sent = new URL(route.request().url()).searchParams;
    const back = `${sent.get("redirect_uri")}#id_token=google.id.token&authuser=0&prompt=none`;
    return route.fulfill({ contentType: "text/html", body: `<script>location.replace(${JSON.stringify(back)})</script>` });
  });
  await page.route("**/auth/v1/**", route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/settings")) return route.fulfill({ json: { external: { email: true, google: true } } });
    if (url.pathname.endsWith("/token") && url.searchParams.get("grant_type") === "id_token") {
      exchanged = route.request().postDataJSON();
      return route.fulfill({ json: { access_token: "mock-token", refresh_token: "mock-refresh", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, token_type: "bearer", user } });
    }
    return route.fulfill({ json: url.pathname.endsWith("/user") ? user : {} });
  });
  await page.route("**/rest/v1/**", route => route.fulfill({ json: route.request().url().includes("/profiles") ? { display_name: "", username: null, bio: "", timezone: "UTC", birthday: null } : [] }));

  await page.goto("/calendar");
  await page.getByRole("link", { name: "Đăng nhập", exact: true }).click();
  await page.getByRole("button", { name: "Tiếp tục với Google" }).click();
  await expect(page.getByRole("heading", { name: "Lịch", level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/calendar$/);
  // Google is asked to return to the app itself, so its screen names the app's domain.
  expect(Object.fromEntries(sent)).toMatchObject({ client_id: "ui-test.apps.googleusercontent.com", response_type: "id_token", scope: "openid email profile", redirect_uri: baseURL });
  // Supabase gets the token with the nonce itself; Google saw only its hash.
  expect(exchanged).toMatchObject({ provider: "google", id_token: "google.id.token" });
  expect(createHash("sha256").update(exchanged.nonce).digest("hex")).toBe(sent.get("nonce"));

  // The name Google gave is offered in the profile form.
  await page.goto("/me");
  await expect(page.getByLabel("Tên hiển thị")).toHaveValue("Vy Trần");
});

test("sign-in is with Google; without a kept nonce it goes through the Supabase address", async ({ page, baseURL }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: { provider: "google" }, user_metadata: { full_name: "Vy Trần" }, created_at: "2026-01-01T00:00:00Z" };
  let google = false, asked = new URLSearchParams();
  // A browser that cannot keep the nonce for the direct way.
  await page.addInitScript(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) { if (key === "gnouht-google-nonce") throw new Error("storage refused"); set.call(this, key, value); };
  });
  await page.route("**/auth/v1/**", route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/settings")) return route.fulfill({ json: { external: { email: true, google } } });
    if (url.pathname.endsWith("/authorize")) {
      // What the server does after Google: back to the app, with the session in the fragment.
      asked = url.searchParams;
      const back = `${asked.get("redirect_to")}#access_token=mock-token&refresh_token=mock-refresh&expires_in=3600&token_type=bearer`;
      return route.fulfill({ contentType: "text/html", body: `<script>location.replace(${JSON.stringify(back)})</script>` });
    }
    return route.fulfill({ json: url.pathname.endsWith("/user") ? user : {} });
  });
  await page.route("**/rest/v1/**", route => route.fulfill({ json: route.request().url().includes("/profiles") ? { display_name: "", username: null, bio: "", timezone: "UTC", birthday: null } : [] }));

  google = true;
  await page.goto("/calendar");
  await page.getByRole("link", { name: "Đăng nhập", exact: true }).click();
  await page.getByRole("button", { name: "Tiếp tục với Google" }).click();
  await expect(page.getByRole("heading", { name: "Lịch", level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/calendar#?$/);
  expect(asked.get("provider")).toBe("google");
  expect(asked.get("redirect_to")).toBe(`${baseURL}/calendar`);
});

test("a sign-in that comes back with an error says so and cleans the address", async ({ page }) => {
  await loggedOut(page);
  // The way back from Google when the server could not finish.
  const problem = "error=server_error&error_code=unexpected_failure&error_description=Unable+to+exchange+external+code";
  await page.goto(`/calendar?${problem}#${problem}`);
  await expect(page.getByRole("alert")).toHaveText("Lần đăng nhập Google vừa rồi chưa xong. Bạn thử lại nhé.");
  await expect(page).toHaveURL(/\/calendar$/);
  // An emailed link of the older kind that has expired.
  await page.goto("/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired");
  await expect(page.getByRole("alert")).toContainText("chưa xong");
  await expect(page).toHaveURL(/\/$/);
  // A Google token this browser did not ask for: there is no nonce for it, so it is not sent on.
  const exchanges: string[] = [];
  page.on("request", request => { if (request.url().includes("grant_type=id_token")) exchanges.push(request.url()); });
  await page.goto("/calendar#id_token=someone.elses.token");
  await expect(page.getByRole("alert")).toHaveText("Lần đăng nhập Google vừa rồi chưa xong. Bạn thử lại nhé.");
  await expect(page).toHaveURL(/\/calendar$/);
  expect(exchanges).toEqual([]);
});

test("authenticated calendar uses a keyboard-accessible compact create dialog", async ({ page }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "an@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  await page.addInitScript(account => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
  }, user);
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  await page.route("**/rest/v1/**", route => route.fulfill({ json: [] }));
  await page.goto("/calendar");
  await page.getByRole("heading", { name: "Lịch", exact: true }).waitFor();
  await page.getByRole("button", { name: "Thêm sự kiện", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Thêm sự kiện" })).toBeVisible();
  await expect(page.getByLabel("Tên sự kiện")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Thêm sự kiện" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Thêm sự kiện", exact: true })).toBeFocused();
});

test("inbox opens an allowed notification target without fetching Home", async ({ page }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  await page.addInitScript(account => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
  }, user);
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  const requests: string[] = []; let unread = 1;
  await page.route("**/rest/v1/**", route => {
    const request = route.request(); const url = new URL(request.url()); requests.push(url.pathname);
    if (url.pathname.endsWith("/notifications")) {
      if (request.method() === "HEAD") return route.fulfill({ headers: { "content-range": `*/${unread}`, "access-control-expose-headers": "content-range", "access-control-allow-origin": "*" } });
      if (request.method() === "PATCH") { unread = 0; return route.fulfill({ json: [{ id: "n1" }] }); }
      return route.fulfill({ json: [{ id: "n1", title: "Lời mời", body: "Kha mời bạn", read_at: null, created_at: "2026-01-01T00:00:00Z", action_path: "/meetups" }] });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto("/notifications");
  const badge = page.getByLabel("1 thông báo chưa đọc").filter({ visible: true });
  await expect(badge).toHaveText("1");
  await page.getByRole("button", { name: "Lời mời. Mở nội dung" }).click();
  await expect(page).toHaveURL(/\/meetups$/);
  await expect(badge).toHaveCount(0);
  expect(requests.some(path => path.endsWith("/calendar_events") || path.endsWith("/personal_tasks"))).toBe(false);
});

test("meetup detail errors offer retry and creating is serialized", async ({ page }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  await page.addInitScript(account => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
  }, user);
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  let pollUnavailable = true, createCalls = 0;
  await page.route("**/rest/v1/**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith("/meetup_invitees")) return route.fulfill({ json: [{ rsvp_status: "pending", meetup: {
      id: "22222222-2222-4222-8222-222222222222", organizer_id: user.id, title: "Ăn tối", description: "", status: "proposed", timezone: "UTC", start_at: null, end_at: null, capacity: null, location_name: null, group_id: null,
    } }] });
    if (pathname.endsWith("/rpc/get_meetup_poll_summary") && pollUnavailable) return route.fulfill({ status: 400, json: { message: "Poll temporarily unavailable" } });
    if (pathname.endsWith("/rpc/create_meetup")) { createCalls++; await new Promise(resolve => setTimeout(resolve, 250)); return route.fulfill({ json: "33333333-3333-4333-8333-333333333333" }); }
    return route.fulfill({ json: [] });
  });
  // The list shows each meetup briefly; its poll, invitations and discussion are on its own page.
  await page.goto("/meetups");
  await expect(page.getByText("Bình chọn thời gian")).toHaveCount(0);
  await page.getByRole("link", { name: /Ăn tối/ }).click();
  await expect(page).toHaveURL(/\/meetups\/22222222-2222-4222-8222-222222222222$/);
  await expect(page.getByRole("heading", { name: "Ăn tối", level: 1 })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("Poll temporarily unavailable");
  await expect(page.getByText("Chưa có khung giờ nào được đề xuất.")).toHaveCount(0);
  pollUnavailable = false;
  await page.getByRole("button", { name: "Thử lại", exact: true }).click();
  await expect(page.getByText("Chưa có khung giờ nào được đề xuất.")).toBeVisible();
  await page.getByRole("link", { name: "Tất cả hoạt động" }).click();
  await page.getByRole("button", { name: "Tạo hoạt động" }).click();
  await page.getByRole("textbox", { name: "Tên hoạt động" }).fill("Đi dạo");
  const submit = page.getByRole("button", { name: "Tạo đề xuất", exact: true });
  await submit.dblclick();
  await expect(submit).toHaveCount(0);
  expect(createCalls).toBe(1);
  // The new meetup opens on its own page.
  await expect(page).toHaveURL(/\/meetups\/33333333-3333-4333-8333-333333333333$/);
});

test("group creation retains input on failure and prevents duplicate requests", async ({ page }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  await page.addInitScript(account => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
  }, user);
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  let attempts = 0;
  await page.route("**/rest/v1/**", async route => {
    if (new URL(route.request().url()).pathname.endsWith("/rpc/create_group")) {
      attempts++; await new Promise(resolve => setTimeout(resolve, 200));
      return attempts === 1 ? route.fulfill({ status: 400, json: { message: "Group unavailable" } }) : route.fulfill({ json: "22222222-2222-4222-8222-222222222222" });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto("/groups");
  await page.getByRole("textbox", { name: "Tên nhóm" }).fill("Cuối tuần");
  const submit = page.getByRole("button", { name: "Tạo", exact: true });
  await submit.dblclick();
  await expect(page.getByRole("alert")).toContainText("Group unavailable");
  await expect(page.getByRole("textbox", { name: "Tên nhóm" })).toHaveValue("Cuối tuần");
  expect(attempts).toBe(1);
  await submit.click();
  await expect(page.getByRole("textbox", { name: "Tên nhóm" })).toHaveValue("");
  expect(attempts).toBe(2);
});

test("tasks: add once on Today, complete, undo, then edit and delete in the full list", async ({ page }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  await page.addInitScript(account => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
  }, user);
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  let tasks: Record<string, unknown>[] = []; let inserts = 0;
  await page.route("**/rest/v1/**", async route => {
    const request = route.request(); const url = new URL(request.url());
    if (!url.pathname.endsWith("/personal_tasks")) return route.fulfill({ json: [] });
    if (request.method() === "POST") {
      inserts++; await new Promise(resolve => setTimeout(resolve, 200));
      tasks = [{ id: "t1", ...request.postDataJSON(), completed_at: null }];
      return route.fulfill({ status: 201, body: "" });
    }
    if (request.method() === "PATCH") { tasks = tasks.map(task => ({ ...task, ...request.postDataJSON() })); return route.fulfill({ json: { id: "t1" } }); }
    if (request.method() === "DELETE") { tasks = []; return route.fulfill({ json: { id: "t1" } }); }
    if (url.searchParams.get("recurrence")?.startsWith("in.")) return route.fulfill({ json: [] }); // routines, not one-off tasks
    return route.fulfill({ json: url.searchParams.get("completed_at") === "is.null" ? tasks.filter(task => !task.completed_at) : tasks });
  });
  await page.goto("/today");
  await page.getByLabel("Nội dung công việc").fill("Mua sách");
  await page.getByRole("button", { name: "Thêm việc", exact: true }).dblclick();
  const complete = page.getByRole("button", { name: "Hoàn thành: Mua sách" });
  await expect(complete).toBeVisible();
  expect(inserts).toBe(1);
  await expect(page.getByLabel("Nội dung công việc")).toHaveValue("");
  await complete.click();
  await expect(page.getByRole("status").filter({ hasText: "Đã hoàn thành việc." })).toBeVisible();
  await expect(complete).toHaveCount(0);
  await page.getByRole("button", { name: "Hoàn tác", exact: true }).click();
  await expect(complete).toBeVisible();

  await page.goto("/me/organizer");
  await page.getByRole("button", { name: "Sửa", exact: true }).click();
  await page.getByLabel("Tên việc").fill("Mua vở");
  await page.getByRole("button", { name: "Lưu thay đổi", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Mua vở" })).toBeVisible();
  await page.getByRole("button", { name: "Xóa: Mua vở" }).click();
  await page.getByRole("button", { name: "Xóa vĩnh viễn", exact: true }).click();
  await expect(page.getByText("Chưa có việc nào. Viết việc đầu tiên vào ô phía trên rồi bấm dấu cộng.")).toBeVisible();
});

test("privacy screen gathers what each feature shares and stops it in place", async ({ page }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  await page.addInitScript(account => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
  }, user);
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  const kha = "22222222-2222-4222-8222-222222222222";
  const later = new Date(Date.now() + 3_600_000).toISOString();
  let busyShared = true, modeOn = true;
  await page.route("**/rest/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/rpc/list_friend_connections")) return route.fulfill({ json: [{ user_id: kha, display_name: "Kha", username: "kha", status: "accepted", direction: "incoming", created_at: "2026-01-01T00:00:00Z" }] });
    if (path.endsWith("/availability_shares")) return route.fulfill({ json: busyShared ? [{ user_id: kha }] : [] });
    if (path.endsWith("/rpc/set_user_availability_share")) { busyShared = false; return route.fulfill({ json: null }); }
    if (path.endsWith("/rpc/list_blocked_users")) return route.fulfill({ json: [{ user_id: "33333333-3333-4333-8333-333333333333", display_name: "Spam", username: "spam" }] });
    if (path.endsWith("/rpc/list_visible_activity_modes")) return route.fulfill({ json: modeOn ? [{ user_id: user.id, mode: "studying", updated_at: new Date().toISOString(), expires_at: later }] : [] });
    if (path.endsWith("/rpc/set_my_activity_mode")) { modeOn = false; return route.fulfill({ json: null }); }
    if (path.endsWith("/calendar_events")) return route.fulfill({ json: [{ id: "e1", visibility: "selected_friends" }, { id: "e2", visibility: "only_me" }] });
    return route.fulfill({ json: [] });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/me/privacy");
  await expect(page.getByText("1 sự kiện đang hiện cho những người bạn bạn đã chọn")).toBeVisible();
  await expect(page.getByText("Đã chặn 1 người.")).toBeVisible();

  await page.getByRole("button", { name: "Ngừng chia sẻ", exact: true }).click();
  await expect(page.getByText("Bạn không chia sẻ lịch bận/rảnh với ai.")).toBeVisible();
  await page.getByRole("button", { name: "Tắt mode", exact: true }).click();
  await expect(page.getByText("Bạn không bật mode nào.")).toBeVisible();
  expect([busyShared, modeOn]).toEqual([false, false]);
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("search finds a screen by name without marks, and says when nothing matches", async ({ page }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  await page.addInitScript(account => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
  }, user);
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  await page.route("**/rest/v1/**", route => route.fulfill({ json: [] }));
  await page.goto("/today");
  await expect(page.getByRole("heading", { name: "Hôm nay mình có gì?" })).toBeVisible();
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Tìm kiếm" });
  const field = dialog.getByLabel("Từ khóa");
  await expect(field).toBeFocused();
  await field.fill("khong co gi nhu the");
  await expect(dialog.getByText("Không thấy gì khớp.")).toBeVisible();
  await field.fill("thien");
  await field.press("Enter");
  await expect(page).toHaveURL(/\/meditate$/);
  await expect(dialog).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Tìm kiếm" }).click();
  await expect(page.getByRole("dialog", { name: "Tìm kiếm" })).toBeVisible();
});

test("calendar feed link is shown once when created and is revoked from the privacy screen", async ({ page }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  await page.addInitScript(account => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
  }, user);
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  let createdAt: string | null = null;
  await page.route("**/rest/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/calendar_feeds")) return route.fulfill({ json: createdAt ? [{ created_at: createdAt }] : [] });
    if (path.endsWith("/rpc/create_calendar_feed")) { createdAt = "2026-10-07T00:00:00Z"; return route.fulfill({ json: "a".repeat(64) }); }
    if (path.endsWith("/rpc/revoke_calendar_feed")) { createdAt = null; return route.fulfill({ json: null }); }
    return route.fulfill({ json: [] });
  });
  await page.goto("/calendar");
  await page.getByLabel("Nhập, xuất và liên kết lịch").click();
  await page.getByRole("button", { name: "Liên kết lịch", exact: true }).click();
  await page.getByRole("button", { name: "Tạo liên kết lịch", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Liên kết lịch" })).toHaveValue(/\/functions\/v1\/calendar-feed\?token=a{64}$/);
  await expect(page.getByText("Đang có một liên kết")).toHaveCount(0);

  await page.goto("/me/privacy");
  await expect(page.getByText("Một liên kết lịch đang hoạt động.")).toBeVisible();
  await page.getByRole("button", { name: "Thu hồi liên kết", exact: true }).click();
  await expect(page.getByText("Một liên kết lịch đang hoạt động.")).toHaveCount(0);
  expect(createdAt).toBeNull();
});

test("Today gathers what needs an answer and what comes next, each answered in place", async ({ page }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  await page.addInitScript(account => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
  }, user);
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  const kha = "22222222-2222-4222-8222-222222222222";
  const tomorrow = (hour: number) => { const date = new Date(); date.setDate(date.getDate() + 1); date.setHours(hour, 0, 0, 0); return date.toISOString(); };
  const meetup = (id: string, title: string, status: string, start: string | null, end: string | null) => ({ id, organizer_id: kha, title, description: "", status, timezone: "UTC", start_at: start, end_at: end, capacity: null, location_name: null, group_id: null });
  let friendship = "pending", coffee = "pending";
  await page.route("**/rest/v1/**", route => {
    const url = new URL(route.request().url()); const path = url.pathname;
    if (path.endsWith("/rpc/list_friend_connections")) return route.fulfill({ json: [{ user_id: kha, display_name: "Kha", username: "kha", status: friendship, direction: "incoming", created_at: "2026-01-01T00:00:00Z" }] });
    if (path.endsWith("/rpc/respond_friend_request")) { friendship = "accepted"; return route.fulfill({ json: null }); }
    if (path.endsWith("/meetup_invitees")) return route.fulfill({ json: [
      { rsvp_status: coffee, meetup: meetup("m1", "Cà phê sáng", "proposed", null, null) },
      { rsvp_status: "going", meetup: meetup("m2", "Học nhóm", "confirmed", tomorrow(9), tomorrow(11)) },
    ] });
    if (path.endsWith("/rpc/respond_meetup_rsvp")) { coffee = "going"; return route.fulfill({ json: null }); }
    if (path.endsWith("/profiles")) return route.fulfill({ json: { id: user.id, display_name: "Vy", username: "vy", timezone: "UTC", bio: "", birthday: null } });
    if (path.endsWith("/rpc/list_visible_activity_modes")) return route.fulfill({ json: [{ user_id: kha, mode: "studying", updated_at: new Date().toISOString(), expires_at: tomorrow(9) }] });
    return route.fulfill({ json: [] });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/today");

  const next = page.locator("section", { hasText: "Sắp tới" });
  await expect(next.getByRole("link", { name: /Học nhóm/ })).toContainText("Hoạt động");
  await expect(page.getByRole("heading", { name: "Lời mời kết bạn · 1" })).toBeVisible();
  await page.getByRole("button", { name: "Chấp nhận Kha" }).click();
  // The card stays for a moment to offer a first message, with no request left in it.
  await expect(page.getByRole("heading", { name: "Lời mời kết bạn · 0" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Hai bạn đã là bạn bè" })).toBeVisible();

  await page.getByRole("button", { name: "Đi: Cà phê sáng", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Lời mời hoạt động/ })).toHaveCount(0);

  // Habits left the app: Today has no card for them.
  await expect(page.getByRole("heading", { name: /Thói quen/ })).toHaveCount(0);

  // Today keeps to what needs doing: no shortcuts, no groups, no friends' modes (those are on Mode and in the menu).
  for (const gone of ["Lên kế hoạch cùng nhau", "Nhóm của bạn", "Bạn bè lúc này"]) await expect(page.getByText(gone)).toHaveCount(0);
  expect([friendship, coffee]).toEqual(["accepted", "going"]);
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("a task typed with a hashtag gets a label, and the full list groups and filters by it", async ({ page }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  await page.addInitScript(account => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
  }, user);
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  const tasks: Record<string, unknown>[] = [{ id: "t0", title: "Mua vở", priority: "medium", due_at: null, completed_at: null, tags: [] }];
  await page.route("**/rest/v1/**", route => {
    const request = route.request(); const url = new URL(request.url());
    if (!url.pathname.endsWith("/personal_tasks") || url.searchParams.get("recurrence")?.startsWith("in.")) return route.fulfill({ json: [] });
    if (request.method() === "POST") { tasks.push({ id: "t1", completed_at: null, ...request.postDataJSON() }); return route.fulfill({ status: 201, body: "" }); }
    return route.fulfill({ json: tasks });
  });
  await page.goto("/today");
  await page.getByLabel("Nội dung công việc").fill("Nộp bài tập #GiảiTích");
  await page.getByRole("button", { name: "Thêm ngày, giờ, mức ưu tiên" }).click();
  await page.getByLabel("Giờ (tùy chọn)").fill("23:58");
  await page.getByRole("button", { name: "Thêm việc", exact: true }).click();
  await expect(page.getByRole("button", { name: "Hoàn thành: Nộp bài tập" })).toContainText("#giảitích");
  await expect(page.getByRole("button", { name: "Hoàn thành: Nộp bài tập" })).toContainText("23:58");
  expect(tasks[1]).toMatchObject({ title: "Nộp bài tập", tags: ["giảitích"] });
  const due = new Date(tasks[1].due_at as string);
  expect([due.getHours(), due.getMinutes()]).toEqual([23, 58]);

  await page.goto("/me/organizer");
  await expect(page.getByRole("region", { name: "Hôm nay" }).getByRole("heading", { name: "Nộp bài tập" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Không hạn" }).getByRole("heading", { name: "Mua vở" })).toBeVisible();
  await page.getByRole("button", { name: "#giảitích", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Mua vở" })).toHaveCount(0);
  await page.getByRole("button", { name: "Sửa", exact: true }).click();
  await expect(page.getByLabel("Tên việc")).toHaveValue("Nộp bài tập #giảitích");
});

test("the inbox marks everything read at once", async ({ page }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  await page.addInitScript(account => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
  }, user);
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  let unread = 2; const patches: string[] = [];
  await page.route("**/rest/v1/**", route => {
    const request = route.request(); const url = new URL(request.url());
    if (!url.pathname.endsWith("/notifications")) return route.fulfill({ json: [] });
    if (request.method() === "HEAD") return route.fulfill({ headers: { "content-range": `*/${unread}`, "access-control-expose-headers": "content-range", "access-control-allow-origin": "*" } });
    if (request.method() === "PATCH") { unread = 0; patches.push(url.search); return route.fulfill({ status: 204, body: "" }); }
    return route.fulfill({ json: ["n1", "n2"].map(id => ({ id, title: `Thông báo ${id}`, body: "", read_at: null, created_at: "2026-01-01T00:00:00Z", action_path: null })) });
  });
  await page.goto("/notifications");
  await expect(page.getByRole("heading", { name: "Trung tâm thông báo · 2 chưa đọc" })).toBeVisible();
  await page.getByRole("button", { name: "Đánh dấu đã đọc hết" }).click();
  await expect(page.getByRole("heading", { name: "Trung tâm thông báo · 0 chưa đọc" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Đánh dấu đã đọc hết" })).toHaveCount(0);
  expect(patches).toHaveLength(1);
  expect(patches[0]).toContain("read_at=is.null");
  expect(patches[0]).toContain(`user_id=eq.${user.id}`);
  expect(patches[0]).not.toContain("id=eq.n");
});

test("Today offers to install the app when the browser can, once, and stays quiet after a dismissal", async ({ page }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  await page.addInitScript(account => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
  }, user);
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  await page.route("**/rest/v1/**", route => route.fulfill({ json: [] }));
  // What Chrome does when the app can be installed.
  const offer = () => page.evaluate(() => {
    const event = Object.assign(new Event("beforeinstallprompt"), { prompt: () => { (window as unknown as { asked: number }).asked = ((window as unknown as { asked?: number }).asked ?? 0) + 1; return Promise.resolve(); } });
    window.dispatchEvent(event);
  });
  await page.goto("/today");
  const card = page.getByRole("heading", { name: "Cài ứng dụng lên màn hình chính" });
  await expect(page.getByRole("heading", { name: "Hôm nay mình có gì?" })).toBeVisible();
  await expect(card).toHaveCount(0);

  await offer();
  await page.getByRole("button", { name: "Cài đặt", exact: true }).click();
  expect(await page.evaluate(() => (window as unknown as { asked: number }).asked)).toBe(1);
  await expect(card).toHaveCount(0);

  await offer();
  await expect(card).toBeVisible();
  await page.getByRole("button", { name: "Ẩn gợi ý cài đặt" }).click();
  await expect(card).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Hôm nay mình có gì?" })).toBeVisible();
  await offer();
  await expect(card).toHaveCount(0);
});

test("Mode: friends ranked by what matters now, each with the reason", async ({ page }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  await page.addInitScript(account => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
  }, user);
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  const id = (digit: number) => `${String(digit).repeat(8)}-2222-4222-8222-222222222222`;
  const kha = id(2), lan = id(3), bao = id(4), thu = id(5);
  const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
  const friend = (userId: string, name: string) => ({ user_id: userId, display_name: name, username: null, status: "accepted", direction: "incoming", created_at: "2026-01-01T00:00:00Z" });
  let mine: string | null = null, pinned: string[] = [];
  const calls: { p_mode: string | null; p_minutes: number }[] = [];
  await page.route("**/rest/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/rpc/list_friend_connections")) return route.fulfill({ json: [friend(thu, "Thu"), friend(bao, "Bảo"), friend(lan, "Lan"), friend(kha, "Kha")] });
    if (path.endsWith("/rpc/list_visible_activity_modes")) return route.fulfill({ json: [
      { user_id: lan, mode: "gaming", updated_at: at(-60), expires_at: at(60) },
      { user_id: bao, mode: "studying", updated_at: at(-60), expires_at: at(20) },
      ...(mine ? [{ user_id: user.id, mode: mine, updated_at: at(0), expires_at: at(60) }] : []),
    ] });
    if (path.endsWith("/rpc/set_my_activity_mode")) { calls.push(route.request().postDataJSON()); mine = calls.at(-1)!.p_mode; return route.fulfill({ json: null }); }
    // Kha: three unread messages. Meetups are not asked from this screen.
    if (path.endsWith("/rpc/list_conversations")) return route.fulfill({ json: [{ id: "c1", kind: "direct", title: "Kha", other_user_id: kha, group_id: null, last_message_at: at(-60), last_message_body: "Tối nay nhé", unread_count: 3, recent_messages: 12 }] });
    if (path.endsWith("/meetup_invitees")) return route.fulfill({ json: [{ rsvp_status: "going", meetup: { id: "m1", organizer_id: kha, title: "Ăn tối", description: "", status: "confirmed", timezone: "UTC", start_at: at(240), end_at: at(360), capacity: null, location_name: null, group_id: null } }] });
    if (path.endsWith("/rpc/list_meetup_participants")) return route.fulfill({ json: [{ user_id: kha, display_name: "Kha", username: null, rsvp_status: "going" }, { user_id: user.id, display_name: "Vy", username: null, rsvp_status: "going" }] });
    if (path.endsWith("/friend_pins")) return route.fulfill({ json: pinned.map(friendId => ({ friend_id: friendId })) });
    if (path.endsWith("/rpc/set_friend_pin")) { const body = route.request().postDataJSON(); pinned = body.p_pinned ? [...pinned, body.p_friend_id] : pinned.filter(item => item !== body.p_friend_id); return route.fulfill({ json: null }); }
    return route.fulfill({ json: [] });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  // The app opens on Mode: friends with a mode on, at a glance and in ranked order, then the user's own mode.
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Mọi người đang làm gì?" })).toBeVisible();
  await expect(page.getByText("2/4 bạn đang bật mode")).toBeVisible();
  const tabs = page.getByRole("navigation", { name: "Điều hướng chính" }).getByRole("link");
  await expect(tabs.nth(0)).toHaveText("Mode");
  await expect(tabs.nth(0)).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("region", { name: "Mọi người" }).getByRole("listitem")).toHaveText([/Bảo/, /Lan/]);

  // The board of every friend is one tap away.
  await page.getByRole("link", { name: "Xem tất cả bạn bè (4)" }).click();
  await expect(page).toHaveURL(/\/mode$/);
  await expect(page.getByRole("heading", { name: "Tất cả bạn bè", level: 1 })).toBeVisible();

  // The friends who matter now are on the first screen, in order, each with the reason.
  // Mode stays alive behind this screen (a kept bottom-bar screen); only the shown screen counts.
  const shown = page.locator("main [data-page]:not([hidden])");
  const top = shown.locator('section[aria-label="Nổi bật"] > ul > li');
  await expect(top).toHaveText([/Kha/]);
  await expect(top.nth(0)).toBeInViewport();
  await expect(top.nth(0).getByRole("link", { name: "3 tin chưa đọc" })).toHaveAttribute("href", "/chat/c1");
  await expect(top.nth(0).getByRole("link", { name: "Nhắn tin cho Kha" })).toHaveAttribute("href", `/chat/with/${kha}`);
  const rows = shown.locator('section[aria-label="Mọi người"] > ul > li');
  await expect(rows).toHaveText([/Bảo.*Học bài · còn 20 phút/, /Lan.*Chơi game/, /Thu.*Chưa bật mode/]);

  // A pin beats the score.
  await page.getByRole("button", { name: "Ghim Thu" }).click();
  await expect(top).toHaveText([/Thu/, /Kha/]);
  await expect(page.getByRole("button", { name: "Bỏ ghim Thu" })).toHaveAttribute("aria-pressed", "true");
  expect(pinned).toEqual([thu]);

  // An activity chip narrows the list to it.
  const filters = page.getByRole("group", { name: "Lọc bạn bè" });
  await filters.getByRole("button", { name: "Học bài · 1" }).click();
  await expect(top).toHaveCount(0);
  await expect(rows).toHaveText([/Bảo/]);
  await filters.getByRole("button", { name: "Tất cả" }).click();
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  // The user's own mode, back on the Mode screen: one tap to turn one on, the dialog to change it and its duration.
  await page.getByRole("link", { name: "Về Mode" }).click();
  const myMode = page.getByRole("region", { name: "Mode của bạn" });
  await expect(myMode.getByRole("status")).toHaveText("Chưa bật mode");
  await myMode.getByRole("button", { name: "Chơi game" }).click();
  await expect(myMode.getByRole("status")).toHaveText("Chơi game");
  await myMode.getByRole("button", { name: "Đổi mode" }).click();
  const picker = page.getByRole("dialog", { name: "Mode của bạn" });
  // The picker has every activity, in groups; one added to the app after the first six works the same way.
  await expect(picker.getByRole("heading", { name: "Gặp gỡ" })).toBeVisible();
  await picker.getByRole("button", { name: "1 giờ", exact: true }).click();
  await picker.getByRole("button", { name: "Cà phê", exact: true }).click();
  await expect(picker).toHaveCount(0);
  await expect(myMode.getByRole("status")).toHaveText("Cà phê");
  await myMode.getByRole("button", { name: "Tắt mode" }).click();
  await expect(myMode.getByRole("status")).toHaveText("Chưa bật mode");
  expect(calls).toEqual([{ p_mode: "gaming", p_minutes: 120 }, { p_mode: "coffee", p_minutes: 60 }, { p_mode: null, p_minutes: 60 }]);
  // The activities used last come first in the one-tap row.
  await expect(myMode.getByRole("button").first()).toHaveText("Cà phê");
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  // Two taps to any other screen: the Menu, then the screen.
  await page.getByRole("navigation", { name: "Điều hướng chính" }).getByRole("link", { name: "Menu" }).click();
  await page.getByRole("region", { name: "Hằng ngày" }).getByRole("link", { name: "Thiền" }).click();
  await expect(page).toHaveURL(/\/meditate$/);
});

test("moving between bottom-bar screens keeps each screen as it was and slides the new one in", async ({ page }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  await page.addInitScript(account => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
    // Count the screens that slide in; the browser runs the animations as usual.
    const animate = Element.prototype.animate;
    (window as unknown as { slides: string[] }).slides = [];
    Element.prototype.animate = function (this: Element, ...args: Parameters<Element["animate"]>) {
      if (this instanceof HTMLElement && this.dataset.page !== undefined) (window as unknown as { slides: string[] }).slides.push(this.dataset.page);
      return animate.apply(this, args);
    };
  }, user);
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  await page.route("**/rest/v1/**", route => route.fulfill({ json: [] }));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const heading = page.getByRole("heading", { name: "Mọi người đang làm gì?" });
  await expect(heading).toBeVisible();
  await heading.evaluate(node => { node.dataset.mark = "same"; });
  const bar = page.getByRole("navigation", { name: "Điều hướng chính" }).last();
  await bar.getByRole("link", { name: "Lịch" }).click();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(heading).toBeHidden();
  await bar.getByRole("link", { name: "Mode" }).click();
  // The same Mode screen, not a new one: what was on it is still there.
  await expect(page.locator('h1[data-mark="same"]')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { slides: string[] }).slides)).toEqual(["/calendar", "/"]);
});

test("five screens in the bottom bar, every screen in the Menu, and child tabs on their parent", async ({ page }) => {
  await signIn(page);
  await page.route("**/rest/v1/**", route => new URL(route.request().url()).pathname.endsWith("/rpc/my_features")
    ? route.fulfill({ json: ["expenses"] })
    : route.fulfill({ json: [] }));
  await page.goto("/meditate");
  // A desktop: the five screens of the bottom bar first, then the others that stand on their own.
  const sidebar = page.getByRole("complementary").getByRole("navigation", { name: "Điều hướng chính" });
  await expect(sidebar.getByRole("link")).toHaveText(["Mode", "Lịch", "Trò chuyện", "Thiền", "Quan hệ", "Nhóm", "Tiến Lên", "Góp ý admin", "Menu"]);
  // The inbox and the person's own screens are in the top right corner on every screen.
  await expect(page.getByRole("link", { name: "Thông báo", exact: true })).toBeVisible();
  await expect(page.getByLabel("Tài khoản và cài đặt")).toBeVisible();
  // Thiền stands on its own in the sidebar, with its board and hall as tabs on it.
  await expect(sidebar.getByRole("link", { name: "Thiền" })).toHaveAttribute("aria-current", "page");
  const strip = page.getByRole("navigation", { name: "Trong màn này" });
  await expect(strip.getByRole("link")).toHaveText(["Thiền", "Cây ước", "Xếp hạng", "Vinh danh"]);

  const families: [string, string[]][] = [["/timetable", ["Lịch", "Thời khóa biểu", "Chia sẻ lịch"]], ["/me/privacy", ["Hồ sơ", "Quyền riêng tư", "Cài đặt"]]];
  for (const [path, tabs] of families) {
    await page.goto(path);
    await expect(strip.getByRole("link")).toHaveText(tabs);
  }
  // A screen without children has no strip, and neither have Mode and its two screens (they link to each other).
  await page.goto("/groups");
  await expect(strip).toHaveCount(0);
  for (const path of ["/", "/mode", "/moments"]) {
    await page.goto(path);
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(strip).toHaveCount(0);
  }

  // A phone: five screens at the bottom, each on one line, also on the narrowest phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/groups");
  const bar = page.getByRole("navigation", { name: "Điều hướng chính" }).last();
  await expect(bar.getByRole("link")).toHaveText(["Mode", "Lịch", "Trò chuyện", "Menu"]);
  await expect(bar.getByRole("button", { name: "Chụp ảnh và đăng khoảnh khắc" })).toBeVisible();
  // "Nhóm" is reached through the Menu, so the Menu is the lit tab.
  await expect(bar.getByRole("link", { name: "Menu" })).toHaveAttribute("aria-current", "true");
  await expect(strip).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Thông báo", exact: true })).toBeVisible();
  await expect(page.getByLabel("Tài khoản và cài đặt")).toBeVisible();
  await page.goto("/timetable");
  // Thời khóa biểu sits under Lịch, so the calendar tab stays lit.
  await expect(bar.getByRole("link", { name: "Lịch" })).toHaveAttribute("aria-current", "true");

  // The Menu opens every screen directly; the screens with fixed top-bar buttons stay in those controls.
  await bar.getByRole("link", { name: "Menu" }).click();
  await expect(page.getByRole("heading", { name: "Menu", level: 1 })).toBeVisible();
  await expect(bar.getByRole("link", { name: "Menu" })).toHaveAttribute("aria-current", "page");
  const part = (name: string) => page.getByRole("region", { name }).getByRole("link");
  await expect(part("Hằng ngày")).toHaveText(["Mode", "Mọi người", "Khoảnh khắc", "Thiền", "Cây ước", "Xếp hạng", "Vinh danh"]);
  await expect(part("Kế hoạch")).toHaveText(["Lịch", "Thời khóa biểu", "Chia sẻ lịch"]);
  await expect(part("Cùng nhau")).toHaveText(["Trò chuyện", "Quan hệ", "Bạn bè", "Nhóm", "Tiến Lên", "Góp ý admin"]);
  await page.getByRole("region", { name: "Cùng nhau" }).getByRole("link", { name: "Quan hệ" }).click();
  await expect(page.getByRole("navigation", { name: "Trong màn này" }).getByRole("link")).toHaveText(["Quan hệ", "Bạn bè"]);
  await expect(page.getByRole("region", { name: "Của bạn" })).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 700 });
  // Measured until the layout has settled after the resize.
  await expect.poll(() => bar.locator(":scope > a, :scope > button").evaluateAll(items => items.every(item => item.scrollWidth <= item.clientWidth && item.getBoundingClientRect().height < 60))).toBe(true);
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("navigation", { name: "Trong màn này" }).getByRole("link", { name: "Bạn bè" }).click();
  await expect(page.getByRole("heading", { name: "Bạn bè", level: 1 })).toBeVisible();
});

test("Today has shortcuts to the screens a person uses most, and they choose which", async ({ page }) => {
  await signIn(page);
  await page.route("**/rest/v1/**", route => route.fulfill({ json: [] }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/today");
  const card = page.locator("section").filter({ has: page.getByRole("heading", { name: "Lối tắt" }) });
  await expect(card.getByRole("link")).toHaveText(["Lịch", "Bạn bè", "Thiền", "Nhóm"]);

  // "Sửa" lists every screen; the ticked ones are the shortcuts, in the order they were chosen.
  await card.getByRole("button", { name: "Sửa" }).click();
  await expect(card.getByRole("button", { name: "Lịch", exact: true })).toHaveAttribute("aria-pressed", "true");
  await card.getByRole("button", { name: "Thiền", exact: true }).click();
  await card.getByRole("button", { name: "Trò chuyện", exact: true }).click();
  await card.getByRole("button", { name: "Xong" }).click();
  await expect(card.getByRole("link")).toHaveText(["Lịch", "Bạn bè", "Nhóm", "Trò chuyện"]);
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  // The choice is kept on the device, for this account.
  await page.reload();
  await expect(card.getByRole("link")).toHaveText(["Lịch", "Bạn bè", "Nhóm", "Trò chuyện"]);
});

test("friend removal requires confirmation", async ({ page }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  await page.addInitScript(account => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
  }, user);
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  let removed = 0;
  await page.route("**/rest/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/rpc/list_friend_connections")) return route.fulfill({ json: [{ user_id: "22222222-2222-4222-8222-222222222222", display_name: "Kha", username: "kha", status: "accepted", direction: "incoming", created_at: "2026-01-01T00:00:00Z" }] });
    if (path.endsWith("/rpc/remove_friend")) { removed++; return route.fulfill({ json: null }); }
    return route.fulfill({ json: [] });
  });
  await page.goto("/me/friends");
  await expect(page.getByText("Kha", { exact: true })).toBeVisible();
  // Removing a friend is under the "…" menu of their row, and the app asks first in its own dialog.
  const question = page.getByRole("alertdialog", { name: "Xóa bạn?" });
  await page.getByLabel("Thao tác khác với Kha").click();
  await page.getByRole("button", { name: "Xóa bạn" }).click();
  await expect(question).toContainText("Kha sẽ rời danh sách bạn bè của bạn");
  // The safe answer has the focus, so Enter does not remove anyone.
  await expect(question.getByRole("button", { name: "Thôi" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(question).toHaveCount(0);
  expect(removed).toBe(0);
  await page.getByLabel("Thao tác khác với Kha").click();
  await page.getByRole("button", { name: "Xóa bạn" }).click();
  await question.getByRole("button", { name: "Xóa bạn" }).click();
  await expect.poll(() => removed).toBe(1);
  await expect(question).toHaveCount(0);
});

test("a friend link is created, then makes its visitor a friend", async ({ page }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  await page.addInitScript(account => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
  }, user);
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  let claimed = "";
  await page.route("**/rest/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/rpc/create_friend_invite")) return route.fulfill({ json: [{ token: "abc123", expires_at: "2026-10-14T00:00:00Z" }] });
    if (path.endsWith("/rpc/claim_friend_invite")) { claimed = route.request().postDataJSON().p_token; return route.fulfill({ json: "22222222-2222-4222-8222-222222222222" }); }
    return route.fulfill({ json: [] });
  });
  await page.goto("/me/friends");
  await page.getByRole("button", { name: "Tạo liên kết kết bạn" }).click();
  await expect(page.getByLabel("Liên kết kết bạn")).toHaveValue(/\/invite\/friend\/abc123$/);
  await page.goto("/invite/friend/abc123");
  await expect(page.getByRole("heading", { name: "Hai bạn đã là bạn bè" })).toBeVisible();
  expect(claimed).toBe("abc123");
});

test("chat: open a conversation, read it and send one message", async ({ page }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  await page.addInitScript(account => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
  }, user);
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  const messages = [{ id: "m1", sender_id: "22222222-2222-4222-8222-222222222222", sender_name: "Kha", body: "Đi cà phê không?", created_at: "2026-10-07T01:00:00Z" }];
  let sends = 0, reads = 0;
  await page.route("**/rest/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/rpc/list_conversations")) return route.fulfill({ json: [{ id: "c1", kind: "direct", title: "Kha", last_message_at: "2026-10-07T01:00:00Z", last_message_body: messages[messages.length - 1].body, unread_count: reads ? 0 : 1 }] });
    if (path.endsWith("/rpc/list_messages")) return route.fulfill({ json: [...messages].reverse() });
    if (path.endsWith("/rpc/mark_conversation_read")) { reads++; return route.fulfill({ json: null }); }
    if (path.endsWith("/rpc/post_message")) {
      sends++; const sent = route.request().postDataJSON();
      messages.push({ id: sent.p_id, sender_id: user.id, sender_name: "Vy", body: sent.p_body, created_at: new Date().toISOString() });
      return route.fulfill({ json: null });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto("/chat");
  await expect(page.getByLabel("1 tin nhắn chưa đọc").filter({ visible: true })).toHaveCount(1);
  await page.getByRole("link", { name: /Kha/ }).click();
  await expect(page.getByText("Đi cà phê không?").first()).toBeVisible();
  await expect.poll(() => reads).toBeGreaterThan(0);
  await expect(page.getByLabel("1 tin nhắn chưa đọc")).toHaveCount(0);
  await page.getByLabel("Tin nhắn", { exact: true }).fill("Đi chứ");
  await page.getByRole("button", { name: "Gửi tin nhắn" }).click();
  await expect(page.getByText("Đi chứ").first()).toBeVisible();
  await expect(page.getByLabel("Tin nhắn", { exact: true })).toHaveValue("");
  expect(sends).toBe(1);
});

test("timetable: paste two classes and see them by weekday", async ({ page }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  await page.addInitScript(account => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
  }, user);
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  const stored: Record<string, unknown>[] = [];
  await page.route("**/rest/v1/**", route => {
    const request = route.request(); const url = new URL(request.url());
    if (!url.pathname.endsWith("/calendar_events")) return route.fulfill({ json: [] });
    if (request.method() === "POST") { stored.push({ id: `class-${stored.length + 1}`, ...request.postDataJSON() }); return route.fulfill({ status: 201, json: { id: `class-${stored.length}` } }); }
    return route.fulfill({ json: url.searchParams.get("category") === "eq.class" ? stored : [] });
  });
  await page.goto("/timetable");
  await page.getByLabel("Mỗi dòng một lớp").fill("T2 07:30-09:45 Cấu trúc dữ liệu @ B1.02\nT5 13:00-15:15 Toán rời rạc\nT9 sai");
  await expect(page.getByText("2 lớp đọc được, 1 dòng không đọc được: T9 sai.")).toBeVisible();
  await page.getByRole("button", { name: "Thêm 2 lớp" }).click();
  await expect(page.getByText("Đã thêm 2 lớp.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Thứ 2" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Thứ 5" })).toBeVisible();
  await expect(page.getByText("07:30–09:45")).toBeVisible();
  expect(stored).toHaveLength(2);
  expect(stored[0]).toMatchObject({ title: "Cấu trúc dữ liệu", category: "class", place: "B1.02", recurrence_rule: "weekly", visibility: "only_me" });
});

test("free time: shows common slots, names friends whose busy times are unknown, and turns a slot into a proposal", async ({ page }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  const kha = "22222222-2222-4222-8222-222222222222", minhAnh = "33333333-3333-4333-8333-333333333333";
  await page.addInitScript(account => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
  }, user);
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  const made: Record<string, unknown>[] = [], timed: unknown[] = [], invited: unknown[] = [];
  await page.route("**/rest/v1/**", route => {
    const request = route.request(); const path = new URL(request.url()).pathname;
    if (path.endsWith("/rpc/list_friend_connections")) return route.fulfill({ json: [
      { user_id: kha, display_name: "Kha", username: "kha", status: "accepted", direction: "incoming", created_at: "2026-01-01T00:00:00Z" },
      { user_id: minhAnh, display_name: "Minh Anh", username: "minhanh", status: "accepted", direction: "incoming", created_at: "2026-01-01T00:00:00Z" }] });
    if (path.endsWith("/rpc/list_shared_busy")) return request.postDataJSON().p_owner_id === kha
      ? route.fulfill({ json: [] })
      : route.fulfill({ status: 400, json: { message: "availability not shared" } });
    if (path.endsWith("/rpc/create_meetup")) { made.push(request.postDataJSON()); return route.fulfill({ json: "44444444-4444-4444-8444-444444444444" }); }
    if (path.endsWith("/rpc/create_meetup_time_option")) {
      // The first try fails after the meetup was made.
      if (!timed.length) { timed.push(null); return route.fulfill({ status: 400, json: { message: "Máy chủ bận." } }); }
      timed.push(request.postDataJSON()); return route.fulfill({ json: null });
    }
    if (path.endsWith("/rpc/invite_users_to_meetup")) { invited.push(request.postDataJSON()); return route.fulfill({ json: 2 }); }
    return route.fulfill({ json: [] });
  });
  await page.goto("/free-time");
  await page.getByLabel("Kha", { exact: true }).check();
  await page.getByLabel("Minh Anh", { exact: true }).check();
  await page.getByRole("button", { name: "Tìm giờ rảnh" }).click();
  await expect(page.getByText("Chưa rõ lịch của Minh Anh")).toBeVisible();
  await expect(page.getByRole("heading", { name: /Giờ cùng rảnh · [1-9]/ })).toBeVisible();

  // A slot is the start of a proposal: the time and the people are already filled in.
  await page.getByRole("button", { name: /^Rủ mọi người,/ }).first().click();
  const propose = page.getByRole("dialog", { name: "Rủ mọi người" });
  await expect(propose).toContainText("Mời: Kha, Minh Anh");
  await propose.getByLabel("Tên hoạt động").fill("Cà phê");
  await propose.getByRole("button", { name: "Tạo và mời" }).click();
  await expect(propose.getByRole("alert")).toHaveText("Máy chủ bận.");
  // Trying again goes on with the meetup that was made; it does not make a second one.
  await propose.getByRole("button", { name: "Tạo và mời" }).click();
  await expect(page).toHaveURL(/\/meetups\/44444444-4444-4444-8444-444444444444$/);
  expect(made).toHaveLength(1);
  expect(made[0]).toMatchObject({ p_title: "Cà phê", p_group_id: null });
  const option = timed[1] as { p_meetup_id: string; p_starts_at: string; p_ends_at: string };
  expect(option.p_meetup_id).toBe("44444444-4444-4444-8444-444444444444");
  expect(Date.parse(option.p_ends_at) - Date.parse(option.p_starts_at)).toBe(60 * 60_000);
  expect(invited).toEqual([{ p_meetup_id: "44444444-4444-4444-8444-444444444444", p_user_ids: [kha, minhAnh] }]);
});

for (const width of [320, 390, 768, 1280]) {
  test(`landing and login fit viewport ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 }); await loggedOut(page);
    for (const route of ["/", "/login"]) {
      await page.goto(route);
      await expect(page.getByRole("heading").first()).toBeVisible();
      await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  });
}

test("iPhone keyboard: the bottom bar comes back only once the keyboard has gone, and a screen iOS 26 leaves stuck is measured again", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // The visible part of the screen as iOS reports it, set by the test: how much the keyboard covers, and where it starts.
  await page.addInitScript(() => {
    const state = { covered: 0, top: 0 };
    (window as unknown as { fakeViewport: typeof state }).fakeViewport = state;
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", { get: () => window.innerHeight - state.covered });
    Object.defineProperty(viewport, "offsetTop", { get: () => state.top });
  });
  await signIn(page);
  await page.goto("/");
  const bar = page.getByRole("navigation", { name: "Điều hướng chính" });
  await expect(bar).toBeVisible();
  const setViewport = (covered: number, top: number) => page.evaluate(([covered, top]) => {
    Object.assign((window as unknown as { fakeViewport: object }).fakeViewport, { covered, top });
    window.visualViewport!.dispatchEvent(new Event("resize"));
  }, [covered, top]);

  // The keyboard comes up for a field, then the field lets go and the keyboard slides away for a while.
  await page.evaluate(() => { const field = document.createElement("input"); field.id = "probe"; document.body.append(field); field.focus(); });
  await setViewport(340, 0);
  await expect(bar).toBeHidden();
  await page.evaluate(() => (document.getElementById("probe") as HTMLInputElement).blur());
  // Past the first check (320ms) and well before the 1.2s at which the bar comes back anyway: still away.
  await page.waitForTimeout(400);
  await expect(bar).toBeHidden();
  // Gone: the bar is back.
  await setViewport(0, 0);
  await expect(bar).toBeVisible();

  // iOS 26 leaves the visible part where the keyboard pushed it: the shell is taken out of the layout and put back once.
  await page.evaluate(() => {
    const shell = document.querySelector("main")!.parentElement!;
    (window as unknown as { flips: number }).flips = 0;
    new MutationObserver(records => { for (const record of records) if (record.oldValue?.includes("display: none")) (window as unknown as { flips: number }).flips += 1; })
      .observe(shell, { attributes: true, attributeFilter: ["style"], attributeOldValue: true });
  });
  // The page has finished growing (parts of Home come in late on a busy dev server, and the browser keeps the place then).
  await expect.poll(async () => {
    const first = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.waitForTimeout(300);
    return first === await page.evaluate(() => document.documentElement.scrollHeight);
  }).toBe(true);
  // Read further down, then iOS leaves the screen stuck: measured again once, and the page stays where it was read.
  const moved = await page.evaluate(async () => {
    window.scrollTo(0, 300);
    const before = window.scrollY;
    Object.assign((window as unknown as { fakeViewport: object }).fakeViewport, { covered: 0, top: 300 });
    window.visualViewport!.dispatchEvent(new Event("resize"));
    for (let waited = 0; waited < 3000 && !(window as unknown as { flips: number }).flips; waited += 50) await new Promise(done => setTimeout(done, 50));
    return { before, after: window.scrollY, flips: (window as unknown as { flips: number }).flips };
  });
  expect(moved.flips).toBeGreaterThan(0);
  expect(moved.before).toBeGreaterThan(0);
  expect(moved.after).toBe(moved.before);
  await expect(page.locator("main")).toBeVisible();
  await expect(bar).toBeVisible();
});

test("mobile chat keyboard interaction on iPhone 14 (390x844) and iPhone 15 Pro (393x852): shell bars hide, window scroll remains 0, composer stays docked at visual viewport bottom", async ({ page }) => {
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "vy@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  await page.addInitScript(account => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "mock-token", refresh_token: "mock-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: account }));
    const state = { covered: 0, top: 0 };
    (window as unknown as { fakeViewport: typeof state }).fakeViewport = state;
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", { get: () => window.innerHeight - state.covered });
    Object.defineProperty(viewport, "offsetTop", { get: () => state.top });
  }, user);
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  const messages = [{ id: "m1", sender_id: "22222222-2222-4222-8222-222222222222", sender_name: "Kha", body: "Xin chào", created_at: "2026-10-07T01:00:00Z" }];
  await page.route("**/rest/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/rpc/list_conversations")) return route.fulfill({ json: [{ id: "c1", kind: "direct", title: "Kha", last_message_at: "2026-10-07T01:00:00Z", last_message_body: "Xin chào", unread_count: 0 }] });
    if (path.endsWith("/rpc/list_messages")) return route.fulfill({ json: messages });
    return route.fulfill({ json: [] });
  });

  const setViewport = (covered: number, top: number) => page.evaluate(([covered, top]) => {
    Object.assign((window as unknown as { fakeViewport: object }).fakeViewport, { covered, top });
    window.visualViewport!.dispatchEvent(new Event("resize"));
  }, [covered, top]);

  for (const { width, height } of [{ width: 390, height: 844 }, { width: 393, height: 852 }]) {
    await page.setViewportSize({ width, height });
    await page.goto("/chat/c1");
    await setViewport(0, 0);

    // Shell top bar and mobile nav must be hidden in an open mobile chat
    await expect(page.locator(".app-mobile-nav")).toBeHidden();
    await expect(page.locator(".shell-top")).toBeHidden();

    const box = page.getByRole("textbox", { name: "Tin nhắn" });
    await expect(box).toBeVisible();

    // Verify initial layout: scroll at 0, header at 0, composer docked at bottom
    const getMetrics = () => page.evaluate(() => {
      const head = document.querySelector(".chat-pane-head")?.getBoundingClientRect();
      const comp = document.querySelector(".chat-composer")?.getBoundingClientRect();
      return {
        scrollY: window.scrollY,
        headTop: head ? Math.round(head.top) : null,
        headBottom: head ? Math.round(head.bottom) : null,
        compTop: comp ? Math.round(comp.top) : null,
        compBottom: comp ? Math.round(comp.bottom) : null,
      };
    });

    let m = await getMetrics();
    expect(m.scrollY).toBe(0);
    expect(m.headTop).toBe(0);
    expect(m.compBottom).toBe(height);
    expect(m.compTop!).toBeGreaterThan(m.headBottom!);

    // Focus composer: page scroll must not shift (scrollY === 0)
    await box.focus();
    m = await getMetrics();
    expect(m.scrollY).toBe(0);
    expect(m.headTop).toBe(0);

    // Keyboard appears (336px covered)
    await setViewport(336, 0);
    await expect.poll(() => getMetrics().then(metric => metric.compBottom)).toBe(height - 336);

    m = await getMetrics();
    expect(m.scrollY).toBe(0);
    expect(m.headTop).toBe(0);
    expect(m.compTop!).toBeGreaterThan(m.headBottom!);

    // Blur / keyboard dismissal
    await box.blur();
    await setViewport(0, 0);
    await expect.poll(() => getMetrics().then(metric => metric.compBottom)).toBe(height);
    m = await getMetrics();
    expect(m.scrollY).toBe(0);
    expect(m.headTop).toBe(0);
  }
});

test("iPhone keyboard: a dialog with fields stays in the part of the screen the keyboard leaves, even when iOS has slid the screen up", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const state = { covered: 0, top: 0 };
    (window as unknown as { fakeViewport: typeof state }).fakeViewport = state;
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", { get: () => window.innerHeight - state.covered });
    Object.defineProperty(viewport, "offsetTop", { get: () => state.top });
  });
  await signIn(page);
  await page.route("**/rest/v1/**", route => route.fulfill({ json: [] }));
  await page.goto("/calendar");
  await page.getByRole("button", { name: "Thêm sự kiện", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Thêm sự kiện" });
  await expect(page.getByLabel("Tên sự kiện")).toBeFocused();
  const setViewport = (covered: number, top: number) => page.evaluate(([covered, top]) => {
    Object.assign((window as unknown as { fakeViewport: object }).fakeViewport, { covered, top });
    window.visualViewport!.dispatchEvent(new Event("resize"));
  }, [covered, top]);
  /** The dialog's top and bottom, and the visible part of the screen, in the page's coordinates. */
  const placed = async () => {
    const box = (await dialog.boundingBox())!;
    const seen = await page.evaluate(() => { const state = (window as unknown as { fakeViewport: { covered: number; top: number } }).fakeViewport; return { top: state.top, bottom: state.top + innerHeight - state.covered }; });
    return box.y >= seen.top - 1 && box.y + box.height <= seen.bottom + 1;
  };
  for (const [covered, top] of [[340, 0], [340, 120]] as const) {
    await setViewport(covered, top);
    await expect.poll(placed, { message: `keyboard ${covered}px, screen slid ${top}px` }).toBe(true);
  }
  // The keyboard goes: the dialog is in the middle of the whole screen again.
  await setViewport(0, 0);
  await expect.poll(async () => { const box = (await dialog.boundingBox())!; return Math.abs(box.y + box.height / 2 - 422) < 2; }).toBe(true);
});

test("typing on a page: the field stays under the finger (the top bar stays), and only the bottom bar steps aside", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.route("**/rest/v1/**", route => route.fulfill({ json: [] }));
  for (const [path, field] of [["/me", page.getByLabel("Tên hiển thị").first()], ["/groups", page.locator("main input").first()]] as const) {
    await page.goto(path);
    await expect(field).toBeVisible();
    const before = (await field.boundingBox())!.y;
    await field.focus();
    await expect(page.locator(".app-mobile-nav")).toBeHidden();
    await expect(page.locator(".shell-top")).toBeVisible();
    expect(Math.abs((await field.boundingBox())!.y - before), path).toBeLessThan(2);
  }
});

// The list scrolls with the page since 2026-11-28 (e2e/chat-list.spec.ts), as the other screens do while typing.
test("typing in the chat list's search on a phone: the field stays under the finger, and only the bottom bar steps aside", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const rows = Array.from({ length: 8 }, (_, index) => ({ id: `c${index}`, kind: "group", title: `Nhóm ${index}`, other_user_id: null, group_id: `g${index}`,
    last_message_at: new Date(Date.now() - index * 60_000).toISOString(), last_message_body: "Chào", unread_count: 0, recent_messages: 1, closes_at: null, closed: false,
    source_kind: null, source_id: null, owner_id: null, muted: false, muted_until: null }));
  await page.route("**/rest/v1/**", route => new URL(route.request().url()).pathname.endsWith("/rpc/list_conversations") ? route.fulfill({ json: rows }) : route.fulfill({ json: [] }));
  await page.goto("/chat");
  const field = page.getByPlaceholder("Tìm cuộc trò chuyện");
  await expect(field).toBeVisible();
  const before = (await field.boundingBox())!.y;
  await field.focus();
  await expect(page.locator(".app-mobile-nav")).toBeHidden();
  expect(Math.abs((await field.boundingBox())!.y - before)).toBeLessThan(2);
  await expect(page.locator(".shell-top")).toBeVisible();
});

test("the chat list's search finds a name typed without its marks, as Messenger does", async ({ page }) => {
  await signIn(page);
  const names = ["Dũng", "Nguyễn Đức Anh", "Lớp KTPM", "Chi", "Bình", "Kha"];
  const rows = names.map((title, index) => ({ id: `c${index}`, kind: "group", title, other_user_id: null, group_id: `g${index}`, last_message_at: new Date(Date.now() - index * 60_000).toISOString(),
    last_message_body: "Chào", unread_count: 0, recent_messages: 1, closes_at: null, closed: false, source_kind: null, source_id: null, owner_id: null, muted: false, muted_until: null }));
  await page.route("**/rest/v1/**", route => new URL(route.request().url()).pathname.endsWith("/rpc/list_conversations") ? route.fulfill({ json: rows }) : route.fulfill({ json: [] }));
  await page.goto("/chat");
  const search = page.getByPlaceholder("Tìm cuộc trò chuyện");
  await search.fill("dung");
  await expect(page.locator("main a[href^='/chat/c']")).toHaveText([/Dũng/]);
  await search.fill("duc anh");
  await expect(page.locator("main a[href^='/chat/c']")).toHaveText([/Nguyễn Đức Anh/]);
  await search.fill("lop");
  await expect(page.locator("main a[href^='/chat/c']")).toHaveText([/Lớp KTPM/]);
});
