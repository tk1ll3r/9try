import type { SupabaseClient } from "@supabase/supabase-js";
import type { ActionKind, Channel, FoundRoom, GameMode, GameState, GameSummary, Role, RoleCounts, WerewolfRepository } from "../domain/Werewolf";

/** Ma sói through the SQL functions of migration 0097; a change is told on the game's realtime topic, with no content. */
export class SupabaseWerewolfRepository implements WerewolfRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async call(name: string, args: Record<string, unknown> = {}): Promise<any> {
    const { data, error } = await this.db.rpc(name, args);
    if (error) throw error;
    return data;
  }

  async list(): Promise<GameSummary[]> {
    return ((await this.call("werewolf_list")) ?? []).map((row: any): GameSummary => ({
      id: row.id, title: row.title, status: row.status, round: row.round, hostId: row.host_id, hostName: row.host_name,
      players: row.players, joined: !!row.joined, createdAt: row.created_at,
      mode: row.mode ?? "auto", capacity: row.capacity ?? 16, moderatorName: row.moderator_name ?? null,
      winner: row.winner ?? null, code: row.code ?? null,
    }));
  }
  async create(title: string | null, nightSeconds: number, daySeconds: number): Promise<string> {
    return await this.call("werewolf_create", { p_title: title, p_night_seconds: nightSeconds, p_day_seconds: daySeconds }) as string;
  }
  async configure(gameId: string, mode: GameMode, roles: RoleCounts | null, nightSeconds?: number, daySeconds?: number) {
    await this.call("werewolf_configure", { p_game: gameId, p_mode: mode, p_roles: roles, p_night_seconds: nightSeconds ?? null, p_day_seconds: daySeconds ?? null });
  }
  async setModerator(gameId: string, userId: string | null) { await this.call("werewolf_set_moderator", { p_game: gameId, p_user_id: userId }); }
  async moderate(gameId: string, action: "next" | "kill" | "revive" | "announce" | "end", targetId: string | null = null, text: string | null = null) {
    await this.call("werewolf_moderate", { p_game: gameId, p_action: action, p_target: targetId, p_text: text });
  }
  async rematch(gameId: string): Promise<string> { return await this.call("werewolf_rematch", { p_game: gameId }) as string; }
  async join(gameId: string) { await this.call("werewolf_join", { p_game: gameId }); }
  async leave(gameId: string) { await this.call("werewolf_leave", { p_game: gameId }); }
  async kick(gameId: string, userId: string) { await this.call("werewolf_kick", { p_game: gameId, p_user_id: userId }); }
  async start(gameId: string) { await this.call("werewolf_start", { p_game: gameId }); }
  async act(gameId: string, kind: ActionKind, targetId: string | null) { await this.call("werewolf_act", { p_game: gameId, p_kind: kind, p_target: targetId }); }
  async tick(gameId: string, force = false) { await this.call("werewolf_tick", { p_game: gameId, p_force: force }); }
  async say(id: string, gameId: string, channel: Channel, body: string) { await this.call("werewolf_say", { p_id: id, p_game: gameId, p_channel: channel, p_body: body }); }

  async findByCode(code: string): Promise<FoundRoom> {
    const rows = await this.call("find_board_game", { p_code: code });
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row) throw new Error("room not found");
    return { game: row.game, id: row.id, status: row.status, title: row.title };
  }

  async state(gameId: string): Promise<GameState> {
    const row = await this.call("werewolf_state", { p_game: gameId });
    return {
      id: row.id, title: row.title, code: row.code ?? null, status: row.status, round: row.round, hostId: row.host_id, winner: row.winner ?? null,
      mode: row.mode ?? "auto", roles: row.roles ?? null, capacity: row.capacity ?? 16, nextGameId: row.next_game_id ?? null,
      moderatorId: row.moderator_id ?? null, moderatorName: row.moderator_name ?? null, isModerator: !!row.is_moderator,
      choices: row.choices ? row.choices.map((item: any) => ({ actor: item.actor, kind: item.kind, targetId: item.target_id ?? null })) : null,
      phaseEndsAt: row.phase_ends_at ?? null, nightSeconds: row.night_seconds, daySeconds: row.day_seconds, serverNow: row.server_now,
      me: row.me ? {
        role: (row.me.role ?? null) as Role | null, alive: !!row.me.alive, healUsed: !!row.me.heal_used, poisonUsed: !!row.me.poison_used,
        lastGuarded: row.me.last_guarded ?? null, actions: row.me.actions ?? {},
      } : null,
      players: (row.players ?? []).map((player: any) => ({
        userId: player.user_id, name: player.name, avatarUrl: player.avatar_url ?? null, seat: player.seat, alive: !!player.alive,
        role: player.role ?? null, diedRound: player.died_round ?? null, left: !!player.left,
        healUsed: player.heal_used ?? undefined, poisonUsed: player.poison_used ?? undefined, lastGuarded: player.last_guarded ?? null,
      })),
      pack: row.pack ? row.pack.map((item: any) => ({ userId: item.user_id, targetId: item.target_id ?? null })) : null,
      wolvesDone: row.wolves_done ?? null,
      victim: row.victim ?? null,
      votes: row.votes ? row.votes.map((item: any) => ({ voter: item.voter, targetId: item.target_id ?? null })) : null,
      events: (row.events ?? []).map((event: any) => ({
        id: event.id, round: event.round, phase: event.phase, kind: event.kind, payload: event.payload ?? {}, at: event.at, private: !!event.private,
      })),
      messages: (row.messages ?? []).map((message: any) => ({
        id: message.id, senderId: message.sender_id, senderName: message.sender_name, channel: message.channel, body: message.body, at: message.at,
      })),
    };
  }

  async watch(gameId: string, onChange: () => void): Promise<() => void> {
    let open = true;
    const channel = this.db.channel(`werewolf:${gameId}`, { config: { private: true } })
      .on("broadcast", { event: "changed" }, () => onChange());
    void this.db.realtime.setAuth().then(() => { if (open) channel.subscribe(); }).catch(() => undefined);
    return () => { open = false; void this.db.removeChannel(channel); };
  }
}
