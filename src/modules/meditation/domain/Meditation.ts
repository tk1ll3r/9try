import { t } from "../../../kernel/i18n";
import type { BlessAnswer, BodhiTreeData, HangWishAnswer, WishRibbon, WishVisibility } from "./BodhiTree";
import type { PracticeKind, RingBellAnswer, SanctuarySeat, SutraId } from "./Chanting";

/** What a phone tells the server about a sit: on the meditation screen and untouched, or away from it. */
export type SitState = "focus" | "paused";
export type BoardPeriod = "day" | "week" | "month" | "all";
export type BoardScope = "all" | "friends" | "group";

export interface StartAnswer { sessionId: string; startedAt: string; serverNow: string }
export interface BeatAnswer { state: SitState | "ended"; creditedSeconds: number; plannedSeconds: number; done: boolean; serverNow: string }
export interface OpenSit {
  sessionId: string; groupId: string | null; state: SitState; plannedSeconds: number; creditedSeconds: number; startedAt: string; serverNow: string;
  kind?: PracticeKind; sutra?: SutraId | null; beads?: number;
}
export interface SitSummary {
  creditedSeconds: number; plannedSeconds: number; completed: boolean; todaySeconds: number; streak: number;
  rankBefore: number | null; rankAfter: number | null; newBadges: string[];
  /** The level of practice before and after this sit, and whether a Dharma name is waiting to be chosen. */
  levelBefore: Level; levelAfter: Level; needsName: boolean;
}
export interface BoardRow {
  rank: number; userId: string; name: string; username: string | null; avatarUrl: string | null; seconds: number; streak: number;
  /** A sit going on now: how it started counting from `liveSince`, and how much it may still count. */
  liveState: SitState | null; liveSince: string | null; liveLeft: number | null; isMe: boolean; serverNow: string;
  level: Level; dharmaName: string | null;
}
export interface RoomMember {
  userId: string; name: string; avatarUrl: string | null; state: SitState; startedAt: string; liveSince: string;
  creditedSeconds: number; plannedSeconds: number; isMe: boolean; serverNow: string;
  level: Level; dharmaName: string | null;
  kind?: PracticeKind; sutra?: SutraId | null; beads?: number;
}
export interface HallPerson { userId: string; name: string; avatarUrl: string | null; seconds: number; day?: string }
export interface Honor extends HallPerson { period: "week" | "month"; periodStart: string; rank: number }
export interface SanghaMember { userId: string; name: string; avatarUrl: string | null; dharmaName: string; level: Level; seconds: number }
export interface Hall { honors: Honor[]; records: { total: HallPerson | null; day: HallPerson | null; sit: HallPerson | null }; sangha: SanghaMember[] }
export interface MeditationProfile {
  todaySeconds: number; weekSeconds: number; totalSeconds: number; sessions: number; streak: number;
  rankToday: number | null; badges: string[]; onBoard: boolean;
  level: Level; dharmaName: string | null; nextLevelSeconds: number | null;
}

export interface MeditationRepository {
  start(id: string, plannedSeconds: number, groupId: string | null, options?: { kind?: PracticeKind; sutra?: SutraId | null }): Promise<StartAnswer>;
  beat(id: string, state: SitState, beads?: number): Promise<BeatAnswer>;
  /** "Paused", sent so that it arrives even while the page is being hidden or closed. */
  pauseNow(id: string, beads?: number): void;
  end(id: string, reason: "stopped" | "completed"): Promise<SitSummary>;
  current(): Promise<OpenSit | null>;
  board(period: BoardPeriod, scope: BoardScope, groupId?: string | null): Promise<BoardRow[]>;
  room(groupId: string | null): Promise<RoomMember[]>;
  sanctuarySeats(groupId: string | null): Promise<SanctuarySeat[]>;
  ringBell(groupId: string | null): Promise<RingBellAnswer>;
  bodhiTree(limit?: number): Promise<BodhiTreeData>;
  hangWish(body: string, visibility: WishVisibility, ribbon: WishRibbon): Promise<HangWishAnswer>;
  toggleBlessing(wishId: string): Promise<BlessAnswer>;
  removeWish(wishId: string): Promise<void>;
  hall(): Promise<Hall>;
  profile(): Promise<MeditationProfile>;
  setOnBoard(on: boolean): Promise<void>;
  /** Three free Dharma names for a person who reached Sa di and has none; each call gives others. */
  suggestNames(): Promise<string[]>;
  /** The chosen name, for good. */
  takeName(name: string): Promise<string>;
}

export const meditationKey = ["meditation"] as const;
/** The room everyone may sit in. Groups are the other rooms. */
export const sharedRoom = "chung";

/**
 * Seconds a board row shows at `now`. A sit that is going on keeps counting on this phone between the
 * server's answers, from the time of its last beat, but never past what it may still count. `skew` is how
 * far this phone's clock is ahead of the server's.
 */
export function liveSeconds(row: Pick<BoardRow, "seconds" | "liveState" | "liveSince" | "liveLeft">, now: number, skew = 0): number {
  if (row.liveState !== "focus" || !row.liveSince) return row.seconds;
  const running = Math.max(0, (now - skew - Date.parse(row.liveSince)) / 1000);
  return row.seconds + Math.min(running, Math.max(0, row.liveLeft ?? 0));
}

/** Orders rows by what they show now, so a sit going on can overtake someone. */
export function rankLive<Row extends Pick<BoardRow, "seconds" | "liveState" | "liveSince" | "liveLeft" | "userId">>(rows: readonly Row[], now: number, skew = 0) {
  return rows.map(row => ({ row, shown: liveSeconds(row, now, skew) }))
    .sort((a, b) => b.shown - a.shown || a.row.userId.localeCompare(b.row.userId));
}

/**
 * The path of practice, from the total time counted, with close steps at the start: Phát tâm at 15 minutes,
 * Quy y Tam bảo at 2 hours with a Dharma name "Thích …", Sa di at 10, up to Hòa thượng at 200. The same
 * thresholds are in the database (0093, `private.meditation_steps`).
 */
export type Level = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
/**
 * `rite` names the moment a level is reached and `line` says it; `goal` is the aim ahead ("Còn 2 giờ nữa để …").
 * `tier`: lay, ordained, or elder, for the colour of the ring. `honorific`: the title goes before the Dharma name.
 */
export interface LevelStep { level: Level; from: number; title: string; rite: string; goal: string; line: string; tier: "lay" | "ordained" | "elder"; honorific?: boolean }
export const levels: readonly LevelStep[] = [
  { level: 0, from: 0, title: "", rite: "", goal: "", line: "", tier: "lay" },
  { level: 1, from: 900, title: t("Sơ tâm"), rite: t("Phát tâm"), goal: t("phát tâm"), line: t("15 phút đầu tiên: bạn đã phát tâm tu tập."), tier: "lay" },
  { level: 2, from: 3_600, title: t("Thiện tín"), rite: t("Tìm về Tam bảo"), goal: t("tìm về Tam bảo"), line: t("Đủ 1 giờ thiền: bạn tìm về Tam bảo."), tier: "lay" },
  { level: 3, from: 7_200, title: t("Phật tử"), rite: t("Quy y Tam bảo"), goal: t("quy y Tam bảo"), line: t("Đủ 2 giờ thiền: bạn quy y Tam bảo và nhận pháp danh."), tier: "lay" },
  { level: 4, from: 18_000, title: t("Cư sĩ"), rite: t("Thọ Ngũ giới"), goal: t("thọ Ngũ giới"), line: t("Đủ 5 giờ thiền: bạn thọ Ngũ giới."), tier: "lay" },
  { level: 5, from: 36_000, title: t("Sa di"), rite: t("Xuất gia"), goal: t("xuất gia"), line: t("Đủ 10 giờ thiền: bạn xuất gia, thành Sa di."), tier: "ordained" },
  { level: 6, from: 72_000, title: t("Tỳ kheo"), rite: t("Thọ Cụ túc giới"), goal: t("thọ Cụ túc giới"), line: t("Đủ 20 giờ thiền: bạn thọ Cụ túc giới, thành Tỳ kheo."), tier: "ordained" },
  { level: 7, from: 180_000, title: t("Đại đức"), rite: t("Lên Đại đức"), goal: t("lên Đại đức"), line: t("Đủ 50 giờ thiền: bạn lên Đại đức."), tier: "elder", honorific: true },
  { level: 8, from: 360_000, title: t("Thượng tọa"), rite: t("Tấn phong Thượng tọa"), goal: t("lên Thượng tọa"), line: t("Đủ 100 giờ thiền: bạn được tấn phong Thượng tọa."), tier: "elder", honorific: true },
  { level: 9, from: 720_000, title: t("Hòa thượng"), rite: t("Tấn phong Hòa thượng"), goal: t("lên Hòa thượng"), line: t("Đủ 200 giờ thiền: bạn được tấn phong Hòa thượng."), tier: "elder", honorific: true },
];
/** The level from which a Dharma name is chosen (the database's `private.dharma_name_level`). */
export const nameLevel: Level = 3;

export function levelOf(totalSeconds: number): Level {
  return [...levels].reverse().find(step => totalSeconds >= step.from)?.level ?? 0;
}

/** The next level and the time still to sit for it; null at the top. */
export function toNextLevel(totalSeconds: number): { step: LevelStep; left: number } | null {
  const step = levels.find(item => item.from > totalSeconds);
  return step ? { step, left: step.from - totalSeconds } : null;
}

/** How a person is called on the meditation screens: their Dharma name once they have one. */
export function meditationName(person: { name: string; level?: Level; dharmaName?: string | null }): string {
  if (!person.dharmaName) return person.name;
  const step = person.level ? levels[person.level] : undefined;
  return step?.honorific ? `${step.title} ${person.dharmaName}` : person.dharmaName;
}

/**
 * The room's halo: the time of everyone sitting now (a paused sit keeps what it counted but does not run),
 * as a brightness from 0.1 to 1 that rises quickly at first and never jumps.
 */
export function haloGlow(members: readonly Pick<RoomMember, "state" | "creditedSeconds" | "plannedSeconds" | "liveSince">[], now: number, skew = 0) {
  const seconds = members.reduce((sum, member) => sum + memberSeconds(member, now, skew), 0);
  return { seconds, sitting: members.filter(member => member.state === "focus").length, glow: 0.1 + 0.9 * (1 - Math.exp(-seconds / 60 / 90)) };
}

/** What a member of a room shows at `now`: what counted, plus the running sit, never past its length. */
export function memberSeconds(member: Pick<RoomMember, "state" | "creditedSeconds" | "plannedSeconds" | "liveSince">, now: number, skew = 0): number {
  if (member.state !== "focus") return member.creditedSeconds;
  const running = Math.max(0, (now - skew - Date.parse(member.liveSince)) / 1000);
  return member.creditedSeconds + Math.min(running, Math.max(0, member.plannedSeconds - member.creditedSeconds));
}

/** "12:04", or "1:02:09" from an hour. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const h = Math.floor(whole / 3600), m = Math.floor((whole % 3600) / 60), s = whole % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s)}` : `${two(m)}:${two(s)}`;
}

/** "45 phút", "2 giờ 5 phút". */
export function duration(seconds: number): string {
  const minutes = Math.floor(Math.max(0, seconds) / 60);
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  if (!hours) return t("{0} phút", minutes);
  return rest ? t("{0} giờ {1} phút", hours, rest) : t("{0} giờ", hours);
}

/** The lengths offered for one tap, in minutes. */
export const quickLengths = [5, 10, 20] as const;
/** Focus: a pomodoro, or two. */
export const studyLengths = [25, 50] as const;
/** The rest between two focus sessions, kept on the device only. */
export const studyBreakMinutes = 5;
export const allLengths = [3, 5, 10, 15, 20, 30, 45, 60, 90, 120] as const;

export type BreathStep = "in" | "hold" | "out";
export interface BreathPattern { id: string; label: string; steps: readonly { step: BreathStep; seconds: number }[] }
export const breathPatterns: readonly BreathPattern[] = [
  { id: "calm", label: t("Thở chậm 4–6"), steps: [{ step: "in", seconds: 4 }, { step: "out", seconds: 6 }] },
  { id: "box", label: t("Thở hộp 4–4–4–4"), steps: [{ step: "in", seconds: 4 }, { step: "hold", seconds: 4 }, { step: "out", seconds: 4 }, { step: "hold", seconds: 4 }] },
  { id: "478", label: t("Thở 4–7–8"), steps: [{ step: "in", seconds: 4 }, { step: "hold", seconds: 7 }, { step: "out", seconds: 8 }] },
  { id: "free", label: t("Tự do"), steps: [] },
];

/**
 * Where the breath is `seconds` into a sit: the step, how far into it (0–1), and how open the lotus is (0
 * closed, 1 open). Without steps the lotus breathes slowly on its own.
 */
export function breathAt(pattern: BreathPattern, seconds: number): { step: BreathStep | null; progress: number; open: number } {
  const cycle = pattern.steps.reduce((sum, item) => sum + item.seconds, 0);
  if (!cycle) return { step: null, progress: 0, open: 0.5 + 0.5 * Math.sin((seconds / 10) * 2 * Math.PI) * 0.6 };
  let at = ((seconds % cycle) + cycle) % cycle;
  let previousOpen = 0;
  for (const item of pattern.steps) {
    if (at < item.seconds) {
      const progress = at / item.seconds;
      const eased = (1 - Math.cos(progress * Math.PI)) / 2;
      const open = item.step === "in" ? eased : item.step === "out" ? 1 - eased : previousOpen;
      return { step: item.step, progress, open };
    }
    at -= item.seconds;
    previousOpen = item.step === "in" ? 1 : item.step === "out" ? 0 : previousOpen;
  }
  return { step: null, progress: 0, open: 0 };
}

export const breathWords: Record<BreathStep, string> = { in: t("Hít vào"), hold: t("Giữ"), out: t("Thở ra") };

export const badges: Record<string, { emoji: string; label: string }> = {
  first_sit: { emoji: "🪷", label: t("Lần ngồi đầu tiên") },
  streak_3: { emoji: "🔥", label: t("3 ngày liền") },
  streak_7: { emoji: "🌙", label: t("7 ngày liền") },
  streak_30: { emoji: "🌕", label: t("30 ngày liền") },
  hours_10: { emoji: "⏳", label: t("10 giờ tĩnh lặng") },
  hours_100: { emoji: "🏔️", label: t("100 giờ tĩnh lặng") },
  week_champion: { emoji: "🏆", label: t("Quán quân tuần") },
  month_champion: { emoji: "👑", label: t("Quán quân tháng") },
};
