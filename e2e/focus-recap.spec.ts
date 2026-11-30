import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./signedIn";

/** No friends, an empty hall; the week as the server tells it; every call kept. */
async function server(page: Page, week: Record<string, unknown> = {}) {
  const calls: { name: string; body: Record<string, unknown> }[] = [];
  await page.route("**/rest/v1/**", route => {
    const request = route.request();
    const name = new URL(request.url()).pathname.split("/rpc/")[1];
    if (name) calls.push({ name, body: request.postDataJSON() ?? {} });
    if (name === "meditation_current" || name === "get_meditation_profile") return route.fulfill({ json: null });
    if (name === "meditation_start") return route.fulfill({ json: { session_id: "s1", started_at: new Date().toISOString(), server_now: new Date().toISOString() } });
    if (name === "my_week_recap") return route.fulfill({ json: { from: "2026-11-23", to: "2026-11-29", moments: 6, moment_days: 4, streak: 3, practice_seconds: 3000, messages: 41, posts: 1, reactions: 9, ...week } });
    return route.fulfill({ json: [] });
  });
  return calls;
}

test("focus in the hall: a third practice, 25 or 50 minutes, started as \"study\"", async ({ page }) => {
  await signIn(page);
  const calls = await server(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/meditate");
  await page.getByRole("button", { name: "Tập trung", exact: true }).click();
  await expect(page.getByText("Thời gian tập trung được tính như thời gian thiền.")).toBeVisible();
  await page.getByRole("button", { name: "50 phút" }).click();
  await page.getByRole("button", { name: "Bắt đầu tập trung" }).click();
  await expect.poll(() => calls.find(call => call.name === "meditation_start")?.body).toMatchObject({ p_planned_seconds: 3000, p_group_id: null, p_kind: "study" });
});

test("on Sunday evening Mode shows the week in numbers, which can be put away for that week", async ({ page }) => {
  // Sunday 29 November 2026, 19:30 on the machine's clock.
  await page.clock.install({ time: new Date(2026, 10, 29, 19, 30) });
  await signIn(page);
  await server(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const card = page.getByRole("region", { name: "Tuần qua của bạn" });
  await expect(card).toBeVisible();
  await expect(card).toContainText("6");
  await expect(card).toContainText("4/7");
  await expect(card).toContainText("50");
  await expect(card).toContainText("Chuỗi khoảnh khắc 3 ngày · 41 tin nhắn đã gửi");
  await expect(card.getByRole("button", { name: "Chia sẻ lên Story" })).toBeVisible();
  await card.getByRole("button", { name: "Ẩn tuần này" }).click();
  await expect(card).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Mọi người đang làm gì?" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Tuần qua của bạn" })).toHaveCount(0);
});

test("on a Wednesday there is no week card, and someone with no friends is offered to invite three", async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 11, 2, 12) });
  await signIn(page);
  await server(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Mời 3 bạn thân" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Chào mọi người ở Kênh chung" })).toHaveAttribute("href", "/chat");
  await expect(page.getByRole("region", { name: "Tuần qua của bạn" })).toHaveCount(0);
});
