import type { SupabaseClient } from "@supabase/supabase-js";
import type { AdminWallet, BetSide, CategoryStatus, CoinBoardRow, CoinTransfer, LedgerLine, TournamentBetMarket, TournamentCategory, TournamentCoinRequest, TournamentGameState, TournamentRepository, TournamentResult } from "../domain/Tournament";

export class SupabaseTournamentRepository implements TournamentRepository {
  private gatewayClient: Promise<import("../../admin/index").AdminGatewayClient> | null = null;

  constructor(private readonly db: SupabaseClient) {}

  private gateway() {
    this.gatewayClient ??= import("../../admin/index").then(m => new m.AdminGatewayClient(this.db));
    return this.gatewayClient;
  }

  /** All 16 tournament admin RPCs + attested admin game state flow through the CryptoTrust DPoP gateway. */
  private async adminCall<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const client = await this.gateway();
    return client.rpc<T>(name, args);
  }

  private mapGameState(data: unknown): TournamentGameState {
    const row = (Array.isArray(data) ? data[0] : data) as Record<string, any> | undefined ?? {};
    const markets = Object.fromEntries(Object.entries(row.markets ?? {}).map(([id, value]: [string, any]) => [id, {
      status: value.status as TournamentBetMarket["status"],
      participants: Number(value.participants ?? 0),
      totalA: Number(value.totalA ?? 0),
      totalB: Number(value.totalB ?? 0),
      mySide: value.mySide === "a" || value.mySide === "b" ? value.mySide : null,
      myStake: Number(value.myStake ?? 0),
      winningSide: value.winningSide === "a" || value.winningSide === "b" ? value.winningSide : null,
    } satisfies TournamentBetMarket]));
    const requests = (row.requests ?? []).map((request: any): TournamentCoinRequest => ({
      id: request.id,
      userId: request.userId,
      name: request.name,
      username: request.username ?? null,
      amount: Number(request.amount ?? 0),
      createdAt: request.createdAt,
    }));
    return {
      balance: Number(row.balance ?? 0),
      isAdmin: row.isAdmin === true,
      treasuryBalance: row.treasuryBalance == null ? null : Number(row.treasuryBalance),
      reservedLiability: row.reservedLiability == null ? null : Number(row.reservedLiability),
      markets,
      requests,
      pendingRequestAmount: row.pendingRequestAmount == null ? null : Number(row.pendingRequestAmount),
    };
  }

  async state(): Promise<TournamentResult[]> {
    const { data, error } = await this.db.rpc("get_tournament_state");
    if (error) throw error;
    return (data ?? []).map((row: any) => ({
      matchId: row.match_id,
      score: row.score ?? "",
      winner: row.winner === "a" || row.winner === "b" ? row.winner : null,
      updatedAt: row.updated_at ?? null,
      votesA: Number(row.votes_a ?? 0),
      votesB: Number(row.votes_b ?? 0),
      myVote: row.my_vote === "a" || row.my_vote === "b" ? row.my_vote : null,
    }));
  }

  async gameState(): Promise<TournamentGameState> {
    const { data, error } = await this.db.rpc("get_tournament_game_state");
    if (error) throw error;
    return this.mapGameState(data);
  }

  async adminGameState(): Promise<TournamentGameState> {
    const data = await this.adminCall<unknown>("get_tournament_game_state");
    return this.mapGameState(data);
  }

  async setResult(matchId: string, score: string, winner: "a" | "b" | null, invalidatedMatchIds: string[]): Promise<void> {
    await this.adminCall<void>("save_tournament_result", {
      p_match_id: matchId,
      p_score: score,
      p_winner: winner,
      p_descendant_match_ids: invalidatedMatchIds,
    });
  }

  async vote(matchId: string, pick: "a" | "b"): Promise<void> {
    const { error } = await this.db.rpc("vote_tournament_match", { p_match_id: matchId, p_pick: pick });
    if (error) throw error;
  }

  async placeBet(matchId: string, side: BetSide, stake: number): Promise<void> {
    await this.call("place_tournament_bet", { p_match_id: matchId, p_side: side, p_stake: stake });
  }

  async structure(): Promise<TournamentCategory[]> {
    const rows = await this.call<any[] | null>("get_tournament_structure");
    return (rows ?? []).map(row => ({
      id: row.id, name: row.name, sport: row.sport ?? "", status: row.status, playDate: row.playDate ?? null, format: row.format ?? "",
      pools: (row.pools ?? []).length ? row.pools : undefined,
      matches: (row.matches ?? []).map((match: any) => ({
        number: match.number, round: match.round, roundOrder: match.roundOrder, a: match.a, b: match.b, ...(match.pool ? { pool: match.pool } : {}),
        scheduledAt: match.scheduledAt ?? null, court: match.court ?? null, state: match.state ?? "scheduled", liveScore: match.liveScore ?? "",
      })),
    }));
  }

  startMatch(matchId: string) { return this.adminCall<void>("admin_start_tournament_match", { p_match_id: matchId }); }
  unstartMatch(matchId: string) { return this.adminCall<void>("admin_unstart_tournament_match", { p_match_id: matchId }); }
  setLiveScore(matchId: string, score: string) { return this.adminCall<void>("admin_set_tournament_live_score", { p_match_id: matchId, p_score: score }); }

  async coinBoard(): Promise<CoinBoardRow[]> {
    const rows = await this.call<any[] | null>("list_tournament_coin_board");
    return (rows ?? []).map(row => ({ rank: Number(row.rank), userId: row.userId, name: row.name, avatarUrl: row.avatarUrl ?? null, balance: Number(row.balance), inPlay: Number(row.inPlay ?? 0), isMe: row.isMe === true }));
  }

  async transfers(): Promise<CoinTransfer[]> {
    const rows = await this.call<any[] | null>("list_tournament_coin_transfers");
    return (rows ?? []).map(row => ({ id: row.id, kind: row.kind, status: row.status, amount: Number(row.amount), note: row.note ?? null, createdAt: row.createdAt,
      incoming: row.incoming === true, otherId: row.otherId, otherName: row.otherName }));
  }

  sendCoins(to: string, amount: number, note: string) { return this.call<void>("send_tournament_coins", { p_to: to, p_amount: amount, p_note: note || null }); }
  async askCoins(from: string, amount: number, note: string) { await this.call("ask_tournament_coins", { p_from: from, p_amount: amount, p_note: note || null }); }
  answerAsk(id: string, accept: boolean) { return this.call<void>("answer_tournament_coin_ask", { p_id: id, p_accept: accept }); }
  cancelAsk(id: string) { return this.call<void>("cancel_tournament_coin_ask", { p_id: id }); }

  async adminWallets(): Promise<AdminWallet[]> {
    const rows = await this.adminCall<any[] | null>("admin_list_tournament_wallets");
    return (rows ?? []).map(row => ({ userId: row.userId, name: row.name, username: row.username ?? null, balance: Number(row.balance), hasWallet: row.hasWallet === true,
      inPlay: Number(row.inPlay ?? 0), lastActivity: row.lastActivity ?? null }));
  }

  async adminLedger(userId: string): Promise<LedgerLine[]> {
    const rows = await this.adminCall<any[] | null>("admin_tournament_ledger", { p_user: userId });
    return (rows ?? []).map(row => ({ delta: Number(row.delta), reason: row.reason, matchId: row.matchId ?? null, note: row.note ?? null, createdAt: row.createdAt }));
  }

  async adjustCoins(userId: string, delta: number, note: string) { await this.adminCall("admin_adjust_tournament_coins", { p_user: userId, p_delta: delta, p_note: note || null }); }
  updateCategory(id: string, name: string, status: CategoryStatus, playDate: string | null, sort: number) {
    return this.adminCall<void>("admin_update_tournament_category", { p_id: id, p_name: name, p_status: status, p_play_date: playDate, p_sort: sort });
  }
  addCategory(id: string, name: string, sport: string) { return this.adminCall<void>("admin_add_tournament_category", { p_id: id, p_name: name, p_sport: sport }); }
  deleteCategory(id: string) { return this.adminCall<void>("admin_delete_tournament_category", { p_id: id }); }
  async renameEntrant(categoryId: string, oldName: string, newName: string) { await this.adminCall("admin_rename_tournament_entrant", { p_category_id: categoryId, p_old: oldName, p_new: newName }); }
  setMatch(matchId: string, scheduledAt: string | null, court: string, sideA: string, sideB: string) {
    return this.adminCall<void>("admin_set_tournament_match", { p_match_id: matchId, p_scheduled_at: scheduledAt, p_court: court, p_side_a_name: sideA || null, p_side_b_name: sideB || null });
  }

  private async call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await this.db.rpc(name, args);
    if (error) throw error;
    return data as T;
  }

  async lockMarket(matchId: string): Promise<void> {
    await this.adminCall<void>("lock_tournament_bet_market", { p_match_id: matchId });
  }

  async openMarket(matchId: string): Promise<void> {
    await this.adminCall<void>("open_tournament_bet_market", { p_match_id: matchId });
  }

  async cancelMarket(matchId: string): Promise<void> {
    await this.adminCall<void>("cancel_tournament_bet_market", { p_match_id: matchId });
  }

  async requestTopup(amount: number): Promise<void> {
    const { error } = await this.db.rpc("request_tournament_coin_topup", { p_amount: amount });
    if (error) throw error;
  }

  async decideTopup(requestId: string, approve: boolean): Promise<void> {
    await this.adminCall<void>("decide_tournament_coin_request", { p_request_id: requestId, p_approve: approve });
  }

  /** The private topic "tournaments": only signed-in people may listen, and only the database sends on it. */
  subscribe(onUpdate: () => void): () => void {
    let active = true;
    const channel = this.db.channel("tournaments", { config: { private: true } })
      .on("broadcast", { event: "updated" }, onUpdate);
    void this.db.realtime.setAuth().then(() => { if (active) channel.subscribe(); });
    return () => { active = false; void this.db.removeChannel(channel); };
  }
}
