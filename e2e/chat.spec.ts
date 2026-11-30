import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { kha, signIn, user } from "./signedIn";

const fits = (page: Page) => expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const minutesAgo = (count: number) => new Date(Date.now() - count * 60_000).toISOString();
// Noon of yesterday, in minutes ago: "Hôm qua" whatever the time the test runs at (26 hours ago is two days back just after midnight).
const yesterdayNoon = (() => { const now = new Date(); return now.getHours() * 60 + now.getMinutes() + 12 * 60; })();

interface Row { [key: string]: any }
const row = (id: string, sender: string, name: string, body: string, ago: number, extra: Row = {}): Row => ({
  id, sender_id: sender, sender_name: name, body, created_at: minutesAgo(ago), reply_to: null, reactions: {}, my_reaction: null, edited: false, deleted: false,
  kind: "text", attachments: null, ref_path: null, ref_title: null, has_text: body !== "", ...extra,
});

/** A server that keeps one direct conversation with Kha the way the database would, and records what the app asks of it. */
async function chatServer(page: Page, messages: Row[], options: { unread?: number; kind?: string } = {}) {
  const state = { nicknames: [] as Row[], people: [
    { user_id: user.id, name: "Vy", username: "vy", avatar_url: null, role: "admin", nickname: null, nickname_set_by: null },
    { user_id: kha, name: "Kha", username: "kha", avatar_url: null, role: "member", nickname: null, nickname_set_by: null },
    { user_id: "33333333-2222-4222-8222-222222222222", name: "Lan", username: "lan", avatar_url: null, role: "member", nickname: null, nickname_set_by: null },
  ] as Row[], messages, calls: [] as { name: string; body: Row }[], uploads: [] as string[], removed: [] as string[], muted: null as string | null, unread: options.unread ?? 0, failNextPost: false };
  const line = (item: Row) => item.deleted ? "Tin nhắn đã thu hồi" : item.body || (item.kind === "photo" ? "Đã gửi ảnh" : item.ref_title);
  await page.route("**/rest/v1/**", route => {
    const request = route.request(); const path = new URL(request.url()).pathname.replace(/^.*\/rest\/v1/, "");
    const body = (request.method() === "POST" ? request.postDataJSON() ?? {} : {}) as Row; const name = path.slice(5);
    if (path === "/rpc/list_conversations") return route.fulfill({ json: [{ id: "c1", kind: options.kind ?? "direct", title: options.kind === "group" ? "Lớp KTPM" : "Kha", other_user_id: options.kind === "group" ? null : kha, group_id: options.kind === "group" ? "g1" : null,
      last_message_at: state.messages.at(-1)?.created_at ?? null, last_message_body: state.messages.length ? line(state.messages.at(-1)!) : null, unread_count: state.unread, recent_messages: state.messages.length,
      closes_at: null, closed: false, source_kind: null, source_id: null, owner_id: null, muted: state.muted !== null, muted_until: state.muted }] });
    if (path === "/rpc/list_messages") return route.fulfill({ json: [...state.messages].reverse().map(item => ({ ...item, body: line(item) })) });
    if (path === "/rpc/list_conversation_reads") return route.fulfill({ json: [{ user_id: kha, display_name: "Kha", avatar_url: null, last_read_at: minutesAgo(0.5) }] });
    if (path === "/group_memberships") return route.fulfill({ json: [{ role: "admin", group: { id: "g1", name: "Lớp KTPM", description: "", member_count: 3, archived_at: null } }] });
    if (path === "/rpc/search_messages") return route.fulfill({ json: state.messages.filter(item => !item.deleted && item.body.toLowerCase().includes(String(body.p_query).toLowerCase())).reverse().map(item => ({ id: item.id, sender_name: item.sender_name, body: item.body, created_at: item.created_at })) });
    if (!path.startsWith("/rpc/")) return route.fulfill({ json: [] });
    if (name === "list_my_groups") return route.fulfill({ json: [{ id: "g1", name: "Lớp KTPM", description: "", avatar_url: null, role: "admin", member_count: 3, badge_tier: null, message_count: 0, moment_count: 0, active_days: 0, badge_unlocked_at: null }] });
    if (name === "list_chat_nicknames") return route.fulfill({ json: state.nicknames });
    if (name === "list_conversation_people") return route.fulfill({ json: state.people });
    if (name === "list_friend_connections") return route.fulfill({ json: [{ user_id: "55555555-2222-4222-8222-222222222222", display_name: "Nam", username: "nam", avatar_url: null, status: "accepted", direction: "incoming", created_at: "2026-01-01T00:00:00Z" }] });
    if (["set_chat_nickname", "remove_group_member", "add_group_members"].includes(name)) state.calls.push({ name, body });
    if (name === "set_chat_nickname") {
      state.nicknames = state.nicknames.filter(item => item.user_id !== body.p_user_id);
      if (body.p_nickname) state.nicknames.push({ conversation_id: body.p_conversation_id, user_id: body.p_user_id, nickname: body.p_nickname });
      for (const person of state.people) if (person.user_id === body.p_user_id) Object.assign(person, { nickname: body.p_nickname || null, nickname_set_by: body.p_nickname ? "Vy" : null });
      return route.fulfill({ json: null });
    }
    if (name === "remove_group_member") { state.people = state.people.filter(person => person.user_id !== body.p_user_id); return route.fulfill({ json: null }); }
    if (name === "add_group_members") { state.people.push({ user_id: body.p_user_ids[0], name: "Nam", username: "nam", avatar_url: null, role: "member", nickname: null, nickname_set_by: null }); return route.fulfill({ json: 1 }); }
    // The server is out of reach for one message.
    if (name === "post_message" && state.failNextPost) { state.failNextPost = false; return route.fulfill({ status: 503, json: { message: "upstream unavailable" } }); }
    if (["post_message", "edit_message", "delete_message", "react_to_message", "set_conversation_mute", "mark_conversation_read"].includes(name)) state.calls.push({ name, body });
    const target = state.messages.find(item => item.id === body.p_id);
    if (name === "mark_conversation_read") state.unread = 0;
    if (name === "post_message") {
      const quoted = state.messages.find(item => item.id === body.p_reply_to_id);
      state.messages.push(row(body.p_id, user.id, "Vy", body.p_body, 0, {
        reply_to: quoted ? { id: quoted.id, sender_name: quoted.sender_name, body: quoted.body, deleted: false } : null,
        kind: body.p_attachments ? "photo" : body.p_ref_path ? "card" : "text", attachments: body.p_attachments, ref_path: body.p_ref_path, ref_title: body.p_ref_title,
      }));
    }
    if (name === "edit_message" && target) Object.assign(target, { body: body.p_body, edited: true });
    if (name === "delete_message" && target) Object.assign(target, { body: "", deleted: true, attachments: null, has_text: false, reactions: {} });
    if (name === "react_to_message" && target) Object.assign(target, { my_reaction: body.p_reaction, reactions: body.p_reaction ? { [body.p_reaction]: 1 } : {} });
    if (name === "set_conversation_mute") state.muted = body.p_minutes === null ? null : body.p_minutes === 0 ? "infinity" : new Date(Date.now() + body.p_minutes * 60_000).toISOString();
    return route.fulfill({ json: null });
  });
  await page.route("**/storage/v1/object/**", route => {
    const request = route.request(); const path = decodeURIComponent(new URL(request.url()).pathname.replace(/^.*\/storage\/v1\/object\//, ""));
    if (request.method() === "GET") return route.fulfill({ body: pixel, contentType: "image/png" });
    if (path === "sign/chat") return route.fulfill({ json: (request.postDataJSON() as { paths: string[] }).paths.map(item => ({ path: item, signedURL: `/object/sign/chat/${item}?token=t`, error: null })) });
    if (path === "sign/moments") return route.fulfill({ json: (request.postDataJSON() as { paths: string[] }).paths.map(item => ({ path: item, signedURL: `/object/sign/moments/${item}?token=t`, error: null })) });
    if (request.method() === "DELETE") { state.removed.push(...(request.postDataJSON() as { prefixes: string[] }).prefixes); return route.fulfill({ json: [] }); }
    state.uploads.push(path);
    return route.fulfill({ json: { Key: path, Id: "file" } });
  });
  return state;
}
const named = (state: { calls: { name: string; body: Row }[] }, name: string) => state.calls.filter(call => call.name === name).map(call => call.body);
const bubble = (page: Page, id: string) => page.locator(`#msg-${id}`);
/** The menu a message opens over the thread: its reactions and its steps. */
const menu = (page: Page) => page.getByRole("dialog", { name: /^(Thao tác với tin nhắn|Message actions)$/ });
/** Opens the menu of a message with the smile beside it, which shows under the pointer. */
const menuOf = async (page: Page, id: string, label = "Thao tác với tin nhắn") => { await bubble(page, id).hover(); await bubble(page, id).getByLabel(label).click(); };

test("chat: a thread in runs with a day line and an unread line; an answer, a reaction, a change within 15 minutes and a message taken back", async ({ page }) => {
  await signIn(page);
  const server = await chatServer(page, [
    row("m1", kha, "Kha", "Hôm qua vui ghê", yesterdayNoon), row("m2", user.id, "Vy", "Ừ, lần sau đi nữa", yesterdayNoon - 1),
    row("m3", kha, "Kha", "Tối nay đi ăn không?", 6), row("m4", kha, "Kha", "Xem https://quan.example/menu nhé", 5),
  ], { unread: 2 });
  await page.goto("/chat/c1");

  // Two days, the line before the two messages that were unread, and one name of the day for today.
  await expect(page.getByRole("main").getByText("Hôm qua", { exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByText("Hôm nay", { exact: true })).toBeVisible();
  await expect(page.getByText("Chưa đọc từ đây")).toBeVisible();
  const order = await page.locator("#unread-line, [id^=msg-]").evaluateAll(nodes => nodes.map(node => node.id));
  expect(order).toEqual(["msg-m1", "msg-m2", "unread-line", "msg-m3", "msg-m4"]);
  // An address in a message is a link that opens outside the app.
  await expect(bubble(page, "m4").getByRole("link", { name: "https://quan.example/menu" })).toHaveAttribute("target", "_blank");
  // What Kha has read is said under one's own last message.
  await expect(bubble(page, "m2").getByText("Đã xem")).toBeVisible();

  // An answer: the quoted line stands in the box, then above the new message, and leads back to the original.
  await menuOf(page, "m3");
  await menu(page).getByRole("button", { name: "Trả lời" }).click();
  await expect(page.getByText("Trả lời Kha")).toBeVisible();
  await page.getByRole("textbox", { name: "Tin nhắn" }).fill("Đi, 7 giờ nhé");
  await page.keyboard.press("Enter");
  await expect.poll(() => named(server, "post_message")).toHaveLength(1);
  expect(named(server, "post_message")[0]).toMatchObject({ p_conversation_id: "c1", p_body: "Đi, 7 giờ nhé", p_reply_to_id: "m3", p_attachments: null, p_ref_path: null });
  const mine = named(server, "post_message")[0].p_id as string;
  await expect(bubble(page, mine).getByRole("button", { name: /Tối nay đi ăn không\?/ })).toBeVisible();
  await expect(page.getByText("Trả lời Kha")).toHaveCount(0);

  // A reaction, shown under the message, and taken back by pressing it.
  await menuOf(page, "m3");
  await menu(page).getByRole("group", { name: "Thả cảm xúc" }).getByRole("button", { name: "Tim" }).click();
  await expect(bubble(page, "m3").getByRole("button", { name: "Tim: 1" })).toHaveAttribute("aria-pressed", "true");
  await bubble(page, "m3").getByRole("button", { name: "Tim: 1" }).click();
  await expect(bubble(page, "m3").getByRole("button", { name: "Tim: 1" })).toHaveCount(0);
  expect(named(server, "react_to_message")).toEqual([{ p_id: "m3", p_reaction: "heart" }, { p_id: "m3", p_reaction: null }]);

  // One's own new message can be changed; an old one and someone else's cannot.
  await menuOf(page, "m2");
  await expect(menu(page).getByRole("button", { name: "Sửa" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await menuOf(page, "m3");
  await expect(menu(page).getByRole("button", { name: "Thu hồi" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await menuOf(page, mine);
  await menu(page).getByRole("button", { name: "Sửa" }).click();
  await expect(page.getByText("Đang sửa tin nhắn")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Tin nhắn" })).toHaveValue("Đi, 7 giờ nhé");
  await page.getByRole("textbox", { name: "Tin nhắn" }).fill("Đi, 7 rưỡi nhé");
  await page.getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(bubble(page, mine).getByText("Đi, 7 rưỡi nhé")).toBeVisible();
  await expect(bubble(page, mine).getByText("đã sửa")).toBeVisible();
  expect(named(server, "edit_message")).toEqual([{ p_id: mine, p_body: "Đi, 7 rưỡi nhé" }]);

  // Taking a message back asks first, and leaves a line that says so.
  await menuOf(page, mine);
  await menu(page).getByRole("button", { name: "Thu hồi" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Thu hồi" }).click();
  await expect(bubble(page, mine).getByText("Tin nhắn đã thu hồi")).toBeVisible();
  await expect(bubble(page, mine).getByLabel("Thao tác với tin nhắn")).toHaveCount(0);
  expect(named(server, "delete_message")).toEqual([{ p_id: mine }]);
});

test("chat on a phone: photos are made smaller and sent with the message, what was typed is kept, and a card from another screen is sent along", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const server = await chatServer(page, [row("m1", kha, "Kha", "Gửi ảnh hôm qua đi", 3)]);
  await page.goto("/chat/c1");
  const box = page.getByRole("textbox", { name: "Tin nhắn" });

  // What is typed and not sent is there again after leaving and coming back.
  await box.fill("Đang viết dở");
  await page.goto("/chat");
  await page.getByRole("link", { name: /Kha/ }).click();
  await expect(box).toHaveValue("Đang viết dở");
  await box.fill("");

  // Two photos: a large one is made smaller on the device before it is sent.
  const large = await page.evaluate(async () => {
    const canvas = document.createElement("canvas"); canvas.width = 3000; canvas.height = 2000;
    const context = canvas.getContext("2d")!;
    for (let index = 0; index < 300; index++) { context.fillStyle = `hsl(${index * 37 % 360} 70% 50%)`; context.fillRect(index * 53 % 3000, index * 97 % 2000, 90, 90); }
    const blob = await new Promise<Blob>(done => canvas.toBlob(file => done(file!), "image/jpeg", 0.95));
    let text = ""; for (const byte of new Uint8Array(await blob.arrayBuffer())) text += String.fromCharCode(byte);
    return btoa(text);
  });
  await page.getByLabel("Thêm ảnh").setInputFiles([{ name: "a.jpg", mimeType: "image/jpeg", buffer: Buffer.from(large, "base64") }, { name: "b.png", mimeType: "image/png", buffer: pixel }]);
  await expect(page.getByRole("list", { name: "Ảnh sắp gửi" }).getByRole("img")).toHaveCount(2);
  await page.getByRole("button", { name: "Bỏ ảnh 2" }).click();
  await expect(page.getByRole("list", { name: "Ảnh sắp gửi" }).getByRole("img")).toHaveCount(1);
  await fits(page);
  await box.fill("Ảnh đây");
  // A message that does not get through comes back whole: the words and the photo, ready to be sent again.
  server.failNextPost = true;
  await page.getByRole("button", { name: "Gửi tin nhắn" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(box).toHaveValue("Ảnh đây");
  await expect(page.getByRole("list", { name: "Ảnh sắp gửi" }).getByRole("img")).toHaveCount(1);
  expect(named(server, "post_message")).toHaveLength(0);
  await page.getByRole("button", { name: "Gửi tin nhắn" }).click();
  await expect.poll(() => named(server, "post_message")).toHaveLength(1);
  const sent = named(server, "post_message")[0];
  expect(sent).toMatchObject({ p_body: "Ảnh đây", p_attachments: [{ path: `c1/${sent.p_id}/0.jpg`, width: 1280, height: 853 }] });
  // The first try left a file without a message, which the server's worker removes; the message names its own.
  expect(server.uploads).toHaveLength(2);
  expect(server.uploads[1]).toBe(`chat/c1/${sent.p_id}/0.jpg`);
  // The photo is in the thread and opens full screen.
  await bubble(page, sent.p_id).getByRole("button", { name: "Mở ảnh 1/1" }).click();
  await expect(page.getByRole("dialog").getByRole("img", { name: "Ảnh 1/1" })).toBeVisible();
  await page.getByRole("button", { name: "Đóng ảnh" }).click();
  await fits(page);

  // Taking a photo message back removes its file as well.
  await menuOf(page, sent.p_id);
  await menu(page).getByRole("button", { name: "Thu hồi" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Thu hồi" }).click();
  await expect.poll(() => server.removed).toEqual([`c1/${sent.p_id}/0.jpg`]);

  // Another screen hands over a card: it stands above the box, goes with the next message, and opens the thing.
  await page.goto(`/chat/c1?ref=${encodeURIComponent("/meetups/22222222-2222-4222-8222-0000000000ee")}&title=${encodeURIComponent("Ăn tối · 18:00")}`);
  await expect(page).toHaveURL(/\/chat\/c1$/);
  await expect(page.getByText("Ăn tối · 18:00")).toBeVisible();
  await page.getByRole("button", { name: "Gửi tin nhắn" }).click();
  await expect.poll(() => named(server, "post_message")).toHaveLength(2);
  expect(named(server, "post_message")[1]).toMatchObject({ p_body: "", p_ref_path: "/meetups/22222222-2222-4222-8222-0000000000ee", p_ref_title: "Ăn tối · 18:00" });
  await expect(bubble(page, named(server, "post_message")[1].p_id).getByRole("link", { name: "Ăn tối · 18:00" })).toHaveAttribute("href", "/meetups/22222222-2222-4222-8222-0000000000ee");
  // A path that would leave the app is not taken as a card.
  await page.goto(`/chat/c1?ref=${encodeURIComponent("//evil.example/x")}&title=Bẫy`);
  await expect(page.getByRole("textbox", { name: "Tin nhắn" })).toBeVisible();
  await expect(page.getByText("Bẫy")).toHaveCount(0);
});

test("chat: notifications of one conversation are turned off for a while and back on, and an old message is found and gone to", async ({ page }) => {
  await signIn(page);
  const old = Array.from({ length: 30 }, (_, index) => row(`o${index}`, index % 2 ? user.id : kha, index % 2 ? "Vy" : "Kha", index === 3 ? "Mật khẩu wifi quán là cafe2026" : `Tin số ${index}`, 600 - index * 7));
  const server = await chatServer(page, old);
  await page.goto("/chat/c1");
  await page.getByRole("button", { name: "Tùy chọn cuộc trò chuyện" }).click();
  const options = page.getByRole("dialog", { name: "Tùy chọn cuộc trò chuyện" });
  await options.getByRole("button", { name: "8 giờ" }).click();
  await expect(options.getByText(/^Đang tắt thông báo tới /)).toBeVisible();
  expect(named(server, "set_conversation_mute")).toEqual([{ p_conversation_id: "c1", p_minutes: 480 }]);
  await options.getByRole("button", { name: "Bật lại thông báo" }).click();
  await expect(options.getByRole("button", { name: "Tới khi tôi bật lại" })).toBeVisible();
  expect(named(server, "set_conversation_mute")[1]).toEqual({ p_conversation_id: "c1", p_minutes: null });

  await options.getByLabel("Từ cần tìm").fill("wifi");
  await options.getByRole("button", { name: "Tìm", exact: true }).click();
  await options.getByRole("button", { name: /Mật khẩu wifi quán là cafe2026/ }).click();
  await expect(options).toBeHidden();
  await expect(bubble(page, "o3")).toBeInViewport();
});

test("chat: a thread that is open in a tab nobody looks at is not marked as read until the page is on screen again", async ({ page }) => {
  // The page's own word on whether it is on screen, in the test's hands.
  await page.addInitScript(() => {
    const state = window as unknown as { shown?: string };
    state.shown = "hidden";
    Object.defineProperty(document, "visibilityState", { get: () => state.shown });
  });
  await signIn(page);
  const server = await chatServer(page, [row("m1", kha, "Kha", "Tối nay đi không?", 3)], { unread: 1 });
  await page.goto("/chat/c1");
  await expect(page.locator("[data-thread]").getByText("Tối nay đi không?")).toBeVisible();
  // The message is drawn, and nobody has seen it: Kha is not told "Đã xem".
  await page.waitForTimeout(600);
  expect(server.calls.filter(call => call.name === "mark_conversation_read")).toEqual([]);

  await page.evaluate(() => { (window as unknown as { shown?: string }).shown = "visible"; document.dispatchEvent(new Event("visibilitychange")); });
  await expect.poll(() => server.calls.filter(call => call.name === "mark_conversation_read").length).toBe(1);
  // Looking away and back does not ask again for the same message.
  await page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); });
  await page.waitForTimeout(300);
  expect(server.calls.filter(call => call.name === "mark_conversation_read")).toHaveLength(1);
});

test("chat in a group: who wrote stands above a run, an admin can take back a member's message, and the thread in English keeps no Vietnamese of the app", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("gnouht-language", "en"));
  await signIn(page);
  const server = await chatServer(page, [row("g1", kha, "Kha", "Hello class", 4), row("g2", kha, "Kha", "Meeting at 3", 3), row("g3", user.id, "Vy", "", 2, { kind: "card", ref_path: "/meetups/1", ref_title: "Dinner · 18:00", has_text: false })], { kind: "group" });
  await page.goto("/chat/c1");
  await expect(bubble(page, "g1").getByText("Kha", { exact: true })).toBeVisible();
  await expect(bubble(page, "g2").getByText("Kha", { exact: true })).toHaveCount(0);
  await menuOf(page, "g2", "Message actions");
  await menu(page).getByRole("button", { name: "Unsend" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Unsend" }).click();
  await expect(bubble(page, "g2").getByText("This message was unsent")).toBeVisible();
  expect(named(server, "delete_message")).toEqual([{ p_id: "g2" }]);
  await expect(bubble(page, "g3").getByRole("link", { name: "Dinner · 18:00" })).toBeVisible();
  const vietnamese = /[À-ÖØ-öø-ÿĂăĐđĨĩŨũƠơƯưẠ-ỹ]/;
  const texts = await page.evaluate(() => [...document.body.innerText.split("\n"), ...[...document.querySelectorAll("[aria-label],[placeholder],[title],[alt]")].flatMap(node => ["aria-label", "placeholder", "title", "alt"].map(name => node.getAttribute(name) ?? ""))].map(text => text.trim()).filter(Boolean));
  expect(texts.filter(text => vietnamese.test(text))).toEqual(["Lớp KTPM", "Lớp KTPM"].slice(0, texts.filter(text => vietnamese.test(text)).length));
});

test("a photo posted for a group comes into its chat as a card with the photo; who was added is said there too, in English as well", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("gnouht-language", "en"));
  await signIn(page);
  const photo = "/moments/22222222-2222-4222-8222-222222222222/77777777-2222-4222-8222-222222222222";
  await chatServer(page, [
    row("p1", kha, "Kha", "Họp lớp", 3, { kind: "card", ref_path: photo, ref_title: "Đã đăng một tấm ảnh" }),
    row("p2", user.id, "Vy", "", 2, { kind: "card", ref_path: "/groups/g1", ref_title: "Đã thêm Lan vào nhóm", has_text: false }),
  ], { kind: "group" });
  await page.goto("/chat/c1");
  const card = bubble(page, "p1").getByRole("button", { name: "See Kha's photo" });
  await expect(card).toContainText("Posted a photo");
  await expect(card.locator("img")).toHaveAttribute("src", /moments\/22222222-2222-4222-8222-222222222222\/77777777-2222-4222-8222-222222222222\.jpg/);
  await expect(bubble(page, "p1").getByText("Họp lớp")).toBeVisible();
  // It opens large here: a group's photo outlives its 24-hour story.
  await card.click();
  await expect(page.getByRole("dialog", { name: "Photo by Kha" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(bubble(page, "p2").getByRole("link", { name: "Added Lan to the group" })).toHaveAttribute("href", "/groups/g1");
});

test("a group chat's options, as on Messenger: everyone with their nickname, a nickname given, a member added and one taken out", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const server = await chatServer(page, [row("k1", kha, "Kha", "Chào cả lớp", 3)], { kind: "group" });
  await page.goto("/chat/c1");
  // The first screen of a dev server can be slow under a full run.
  await expect(bubble(page, "k1").getByText("Kha", { exact: true })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Tùy chọn cuộc trò chuyện" }).click();
  const people = page.getByRole("dialog").getByRole("region", { name: "Thành viên" });
  await expect(people.getByRole("listitem")).toHaveCount(3);

  // A nickname for Kha: the thread calls him by it at once.
  await people.getByRole("button", { name: "Đặt biệt danh cho Kha" }).click();
  await people.getByLabel("Biệt danh của Kha").fill("Kha béo");
  await people.getByRole("button", { name: "Lưu" }).click();
  await expect.poll(() => named(server, "set_chat_nickname")).toEqual([{ p_conversation_id: "c1", p_user_id: kha, p_nickname: "Kha béo" }]);
  await expect(people.getByText("Kha · đặt bởi Vy")).toBeVisible();

  // The admin adds a friend, and takes a member out.
  await people.getByRole("button", { name: "Thêm người" }).click();
  const adding = page.getByRole("dialog", { name: "Thêm thành viên" });
  await adding.getByRole("checkbox", { name: /Nam/ }).click();
  await adding.getByRole("button", { name: "Thêm 1 người" }).click();
  await expect.poll(() => named(server, "add_group_members")).toEqual([{ p_group_id: "g1", p_user_ids: ["55555555-2222-4222-8222-222222222222"] }]);
  await expect(people.getByRole("listitem")).toHaveCount(4);
  await people.getByRole("button", { name: "Xóa Lan khỏi nhóm" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Xóa khỏi nhóm" }).click();
  await expect.poll(() => named(server, "remove_group_member")).toEqual([{ p_group_id: "g1", p_user_id: "33333333-2222-4222-8222-222222222222" }]);
  await expect(people.getByRole("listitem")).toHaveCount(3);
  // Nobody takes the admin out, themselves included.
  await expect(people.getByRole("button", { name: "Xóa Vy khỏi nhóm" })).toHaveCount(0);
  await fits(page);
  await page.keyboard.press("Escape");
  await expect(bubble(page, "k1").getByText("Kha béo", { exact: true })).toBeVisible();
});

test("chat on a phone with the keyboard up: the newest message stays right above the box, a thread read further up keeps its place, and what grows at the end stays in view", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await chatServer(page, Array.from({ length: 40 }, (_, index) => row(`k${index}`, index % 3 ? kha : user.id, index % 3 ? "Kha" : "Vy", `Tin nhắn số ${index + 1}`, 80 - index)));
  await page.goto("/chat/c1");
  const box = page.getByRole("textbox", { name: "Tin nhắn" });
  await expect(bubble(page, "k39")).toBeVisible({ timeout: 15_000 });
  // How far above the top of the box the bottom of a message is: 0 to a few pixels when it is the last thing seen.
  const gap = (id: string) => page.evaluate(id => {
    const message = document.getElementById(`msg-${id}`)!.getBoundingClientRect();
    return Math.round(document.querySelector(".chat-composer")!.getBoundingClientRect().top - message.bottom);
  }, id);
  const settle = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect.poll(() => gap("k39")).toBeLessThan(60);

  // The keyboard comes up (the screen gets 330px shorter, as on Android): the newest message is still right above the box.
  await box.focus();
  await page.setViewportSize({ width: 390, height: 514 });
  await settle();
  await expect.poll(() => gap("k39")).toBeLessThan(60);
  expect(await gap("k39")).toBeGreaterThanOrEqual(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await settle();

  // Read a little further up (out of the "at the end" zone), then the keyboard comes: what was above the box stays there.
  await page.locator("[data-thread] > div").first().evaluate(list => { list.scrollTop = list.scrollHeight - list.clientHeight - 250; });
  await settle();
  const before = await gap("k35");
  await page.setViewportSize({ width: 390, height: 514 });
  await settle();
  await expect.poll(() => gap("k35")).toBe(before);
  await page.setViewportSize({ width: 390, height: 844 });
  await settle();
  await expect.poll(() => gap("k35")).toBe(before);

  // At the end, something grows under the newest message (a photo that finishes loading, "đang nhập…"): the end stays in view.
  await page.locator("[data-thread] > div").first().evaluate(list => { list.scrollTop = list.scrollHeight; });
  await settle();
  await bubble(page, "k39").evaluate(message => { const extra = document.createElement("div"); extra.id = "grown"; extra.style.height = "180px"; message.after(extra); });
  await settle();
  await expect.poll(() => page.evaluate(() => Math.round(document.querySelector(".chat-composer")!.getBoundingClientRect().top - document.getElementById("grown")!.getBoundingClientRect().bottom))).toBeLessThan(60);
});

test.describe("chat on a touch phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("an open chat holds still under the finger: only the messages scroll, the bar on top and the end of the thread do not drag the screen", async ({ page }) => {
    await signIn(page);
    await chatServer(page, Array.from({ length: 40 }, (_, index) => row(`p${index}`, kha, "Kha", `Tin nhắn số ${index + 1}`, 80 - index)));
    await page.goto("/chat/c1");
    await expect(bubble(page, "p39")).toBeVisible({ timeout: 15_000 });
    /** Drags one finger on what the selector names, by dx/dy, and says whether the page stopped it. */
    const drag = (selector: string, dx: number, dy: number) => page.evaluate(([selector, dx, dy]) => {
      const target = document.querySelector(selector as string)!;
      const box = target.getBoundingClientRect();
      const at = (x: number, y: number) => new Touch({ identifier: 1, target, clientX: x, clientY: y });
      const x = box.left + box.width / 2, y = box.top + Math.min(box.height / 2, 20);
      target.dispatchEvent(new TouchEvent("touchstart", { touches: [at(x, y)], bubbles: true, cancelable: true }));
      const move = new TouchEvent("touchmove", { touches: [at(x + (dx as number), y + (dy as number))], bubbles: true, cancelable: true });
      target.dispatchEvent(move);
      target.dispatchEvent(new TouchEvent("touchend", { touches: [], bubbles: true, cancelable: true }));
      return move.defaultPrevented;
    }, [selector, dx, dy] as const);

    expect(await drag(".chat-pane-head", 0, 40)).toBe(true);
    expect(await drag(".chat-composer", 0, -40)).toBe(true);
    // At the end: a finger going down shows older messages (scrolls); going up there is nothing more, so it is stopped.
    expect(await drag("#msg-p39", 0, 40)).toBe(false);
    expect(await drag("#msg-p39", 0, -40)).toBe(true);
    // At the top, the other way round.
    await page.locator("[data-thread] > div").first().evaluate(list => { list.scrollTop = 0; });
    expect(await drag("[data-thread] > div > div > *:nth-child(2)", 0, -40)).toBe(false);
    expect(await drag("[data-thread] > div > div > *:nth-child(2)", 0, 40)).toBe(true);
    // Sideways (a swipe to answer) is left alone.
    expect(await drag("#msg-p20", -60, 10)).toBe(false);
  });

  test("a long press lifts a message with its menu, which stays when the finger lets go and fits a 320px screen; a scroll does not press a bubble", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await signIn(page);
    await chatServer(page, [row("p1", kha, "Kha", "để mình xem lịch đã nhé, tối nay có deadline môn KTPM rồi", 5)]);
    await page.goto("/chat/c1");
    await expect(bubble(page, "p1")).toBeVisible({ timeout: 15_000 });
    const cdp = await page.context().newCDPSession(page);
    const box = (await bubble(page, "p1").locator(".bubble").boundingBox())!;
    const at = { x: box.x + 20, y: box.y + box.height / 2 };
    // A finger that moves at once is a scroll: the bubble under it is not shown pressed.
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: at.x, y: at.y + 40 }] });
    await page.waitForTimeout(200);
    await expect(page.locator(".bubble-pressed")).toHaveCount(0);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    // Held still: the menu opens, and is still there after the finger lets go (the click that follows is not a tap on its backdrop).
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
    await expect(menu(page)).toBeVisible();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(300);
    await expect(menu(page)).toBeVisible();
    // The six reactions are all on the screen.
    for (const sign of await menu(page).locator("[data-reaction]").all()) {
      const place = (await sign.boundingBox())!;
      expect(place.x).toBeGreaterThanOrEqual(0);
      expect(place.x + place.width).toBeLessThanOrEqual(320);
    }
    await menu(page).getByRole("button", { name: "Trả lời" }).click();
    await expect(menu(page)).toHaveCount(0);
    await expect(page.getByText("Trả lời Kha")).toBeVisible();
  });

  test("on an iPhone the chat remains stable when the box is tapped without premature shrinkage", async ({ page }) => {
    await signIn(page);
    await chatServer(page, [row("q1", kha, "Kha", "Chào", 3)]);
    await page.goto("/chat/c1");
    const height = () => page.locator(".chat-viewport").evaluate(element => Math.round(element.getBoundingClientRect().height));
    await expect.poll(height).toBe(844);
    await page.getByRole("textbox", { name: "Tin nhắn" }).focus();
    // Chat height stays stable and does not prematurely shrink or jerk before keyboard resizes the viewport
    await expect.poll(height).toBe(844);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  const mobileDevices = [
    { name: "iPhone 14", width: 390, height: 844 },
    { name: "iPhone 15 Pro", width: 393, height: 852 },
  ] as const;

  for (const dev of mobileDevices) {
    test(`mobile chat on ${dev.name} (${dev.width}x${dev.height}): focusing composer keeps scroll at 0, header at top, and composer docked at visual viewport bottom`, async ({ page }) => {
      await page.setViewportSize({ width: dev.width, height: dev.height });
      await signIn(page);
      await chatServer(page, Array.from({ length: 25 }, (_, i) => row(`m${i}`, kha, "Kha", `Tin nhắn ${i + 1}`, 50 - i)));
      await page.goto("/chat/c1");
      const box = page.getByRole("textbox", { name: "Tin nhắn" });
      await expect(box).toBeVisible();

      const getMetrics = () => page.evaluate(() => {
        const head = document.querySelector(".chat-pane-head")?.getBoundingClientRect();
        const comp = document.querySelector(".chat-composer")?.getBoundingClientRect();
        const vv = window.visualViewport;
        return {
          scrollY: window.scrollY,
          scrollX: window.scrollX,
          headTop: head ? Math.round(head.top) : null,
          headBottom: head ? Math.round(head.bottom) : null,
          compTop: comp ? Math.round(comp.top) : null,
          compBottom: comp ? Math.round(comp.bottom) : null,
          vvHeight: vv ? Math.round(vv.height) : window.innerHeight,
        };
      });

      // 1. Initial state before focus: zero scroll, header at top, composer docked at bottom.
      let m = await getMetrics();
      expect(m.scrollY).toBe(0);
      expect(m.headTop).toBe(0);
      expect(m.compBottom).toBe(dev.height);
      expect(m.compTop!).toBeGreaterThan(m.headBottom!);

      // 2. Focus composer textarea: scroll remains 0, header at top, composer docked at bottom.
      await box.focus();
      m = await getMetrics();
      expect(m.scrollY).toBe(0);
      expect(m.headTop).toBe(0);
      expect(m.compBottom).toBe(dev.height);
      expect(m.compTop!).toBeGreaterThan(m.headBottom!);

      // 3. Mobile keyboard opens (simulated viewport height reduction by ~330px).
      const keyboardCover = 330;
      const shrunkHeight = dev.height - keyboardCover;
      await page.setViewportSize({ width: dev.width, height: shrunkHeight });
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));

      m = await getMetrics();
      expect(m.scrollY).toBe(0);
      expect(m.headTop).toBe(0);
      expect(m.compBottom).toBe(shrunkHeight);
      expect(m.compTop!).toBeGreaterThan(m.headBottom!);

      // 4. Typing multiline text: composer auto-grows up to 128px, staying docked at bottom without pushing header.
      await box.fill("Dòng 1\nDòng 2\nDòng 3\nDòng 4\nDòng 5");
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));

      m = await getMetrics();
      expect(m.scrollY).toBe(0);
      expect(m.headTop).toBe(0);
      expect(m.compBottom).toBe(shrunkHeight);
      expect(m.compTop!).toBeGreaterThan(m.headBottom!);

      // 5. Attempting manual window scroll while keyboard is active must not scroll page.
      await page.evaluate(() => window.scrollTo(0, 100));
      m = await getMetrics();
      expect(m.scrollY).toBe(0);

      // 6. Blur and keyboard dismissal cleanly restores composer to bottom of full viewport.
      await box.blur();
      await page.setViewportSize({ width: dev.width, height: dev.height });
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));

      m = await getMetrics();
      expect(m.scrollY).toBe(0);
      expect(m.headTop).toBe(0);
      expect(m.compBottom).toBe(dev.height);
      expect(m.compTop!).toBeGreaterThan(m.headBottom!);
    });
  }

  test("mobile chat on iPhone 15 Pro (393x852) with simulated iOS visualViewport resize keeps composer docked and page scroll locked", async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await page.addInitScript(() => {
      const state = { covered: 0, top: 0 };
      (window as unknown as { fakeViewport: typeof state }).fakeViewport = state;
      const viewport = window.visualViewport!;
      Object.defineProperty(viewport, "height", { get: () => window.innerHeight - state.covered });
      Object.defineProperty(viewport, "offsetTop", { get: () => state.top });
    });
    await signIn(page);
    await chatServer(page, Array.from({ length: 25 }, (_, i) => row(`v${i}`, kha, "Kha", `Tin nhắn ${i + 1}`, 50 - i)));
    await page.goto("/chat/c1");
    const box = page.getByRole("textbox", { name: "Tin nhắn" });
    await expect(box).toBeVisible();

    const setViewport = (covered: number, top: number) => page.evaluate(([covered, top]) => {
      Object.assign((window as unknown as { fakeViewport: object }).fakeViewport, { covered, top });
      window.visualViewport!.dispatchEvent(new Event("resize"));
    }, [covered, top]);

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

    // Initial state
    let m = await getMetrics();
    expect(m.scrollY).toBe(0);
    expect(m.headTop).toBe(0);
    expect(m.compBottom).toBe(852);

    // Focus composer and simulate iOS Safari keyboard appearance (336px covered)
    await box.focus();
    await setViewport(336, 0);
    await expect.poll(() => getMetrics().then(metric => metric.compBottom)).toBe(852 - 336);

    m = await getMetrics();
    expect(m.scrollY).toBe(0);
    expect(m.headTop).toBe(0);
    expect(m.compTop!).toBeGreaterThan(m.headBottom!);

    // Dismiss keyboard
    await box.blur();
    await setViewport(0, 0);
    await expect.poll(() => getMetrics().then(metric => metric.compBottom)).toBe(852);

    m = await getMetrics();
    expect(m.scrollY).toBe(0);
    expect(m.headTop).toBe(0);
  });

  test("mobile chat: lightbox photo zoom, pan, and double-tap interactions do not break or glitch layout", async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await signIn(page);
    await chatServer(page, [
      row("p1", kha, "Kha", "", 2, {
        kind: "photo",
        attachments: [{ path: "c1/p1/0.jpg", width: 1200, height: 800 }],
      }),
    ]);
    await page.goto("/chat/c1");

    // Open photo in lightbox
    const photoBtn = page.getByRole("button", { name: "Mở ảnh 1/1" });
    await expect(photoBtn).toBeVisible();
    await photoBtn.click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const img = dialog.getByRole("img", { name: "Ảnh 1/1" });
    await expect(img).toBeVisible();

    const getTransform = () => img.evaluate(el => el.style.transform);
    expect(await getTransform()).toBe("translate3d(0px, 0px, 0px) scale(1)");
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // 1. Zoom in with Plus button
    const zoomIn = page.getByRole("button", { name: "Phóng to ảnh" });
    await zoomIn.click();
    await expect.poll(getTransform).toContain("scale(1.75)");
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Zoom in further
    await zoomIn.click();
    await expect.poll(getTransform).toContain("scale(2.5)");
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // 2. Pan while zoomed via pointer drag
    await page.evaluate(() => {
      const stage = document.querySelector("[role='dialog'] img")!.parentElement!;
      const rect = stage.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      stage.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 1, clientX: cx, clientY: cy, bubbles: true }));
      stage.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: cx + 40, clientY: cy + 30, bubbles: true }));
      stage.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, clientX: cx + 40, clientY: cy + 30, bubbles: true }));
    });
    await expect.poll(getTransform).toMatch(/translate3d\(40px,\s*30px,\s*0px\)\s*scale\(2\.5\)/);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // 3. Reset zoom button
    const resetBtn = page.getByRole("button", { name: "Đặt lại kích thước ảnh" });
    await expect(resetBtn).toBeVisible();
    await resetBtn.click();
    await expect.poll(getTransform).toBe("translate3d(0px, 0px, 0px) scale(1)");
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // 4. Double-tap zoom on image
    await img.dblclick();
    await expect.poll(getTransform).toContain("scale(2.5)");
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // Double-tap again to reset to 1x
    await img.dblclick();
    await expect.poll(getTransform).toBe("translate3d(0px, 0px, 0px) scale(1)");
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // 5. Close lightbox
    await page.getByRole("button", { name: "Đóng ảnh" }).click();
    await expect(dialog).toBeHidden();

    // 6. Verify underlying chat layout is completely intact
    const head = await page.locator(".chat-pane-head").boundingBox();
    const comp = await page.locator(".chat-composer").boundingBox();
    expect(Math.round(head!.y)).toBe(0);
    expect(Math.round(comp!.y + comp!.height)).toBe(852);
    expect(comp!.y).toBeGreaterThan(head!.y + head!.height);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // Textarea remains fully interactive
    const box = page.getByRole("textbox", { name: "Tin nhắn" });
    await box.fill("Ảnh nét lắm");
    await page.getByRole("button", { name: "Gửi tin nhắn" }).click();
    await expect(page.locator("[data-thread]").getByText("Ảnh nét lắm")).toBeVisible();
  });
});

test("in a group, an @ lists the people to name and a name in a message stands out; the names chosen go with the message", async ({ page }) => {
  const lan = "33333333-2222-4222-8222-222222222222";
  await signIn(page);
  const server = await chatServer(page, [row("g1", kha, "Kha", "@Vy @mọi người tối nay họp nhé", 5, { mentions: [{ id: user.id, name: "Vy" }, { id: null, name: "mọi người" }] })], { kind: "group" });
  await page.goto("/chat/c1");
  // The reader named, and everyone: both stand out.
  await expect(bubble(page, "g1").locator(".mention")).toHaveText(["@Vy", "@mọi người"], { timeout: 15_000 });
  await expect(bubble(page, "g1").locator('.mention[data-me="true"]')).toHaveCount(2);

  const box = page.getByRole("textbox", { name: "Tin nhắn" });
  const list = page.getByRole("listbox", { name: "Nhắc đến ai" });
  // Typed without accents: "la" finds Lan. Enter takes the lit name, and the box keeps the focus.
  await box.fill("Hỏi @la");
  await expect(list.getByRole("option")).toHaveText([/Lan/]);
  expect((await new AxeBuilder({ page }).include(".chat-composer").withRules(["aria-allowed-attr", "aria-required-attr", "aria-required-children", "aria-required-parent", "aria-valid-attr-value", "color-contrast", "list", "listitem"]).analyze()).violations).toEqual([]);
  await box.press("Enter");
  await expect(box).toHaveValue("Hỏi @Lan ");
  await expect(list).toBeHidden();
  await expect(box).toBeFocused();
  // A bare "@": everyone first, then the people; the arrows move, Tab takes.
  await box.pressSequentially("với @");
  await expect(list.getByRole("option")).toHaveText([/Mọi người trong cuộc trò chuyện/, /Kha/, /Lan/]);
  // A screen reader hears how many fit and who is lit.
  await expect(page.locator(".chat-composer p.sr-only[role=status]")).toHaveText("3 người hợp với tên đang gõ. Đang chọn Mọi người trong cuộc trò chuyện.");
  await box.press("ArrowDown");
  await expect(page.locator(".chat-composer p.sr-only[role=status]")).toHaveText("3 người hợp với tên đang gõ. Đang chọn Kha.");
  await box.press("Tab");
  await expect(box).toHaveValue("Hỏi @Lan với @Kha ");
  // Escape closes the list; an e-mail address does not open it.
  await box.pressSequentially("@");
  await expect(list).toBeVisible();
  await box.press("Escape");
  await expect(list).toBeHidden();
  await box.press("Backspace");
  await box.pressSequentially("nhé, mail a@b");
  await expect(list).toBeHidden();
  await box.press("Enter");
  await expect.poll(() => named(server, "post_message").at(-1)?.p_mentions).toEqual([{ id: lan, name: "Lan" }, { id: kha, name: "Kha" }]);
  // A message without names sends no list of them (a database from before mentions does not know the argument).
  await box.fill("Ok");
  await box.press("Enter");
  await expect.poll(() => named(server, "post_message").length).toBe(2);
  expect("p_mentions" in named(server, "post_message")[1]).toBe(false);
});

for (const theme of ["light", "dark"] as const) test(`a group chat's options pass the accessibility checks in the ${theme} theme: the people, a nickname being given, friends to add`, async ({ page }) => {
  await page.addInitScript(value => localStorage.setItem("gnouht-theme", value), theme);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await chatServer(page, [row("k1", kha, "Kha", "Chào cả lớp", 3)], { kind: "group" });
  await page.goto("/chat/c1");
  await expect(bubble(page, "k1")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Tùy chọn cuộc trò chuyện" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("region", { name: "Thành viên" }).getByRole("listitem")).toHaveCount(3);
  const rules = ["color-contrast", "button-name", "link-name", "label", "aria-allowed-attr", "aria-required-attr", "aria-valid-attr-value", "aria-roles", "list", "listitem", "nested-interactive", "duplicate-id-aria"];
  const check = async (step: string) => {
    await page.waitForTimeout(400);
    const found = await new AxeBuilder({ page }).include("[role=dialog]").withRules(rules).analyze();
    expect(found.violations.flatMap(v => v.nodes.map(n => `${step} · ${v.id}: ${n.target.join(" ")}`))).toEqual([]);
  };
  await check("people");
  await dialog.getByRole("button", { name: "Thêm người" }).click();
  await expect(page.getByRole("dialog", { name: "Thêm thành viên" })).toBeVisible();
  await check("add members");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Thêm thành viên" })).toHaveCount(0);
  await page.getByRole("dialog").getByRole("button", { name: "Đặt biệt danh cho Kha" }).click();
  await check("nickname");
});

test("a message with names still goes to a database from before mentions (released in the wrong order): sent again without them", async ({ page }) => {
  await signIn(page);
  const server = await chatServer(page, [row("o1", kha, "Kha", "Chào", 5)], { kind: "group" });
  // That database knows no post_message with p_mentions.
  await page.route("**/rest/v1/rpc/post_message", async route => {
    if ("p_mentions" in (route.request().postDataJSON() ?? {})) return route.fulfill({ status: 404, json: { code: "PGRST202", message: "Could not find the function public.post_message(p_attachments, p_body, p_conversation_id, p_id, p_mentions, p_ref_path, p_ref_title, p_reply_to_id) in the schema cache" } });
    return route.fallback();
  });
  await page.goto("/chat/c1");
  const box = page.getByRole("textbox", { name: "Tin nhắn" });
  await expect(box).toBeVisible({ timeout: 15_000 });
  await box.fill("@la");
  await page.getByRole("listbox", { name: "Nhắc đến ai" }).getByRole("option", { name: /Lan/ }).click();
  await box.pressSequentially("ơi");
  await box.press("Enter");
  await expect.poll(() => named(server, "post_message").length).toBe(1);
  expect(named(server, "post_message")[0]).toMatchObject({ p_body: "@Lan ơi" });
  expect("p_mentions" in named(server, "post_message")[0]).toBe(false);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("opened at a conversation's address, its messages are asked for beside the list of conversations, not after it", async ({ page }) => {
  await signIn(page);
  await chatServer(page, [row("m1", kha, "Kha", "Tối nay đi không?", 1)]);
  const asked: string[] = [];
  // The list answers slowly, as on a phone's network.
  await page.route("**/rest/v1/rpc/list_conversations", async route => { asked.push("list asked"); await new Promise(done => setTimeout(done, 800)); asked.push("list answered"); await route.fallback(); });
  page.on("request", request => { if (request.url().includes("/rpc/list_messages")) asked.push("messages asked"); });
  await page.goto("/chat/c1");
  await expect(bubble(page, "m1")).toBeVisible({ timeout: 15_000 });
  expect(asked.indexOf("messages asked")).toBeGreaterThanOrEqual(0);
  expect(asked.indexOf("messages asked")).toBeLessThan(asked.indexOf("list answered"));
});

test("a notification tapped while the app is open takes it to the conversation without loading the app again, and the app tells the worker so", async ({ page }) => {
  await signIn(page);
  await chatServer(page, [row("m1", kha, "Kha", "Tối nay đi không?", 1)]);
  await page.goto("/chat");
  await expect(page.getByRole("link", { name: /Kha/ }).first()).toBeVisible({ timeout: 15_000 });
  // What the page holds now would be gone after a new load.
  await page.evaluate(() => { (window as unknown as { kept: number }).kept = 1; });
  const answer = await page.evaluate(() => new Promise<string>(resolve => {
    const channel = new MessageChannel();
    channel.port1.onmessage = event => resolve(String(event.data));
    setTimeout(() => resolve("no answer"), 3_000);
    navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "gnouht:open", url: "/chat/c1" }, ports: [channel.port2] }));
  }));
  expect(answer).toBe("opened");
  await expect(page).toHaveURL(/\/chat\/c1$/);
  await expect(bubble(page, "m1")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { kept?: number }).kept)).toBe(1);
  // Anything but a plain path inside the app is not followed.
  await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "gnouht:open", url: "https://evil.example/x" } })));
  await expect(page).toHaveURL(/\/chat\/c1$/);
});

test("back on screen after a while, the open conversation shows what came while it was away, without waiting for the realtime line to come back", async ({ page }) => {
  await page.clock.install();
  await signIn(page);
  const server = await chatServer(page, [row("m1", kha, "Kha", "Mai họp lúc mấy giờ?", 5)]);
  await page.goto("/chat/c1");
  await expect(bubble(page, "m1")).toBeVisible({ timeout: 15_000 });
  const show = (state: "hidden" | "visible") => page.evaluate(state => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => state === "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
  // A short look away asks nothing again.
  await show("hidden");
  await page.clock.fastForward(5_000);
  server.messages.push(row("m2", kha, "Kha", "8 giờ nha, nhớ mang laptop", 0));
  await show("visible");
  await page.clock.fastForward(500);
  await expect(bubble(page, "m2")).toHaveCount(0);
  // Away longer (the phone froze the page and its realtime line): the message that came is there on return.
  await show("hidden");
  await page.clock.fastForward(120_000);
  await show("visible");
  await page.clock.fastForward(500);
  await expect(bubble(page, "m2")).toBeVisible();
});

test("a message written offline is not lost when the app is closed before the network comes back: it goes, once, when the chat opens again", async ({ page, context }) => {
  await signIn(page);
  const server = await chatServer(page, [row("m1", kha, "Kha", "Mai họp lúc mấy giờ?", 5)]);
  await page.goto("/chat/c1");
  await expect(bubble(page, "m1")).toBeVisible({ timeout: 15_000 });
  await context.setOffline(true);
  await page.locator("#chat-message").fill("8 giờ nha");
  await page.getByRole("button", { name: "Gửi tin nhắn" }).click();
  // Shown at once, on its way (a small ring, said to a screen reader), the box empty and no error.
  await expect(page.locator(".bubble", { hasText: "8 giờ nha" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Đang gửi…" })).toHaveCount(1);
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(named(server, "post_message")).toEqual([]);
  // The app is closed before the network comes back, and opened again with it.
  await page.close();
  await context.setOffline(false);
  const again = await context.newPage();
  await signIn(again);
  const back = await chatServer(again, server.messages);
  await again.goto("/chat/c1");
  await expect.poll(() => named(back, "post_message").map(body => body.p_body)).toEqual(["8 giờ nha"]);
  await expect(again.locator(".bubble", { hasText: "8 giờ nha" })).toBeVisible();
  await expect(again.locator(".sending-ring")).toHaveCount(0);
  expect(await again.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith("gnouht-chat-outbox:")))).toEqual([]);
});

test("a screen reader hears a message that comes in, not the thread when it opens, nor one's own messages", async ({ page }) => {
  await signIn(page);
  const server = await chatServer(page, [row("h1", kha, "Kha", "Chào", 5)]);
  await page.goto("/chat/c1");
  const heard = page.locator("[data-thread]").locator("xpath=preceding-sibling::p[@role='status']");
  const box = page.getByRole("textbox", { name: "Tin nhắn" });
  await expect(box).toBeVisible({ timeout: 15_000 });
  // The whole list is no longer read out: nothing on opening.
  expect(await page.locator("[data-thread] [aria-live]").count()).toBe(0);
  await expect(page.locator("[data-thread]").locator("xpath=preceding-sibling::p[@role='status']")).toHaveText("");
  // One's own message: nothing.
  await box.fill("Mình tới rồi");
  await box.press("Enter");
  await expect.poll(() => named(server, "post_message").length).toBe(1);
  await page.waitForTimeout(500);
  await expect(page.locator("[data-thread]").locator("xpath=preceding-sibling::p[@role='status']")).toHaveText("");
  // Kha writes back (it comes in with the next reload of the thread).
  server.messages.push(row("h2", kha, "Kha", "Đợi mình 5 phút", -1));
  await box.fill("Ok");
  await box.press("Enter");
  await expect(page.locator("[data-thread]").getByText("Đợi mình 5 phút")).toBeVisible();
  await expect(heard).toHaveText("Kha: Đợi mình 5 phút");
});

test("typing Vietnamese with an input method: the Enter that finishes a letter neither sends nor chooses a name", async ({ page }) => {
  await signIn(page);
  const server = await chatServer(page, [row("v1", kha, "Kha", "Chào", 5)], { kind: "group" });
  await page.goto("/chat/c1");
  const box = page.getByRole("textbox", { name: "Tin nhắn" });
  await expect(box).toBeVisible({ timeout: 15_000 });
  const composingEnter = () => box.evaluate(field => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true })));
  await box.fill("Tối nay đi kh");
  await composingEnter();
  await page.waitForTimeout(400);
  expect(named(server, "post_message")).toHaveLength(0);
  await expect(box).toHaveValue("Tối nay đi kh");
  // With the list of names open, too.
  await box.fill("@l");
  await expect(page.getByRole("listbox", { name: "Nhắc đến ai" })).toBeVisible();
  await composingEnter();
  await expect(box).toHaveValue("@l");
  // An Enter of the keyboard itself still does its job.
  await box.press("Enter");
  await expect(box).toHaveValue("@Lan ");
  await box.pressSequentially("đi không");
  await box.press("Enter");
  await expect.poll(() => named(server, "post_message").length).toBe(1);
});
