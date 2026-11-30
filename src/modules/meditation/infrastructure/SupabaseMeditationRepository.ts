import type { SupabaseClient } from "@supabase/supabase-js";
import type { BlessAnswer, BodhiTreeData, BodhiWish, HangWishAnswer, WishGrantSource, WishRibbon, WishVisibility } from "../domain/BodhiTree";
import type { PracticeKind, RingBellAnswer, SanctuaryActivity, SanctuarySeat, SutraId } from "../domain/Chanting";
import type {
  BeatAnswer, BoardPeriod, BoardRow, BoardScope, Hall, HallPerson, Level, MeditationProfile, MeditationRepository, OpenSit, RoomMember, SitState, SitSummary, StartAnswer,
} from "../domain/Meditation";

type Row = Record<string, unknown>;
const person = (raw: Row | null | undefined): HallPerson | null => raw ? {
  userId: String(raw.user_id), name: String(raw.name ?? ""), avatarUrl: (raw.avatar_url as string | null) ?? null, seconds: Number(raw.seconds ?? 0), day: raw.day as string | undefined,
} : null;
const level = (value: unknown): Level => Math.max(0, Math.min(9, Number(value ?? 0) || 0)) as Level;
const practiceKind = (value: unknown): PracticeKind => value === "chant" || value === "study" ? value : "sit";
const sutraId = (value: unknown): SutraId | null =>
  value === "bat_nha" || value === "niem_phat" || value === "tu_bi" || value === "hoi_huong" ? value : null;
const seatActivity = (value: unknown): SanctuaryActivity =>
  value === "chant" || value === "sit" || value === "paused" || value === "online" ? value : "online";
const wishRibbon = (value: unknown): WishRibbon =>
  value === "red" || value === "jade" || value === "rose" || value === "saffron" || value === "gold" ? value : "red";
const wishVisibility = (value: unknown): WishVisibility =>
  value === "public" || value === "anonymous" || value === "private" ? value : "public";
const wishSource = (value: unknown): WishGrantSource =>
  value === "daily_monk" || value === "level_up" || value === "moment_streak" || value === "meditation_streak" ? value : "daily_monk";

const emptyBodhiTree = (): BodhiTreeData => ({
  totalWishes: 0,
  totalBlessings: 0,
  contributors: 0,
  myQuota: {
    level: 0,
    dailyLimit: 0,
    dailyUsed: 0,
    momentLongestStreak: 0,
    meditationLongestStreak: 0,
    availableCount: 0,
    tickets: [],
    allowedRibbons: ["red", "jade", "rose"],
  },
  wishes: [],
  serverNow: new Date().toISOString(),
});

export class SupabaseMeditationRepository implements MeditationRepository {
  private token = "";

  constructor(private readonly db: SupabaseClient, private readonly rest: { url: string; key: string }) {}

  private async call<T>(name: string, args: Row = {}): Promise<T> {
    const { data, error } = await this.db.rpc(name, args);
    if (error) throw error;
    return data as T;
  }

  async start(id: string, plannedSeconds: number, groupId: string | null, options?: { kind?: PracticeKind; sutra?: SutraId | null }): Promise<StartAnswer> {
    await this.rememberToken();
    const args: Row = { p_id: id, p_planned_seconds: plannedSeconds, p_group_id: groupId };
    if (options?.kind === "chant") {
      args.p_kind = "chant";
      args.p_sutra = options.sutra ?? "bat_nha";
    } else if (options?.kind === "study") args.p_kind = "study";
    const raw = await this.call<Row>("meditation_start", args);
    return { sessionId: String(raw.session_id), startedAt: String(raw.started_at), serverNow: String(raw.server_now) };
  }

  async beat(id: string, state: SitState, beads?: number): Promise<BeatAnswer> {
    await this.rememberToken();
    const args: Row = { p_session_id: id, p_state: state };
    if (typeof beads === "number") args.p_beads = beads;
    const raw = await this.call<Row>("meditation_beat", args);
    return { state: raw.state as BeatAnswer["state"], creditedSeconds: Number(raw.credited_seconds), plannedSeconds: Number(raw.planned_seconds), done: raw.done === true, serverNow: String(raw.server_now) };
  }

  /** `keepalive` lets the request finish while the page is hidden or closed; the token is the one of the last beat. */
  pauseNow(id: string, beads?: number): void {
    if (!this.token) return;
    const body: Row = { p_session_id: id, p_state: "paused" };
    if (typeof beads === "number") body.p_beads = beads;
    void fetch(`${this.rest.url}/rpc/meditation_beat`, {
      method: "POST", keepalive: true,
      headers: { "Content-Type": "application/json", apikey: this.rest.key, Authorization: `Bearer ${this.token}` },
      body: JSON.stringify(body),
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
    return {
      sessionId: String(raw.session_id), groupId: (raw.group_id as string | null) ?? null, state: raw.state as SitState,
      plannedSeconds: Number(raw.planned_seconds), creditedSeconds: Number(raw.credited_seconds), startedAt: String(raw.started_at),
      serverNow: String(raw.server_now), kind: practiceKind(raw.kind), sutra: sutraId(raw.sutra), beads: Number(raw.beads ?? 0),
    };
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
      kind: practiceKind(raw.kind), sutra: sutraId(raw.sutra), beads: Number(raw.beads ?? 0),
    }));
  }

  async sanctuarySeats(groupId: string | null): Promise<SanctuarySeat[]> {
    const rows = await this.call<Row[] | null>("list_sanctuary_seats", { p_group_id: groupId });
    if (!Array.isArray(rows)) return [];
    return rows.map(raw => ({
      userId: String(raw.user_id),
      name: String(raw.display_name ?? ""),
      avatarUrl: (raw.avatar_url as string | null) ?? null,
      level: level(raw.level),
      dharmaName: (raw.dharma_name as string | null) ?? null,
      activity: seatActivity(raw.activity),
      sutra: sutraId(raw.sutra),
      beads: Number(raw.beads ?? 0),
      startedAt: (raw.started_at as string | null) ?? null,
      liveSince: (raw.live_since as string | null) ?? null,
      creditedSeconds: Number(raw.credited_seconds ?? 0),
      plannedSeconds: Number(raw.planned_seconds ?? 0),
      isMe: raw.is_me === true,
      serverNow: String(raw.server_now ?? new Date().toISOString()),
    }));
  }

  async ringBell(groupId: string | null): Promise<RingBellAnswer> {
    const raw = await this.call<Row>("meditation_ring_bell", { p_group_id: groupId });
    return {
      rungAt: String(raw.rung_at ?? new Date().toISOString()),
      byName: String(raw.by_name ?? ""),
      byLevel: level(raw.by_level),
    };
  }

  async bodhiTree(limit = 60): Promise<BodhiTreeData> {
    const raw = await this.call<Row | Row[] | null>("get_bodhi_tree", { p_limit: limit });
    if (!raw || Array.isArray(raw)) return emptyBodhiTree();
    const quota = (raw.my_quota ?? {}) as Row;
    const wishesRaw = Array.isArray(raw.wishes) ? (raw.wishes as Row[]) : [];
    const ticketsRaw = Array.isArray(quota.tickets) ? (quota.tickets as Row[]) : [];
    const allowedRaw = Array.isArray(quota.allowed_ribbons) ? (quota.allowed_ribbons as string[]) : ["red", "jade", "rose"];
    const wishes: BodhiWish[] = wishesRaw.map(item => ({
      id: String(item.id),
      userId: item.user_id == null ? null : String(item.user_id),
      name: item.display_name == null ? null : String(item.display_name),
      avatarUrl: (item.avatar_url as string | null) ?? null,
      authorDharmaName: (item.author_dharma_name as string | null) ?? null,
      authorLevel: level(item.author_level),
      body: String(item.body ?? ""),
      visibility: wishVisibility(item.visibility),
      ribbon: wishRibbon(item.ribbon),
      grantSource: wishSource(item.grant_source),
      grantKey: String(item.grant_key ?? ""),
      createdAt: String(item.created_at ?? ""),
      isMe: item.is_me === true,
      blessings: Number(item.blessings ?? 0),
      blessedByMe: item.blessed_by_me === true,
    }));
    return {
      totalWishes: Number(raw.total_wishes ?? 0),
      totalBlessings: Number(raw.total_blessings ?? 0),
      contributors: Number(raw.contributors ?? 0),
      myQuota: {
        level: level(quota.level),
        dailyLimit: Number(quota.daily_limit ?? 0),
        dailyUsed: Number(quota.daily_used ?? 0),
        momentLongestStreak: Number(quota.moment_longest_streak ?? 0),
        meditationLongestStreak: Number(quota.meditation_longest_streak ?? 0),
        availableCount: Number(quota.available_count ?? 0),
        tickets: ticketsRaw.map(item => ({ source: wishSource(item.source), key: String(item.key ?? "") })),
        allowedRibbons: allowedRaw.map(wishRibbon),
      },
      wishes,
      serverNow: String(raw.server_now ?? new Date().toISOString()),
    };
  }

  async hangWish(body: string, visibility: WishVisibility, ribbon: WishRibbon): Promise<HangWishAnswer> {
    const raw = await this.call<Row>("hang_bodhi_wish", { p_body: body, p_visibility: visibility, p_ribbon: ribbon });
    return {
      id: String(raw.id),
      grantSource: wishSource(raw.grant_source),
      grantKey: String(raw.grant_key ?? ""),
      ribbon: wishRibbon(raw.ribbon),
      visibility: wishVisibility(raw.visibility),
      createdAt: String(raw.created_at ?? new Date().toISOString()),
    };
  }

  async toggleBlessing(wishId: string): Promise<BlessAnswer> {
    const raw = await this.call<Row>("toggle_bodhi_blessing", { p_wish_id: wishId });
    return {
      wishId: String(raw.wish_id ?? wishId),
      blessed: raw.blessed === true,
      blessings: Number(raw.blessings ?? 0),
    };
  }

  async removeWish(wishId: string): Promise<void> {
    await this.call("remove_bodhi_wish", { p_wish_id: wishId });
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
