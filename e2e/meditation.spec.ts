import { expect, test, type Page } from "@playwright/test";
import { signIn, user } from "./signedIn";

const lan = "33333333-3333-4333-8333-333333333333";

/** A small server: one sit, counted from the beats this test sends, and a board with Lan sitting. */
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
    if (name === "meditation_end") { state = "ended"; return route.fulfill({ json: { credited_seconds: credited, planned_seconds: 600, completed: false, today_seconds: credited, streak: 3, rank_before: 4, rank_after: 2, new_badges: ["streak_3"] } }); }
    if (name === "meditation_current") return route.fulfill({ json: null });
    if (name === "get_meditation_profile") return route.fulfill({ json: { today_seconds: credited, week_seconds: credited, total_seconds: credited, sessions: 1, streak: 3, rank_today: 2, badges: ["first_sit"], on_board: true } });
    if (name === "list_meditation_room") return route.fulfill({ json: [{ user_id: lan, display_name: "Lan", avatar_url: null, state: "focus", started_at: now(), live_since: now(), credited_seconds: 120, planned_seconds: 1200, is_me: false, server_now: now() }] });
    if (name === "list_meditation_board") return route.fulfill({ json: [
      { rank: 1, user_id: lan, display_name: "Lan", username: "lan", avatar_url: null, seconds: 900, streak: 5, live_state: "focus", live_since: now(), live_left: 600, is_me: false, server_now: now() },
      { rank: 2, user_id: user.id, display_name: "Vy", username: "vy", avatar_url: null, seconds: credited, streak: 3, live_state: null, live_since: null, live_left: null, is_me: true, server_now: now() },
    ] });
    if (name === "get_meditation_hall") return route.fulfill({ json: { honors: [{ period: "week", period_start: "2026-10-26", rank: 1, user_id: lan, name: "Lan", avatar_url: null, seconds: 5400 }], records: { total: { user_id: lan, name: "Lan", avatar_url: null, seconds: 36000 }, day: null, sit: null }, server_now: now() } });
    return route.fulfill({ json: [] });
  });
  return calls;
}

test("a sit: start, leave the app, come back, end with a summary, then the board and the hall", async ({ page }, testInfo) => {
  await signIn(page);
  const calls = await server(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/meditate");
  await expect(page.getByRole("heading", { name: "Thiền", level: 1 })).toBeVisible();
  await expect(page.getByText("1 người đang thiền").first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("meditate-home.png") });

  // The centre of the bottom bar is Thiền.
  await expect(page.getByRole("navigation", { name: "Điều hướng chính" }).getByRole("link")).toHaveText(["Mode", "Lịch", "Thiền", "Trò chuyện", "Menu"]);

  await page.getByRole("button", { name: "5 phút", exact: true }).click();
  await page.getByRole("button", { name: "Bắt đầu thiền" }).click();
  await expect(page).toHaveURL(/\/meditate\/session$/);
  await expect(page.getByRole("img", { name: "Hoa sen" })).toBeVisible();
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

  // Ending is a long press, or Enter for a keyboard.
  await page.getByRole("button", { name: "Giữ để kết thúc" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "Kết quả phiên thiền" })).toBeVisible();
  await expect(page.getByText("3 ngày liền")).toBeVisible();
  await expect(page.getByText("↑2")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("meditate-summary.png") });

  await page.getByRole("link", { name: "Xếp hạng" }).click();
  await expect(page).toHaveURL(/\/meditate\/board$/);
  await expect(page.getByRole("region", { name: "Dẫn đầu" })).toContainText("Lan");
  await expect(page.getByRole("list", { name: "Bảng xếp hạng" }).getByRole("listitem")).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath("meditate-board.png") });
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.getByRole("navigation", { name: "Trong màn này" }).getByRole("link", { name: "Vinh danh" }).click();
  await expect(page.getByRole("heading", { name: "Bảng vinh danh" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Quán quân" })).toContainText("Lan");
  await page.screenshot({ path: testInfo.outputPath("meditate-hall.png") });
});
