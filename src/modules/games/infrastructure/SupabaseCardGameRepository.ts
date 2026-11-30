import type { SupabaseClient } from "@supabase/supabase-js";
import type { CardGameKind, CardGameMoveRecord, CardGameRepository, CardGameRoom, CardGameSeat, CardGameSummary } from "../domain/CardGame";

/** Multiplayer card tables backed by migration 0109 (local-only until board games are released). */
export class SupabaseCardGameRepository implements CardGameRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async call(name: string, args: Record<string, unknown> = {}): Promise<any> {
    const { data, error } = await this.db.rpc(name, args);
    if (error) throw error;
    return data;
  }

  async list(kind: CardGameKind): Promise<CardGameSummary[]> {
    return ((await this.call("card_game_list", { p_kind: kind })) ?? []).map((row: any): CardGameSummary => ({
      id: row.id,
      kind: row.kind,
      code: row.code,
      title: row.title,
      status: row.status,
      hostId: row.host_id,
      hostName: row.host_name,
      players: Number(row.players ?? 0),
      bots: Number(row.bots ?? 0),
      capacity: Number(row.capacity ?? 4),
      joined: !!row.joined,
      winnerName: row.winner_name ?? null,
      createdAt: row.created_at,
    }));
  }

  async create(kind: CardGameKind, title: string | null, options: Record<string, unknown>): Promise<string> {
    return await this.call("card_game_create", { p_kind: kind, p_title: title, p_options: options }) as string;
  }

  async join(gameId: string) { await this.call("card_game_join", { p_game: gameId }); }
  async leave(gameId: string) { await this.call("card_game_leave", { p_game: gameId }); }
  async cancel(gameId: string) { await this.call("card_game_cancel", { p_game: gameId }); }
  async addBot(gameId: string, name?: string | null): Promise<number> {
    return Number(await this.call("card_game_add_bot", { p_game: gameId, p_name: name ?? null }));
  }
  async removeSeat(gameId: string, seat: number) { await this.call("card_game_remove_seat", { p_game: gameId, p_seat: seat }); }
  async configure(gameId: string, options: Record<string, unknown>) { await this.call("card_game_configure", { p_game: gameId, p_options: options }); }
  async start(gameId: string) { await this.call("card_game_start", { p_game: gameId }); }

  async move(
    gameId: string,
    expectedVersion: number,
    actorId: string,
    move: Record<string, unknown>,
    finished = false,
    winnerName: string | null = null,
  ): Promise<number> {
    return Number(await this.call("card_game_move", {
      p_game: gameId,
      p_expected_version: expectedVersion,
      p_actor_id: actorId,
      p_move: move,
      p_finished: finished,
      p_winner_name: winnerName,
    }));
  }

  async state<O = Record<string, unknown>, M = Record<string, unknown>>(gameId: string): Promise<CardGameRoom<O, M>> {
    const row = await this.call("card_game_state", { p_game: gameId });
    return {
      id: row.id,
      kind: row.kind,
      code: row.code,
      title: row.title,
      status: row.status,
      hostId: row.host_id,
      seed: Number(row.seed ?? 1),
      options: (row.options ?? {}) as O,
      version: Number(row.version ?? 0),
      winnerName: row.winner_name ?? null,
      serverNow: row.server_now,
      players: (row.players ?? []).map((p: any): CardGameSeat => ({
        seat: Number(p.seat),
        id: String(p.id),
        userId: p.user_id ?? null,
        name: String(p.name ?? ""),
        avatarUrl: p.avatar_url ?? null,
        isBot: !!p.is_bot,
      })),
      moves: (row.moves ?? []).map((m: any): CardGameMoveRecord<M> => ({
        seq: Number(m.seq),
        actorId: String(m.actor_id),
        move: (m.move ?? {}) as M,
        at: m.at,
      })),
    };
  }

  async watch(gameId: string, onChange: () => void): Promise<() => void> {
    let open = true;
    const channel = this.db.channel(`card-game:${gameId}`, { config: { private: true } })
      .on("broadcast", { event: "changed" }, () => onChange());
    void this.db.realtime.setAuth().then(() => { if (open) channel.subscribe(); }).catch(() => undefined);
    return () => { open = false; void this.db.removeChannel(channel); };
  }
}
