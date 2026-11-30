import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./signedIn";

const nam = "55555555-2222-4222-8222-222222222222";
const an = "66666666-2222-4222-8222-222222222222";
const conversation = (index: number, extra: Record<string, unknown> = {}) => ({
  id: `c${index}`, kind: "group", title: `Nhóm ${index}`, other_user_id: null, group_id: `g${index}`,
  last_message_at: new Date(Date.now() - index * 60_000).toISOString(), last_message_body: "Chào", unread_count: 0, recent_messages: 1,
  closes_at: null, closed: false, source_kind: null, source_id: null, owner_id: null, muted: false, muted_until: null, ...extra,
});
const friend = (id: string, name: string) => ({ user_id: id, display_name: name, username: name.toLowerCase(), avatar_url: null, status: "accepted", direction: "incoming", created_at: "2026-01-01T00:00:00Z" });

/** The conversations, two friends and a group; opening a chat with Nam finds the conversation c1. */
async function server(page: Page, conversations: Record<string, unknown>[]) {
  const opened: string[] = [];
  await page.route("**/rest/v1/**", route => {
    const name = new URL(route.request().url()).pathname.split("/rpc/")[1];
    if (name === "list_conversations") return route.fulfill({ json: conversations });
    if (name === "list_friend_connections") return route.fulfill({ json: [friend(nam, "Nam"), friend(an, "An")] });
    if (name === "list_my_groups") return route.fulfill({ json: [{ id: "g9", name: "Lớp KTPM", description: "", avatar_url: null, role: "member", member_count: 3, badge_tier: null, message_count: 0, moment_count: 0, active_days: 0, badge_unlocked_at: null }] });
    if (name === "open_direct_conversation") { opened.push((route.request().postDataJSON() as { p_user_id: string }).p_user_id); return route.fulfill({ json: "c1" }); }
    return route.fulfill({ json: name ? null : [] });
  });
  return opened;
}

test("the top of the chat list is laid out as Lịch's and Mode's: what is unread above the title, and \"Nhắn tin\" to a friend or a group", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const opened = await server(page, [
    conversation(0, { kind: "public", title: "Kênh chung", group_id: null, unread_count: 7 }),
    conversation(1, { kind: "direct", title: "Nam", other_user_id: nam, group_id: null, unread_count: 2 }),
    conversation(2, { unread_count: 1 }),
  ]);
  await page.goto("/chat");
  const title = page.getByRole("heading", { name: "Trò chuyện", level: 1 });
  // The public channel keeps its count on its own row, as on the tab.
  await expect(page.getByText("3 tin nhắn chưa đọc")).toBeVisible();
  const action = page.getByRole("button", { name: "Nhắn tin" });
  const [titleBox, actionBox] = [(await title.boundingBox())!, (await action.boundingBox())!];
  expect(actionBox.x).toBeGreaterThan(titleBox.x + titleBox.width - 1);
  expect(actionBox.height).toBeGreaterThanOrEqual(44);

  await action.click();
  const dialog = page.getByRole("dialog", { name: "Nhắn tin mới" });
  await expect(dialog.getByRole("region", { name: "Bạn bè" }).getByRole("link")).toHaveText([/An$/, /Nam$/]);
  await expect(dialog.getByRole("region", { name: "Nhóm" }).getByRole("link")).toHaveText([/Lớp KTPM$/]);
  const search = dialog.getByRole("searchbox", { name: "Tìm bạn bè hoặc nhóm" });
  await search.fill("lop");
  await expect(dialog.getByRole("link")).toHaveText([/Lớp KTPM$/]);
  await search.fill("zzz");
  await expect(dialog.getByRole("status")).toHaveText("Không thấy gì khớp.");
  await search.fill("NAM");
  await dialog.getByRole("link", { name: /Nam$/ }).click();
  await expect(page).toHaveURL(/\/chat\/c1$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(opened).toEqual([nam]);
  await expect(page.getByRole("heading", { name: "Nam", level: 2 })).toBeVisible();
});

test("on a phone the list scrolls with the page, as every other screen, and the place in it is kept on the way back from a conversation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await server(page, Array.from({ length: 25 }, (_, index) => conversation(index + 1)));
  await page.goto("/chat");
  const row = (index: number) => page.locator(`main a[href='/chat/c${index}']`);
  await expect(row(25)).toBeAttached();
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeGreaterThan(600);
  // The list is not a box of its own.
  expect(await row(1).evaluate(link => getComputedStyle(link.parentElement!).overflowY)).toBe("visible");
  await page.evaluate(() => window.scrollTo(0, 700));
  await row(14).click();
  await expect(page).toHaveURL(/\/chat\/c14$/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await page.getByRole("link", { name: "Về danh sách trò chuyện" }).click();
  await expect(page).toHaveURL(/\/chat$/);
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(700);
});

test("on a wide screen the list and the conversation stand side by side, and only the list scrolls", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);
  await server(page, Array.from({ length: 25 }, (_, index) => conversation(index + 1)));
  await page.goto("/chat");
  const list = page.locator("main a[href='/chat/c1']").locator("..");
  await expect(list).toBeVisible();
  expect(await list.evaluate(element => getComputedStyle(element).overflowY)).toBe("auto");
  expect(await list.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  await expect(page.getByText("Chọn một cuộc trò chuyện.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(1);
});

for (const scheme of ["light", "dark"] as const) {
  test(`the new header and "Nhắn tin mới" pass the axe checks, with controls of 44px, in the ${scheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    await server(page, [conversation(1, { unread_count: 4 }), conversation(2)]);
    await page.goto("/chat");
    await expect(page.getByText("4 tin nhắn chưa đọc")).toBeVisible();
    const rules = ["color-contrast", "button-name", "link-name", "label", "aria-allowed-attr", "aria-required-attr", "aria-valid-attr-value", "aria-roles", "heading-order"];
    const header = await new AxeBuilder({ page }).include("main header").withRules(rules).analyze();
    expect(header.violations.map(v => `${v.id}: ${v.nodes.map(n => n.target).join(", ")}`)).toEqual([]);
    await page.getByRole("button", { name: "Nhắn tin" }).click();
    const dialog = page.getByRole("dialog", { name: "Nhắn tin mới" });
    await expect(dialog.getByRole("link")).toHaveCount(3);
    await page.waitForTimeout(500); // the dialog has finished coming in before colours are measured
    for (const control of await dialog.locator("a, button, label").all()) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const inside = await new AxeBuilder({ page }).include("[role=dialog]").withRules(rules).analyze();
    expect(inside.violations.map(v => `${v.id}: ${v.nodes.map(n => n.target).join(", ")}`)).toEqual([]);
  });
}
