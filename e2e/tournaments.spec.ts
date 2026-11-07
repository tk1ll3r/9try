import { expect, test, type Page } from "@playwright/test";
import { signIn, user } from "./signedIn";

const lan = "33333333-3333-4333-8333-333333333333";
const P = (name: string) => ({ kind: "player", name });
const structure = [
  { id: "bd-xd", name: "Đôi nam nữ", sport: "Cầu lông", status: "scheduled", playDate: "2026-11-08", format: "3 trận", pools: [], matches: [
    { number: 1, round: "Bán kết", roundOrder: 0, a: P("Dzàng"), b: P("K56"), state: "scheduled", liveScore: "" },
    { number: 2, round: "Bán kết", roundOrder: 0, a: P("K75"), b: P("Thần hủy diệt"), state: "live", liveScore: "11-8" },
    { number: 3, round: "Chung kết", roundOrder: 1, a: { kind: "winner", match: 1 }, b: { kind: "winner", match: 2 }, state: "scheduled", liveScore: "" },
  ] },
  { id: "bd-md", name: "Đôi nam", sport: "Cầu lông", status: "coming_soon", playDate: null, format: "", pools: [], matches: [] },
];

/** A small server for the Hội thao screens. `admin` makes the account the app admin. */
async function server(page: Page, admin = false) {
  const calls: { name: string; body: Record<string, unknown> }[] = [];
  let myStake = 0;
  await page.route("**/rest/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    const name = path.split("/rpc/")[1];
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    if (name) calls.push({ name, body });
    if (name === "my_features") return route.fulfill({ json: admin ? ["app_admin"] : [] });
    if (name === "get_tournament_structure") return route.fulfill({ json: structure });
    if (name === "get_tournament_state") return route.fulfill({ json: [] });
    if (name === "get_tournament_game_state") return route.fulfill({ json: {
      balance: 100 - myStake, isAdmin: admin, treasuryBalance: admin ? 10000 : null, reservedLiability: admin ? 10 : null, requests: [], pendingRequestAmount: null,
      markets: { "bd-xd-1": { status: "open", participants: 2, totalA: 30, totalB: 20, mySide: myStake ? "a" : null, myStake, winningSide: null } },
    } });
    if (name === "place_tournament_bet") { myStake = Number(body.p_stake); return route.fulfill({ json: null }); }
    if (name === "list_tournament_coin_board") return route.fulfill({ json: [
      { rank: 1, userId: lan, name: "Lan", avatarUrl: null, balance: 240, inPlay: 20, isMe: false },
      { rank: 2, userId: user.id, name: "Vy", avatarUrl: null, balance: 100, inPlay: 0, isMe: true },
    ] });
    if (name === "list_tournament_coin_transfers") return route.fulfill({ json: [
      { id: "ask-1", kind: "ask", status: "pending", amount: 15, note: "Cho mình mượn", createdAt: new Date().toISOString(), incoming: false, otherId: lan, otherName: "Lan" },
    ] });
    if (name === "admin_list_tournament_wallets") return route.fulfill({ json: [{ userId: lan, name: "Lan", username: "lan", balance: 240, hasWallet: true, inPlay: 20, lastActivity: null }] });
    if (name === "admin_tournament_ledger") return route.fulfill({ json: [{ delta: 100, reason: "starter", matchId: null, note: null, createdAt: new Date().toISOString() }] });
    return route.fulfill({ json: null });
  });
  return calls;
}

test("a member follows a content in its bracket, sees the live score, and bets once", async ({ page }, testInfo) => {
  await signIn(page);
  const calls = await server(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/tournaments");
  const contents = page.getByRole("group", { name: "Nội dung" });
  await expect(contents.getByRole("button")).toHaveCount(2);
  await expect(contents.getByRole("button", { name: /Đôi nam · .*Sắp diễn ra/ })).toBeVisible();
  const bracket = page.getByRole("region", { name: "Sơ đồ nhánh đấu" });
  await expect(bracket.getByRole("button")).toHaveCount(3);
  await expect(bracket.getByRole("button", { name: /Trận 2/ })).toContainText("11-8");
  await page.screenshot({ path: testInfo.outputPath("tournament-bracket.png") });
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await bracket.getByRole("button", { name: /Trận 1/ }).click();
  const sheet = page.getByRole("dialog", { name: "Trận 1 · Bán kết" });
  await sheet.getByRole("button", { name: "Dzàng 30 xu đã cược" }).click();
  await sheet.getByRole("group", { name: "Số xu" }).getByRole("button", { name: "20", exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath("tournament-bet.png") });
  await sheet.getByRole("button", { name: "Cược 20 xu cho Dzàng" }).click();
  await expect(sheet.getByText("Bạn đã cược 20 xu cho Dzàng.")).toBeVisible();
  expect(calls.find(call => call.name === "place_tournament_bet")?.body).toEqual({ p_match_id: "bd-xd-1", p_side: "a", p_stake: 20 });
  await expect(sheet.getByRole("button", { name: /^Cược/ })).toHaveCount(0);

  // The schedule view lists the live match first.
  await sheet.getByRole("button", { name: "Đóng hộp thoại" }).click();
  await expect(sheet).toBeHidden();
  await page.getByRole("radiogroup", { name: "Cách xem" }).getByRole("radio", { name: "Lịch đấu" }).click();
  await expect(page.getByRole("region", { name: "Đang đấu" })).toContainText("K75");
});

test("the admin opens betting, starts a match, posts the live score and finishes it", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, true);
  await page.goto("/tournaments");
  const bracket = page.getByRole("region", { name: "Sơ đồ nhánh đấu" });
  await bracket.getByRole("button", { name: /Trận 3/ }).click();
  const sheet = page.getByRole("dialog", { name: "Trận 3 · Chung kết" });
  await sheet.getByRole("button", { name: "Mở cược" }).click();
  await expect.poll(() => calls.some(call => call.name === "open_tournament_bet_market" && call.body.p_match_id === "bd-xd-3")).toBe(true);
  await sheet.getByRole("button", { name: "Đóng hộp thoại" }).click();
  await expect(sheet).toBeHidden();

  await bracket.getByRole("button", { name: /Trận 2/ }).click();
  const live = page.getByRole("dialog", { name: "Trận 2 · Bán kết" });
  await live.getByLabel("Tỉ số trực tiếp").fill("15-12");
  await live.getByRole("button", { name: "Cập nhật" }).click();
  await expect.poll(() => calls.find(call => call.name === "admin_set_tournament_live_score")?.body).toEqual({ p_match_id: "bd-xd-2", p_score: "15-12" });
  await live.getByLabel("Tỉ số chung cuộc").fill("21-17");
  await live.getByRole("button", { name: "K75 thắng" }).click();
  await expect.poll(() => calls.find(call => call.name === "save_tournament_result")?.body).toMatchObject({ p_match_id: "bd-xd-2", p_score: "21-17", p_winner: "a" });
});

test("the coin board: send coins, answer an ask; the admin adjusts a wallet", async ({ page }, testInfo) => {
  await signIn(page);
  const calls = await server(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/tournaments/coins");
  const board = page.getByRole("list", { name: "Bảng xu" });
  await expect(board.getByRole("listitem")).toHaveCount(2);
  await expect(page.getByRole("region", { name: "Đang xin xu bạn" })).toContainText("Lan xin 15 xu");
  await page.screenshot({ path: testInfo.outputPath("tournament-coins.png") });
  await page.getByRole("region", { name: "Đang xin xu bạn" }).getByRole("button", { name: "Cho xu" }).click();
  await expect.poll(() => calls.find(call => call.name === "answer_tournament_coin_ask")?.body).toEqual({ p_id: "ask-1", p_accept: true });

  await board.getByRole("button", { name: "Gửi xu cho Lan" }).click();
  const send = page.getByRole("dialog", { name: "Gửi xu cho Lan" });
  await send.getByLabel("Lời nhắn").fill("Chúc may mắn");
  await send.getByRole("button", { name: "Gửi 20 xu" }).click();
  await expect.poll(() => calls.find(call => call.name === "send_tournament_coins")?.body).toEqual({ p_to: lan, p_amount: 20, p_note: "Chúc may mắn" });
});

test("the admin's desk lists wallets and changes one", async ({ page }) => {
  await signIn(page);
  const calls = await server(page, true);
  await page.goto("/tournaments/admin");
  await expect(page.getByRole("heading", { name: "Quản trị Hội thao" })).toBeVisible();
  await page.getByRole("radiogroup", { name: "Mục quản trị" }).getByRole("radio", { name: "Ví" }).click();
  await page.getByRole("button", { name: /Lan/ }).first().click();
  await page.getByRole("button", { name: "+50" }).click();
  await expect.poll(() => calls.find(call => call.name === "admin_adjust_tournament_coins")?.body).toMatchObject({ p_user: lan, p_delta: 50 });
});
