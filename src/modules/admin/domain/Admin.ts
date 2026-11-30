/** What the admin pages show. Every call is refused by the server for anyone but an app admin. */
export interface Health {
  users: number;
  new7d: number;
  dau: number;
  wau: number;
  mau: number;
  daily: { day: string; active: number }[];
  pushUsers: number;
  /** Devices by push service, by key: google, apple, mozilla, microsoft, other. */
  pushServices: [service: string, devices: number][];
  withUsername: number;
  withAvatar: number;
  withName: number;
  openReports: number;
  unreadFeedback: number;
  errors24h: number;
  errorKinds24h: number;
  databaseBytes: number;
  mediaFiles: number;
  mediaToday: number;
}

/** One day of the overview, real members only. */
export interface TrendDay {
  day: string;
  signups: number;
  moments: number;
  messages: number;
  posts: number;
  practiceMinutes: number;
  wishes: number;
}

export interface Trends {
  daily: TrendDay[];
  /** Of those who joined 8 to 30 days ago: how many came back the next day, and within a week. */
  retention: { cohort: number; d1: number; d7: number };
}

export type ReportKind = "message" | "wish" | "feed_post";
export type ReportState = "open" | "removed" | "dismissed";

/** One reported thing, with every report of it. */
export interface Report {
  kind: ReportKind;
  id: string;
  reports: number;
  reasons: string[];
  note: string | null;
  excerpt: string;
  lastAt: string;
  ownerId: string | null;
  ownerName: string;
  mutedUntil: string | null;
  status: ReportState;
}

export type MemberFilter = "all" | "new" | "active" | "inactive" | "reported" | "muted" | "suspended" | "bots";
export type MemberSort = "new" | "active" | "name";

export interface Member {
  id: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  joinedAt: string;
  lastActive: string | null;
  friends: number;
  pushDevices: number;
  reports: number;
  mutedUntil: string | null;
  suspendedUntil: string | null;
  bot: boolean;
  test: boolean;
}

export interface MemberPage {
  members: Member[];
  total: number;
}

/** One member in counts: who they are, how much they did, never what they wrote. */
export interface MemberDetail {
  id: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  joinedAt: string;
  timeZone: string | null;
  bot: boolean;
  test: boolean;
  suspendedUntil: string | null;
  mutedUntil: string | null;
  muteReason: string | null;
  lastActive: string | null;
  activeDays: string[];
  friends: number;
  groups: number;
  last30: { moments: number; messages: number; posts: number; practiceMinutes: number; wishes: number };
  devices: { service: string; since: string }[];
  reports: { kind: ReportKind; reason: string; status: ReportState; createdAt: string; excerpt: string | null }[];
  features: string[];
}

export type PublicKind = "message" | "wish";

/** A line written where everyone reads: Kênh chung, or the wishing tree. */
export interface PublicItem {
  id: string;
  authorId: string;
  authorName: string;
  authorAvatar: string | null;
  body: string;
  /** A message's kind (text, photo, card), or a wish's ribbon. */
  detail: string;
  anonymous: boolean;
  reports: number;
  createdAt: string;
}

export interface Mute {
  userId: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  mutedUntil: string;
  reason: string | null;
  mutedBy: string | null;
  createdAt: string;
}

export interface PushCounts { delivered: number; failed: number; canceled: number; waiting: number }

export interface PushStats {
  day: PushCounts;
  week: PushCounts;
  late: number;
  /** Seconds from due to sent, first tries of the last day; null without any. */
  delay: { p50: number | null; p90: number | null };
  errors: { error: string; count: number }[];
  devices: number;
  people: number;
  members: number;
  newDevices7d: number;
  services: [service: string, devices: number][];
}

export type Audience = "all" | "active14" | "active30";

export interface Broadcast {
  id: string;
  title: string;
  body: string;
  path: string;
  audience: Audience;
  recipients: number;
  opened: number;
  sentBy: string | null;
  createdAt: string;
}

export interface CronJob {
  name: string;
  schedule: string;
  runs: number;
  failed: number;
  lastRun: string | null;
  lastStatus: string | null;
  avgMs: number | null;
  lastError: string | null;
}

export interface SystemInfo {
  jobs: CronJob[];
  tables: { name: string; bytes: number; rows: number }[];
  databaseBytes: number;
  mediaDaily: { day: string; moments: number; chat: number; feed: number; avatars: number }[];
}

export type ErrorState = "open" | "resolved" | "all";

export interface ClientError {
  fingerprint: string;
  kind: string;
  message: string;
  stack: string | null;
  path: string | null;
  release: string | null;
  agent: string | null;
  count: number;
  firstSeen: string;
  lastSeen: string;
  resolvedAt: string | null;
}

export type SeasonState = "upcoming" | "on" | "over";

export interface Season {
  id: string;
  title: string;
  startsOn: string;
  days: number;
  state: SeasonState;
  participants: number;
  finished: number;
  badges: number;
}

export interface AdminAction {
  id: number;
  adminName: string;
  action: string;
  targetKind: string | null;
  targetId: string | null;
  targetName: string | null;
  detail: Record<string, unknown>;
  createdAt: string;
}

export interface AdminRepository {
  health(): Promise<Health>;
  trends(): Promise<Trends>;
  reports(state?: ReportState): Promise<Report[]>;
  resolve(kind: ReportKind, id: string, action: "remove" | "dismiss", muteMinutes: number): Promise<void>;
  members(query: string, filter: MemberFilter, sort: MemberSort, limit: number): Promise<MemberPage>;
  member(id: string): Promise<MemberDetail>;
  recent(kind: PublicKind, before?: string): Promise<PublicItem[]>;
  remove(kind: PublicKind, id: string, reason: string): Promise<void>;
  mutes(): Promise<Mute[]>;
  /** 0 minutes lifts the mute. */
  mute(userId: string, minutes: number, reason: string): Promise<void>;
  push(): Promise<PushStats>;
  broadcasts(): Promise<Broadcast[]>;
  /** Returns how many people were told. */
  broadcast(title: string, body: string, path: string, audience: Audience): Promise<number>;
  system(): Promise<SystemInfo>;
  errors(state: ErrorState): Promise<ClientError[]>;
  resolveError(fingerprint: string, resolved: boolean): Promise<void>;
  seasons(): Promise<Season[]>;
  startChallenge(startsOn: string, title: string): Promise<void>;
  cancelChallenge(id: string): Promise<void>;
  actions(): Promise<AdminAction[]>;
}

/** "12%": a share of the members, rounded; a dash with nobody to count. */
export const share = (part: number, whole: number) => whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—";

/** "51,1 MB". */
export function bytes(value: number, locale: string): string {
  const units = ["B", "kB", "MB", "GB"];
  let size = value, unit = 0;
  while (size >= 1000 && unit < units.length - 1) { size /= 1000; unit++; }
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: unit ? 1 : 0 }).format(size)} ${units[unit]}`;
}

/** Days since a day ("2026-11-30"), counted on the calendar: 0 today. Null without a day. */
export function daysSince(day: string | null, today: Date): number | null {
  if (!day) return null;
  const [year, month, date] = day.slice(0, 10).split("-").map(Number);
  if (!year || !month || !date) return null;
  const then = Date.UTC(year, month - 1, date);
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((now - then) / 86_400_000);
}

/** The pages of the admin area, in the order of its tabs. */
export const adminTabs = ["", "members", "content", "push", "challenge", "system", "log"] as const;
export type AdminTab = typeof adminTabs[number];
