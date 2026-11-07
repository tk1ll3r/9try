import { expect, test } from "@playwright/test";
import { signIn } from "./signedIn";

test("sports brackets update results, advance entrants, collect predictions, and fit a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);

  const state: Record<string, unknown>[] = [];
  const votes: Record<string, unknown>[] = [];
  const results: Record<string, unknown>[] = [];
  const gameState: Record<string, unknown> = { balance: 100, isAdmin: true, treasuryBalance: 10_000, reservedLiability: 0, markets: {}, requests: [], pendingRequestAmount: null };
  await page.route("**/rest/v1/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^.*\/rest\/v1/, "");
    if (path === "/rpc/get_tournament_state") return route.fulfill({ json: state });
    if (path === "/rpc/get_tournament_game_state") return route.fulfill({ json: gameState });
    if (path === "/rpc/vote_tournament_match") {
      const body = request.postDataJSON() as Record<string, unknown>;
      votes.push(body);
      const prior = state.find(row => row.match_id === body.p_match_id);
      const row = prior ?? { match_id: body.p_match_id, score: "", winner: null, updated_at: null, votes_a: 0, votes_b: 0, my_vote: null };
      if (!prior) state.push(row);
      row.my_vote = body.p_pick;
      row.votes_a = body.p_pick === "a" ? 1 : 0;
      row.votes_b = body.p_pick === "b" ? 1 : 0;
      return route.fulfill({ json: null });
    }
    if (path === "/rpc/save_tournament_result") {
      const body = request.postDataJSON() as Record<string, unknown>;
      results.push(body);
      let row = state.find(item => item.match_id === body.p_match_id);
      if (body.p_winner === null) state.splice(state.indexOf(row!), 1);
      else {
        if (!row) { row = { match_id: body.p_match_id, votes_a: 0, votes_b: 0, my_vote: null }; state.push(row); }
        row.score = body.p_score;
        row.winner = body.p_winner;
        row.updated_at = "2026-10-30T09:00:00.000Z";
      }
      return route.fulfill({ json: null });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto("/tournaments");
  await expect(page.getByRole("heading", { name: "Nhánh đấu hội thao" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Cầu lông · Đơn nam" })).toBeVisible();
  const rounds = page.locator('[aria-label="Các vòng đấu"]');
  await expect(rounds).toBeVisible();
  expect(await rounds.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);

  const firstMatch = page.getByRole("article", { name: "Trận 1", exact: true });
  await firstMatch.getByRole("button", { name: "Dự đoán thắng: Nguyễn Quốc Nguyên" }).click();
  await expect(firstMatch.getByRole("button", { name: "Dự đoán thắng: Nguyễn Quốc Nguyên" })).toHaveAttribute("aria-pressed", "true");
  expect(votes).toEqual([{ p_match_id: "bd-ms-1", p_pick: "b" }]);

  await firstMatch.getByRole("button", { name: "Ghi nhận bên A thắng trận 1", exact: true }).click();
  const matchFourteen = page.getByRole("article", { name: "Trận 14", exact: true });
  await expect(matchFourteen).toContainText("Trương Bảo Duy");
  expect(results[0]).toMatchObject({ p_match_id: "bd-ms-1", p_winner: "a" });

  const secondMatch = page.getByRole("article", { name: "Trận 2", exact: true });
  await secondMatch.getByRole("button", { name: "Nhập tỉ số" }).click();
  const editor = page.getByRole("dialog", { name: "Cập nhật trận 2" });
  await editor.getByLabel("Tỉ số (không bắt buộc)").fill("21-18, 21-16");
  await editor.getByRole("radio").nth(0).check();
  await editor.getByRole("button", { name: "Lưu kết quả" }).click();
  await expect(editor).toBeHidden();
  expect(results[1]).toMatchObject({ p_match_id: "bd-ms-2", p_score: "21-18, 21-16", p_winner: "a" });

  await page.getByRole("tab", { name: "Bóng bàn · Nữ" }).click();
  await expect(page.getByRole("heading", { name: "Bóng bàn · Nữ" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Bảng xếp hạng vòng bảng" })).toBeVisible();
  for (const width of [320, 360, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: width < 400 ? 740 : 900 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px tournament page should fit`).toBe(true);
  }
});

test("players can stake play coins and send a top-up request", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);

  const state: Record<string, unknown>[] = [];
  const actions: Record<string, unknown>[] = [];
  const gameState: Record<string, any> = { balance: 100, isAdmin: false, treasuryBalance: null, reservedLiability: null, markets: {}, requests: [], pendingRequestAmount: null };
  await page.route("**/rest/v1/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^.*\/rest\/v1/, "");
    if (path === "/rpc/get_tournament_state") return route.fulfill({ json: state });
    if (path === "/rpc/get_tournament_game_state") return route.fulfill({ json: gameState });
    if (path === "/rpc/place_tournament_bet") {
      const body = request.postDataJSON() as Record<string, any>;
      actions.push({ method: "bet", ...body });
      gameState.balance += (gameState.markets[body.p_match_id]?.myStake ?? 0) - body.p_stake;
      const prior = gameState.markets[body.p_match_id] ?? { participants: 0, totalA: 0, totalB: 0 };
      gameState.markets[body.p_match_id] = {
        status: "open", participants: prior.participants || 1,
        totalA: body.p_side === "a" ? body.p_stake : 0,
        totalB: body.p_side === "b" ? body.p_stake : 0,
        mySide: body.p_side, myStake: body.p_stake, winningSide: null,
      };
      return route.fulfill({ json: null });
    }
    if (path === "/rpc/request_tournament_coin_topup") {
      const body = request.postDataJSON() as Record<string, any>;
      actions.push({ method: "request", ...body });
      gameState.pendingRequestAmount = body.p_amount;
      return route.fulfill({ json: "00000000-0000-4000-8000-000000000555" });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto("/tournaments");
  const firstMatch = page.getByRole("article", { name: "Trận 1", exact: true });
  await firstMatch.getByLabel("Số xu cược trận 1").fill("10");
  await firstMatch.getByRole("button", { name: "Đặt cược" }).click();
  await expect(firstMatch).toContainText("Bạn đã cược 10 xu cho bên A.");
  await expect(firstMatch).toContainText("1/6 người");
  expect(actions[0]).toMatchObject({ method: "bet", p_match_id: "bd-ms-1", p_side: "a", p_stake: 10 });

  await page.getByLabel("Số xu muốn nhận").fill("500");
  await page.getByRole("button", { name: "Gửi yêu cầu đến admin" }).click();
  await expect(page.getByText("Yêu cầu nhận 500 xu đang chờ admin xử lý.")).toBeVisible();
  expect(actions[1]).toMatchObject({ method: "request", p_amount: 500 });

  const smallControls = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("a, button, input, select, textarea")]
    .filter(element => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && Number(style.opacity) !== 0
        && !element.closest(".sr-only") && !(element as HTMLButtonElement).disabled && box.height < 43.5;
    })
    .map(element => `${element.tagName.toLowerCase()} ${element.getAttribute("aria-label") || element.textContent?.trim() || "control"}`));
  expect(smallControls, "tournament controls should remain finger-sized").toEqual([]);
});
