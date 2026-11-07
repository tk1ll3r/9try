import type { SupabaseClient } from "@supabase/supabase-js";
import type { BetSide, TournamentBetMarket, TournamentCoinRequest, TournamentGameState, TournamentRepository, TournamentResult } from "../domain/Tournament";

export class SupabaseTournamentRepository implements TournamentRepository {
  constructor(private readonly db: SupabaseClient) {}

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
    const row = (Array.isArray(data) ? data[0] : data) ?? {};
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

  async setResult(matchId: string, score: string, winner: "a" | "b" | null, invalidatedMatchIds: string[]): Promise<void> {
    const { error } = await this.db.rpc("save_tournament_result", {
      p_match_id: matchId,
      p_score: score,
      p_winner: winner,
      p_descendant_match_ids: invalidatedMatchIds,
    });
    if (error) throw error;
  }

  async vote(matchId: string, pick: "a" | "b"): Promise<void> {
    const { error } = await this.db.rpc("vote_tournament_match", { p_match_id: matchId, p_pick: pick });
    if (error) throw error;
  }

  async placeBet(matchId: string, side: BetSide | null, stake: number): Promise<void> {
    const { error } = await this.db.rpc("place_tournament_bet", { p_match_id: matchId, p_side: side, p_stake: stake });
    if (error) throw error;
  }

  async lockMarket(matchId: string): Promise<void> {
    const { error } = await this.db.rpc("lock_tournament_bet_market", { p_match_id: matchId });
    if (error) throw error;
  }

  async openMarket(matchId: string): Promise<void> {
    const { error } = await this.db.rpc("open_tournament_bet_market", { p_match_id: matchId });
    if (error) throw error;
  }

  async cancelMarket(matchId: string): Promise<void> {
    const { error } = await this.db.rpc("cancel_tournament_bet_market", { p_match_id: matchId });
    if (error) throw error;
  }

  async requestTopup(amount: number): Promise<void> {
    const { error } = await this.db.rpc("request_tournament_coin_topup", { p_amount: amount });
    if (error) throw error;
  }

  async decideTopup(requestId: string, approve: boolean): Promise<void> {
    const { error } = await this.db.rpc("decide_tournament_coin_request", { p_request_id: requestId, p_approve: approve });
    if (error) throw error;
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
