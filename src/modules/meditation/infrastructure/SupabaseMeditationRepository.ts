import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  BeatAnswer, BoardPeriod, BoardRow, BoardScope, Hall, HallPerson, Level, MeditationProfile, MeditationRepository, OpenSit, RoomMember, SitState, SitSummary, StartAnswer,
} from "../domain/Meditation";

type Row = Record<string, unknown>;
const person = (raw: Row | null | undefined): HallPerson | null => raw ? {
  userId: String(raw.user_id), name: String(raw.name ?? ""), avatarUrl: (raw.avatar_url as string | null) ?? null, seconds: Number(raw.seconds ?? 0), day: raw.day as string | undefined,
} : null;
const level = (value: unknown): Level => Math.max(0, Math.min(3, Number(value ?? 0) || 0)) as Level;

export class SupabaseMeditationRepository implements MeditationRepository {
  private token = "";

  constructor(private readonly db: SupabaseClient, private readonly rest: { url: string; key: string }) {}

  private async call<T>(name: string, args: Row = {}): Promise<T> {
    const { data, error } = await this.db.rpc(name, args);
    if (error) throw error;
    return data as T;
  }

  async start(id: string, plannedSeconds: number, groupId: string | null): Promise<StartAnswer> {
    await this.rememberToken();
    const raw = await this.call<Row>("meditation_start", { p_id: id, p_planned_seconds: plannedSeconds, p_group_id: groupId });
    return { sessionId: String(raw.session_id), startedAt: String(raw.started_at), serverNow: String(raw.server_now) };
  }

  async beat(id: string, state: SitState): Promise<BeatAnswer> {
    await this.rememberToken();
    const raw = await this.call<Row>("meditation_beat", { p_session_id: id, p_state: state });
    return { state: raw.state as BeatAnswer["state"], creditedSeconds: Number(raw.credited_seconds), plannedSeconds: Number(raw.planned_seconds), done: raw.done === true, serverNow: String(raw.server_now) };
  }

  /** `keepalive` lets the request finish while the page is hidden or closed; the token is the one of the last beat. */
  pauseNow(id: string): void {
    if (!this.token) return;
    void fetch(`${this.rest.url}/rpc/meditation_beat`, {
      method: "POST", keepalive: true,
      headers: { "Content-Type": "application/json", apikey: this.rest.key, Authorization: `Bearer ${this.token}` },
      body: JSON.stringify({ p_session_id: id, p_state: "paused" }),
    }).catch(() => undefined);
  }

  async end(id: string, reason: "stopped" | "completed"): Promise<SitSummary> {
    const raw = await this.call<Row>("meditation_end", { p_session_id: id, p_reason: reason });
    return {
      creditedSeconds: Number(raw.credited_seconds), plannedSeconds: Number(raw.planned_seconds), completed: raw.completed === true,
      todaySeconds: Number(raw.today_seconds), streak: Number(raw.streak), rankBefore: (raw.rank_before as number | null) ?? null,
      rankAfter: (raw.rank_after as number | null) ?? null, newBadges: (raw.new_badges as string[] | null) ?? [],
      levelBefore: level(raw.level_before), levelAfter: level(raw.level_after), needsName: raw.needs_name === true,
    };
  }

  async current(): Promise<OpenSit | null> {
    await this.rememberToken();
    const raw = await this.call<Row | null>("meditation_current");
    if (!raw) return null;
    return { sessionId: String(raw.session_id), groupId: (raw.group_id as string | null) ?? null, state: raw.state as SitState, plannedSeconds: Number(raw.planned_seconds),
      creditedSeconds: Number(raw.credited_seconds), startedAt: String(raw.started_at), serverNow: String(raw.server_now) };
  }

  async board(period: BoardPeriod, scope: BoardScope, groupId: string | null = null): Promise<BoardRow[]> {
    const rows = await this.call<Row[]>("list_meditation_board", { p_period: period, p_scope: scope, p_group_id: groupId });
    return (rows ?? []).map(raw => ({
      rank: Number(raw.rank), userId: String(raw.user_id), name: String(raw.display_name ?? ""), username: (raw.username as string | null) ?? null,
      avatarUrl: (raw.avatar_url as string | null) ?? null, seconds: Number(raw.seconds), streak: Number(raw.streak ?? 0),
      liveState: (raw.live_state as SitState | null) ?? null, liveSince: (raw.live_since as string | null) ?? null, liveLeft: raw.live_left == null ? null : Number(raw.live_left),
      isMe: raw.is_me === true, serverNow: String(raw.server_now), level: level(raw.level), dharmaName: (raw.dharma_name as string | null) ?? null,
    }));
  }

  async room(groupId: string | null): Promise<RoomMember[]> {
    const rows = await this.call<Row[]>("list_meditation_room", { p_group_id: groupId });
    return (rows ?? []).map(raw => ({
      userId: String(raw.user_id), name: String(raw.display_name ?? ""), avatarUrl: (raw.avatar_url as string | null) ?? null, state: raw.state as SitState,
      startedAt: String(raw.started_at), liveSince: String(raw.live_since), creditedSeconds: Number(raw.credited_seconds), plannedSeconds: Number(raw.planned_seconds),
      isMe: raw.is_me === true, serverNow: String(raw.server_now), level: level(raw.level), dharmaName: (raw.dharma_name as string | null) ?? null,
    }));
  }

  async hall(): Promise<Hall> {
    const raw = await this.call<Row>("get_meditation_hall");
    const records = (raw.records ?? {}) as Record<string, Row | null>;
    return {
      honors: ((raw.honors as Row[] | null) ?? []).map(item => ({ ...person(item)!, period: item.period as "week" | "month", periodStart: String(item.period_start), rank: Number(item.rank) })),
      records: { total: person(records.total), day: person(records.day), sit: person(records.sit) },
      sangha: ((raw.sangha as Row[] | null) ?? []).map(item => ({
        userId: String(item.user_id), name: String(item.name ?? ""), avatarUrl: (item.avatar_url as string | null) ?? null,
        dharmaName: String(item.dharma_name ?? ""), level: level(item.level), seconds: Number(item.seconds ?? 0),
      })),
    };
  }

  async profile(): Promise<MeditationProfile> {
    const raw = await this.call<Row>("get_meditation_profile");
    return {
      todaySeconds: Number(raw.today_seconds ?? 0), weekSeconds: Number(raw.week_seconds ?? 0), totalSeconds: Number(raw.total_seconds ?? 0),
      sessions: Number(raw.sessions ?? 0), streak: Number(raw.streak ?? 0), rankToday: (raw.rank_today as number | null) ?? null,
      badges: (raw.badges as string[] | null) ?? [], onBoard: raw.on_board !== false,
      level: level(raw.level), dharmaName: (raw.dharma_name as string | null) ?? null,
      nextLevelSeconds: raw.next_level_seconds == null ? null : Number(raw.next_level_seconds),
    };
  }

  async setOnBoard(on: boolean): Promise<void> { await this.call("set_meditation_on_board", { p_on: on }); }

  async suggestNames(): Promise<string[]> { return (await this.call<string[] | null>("suggest_dharma_names")) ?? []; }

  async takeName(name: string): Promise<string> { return String(await this.call<string>("take_dharma_name", { p_name: name })); }

  private async rememberToken(): Promise<void> {
    this.token = (await this.db.auth.getSession()).data.session?.access_token ?? this.token;
  }
}
