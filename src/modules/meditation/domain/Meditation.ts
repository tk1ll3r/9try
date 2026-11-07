import { t } from "../../../kernel/i18n";

/** What a phone tells the server about a sit: on the meditation screen and untouched, or away from it. */
export type SitState = "focus" | "paused";
export type BoardPeriod = "day" | "week" | "month" | "all";
export type BoardScope = "all" | "friends" | "group";

export interface StartAnswer { sessionId: string; startedAt: string; serverNow: string }
export interface BeatAnswer { state: SitState | "ended"; creditedSeconds: number; plannedSeconds: number; done: boolean; serverNow: string }
export interface OpenSit { sessionId: string; groupId: string | null; state: SitState; plannedSeconds: number; creditedSeconds: number; startedAt: string; serverNow: string }
export interface SitSummary {
  creditedSeconds: number; plannedSeconds: number; completed: boolean; todaySeconds: number; streak: number;
  rankBefore: number | null; rankAfter: number | null; newBadges: string[];
}
export interface BoardRow {
  rank: number; userId: string; name: string; username: string | null; avatarUrl: string | null; seconds: number; streak: number;
  /** A sit going on now: how it started counting from `liveSince`, and how much it may still count. */
  liveState: SitState | null; liveSince: string | null; liveLeft: number | null; isMe: boolean; serverNow: string;
}
export interface RoomMember {
  userId: string; name: string; avatarUrl: string | null; state: SitState; startedAt: string; liveSince: string;
  creditedSeconds: number; plannedSeconds: number; isMe: boolean; serverNow: string;
}
export interface HallPerson { userId: string; name: string; avatarUrl: string | null; seconds: number; day?: string }
export interface Honor extends HallPerson { period: "week" | "month"; periodStart: string; rank: number }
export interface Hall { honors: Honor[]; records: { total: HallPerson | null; day: HallPerson | null; sit: HallPerson | null } }
export interface MeditationProfile {
  todaySeconds: number; weekSeconds: number; totalSeconds: number; sessions: number; streak: number;
  rankToday: number | null; badges: string[]; onBoard: boolean;
}

export interface MeditationRepository {
  start(id: string, plannedSeconds: number, groupId: string | null): Promise<StartAnswer>;
  beat(id: string, state: SitState): Promise<BeatAnswer>;
  /** "Paused", sent so that it arrives even while the page is being hidden or closed. */
  pauseNow(id: string): void;
  end(id: string, reason: "stopped" | "completed"): Promise<SitSummary>;
  current(): Promise<OpenSit | null>;
  board(period: BoardPeriod, scope: BoardScope, groupId?: string | null): Promise<BoardRow[]>;
  room(groupId: string | null): Promise<RoomMember[]>;
  hall(): Promise<Hall>;
  profile(): Promise<MeditationProfile>;
  setOnBoard(on: boolean): Promise<void>;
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
