import { expect, test } from "@playwright/test";
// Board game (Ma sói) is hidden from the app since 2026-11-21 at the owner's request (src/app/modules.ts). A dev
// server shows it with E2E_BOARD_GAMES=1:  E2E_BOARD_GAMES=1 npx playwright test e2e/werewolf.spec.ts
test.skip(process.env.E2E_BOARD_GAMES !== "1" || process.env.E2E_PREVIEW === "1", "Board game is hidden (src/app/modules.ts)");
import { kha, signIn, user } from "./signedIn";
import { fits, gameServer, lan, minh, type Row } from "./werewolfServer";

const called = (state: { calls: { name: string; body: Row }[] }, name: string) => state.calls.filter(call => call.name === name).map(call => call.body);

test("Ma sói on a phone: open a game, start it, see one's role, bite at night, vote by day, and the end shows every role", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const state = await gameServer(page);
  // Board games, then Ma sói.
  await page.goto("/games");
  await expect(page.getByRole("heading", { name: "Board game", level: 1 })).toBeVisible();
  await page.getByRole("link", { name: /Ma sói/ }).click();
  await expect(page.getByRole("heading", { name: /Ma sói/, level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: /Ván của Lan/ })).toContainText("3/6");
  // Who runs the game is one big choice: the app, here.
  await page.getByRole("radio", { name: /Máy làm quản trò/ }).click();
  await expect(page.getByRole("radio", { name: /Máy làm quản trò/ })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: "Mở ván mới" }).click();
  await expect(page).toHaveURL(/\/games\/werewolf\/g1$/);
  expect(called(state, "werewolf_create")).toEqual([{ p_title: null, p_night_seconds: 60, p_day_seconds: 180 }]);
  expect(called(state, "werewolf_configure")).toEqual([]);

  // The lobby: four people, the host starts.
  await expect(page.getByRole("heading", { name: "Phòng chờ", level: 1 })).toBeVisible();
  await expect(page.getByText("Với 4 người: Ma sói ×1 · Tiên tri ×1 · Dân làng ×2")).toBeVisible();
  await fits(page);
  await page.getByRole("button", { name: "Bắt đầu" }).click();
  expect(called(state, "werewolf_start")).toEqual([{ p_game: "g1" }]);

  // Night: the role lies face down until tapped, then turns over; a wolf chooses whom to bite among the others.
  // The page behind the sheet that has just risen is out of the accessibility tree, as under any dialog.
  await expect(page.getByRole("heading", { name: "Đêm 1", level: 1, includeHidden: true })).toBeVisible();
  // The choice of the turn rises above the table by itself; "Để sau" lowers it to a button at the foot.
  const sheet = page.getByRole("dialog", { name: "Chọn một người để cắn đêm nay." });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Để sau" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("timer")).toBeVisible();
  await page.getByRole("button", { name: "Chạm để xem vai của bạn" }).click();
  await expect(page.getByRole("button", { name: /Vai của bạn: Ma sói/ })).toHaveAttribute("aria-pressed", "true");
  // Nothing the player does not need: no mode, no count of the living on the stage, just the night and the turn.
  await expect(page.getByText("Máy làm quản trò")).toHaveCount(0);
  await expect(page.getByText(/^Còn sống: /)).toHaveCount(0);
  await expect(page.getByText("Đến lượt bạn!")).toBeVisible();
  await expect(page.getByText("Chọn một người để cắn đêm nay.")).toBeVisible();
  // In the sheet: a tap picks, the button says what happens and does it, and the sheet sinks away.
  await page.getByRole("button", { name: "Chọn người" }).click();
  await sheet.getByRole("radio", { name: /Lan/ }).click();
  await sheet.getByRole("button", { name: "Cắn Lan" }).click();
  await expect.poll(() => called(state, "werewolf_act")).toEqual([{ p_game: "g1", p_kind: "bite", p_target: lan }]);
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText("Bạn chọn: Lan")).toBeVisible();
  // At night only the wolves talk, in their own channel.
  await page.getByPlaceholder("Nói với bầy sói…").fill("Cắn Lan nhé");
  await page.getByRole("button", { name: "Gửi", exact: true }).click();
  await expect.poll(() => called(state, "werewolf_say").map(call => call.p_channel + ":" + call.p_body)).toEqual(["wolves:Cắn Lan nhé"]);

  // Day: who died is in the log; the votes are open; a tap votes, and "nobody" is a vote too.
  state.phase = "day";
  await page.reload();
  await expect(page.getByRole("heading", { name: "Ngày 1", level: 1, includeHidden: true })).toBeVisible();
  const votes = page.getByRole("dialog", { name: "Bàn bạc rồi bỏ phiếu treo cổ một người." });
  await votes.getByRole("radio", { name: /Minh/ }).click();
  await votes.getByRole("button", { name: "Treo cổ Minh" }).click();
  await expect.poll(() => called(state, "werewolf_act").at(-1)).toEqual({ p_game: "g1", p_kind: "vote", p_target: minh });
  await expect(votes).toHaveCount(0);
  await page.getByRole("button", { name: "Không treo cổ ai" }).click();
  await expect.poll(() => called(state, "werewolf_act").at(-1)).toEqual({ p_game: "g1", p_kind: "vote", p_target: null });
  await page.locator("details", { hasText: "Nhật ký" }).locator("summary").click();
  await expect(page.getByText("Kha đã chết trong đêm. Vai: Dân làng.")).toBeVisible();
  await expect(page.getByRole("img", { name: /Vy · bạn · Ma sói · 1 phiếu/ })).toBeVisible();

  // The end: the winners, and every role turned over.
  state.phase = "ended";
  await page.reload();
  await expect(page.getByRole("heading", { name: "Ma sói thắng!", level: 2 })).toBeVisible();
  await expect(page.getByRole("img", { name: /Lan · đã chết · Tiên tri/ })).toBeVisible();
  await expect(page.getByRole("img", { name: /Minh · Dân làng/ })).toBeVisible();
  await fits(page);
});

test("when the time shown runs out, the app asks the server to move on, once", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const state = await gameServer(page);
  state.phase = "night";
  state.endsIn = -1;
  await page.goto("/games/werewolf/g1");
  await expect(page.getByRole("heading", { name: /Đêm 1|Ngày 1/, level: 1, includeHidden: true })).toBeVisible();
  await expect.poll(() => called(state, "werewolf_tick")).toEqual([{ p_game: "g1", p_force: false }]);
});

/** A game with a game master, seen by Vy: first as the host in the lobby, then as the game master at night. */
async function tableServer(page: import("@playwright/test").Page) {
  const state = { phase: "lobby" as "lobby" | "night", moderator: null as string | null, roles: null as Row | null, calls: [] as { name: string; body: Row }[] };
  const players = () => [
    { user_id: user.id, name: "Vy", seat: 1 }, { user_id: kha, name: "Kha", seat: 2 }, { user_id: lan, name: "Lan", seat: 3 },
    { user_id: minh, name: "Minh", seat: 4 }, { user_id: "55555555-2222-4222-8222-222222222222", name: "Nam", seat: 5 },
  ].filter(player => player.user_id !== state.moderator).map((player, index) => ({ ...player, avatar_url: null, alive: true, died_round: null, left: false,
    role: state.phase === "night" ? ["wolf", "seer", "hunter", "villager"][index] ?? "villager" : null }));
  await page.route("**/rest/v1/**", route => {
    const request = route.request(); const path = new URL(request.url()).pathname.replace(/^.*\/rest\/v1/, "");
    const body = (request.method() === "POST" ? request.postDataJSON() ?? {} : {}) as Row; const name = path.slice(5);
    if (!path.startsWith("/rpc/")) return route.fulfill({ json: [] });
    if (name.startsWith("werewolf_") && name !== "werewolf_state") state.calls.push({ name, body });
    if (name === "werewolf_set_moderator") state.moderator = body.p_user_id;
    if (name === "werewolf_configure") state.roles = body.p_roles;
    if (name === "werewolf_state") return route.fulfill({ json: {
      id: "g2", title: "Bàn thứ Sáu", status: state.phase, round: 1, host_id: user.id, winner: null, mode: "moderated", roles: state.roles,
      capacity: state.roles ? Object.values(state.roles).reduce((sum: number, n) => sum + Number(n), 0) : 16, next_game_id: null,
      moderator_id: state.moderator, moderator_name: state.moderator === user.id ? "Vy" : state.moderator ? "Kha" : null, is_moderator: state.phase === "night",
      phase_ends_at: null, night_seconds: 60, day_seconds: 180, server_now: new Date().toISOString(), me: null, players: players(),
      pack: [], wolves_done: true, victim: lan, votes: null, events: [], messages: [],
      choices: state.phase === "night" ? [{ actor: kha, kind: "bite", target_id: lan }, { actor: lan, kind: "see", target_id: kha }] : null,
    } });
    return route.fulfill({ json: null });
  });
  return state;
}

test("a table with a game master: the host names one, chooses the cards, and the game master runs the night", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const state = await tableServer(page);
  await page.goto("/games/werewolf/g2");
  const setup = page.getByRole("region", { name: "Thiết lập ván" });
  await expect(setup).toBeVisible();
  // Five seated; the host makes themselves game master, which frees a seat.
  await expect(page.getByText("Chọn một người làm quản trò.")).toBeVisible();
  await setup.getByRole("button", { name: "Tôi làm quản trò" }).click();
  await expect.poll(() => called(state, "werewolf_set_moderator")).toEqual([{ p_game: "g2", p_user_id: user.id }]);
  // Their own cards: one wolf, a seer, a hunter, one villager for the four left.
  await setup.getByRole("button", { name: "Tự chọn từng vai" }).click();
  const more = (role: string) => setup.getByRole("button", { name: `Thêm một ${role}` });
  const fewer = (role: string) => setup.getByRole("button", { name: `Bớt một ${role}` });
  await fewer("Dân làng").click();
  await more("Thợ săn").click();
  await expect(setup.getByText("4 lá: 1 sói, 3 phe dân · cần đúng 4 người chơi")).toBeVisible();
  await setup.getByRole("button", { name: "Lưu lá bài" }).click();
  await expect.poll(() => called(state, "werewolf_configure").at(-1)).toMatchObject({ p_mode: "moderated", p_roles: { wolf: 1, seer: 1, hunter: 1, villager: 1 } });
  await expect(page.getByRole("button", { name: "Bắt đầu" })).toBeEnabled();

  // The night, as the game master sees it: the call order with who holds each card and what they chose.
  state.phase = "night";
  await page.reload();
  const table = page.getByRole("region", { name: "Bàn của quản trò" });
  await expect(table.getByText("Gọi theo thứ tự")).toBeVisible();
  await expect(table.getByText("Sói đang chọn cắn: Lan")).toBeVisible();
  await expect(page.getByRole("button", { name: "Chạm để xem vai của bạn" })).toHaveCount(0);
  await table.getByRole("listitem").filter({ hasText: "Lan" }).filter({ hasText: "Tiên tri" }).getByRole("button", { name: "Loại" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Loại" }).click();
  await expect.poll(() => called(state, "werewolf_moderate").at(-1)).toEqual({ p_game: "g2", p_action: "kill", p_target: lan, p_text: null });
  await table.getByLabel("Nói với cả bàn").fill("Đêm qua Lan bị cắn");
  await table.getByRole("button", { name: "Thông báo" }).click();
  await expect.poll(() => called(state, "werewolf_moderate").at(-1)).toEqual({ p_game: "g2", p_action: "announce", p_target: null, p_text: "Đêm qua Lan bị cắn" });
  await table.getByRole("button", { name: "Trời sáng" }).click();
  await expect.poll(() => called(state, "werewolf_moderate").at(-1)).toEqual({ p_game: "g2", p_action: "next", p_target: null, p_text: null });
  await fits(page);
});

test("Ma sói conveniences: deck reference dialog, day vote breakdown, latest news, custom clock, and moderator checklist/tags", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const state = await gameServer(page);
  await page.goto("/games/werewolf/g1");
  // Custom clock in lobby.
  const setup = page.getByRole("region", { name: "Thiết lập ván" });
  await setup.getByRole("button", { name: "Tùy chỉnh giờ" }).click();
  await setup.getByRole("button", { name: "Tăng thời gian đêm" }).click();
  await setup.getByRole("button", { name: "Áp dụng giờ" }).click();
  await expect.poll(() => called(state, "werewolf_configure").at(-1)).toMatchObject({ p_mode: "auto", p_night_seconds: 70, p_day_seconds: 180 });
  await expect(page.getByRole("button", { name: "Chép mã phòng" })).toBeVisible();

  // In-match day: latest news banner, vote breakdown, and deck reference modal.
  state.phase = "day";
  await page.reload();
  // The vote rises above the table; lowered, the page is there.
  await page.getByRole("dialog", { name: "Bàn bạc rồi bỏ phiếu treo cổ một người." }).getByRole("button", { name: "Để sau" }).click();
  await expect(page.getByRole("button", { name: "Chọn người" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Diễn biến mới nhất" })).toContainText("Kha đã bị loại (Dân làng)");
  await expect(page.getByRole("region", { name: "Người chơi" })).toContainText("Vy (1): Lan");
  await page.getByRole("button", { name: "Xem bộ bài trong ván" }).click();
  const dialog = page.getByRole("dialog", { name: "Bộ bài trong ván" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Ma sói");
  await dialog.getByRole("button", { name: "Đóng hộp thoại" }).click();
  await fits(page);
});

test("a room code: the lobby shows it, the board game screen opens the room from it, and sending the room to a chat keeps the person in the game", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const state = await gameServer(page);
  const asked: Row[] = [];
  const posted: Row[] = [];
  await page.route("**/rest/v1/rpc/find_board_game", route => { asked.push(route.request().postDataJSON()); return route.fulfill({ json: [{ game: "werewolf", id: "g1", status: "lobby", title: "Ma sói tối thứ Sáu" }] }); });
  await page.route("**/rest/v1/rpc/list_conversations", route => route.fulfill({ json: [{ id: "c9", kind: "group", title: "Lớp 12A", other_user_id: null, group_id: "g9", last_message_at: null, last_message_body: null, unread_count: 0, recent_messages: 0, closes_at: null, closed: false, source_kind: null, source_id: null, owner_id: null, muted: false, muted_until: null }] }));
  await page.route("**/rest/v1/rpc/post_message", route => { posted.push(route.request().postDataJSON()); return route.fulfill({ json: null }); });
  // The Ma sói screen fits a phone, with its two blocks side by side on a wide screen only.
  await page.goto("/games/werewolf");
  await expect(page.getByRole("heading", { name: "Mở ván mới" })).toBeVisible();
  await fits(page);
  await page.goto("/games");
  const box = page.getByRole("form", { name: "Vào phòng bằng mã" });
  await box.getByLabel("Vào phòng bằng mã").fill("ms k7q 2px");
  await box.getByRole("button", { name: "Vào" }).click();
  await expect(page).toHaveURL(/\/games\/werewolf\/g1$/);
  expect(asked).toEqual([{ p_code: "MS-K7Q2PX" }]);
  await expect.poll(() => called(state, "werewolf_join")).toEqual([{ p_game: "g1" }]);
  // The lobby says the code out loud, and sending the room to a chat does not leave it.
  await expect(page.getByText("MS-K7Q2PX")).toBeVisible();
  await page.getByRole("button", { name: "Gửi vào trò chuyện" }).click();
  await page.getByRole("dialog", { name: "Gửi vào trò chuyện" }).getByRole("button", { name: /Lớp 12A/ }).click();
  await expect(page.getByRole("dialog", { name: "Gửi vào trò chuyện" }).getByText("Đã gửi")).toBeVisible();
  expect(posted[0]).toMatchObject({ p_conversation_id: "c9", p_ref_path: "/games/werewolf/g1", p_ref_title: "Ma sói · Ma sói tối thứ Sáu · mã MS-K7Q2PX" });
  await expect(page).toHaveURL(/\/games\/werewolf\/g1$/);
});

