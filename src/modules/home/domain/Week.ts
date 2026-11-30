/** One of the person's own photos of the week, for the picture they share (0123). */
export interface WeekPhoto {
  id: string;
  path: string;
  width: number;
  height: number;
  caption: string;
  createdAt: string;
  reactions: number;
}

/** The person's last seven days, as "Tuần qua của bạn" shows them (public.my_week_recap). */
export interface WeekRecap {
  from: string;
  to: string;
  moments: number;
  momentDays: number;
  streak: number;
  practiceSeconds: number;
  messages: number;
  posts: number;
  reactions: number;
  /** Newest first, 24 at most. */
  photos: WeekPhoto[];
}

/** The 7-day challenge as it stands for the person (public.challenge_status, 0122). */
export interface ChallengeStatus {
  id: string;
  title: string;
  startsOn: string;
  days: number;
  today: string;
  upcoming: boolean;
  /** Each day of the season: a photo posted, ten minutes of practice. */
  mine: { day: string; moment: boolean; practice: boolean }[];
  done: number;
  badge: boolean;
  friends: { userId: string; name: string; avatarUrl: string | null; done: number }[];
}

/** What the Mode screen asks of the server beyond the other modules: the week, and the challenge. */
export interface HomeRepository {
  recap(): Promise<WeekRecap>;
  /** Where the week's photos load from, by path; one the person may not read is left out. */
  photoAddresses(paths: readonly string[]): Promise<Map<string, string>>;
  /** One of the week's photos, to draw on the picture. */
  photo(path: string): Promise<Blob>;
  /** Null when no season is on, about to start, or just over. */
  challenge(): Promise<ChallengeStatus | null>;
}

/** The card shows from Sunday 18:00 to the end of Monday, on the person's own clock. */
export function recapDue(now: Date): boolean {
  const day = now.getDay();
  return (day === 0 && now.getHours() >= 18) || day === 1;
}

/** The week a card belongs to, so "hide" hides it for that week only: the Sunday that ends it, as a date. */
export function recapWeek(now: Date): string {
  const sunday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() === 1 ? 1 : 0));
  return `${sunday.getFullYear()}-${String(sunday.getMonth() + 1).padStart(2, "0")}-${String(sunday.getDate()).padStart(2, "0")}`;
}

const hiddenKey = (userId: string) => `gnouht-recap-hidden:${userId}`;

/** Whether the person put this week's card away on this device. */
export function recapHidden(userId: string, now: Date): boolean {
  try { return localStorage.getItem(hiddenKey(userId)) === recapWeek(now); } catch { return false; }
}

/** Puts this week's card away on this device. */
export function hideRecap(userId: string, now: Date): void {
  try { localStorage.setItem(hiddenKey(userId), recapWeek(now)); } catch { /* it comes back next opening */ }
}

/** A week worth a card: at least one thing happened. */
export const recapWorthShowing = (week: WeekRecap) => week.moments + week.practiceSeconds + week.messages + week.posts + week.reactions > 0;

/** The photo the picture starts with: the one with the most reactions, the newest of those. */
export function favouritePhoto(photos: readonly WeekPhoto[]): WeekPhoto | null {
  return photos.reduce<WeekPhoto | null>((best, photo) => !best || photo.reactions > best.reactions ? photo : best, null);
}

/** The numbers a week's picture can show. */
export type WeekStat = "moments" | "momentDays" | "practice" | "reactions" | "messages" | "posts";

export function statValue(week: WeekRecap, stat: WeekStat): number {
  switch (stat) {
    case "moments": return week.moments;
    case "momentDays": return week.momentDays;
    case "practice": return Math.floor(week.practiceSeconds / 60);
    case "reactions": return week.reactions;
    case "messages": return week.messages;
    case "posts": return week.posts;
  }
}

/** The number the picture leads with: the first that is not zero, in the order of what the app is for. */
export function headlineStat(week: WeekRecap): WeekStat | null {
  return (["moments", "practice", "reactions", "messages", "posts"] as const).find(stat => statValue(week, stat) > 0) ?? null;
}

/** The lines under it: up to three of the others, none of them zero. */
export function otherStats(week: WeekRecap, lead: WeekStat | null): WeekStat[] {
  return (["momentDays", "practice", "reactions", "messages", "posts"] as const)
    .filter(stat => stat !== lead && statValue(week, stat) > 0).slice(0, 3);
}

/** "23–29/11", or "28/11–4/12" across two months: the week as the picture names it. */
export function weekRange(from: string, to: string): string {
  const [, fromMonth, fromDay] = from.split("-").map(Number);
  const [, toMonth, toDay] = to.split("-").map(Number);
  if (!fromDay || !toDay) return "";
  return fromMonth === toMonth ? `${fromDay}–${toDay}/${toMonth}` : `${fromDay}/${fromMonth}–${toDay}/${toMonth}`;
}
