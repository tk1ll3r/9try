import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { kha, signIn, user } from "./signedIn";
// A name given with "@" stands out in every bubble and both themes, and stays readable (axe colour contrast).
for (const theme of ["light", "dark"] as const) test(`mentions in a thread are readable in the ${theme} theme: the reader's own name, everyone, someone else, in others' bubbles and one's own`, async ({ page }) => {
  await page.addInitScript(value => localStorage.setItem("gnouht-theme", value), theme);
  await signIn(page);
  const at = (ago: number) => new Date(Date.now() - ago * 60_000).toISOString();
  const base = { reply_to: null, reactions: {}, my_reaction: null, edited: false, deleted: false, kind: "text", attachments: null, ref_path: null, ref_title: null, has_text: true };
  const messages = [
    { ...base, id: "a1", sender_id: kha, sender_name: "Kha", body: "@Vy @mọi người họp nhé, @Lan nữa", created_at: at(5), mentions: [{ id: user.id, name: "Vy" }, { id: null, name: "mọi người" }, { id: "33333333-2222-4222-8222-222222222222", name: "Lan" }] },
    { ...base, id: "a2", sender_id: user.id, sender_name: "Vy", body: "@mọi người ok, @Kha nhé", created_at: at(4), mentions: [{ id: null, name: "mọi người" }, { id: kha, name: "Kha" }] },
  ];
  await page.route("**/rest/v1/**", route => {
    const path = new URL(route.request().url()).pathname.replace(/^.*\/rest\/v1/, "");
    if (path === "/rpc/list_conversations") return route.fulfill({ json: [{ id: "c1", kind: "group", title: "Nhóm", other_user_id: null, group_id: "g1", last_message_at: at(4), last_message_body: "x", unread_count: 0, recent_messages: 2, closes_at: null, closed: false, source_kind: null, source_id: null, owner_id: null, muted: false, muted_until: null }] });
    if (path === "/rpc/list_messages") return route.fulfill({ json: [...messages].reverse() });
    if (path === "/rpc/list_conversation_people") return route.fulfill({ json: [
      { user_id: user.id, name: "Vy", username: "vy", avatar_url: null, role: "admin", nickname: null, nickname_set_by: null },
      { user_id: kha, name: "Kha", username: "kha", avatar_url: null, role: "member", nickname: null, nickname_set_by: null }] });
    return route.fulfill({ json: [] });
  });
  await page.goto("/chat/c1");
  await expect(page.locator(".mention")).toHaveCount(5, { timeout: 15_000 });
  await page.waitForTimeout(600);
  const result = await new AxeBuilder({ page }).include("[data-thread]").withRules(["color-contrast"]).analyze();
  expect(result.violations.flatMap(v => v.nodes.map(n => n.any.map(a => a.message).join(" ")))).toEqual([]);
  // The reader named, and everyone, stand out; someone else's name is only bold.
  await expect(page.locator('#msg-a1 .mention[data-me="true"]')).toHaveText(["@Vy", "@mọi người"]);
  await expect(page.locator('#msg-a1 .mention:not([data-me])')).toHaveText(["@Lan"]);
  // The list of names to choose, open, is readable too.
  await page.getByRole("textbox", { name: "Tin nhắn" }).fill("@");
  await expect(page.getByRole("listbox", { name: "Nhắc đến ai" }).getByRole("option")).toHaveCount(2);
  const composer = await new AxeBuilder({ page }).include(".chat-composer").withRules(["color-contrast", "aria-allowed-attr", "aria-required-children", "aria-required-parent", "aria-valid-attr-value"]).analyze();
  expect(composer.violations.flatMap(v => v.nodes.map(n => `${v.id}: ${n.any.map(a => a.message).join(" ")}`))).toEqual([]);
});

// The inbox with faces (0107): a message, a mention, and an older notification without a face, in both themes.
for (const theme of ["light", "dark"] as const) test(`the inbox shows a message's sender with their face and passes the accessibility checks in the ${theme} theme`, async ({ page }) => {
  await page.addInitScript(value => localStorage.setItem("gnouht-theme", value), theme);
  await signIn(page);
  const face = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const at = (ago: number) => new Date(Date.now() - ago * 60_000).toISOString();
  await page.route("**/rest/v1/**", route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/notifications") && route.request().method() === "GET") return route.fulfill({ json: [
      { id: "n1", category: "chat_message", title: "Kha", body: "Tối nay đi không?", icon: face, action_path: "/chat/c1", read_at: null, created_at: at(2) },
      { id: "n2", category: "chat_mention", title: "Lan nhắc đến bạn trong Lớp KTPM", body: "@Vy nhớ mang laptop", icon: face, action_path: "/chat/c2", read_at: null, created_at: at(5) },
      { id: "n3", category: "friend_request", title: "Lời mời kết bạn", body: "Có người muốn kết nối với bạn.", action_path: "/me/friends", read_at: "2026-01-01T00:00:00Z", created_at: at(60) }] });
    return route.fulfill({ json: [] });
  });
  await page.goto("/notifications");
  const message = page.getByRole("button", { name: /^Kha\./ });
  // The first screen of a dev server can be slow under a full run.
  await expect(message).toContainText("Tối nay đi không?", { timeout: 15_000 });
  await expect(message.locator(".inbox-face img")).toHaveAttribute("src", face);
  await expect(page.getByRole("button", { name: /^Lan nhắc đến bạn trong Lớp KTPM\./ }).locator(".inbox-face-badge")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Lời mời kết bạn\./ }).locator(".inbox-icon")).toBeVisible();
  await page.waitForTimeout(400);
  const found = await new AxeBuilder({ page }).include("main").withRules(["color-contrast", "button-name", "image-alt", "aria-hidden-focus", "nested-interactive"]).analyze();
  expect(found.violations.flatMap(v => v.nodes.map(n => `${v.id}: ${n.target.join(" ")}`))).toEqual([]);
});
