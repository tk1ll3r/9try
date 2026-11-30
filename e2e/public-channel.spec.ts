import { expect, test, type Page } from "@playwright/test";
import { kha, signIn, user } from "./signedIn";

const minutesAgo = (count: number) => new Date(Date.now() - count * 60_000).toISOString();
interface Row { [key: string]: any }
const row = (id: string, sender: string, name: string, body: string, ago: number): Row => ({
  id, sender_id: sender, sender_name: name, body, created_at: minutesAgo(ago), reply_to: null, reactions: {}, my_reaction: null, edited: false, deleted: false,
  kind: "text", attachments: null, ref_path: null, ref_title: null, has_text: true,
});
const rules = "Nội quy: tôn trọng nhau, không spam, không quảng cáo.";

/** The public channel and a direct conversation with Kha. `admin`: the person may pin and look after the channel. */
async function server(page: Page, admin: boolean) {
  const state = {
    messages: [row("m1", kha, "Kha", "Chào cả nhà!", 30), row("m2", user.id, "Vy", rules, 20)],
    pins: [] as string[], calls: [] as { name: string; body: Row }[],
  };
  await page.route("**/rest/v1/**", route => {
    const request = route.request(); const path = new URL(request.url()).pathname.replace(/^.*\/rest\/v1/, "");
    const body = (request.method() === "POST" ? request.postDataJSON() ?? {} : {}) as Row; const name = path.slice(5);
    if (path === "/rpc/list_conversations") return route.fulfill({ json: [
      { id: "c1", kind: "direct", title: "Kha", other_user_id: kha, group_id: null, last_message_at: minutesAgo(1), last_message_body: "Mai gặp nhé", unread_count: 1, recent_messages: 3, closes_at: null, closed: false, source_kind: null, source_id: null, owner_id: null, muted: false, muted_until: null },
      { id: "p1", kind: "public", title: "Kênh chung", other_user_id: null, group_id: null, last_message_at: minutesAgo(20), last_message_body: rules, unread_count: 12, recent_messages: 40, closes_at: null, closed: false, source_kind: null, source_id: null, owner_id: null, muted: false, muted_until: null },
    ] });
    if (path === "/rpc/list_messages") return route.fulfill({ json: [...state.messages].reverse() });
    if (path === "/rpc/list_pinned_messages") return route.fulfill({ json: state.pins.map(id => { const item = state.messages.find(message => message.id === id)!; return { id, sender_id: item.sender_id, sender_name: item.sender_name, body: item.body, kind: "text", created_at: item.created_at, pinned_at: minutesAgo(5), pinned_by_name: "Vy", can_pin: admin }; }) });
    if (path === "/rpc/chat_permissions") return route.fulfill({ json: [{ can_pin: admin, can_moderate: admin }] });
    if (path === "/rpc/list_friend_connections") return route.fulfill({ json: [{ user_id: kha, display_name: "Kha", username: "kha", status: "accepted", direction: "incoming", created_at: "2026-01-01T00:00:00Z" }] });
    if (!path.startsWith("/rpc/")) return route.fulfill({ json: [] });
    state.calls.push({ name, body });
    if (name === "pin_message") state.pins = body.p_pinned ? [...new Set([body.p_id, ...state.pins])] : state.pins.filter(id => id !== body.p_id);
    if (name === "post_message") state.messages.push(row(body.p_id, user.id, "Vy", body.p_body, 0));
    return route.fulfill({ json: null });
  });
  return state;
}
const menuOf = async (page: Page, id: string) => { await page.locator(`#msg-${id}`).hover(); await page.locator(`#msg-${id}`).getByLabel("Thao tác với tin nhắn").click(); };

test("the public channel stands first in the chat list, keeps its count off the tab, and an admin pins the rules at its top", async ({ page }) => {
  await signIn(page);
  const state = await server(page, true);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/chat");
  const rows = page.getByRole("main").getByRole("link").filter({ hasText: /Kênh chung|Kha/ });
  await expect(rows.first()).toContainText("Kênh chung");
  await expect(rows.first()).toContainText("12");
  // The tab counts the friend's message only: the channel's lines would keep it lit all day.
  await expect(page.getByRole("navigation", { name: "Điều hướng chính" }).first().getByLabel("1 tin nhắn chưa đọc")).toBeVisible();

  await rows.first().click();
  await expect(page).toHaveURL(/\/chat\/p1$/);
  await expect(page.getByText("Mọi người trong Gnouht đều đọc được")).toBeVisible();
  await expect(page.getByRole("region", { name: "Tin nhắn đã ghim" })).toHaveCount(0);
  await menuOf(page, "m2");
  await page.getByRole("dialog", { name: "Thao tác với tin nhắn" }).getByRole("button", { name: "Ghim tin nhắn" }).click();
  await expect.poll(() => state.calls.filter(call => call.name === "pin_message").map(call => call.body)).toEqual([{ p_id: "m2", p_pinned: true }]);

  // The pin stands above the thread; opened, it shows the whole text and lets the admin take it off.
  const pinned = page.getByRole("region", { name: "Tin nhắn đã ghim" });
  await expect(pinned).toContainText(rules);
  await pinned.getByRole("button", { name: /Tin đã ghim/ }).click();
  await expect(pinned.getByText("Vy · ghim bởi Vy")).toBeVisible();
  await pinned.getByRole("button", { name: "Bỏ ghim tin của Vy" }).click();
  await expect.poll(() => state.calls.filter(call => call.name === "pin_message").at(-1)?.body).toEqual({ p_id: "m2", p_pinned: false });
  await expect(pinned).toHaveCount(0);
});

test("someone who is not an admin reads the pinned rules and writes in the channel, without a way to pin", async ({ page }) => {
  await signIn(page);
  const state = await server(page, false);
  state.pins = ["m2"];
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/chat/p1");
  const pinned = page.getByRole("region", { name: "Tin nhắn đã ghim" });
  await expect(pinned).toContainText(rules);
  await pinned.getByRole("button", { name: /Tin đã ghim/ }).click();
  await expect(pinned.getByRole("button", { name: /Bỏ ghim/ })).toHaveCount(0);
  await page.getByPlaceholder("Viết tin nhắn…").fill("Chào mọi người");
  await page.getByRole("button", { name: "Gửi tin nhắn" }).click();
  await expect.poll(() => state.calls.filter(call => call.name === "post_message").map(call => call.body.p_body)).toEqual(["Chào mọi người"]);
  await menuOf(page, "m1");
  await expect(page.getByRole("dialog", { name: "Thao tác với tin nhắn" }).getByRole("button", { name: "Ghim tin nhắn" })).toHaveCount(0);
});

test("in the public channel someone else's message can be reported, one's own cannot, and a newcomer's greeting invites a hello", async ({ page }) => {
  await signIn(page);
  const state = await server(page, false);
  state.messages.push({ ...row("m3", kha, "Kha", "Xin chào mọi người, mình vừa tham gia Gnouht Together 👋", 5), kind: "card", ref_path: `/chat/with/${kha}`, ref_title: "Nhắn lời chào" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/chat/p1");
  const greeting = page.locator("#msg-m3");
  await expect(greeting).toContainText("👋 Xin chào mọi người, mình vừa tham gia Gnouht Together!");
  await expect(greeting.getByRole("link", { name: "Nhắn lời chào Kha" })).toHaveAttribute("href", `/chat/with/${kha}`);

  await menuOf(page, "m2");
  await expect(page.getByRole("dialog", { name: "Thao tác với tin nhắn" }).getByRole("button", { name: "Báo cáo" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await menuOf(page, "m1");
  const menu = page.getByRole("dialog", { name: "Thao tác với tin nhắn" });
  await expect(menu.getByRole("button", { name: "Tắt tiếng người viết" })).toHaveCount(0);
  await menu.getByRole("button", { name: "Báo cáo" }).click();
  const report = page.getByRole("dialog", { name: "Báo cáo nội dung" });
  await expect(report.getByRole("button", { name: "Gửi báo cáo" })).toBeDisabled();
  await report.getByLabel("Spam hoặc quảng cáo").check();
  await report.getByRole("button", { name: "Gửi báo cáo" }).click();
  await expect(report).toContainText("Đã gửi.");
  expect(state.calls.find(call => call.name === "report_content")?.body).toEqual({ p_kind: "message", p_id: "m1", p_reason: "spam", p_note: null });
});

test("an admin can keep the writer of a message out of the public channel for a while", async ({ page }) => {
  await signIn(page);
  const state = await server(page, true);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/chat/p1");
  await menuOf(page, "m1");
  await page.getByRole("dialog", { name: "Thao tác với tin nhắn" }).getByRole("button", { name: "Tắt tiếng người viết" }).click();
  const mute = page.getByRole("dialog", { name: "Tắt tiếng Kha ở Kênh chung" });
  await mute.getByRole("button", { name: "24 giờ" }).click();
  await expect(mute).toContainText("Kha không gửi được tin ở Kênh chung trong 24 giờ.");
  expect(state.calls.find(call => call.name === "mute_public_chat_user")?.body).toEqual({ p_user_id: kha, p_minutes: 1440, p_reason: null });
});
