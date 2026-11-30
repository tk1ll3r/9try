import { expect, test, type Page } from "@playwright/test";
import { signIn, user } from "./signedIn";

const lan = "33333333-3333-4333-8333-333333333333";
const kha = "44444444-4444-4444-8444-444444444444";
const friend = (id: string, name: string) => ({ user_id: id, display_name: name, username: name.toLowerCase(), avatar_url: null, status: "accepted", direction: "incoming", created_at: "2026-01-01T00:00:00Z" });

/** A small server: one sit, counted from the beats this test sends; Lan (Thích Tâm An) sitting, Kha online. */
async function server(page: Page) {
  const calls: { name: string; body: Record<string, unknown> }[] = [];
  let credited = 0, state: "focus" | "paused" | "ended" | null = null;
  const now = () => new Date().toISOString();
  await page.route("**/rest/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    const name = path.split("/rpc/")[1];
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    if (name) calls.push({ name, body });
    if (name === "meditation_start") { state = "focus"; return route.fulfill({ json: { session_id: body.p_id, started_at: now(), server_now: now() } }); }
    if (name === "meditation_beat") { if (body.p_state === "focus" && state === "focus") credited += 30; state = body.p_state as "focus"; return route.fulfill({ json: { state, credited_seconds: credited, planned_seconds: 600, done: false, server_now: now() } }); }
    if (name === "meditation_end") { state = "ended"; return route.fulfill({ json: { credited_seconds: credited, planned_seconds: 600, completed: false, today_seconds: credited, streak: 3, rank_before: 4, rank_after: 2, new_badges: ["streak_3"], level_before: 2, level_after: 3, needs_name: true } }); }
    if (name === "suggest_dharma_names") return route.fulfill({ json: ["Thích Minh An", "Thích Huệ Liên", "Thích Đạo Hạnh"] });
    if (name === "take_dharma_name") return route.fulfill({ json: body.p_name });
    if (name === "list_friend_connections") return route.fulfill({ json: [friend(lan, "Lan"), friend(kha, "Kha")] });
    if (name === "list_friend_presence") return route.fulfill({ json: [{ user_id: kha, state: "active", last_active_at: null }, { user_id: lan, state: "active", last_active_at: null }] });
    if (name === "meditation_current") return route.fulfill({ json: null });
    if (name === "get_meditation_profile") return route.fulfill({ json: { today_seconds: credited, week_seconds: credited, total_seconds: 6_000 + credited, sessions: 1, streak: 3, rank_today: 2, badges: ["first_sit"], on_board: true, level: 2, dharma_name: null, next_level_seconds: 1_200 - credited } });
    if (name === "list_meditation_room") return route.fulfill({ json: [{ user_id: lan, display_name: "Lan", avatar_url: null, state: "focus", started_at: now(), live_since: now(), credited_seconds: 120, planned_seconds: 1200, is_me: false, server_now: now(), level: 3, dharma_name: "Thích Tâm An" }] });
    if (name === "list_meditation_board") return route.fulfill({ json: [
      { rank: 1, user_id: lan, display_name: "Lan", username: "lan", avatar_url: null, seconds: 900, streak: 5, live_state: "focus", live_since: now(), live_left: 600, is_me: false, server_now: now(), level: 3, dharma_name: "Thích Tâm An" },
      { rank: 2, user_id: user.id, display_name: "Vy", username: "vy", avatar_url: null, seconds: credited, streak: 3, live_state: null, live_since: null, live_left: null, is_me: true, server_now: now(), level: 3, dharma_name: "Thích Minh An" },
    ] });
    if (name === "get_meditation_hall") return route.fulfill({ json: { honors: [{ period: "week", period_start: "2026-10-26", rank: 1, user_id: lan, name: "Lan", avatar_url: null, seconds: 5400 }], records: { total: { user_id: lan, name: "Lan", avatar_url: null, seconds: 36000 }, day: null, sit: null },
      sangha: [{ user_id: lan, name: "Lan", avatar_url: null, dharma_name: "Thích Tâm An", level: 5, seconds: 36000 }], server_now: now() } });
    return route.fulfill({ json: [] });
  });
  return calls;
}

test("Thiền is one room: the halo, who sits and who is online, a sit under the halo, then a Dharma name", async ({ page }, testInfo) => {
  await signIn(page);
  const calls = await server(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/meditate");
  await expect(page.getByRole("heading", { name: "Thiền", level: 1 })).toBeVisible();
  await expect(page.getByRole("img", { name: "Hào quang · 1 người đang thiền" })).toBeVisible();
  const sitting = page.getByRole("list", { name: "Đang thiền" });
  await expect(sitting).toContainText("Thích Tâm An");
  await expect(sitting).toContainText("Lan");
  // Lan sits, so only Kha is "online, not meditating".
  await expect(page.getByRole("list", { name: "Đang online" }).getByRole("listitem")).toHaveCount(1);
  await expect(page.getByRole("list", { name: "Đang online" })).toContainText("Kha");
  await expect(page.getByText("Còn 20 phút nữa để quy y Tam bảo")).toBeVisible();
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("meditate-room.png"), fullPage: true });

  // Thiền left the bottom bar (2026-11-11): it is reached from Mode and the Menu, which is lit here.
  const bar = page.getByRole("navigation", { name: "Điều hướng chính" }).last();
  await expect(bar.getByRole("link")).toHaveText(["Mode", "Lịch", "Trò chuyện", "Menu"]);
  await expect(bar.getByRole("link", { name: "Menu" })).toHaveAttribute("aria-current", "true");

  await page.getByRole("button", { name: "5 phút", exact: true }).click();
  await page.getByRole("button", { name: "Vào thiền" }).click();
  await expect(page).toHaveURL(/\/meditate\/session$/);
  await expect(page.getByRole("img", { name: /^Hào quang/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Cùng thiền" })).toContainText("Thích Tâm An");
  expect(calls.find(call => call.name === "meditation_start")?.body.p_planned_seconds).toBe(300);
  await page.screenshot({ path: testInfo.outputPath("meditate-session.png") });

  // Leaving the app pauses at once; a long absence asks before going on.
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.getByRole("dialog", { name: "Phiên thiền đang tạm dừng" })).toBeVisible();
  await page.getByRole("button", { name: "Tiếp tục" }).click();
  await expect.poll(() => calls.filter(call => call.name === "meditation_beat").map(call => call.body.p_state)).toContain("focus");

  // Ending is a long press, or Enter for a keyboard. Two hours reached: Quy y Tam bảo, and a name to choose.
  await page.getByRole("button", { name: "Giữ để kết thúc" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "Kết quả phiên thiền" })).toBeVisible();
  await expect(page.getByText("3 ngày liền")).toBeVisible();
  await expect(page.getByText("↑2")).toBeVisible();
  await expect(page.getByRole("region", { name: "Lên bậc" })).toContainText("bạn quy y Tam bảo và nhận pháp danh");
  await page.screenshot({ path: testInfo.outputPath("meditate-summary.png") });
  await page.getByRole("button", { name: "Chọn pháp danh" }).click();
  const naming = page.getByRole("dialog", { name: "Chọn pháp danh" });
  // A name of one's own after "Thích": a rude word is refused before it reaches the server; a fine one is shown as it will be.
  await naming.getByLabel("Pháp danh của bạn").fill("tâm đéo");
  await expect(naming.getByText("Pháp danh này không dùng được. Hãy đặt tên khác.")).toBeVisible();
  await expect(naming.getByRole("button", { name: "Đặt tên này" })).toBeDisabled();
  await naming.getByLabel("Pháp danh của bạn").fill("  nguyên   hải ");
  await expect(naming.getByText("Thích Nguyên Hải", { exact: true })).toBeVisible();
  await expect(naming.getByRole("button", { name: "Đặt tên này" })).toBeEnabled();
  await naming.getByRole("button", { name: "Thích Minh An" }).click();
  await expect(naming.getByLabel("Pháp danh của bạn")).toHaveValue("Minh An");
  await page.screenshot({ path: testInfo.outputPath("meditate-name.png") });
  await naming.getByRole("button", { name: "Đặt tên này" }).click();
  await naming.getByRole("button", { name: "Nhận pháp danh" }).click();
  await expect.poll(() => calls.find(call => call.name === "take_dharma_name")?.body).toEqual({ p_name: "Thích Minh An" });
  const done = page.getByRole("dialog", { name: "Lễ quy y" });
  await expect(done.getByText("Thích Minh An")).toBeVisible();
  await done.getByRole("button", { name: "Xong" }).click();
  await expect(done).toBeHidden();

  await page.getByRole("link", { name: "Xếp hạng" }).click();
  await expect(page).toHaveURL(/\/meditate\/board$/);
  await expect(page.getByRole("region", { name: "Dẫn đầu" })).toContainText("Thích Tâm An");
  await expect(page.getByRole("list", { name: "Bảng xếp hạng" }).getByRole("listitem")).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath("meditate-board.png") });
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.getByRole("navigation", { name: "Trong màn này" }).getByRole("link", { name: "Vinh danh" }).click();
  await expect(page.getByRole("heading", { name: "Bảng vinh danh" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Tăng đoàn" })).toContainText("Thích Tâm An");
  await expect(page.getByRole("region", { name: "Quán quân" })).toContainText("Lan");
  await page.screenshot({ path: testInfo.outputPath("meditate-hall.png") });
});

test("the shared room's old address leads to the Thiền tab", async ({ page }) => {
  await signIn(page);
  await server(page);
  await page.goto("/meditate/room/chung");
  await expect(page).toHaveURL(/\/meditate$/);
  await expect(page.getByRole("img", { name: /^Hào quang/ })).toBeVisible();
});
