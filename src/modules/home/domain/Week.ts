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
