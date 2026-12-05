/** What the admin pages show and do. Every call is refused by the server for anyone but an app admin. */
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
  suspendedUsers?: number;
  errors24h: number;
  errorKinds24h: number;
  databaseBytes: number;
  mediaFiles: number;
  mediaToday: number;
  adminsCount?: number;
  cryptoAdminsCount?: number;
  runtime?: {
    bannerEnabled: boolean;
    bannerTone: BannerTone;
    publicChatMode: PublicChatMode;
    publicChatSlowSeconds: SlowSeconds;
    publicWelcomeEnabled: boolean;
  };
}

export type Period = 7 | 30 | 90;
export const periods: readonly Period[] = [7, 30, 90];
export const periodOf = (value: string | null): Period => value === "7" ? 7 : value === "90" ? 90 : 30;

/** One period's numbers (public.admin_dashboard), for the period and the one before it. */
export interface Figures {
  /** People who opened the app, on average a day; null before the app counted it. */
  dau: number | null;
  wau: number | null;
  mau: number | null;
  active: number;
  newMembers: number;
  activated: number;
  d1: number;
  d1Base: number;
  d7: number;
  d7Base: number;
  actions: number;
  minutes: number;
  views: number | null;
  reports: number;
}

export interface DashboardDay {
  day: string;
  dau: number | null;
  wau: number | null;
  mau: number | null;
  signups: number;
  members: number;
  views: number | null;
  moments: number;
  chat: number;
  channel: number;
  posts: number;
  comments: number;
  reactions: number;
  wishes: number;
  events: number;
  games: number;
  minutes: number;
  reports: number;
}

export interface Dashboard {
  days: Period;
  from: string;
  to: string;
  /** The first day the app counted who opened it. */
  known: string | null;
  /** The first day visits of the landing page were counted a day. */
  viewsFrom: string | null;
  current: Figures;
  previous: Figures;
  pushReach: number;
  errors: number;
  openReports: number;
  unreadFeedback: number;
  series: DashboardDay[];
}

export type Feature = "mode" | "moments" | "chat" | "channel" | "feed" | "reactions" | "meditation" | "wishes" | "calendar" | "groups" | "games";
export const features: readonly Feature[] = ["mode", "moments", "chat", "channel", "feed", "reactions", "meditation", "wishes", "calendar", "groups", "games"];

export interface Analytics {
  days: Period;
  active: number;
  funnel: { joined: number; username: number; avatar: number; friend: number; made: number; push: number; returned: number; active7: number };
  reach: Partial<Record<Feature, number>>;
  /** Actions by weekday (1 Monday … 7 Sunday) and hour, Vietnam's time. */
  hours: { dow: number; hour: number; n: number }[];
  friends: { none: number; few: number; some: number; many: number; lots: number; average: number | null; groups: number; groupMedian: number | null };
  notifications: { category: string; inbox: number; read: number; pushed: number; failed: number; turnedOff: number }[];
  top: { id: string; name: string; username: string | null; avatarUrl: string | null; actions: number; moments: number; messages: number; posts: number; minutes: number; lastActive: string | null }[];
  invites: { since: string | null; friend: number; group: number; newcomers: number; inviters: { id: string; name: string; n: number }[] };
}

export interface Cohorts {
  known: string | null;
  weeks: number;
  /** Each week's newcomers, and how many of them opened the app in each week since; null for a week not seen yet. */
  cohorts: { start: string; size: number; weeks: (number | null)[] }[];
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

export type MemberFilter =
  | "all" | "new" | "active" | "inactive" | "reported" | "muted" | "suspended" | "bots" | "admins"
  | "no_username" | "no_push" | "no_friends";
export type MemberSort = "new" | "active" | "name" | "activity" | "friends" | "reports";

export interface Member {
  id: string;
  name: string;
  username: string | null;
  email: string | null;
  avatarUrl: string | null;
  joinedAt: string;
  lastActive: string | null;
  friends: number;
  pushDevices: number;
  reports: number;
  actions30d: number;
  mutedUntil: string | null;
  suspendedUntil: string | null;
  admin: boolean;
  bot: boolean;
  test: boolean;
}

export interface MemberPage {
  members: Member[];
  total: number;
}

export interface AdminTouch {
  action: string;
  detail: Record<string, unknown>;
  createdAt: string;
  adminName: string;
}

export interface MemberRoleEntry {
  role: "crypto_admin" | "security_auditor" | string;
  scope: string;
  grantedAt: string;
  revokedAt: string | null;
  grantedBy: string | null;
}

export interface MemberFriendItem {
  id: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  status: string;
  direction: "sent" | "received";
  since: string;
  relationship: string | null;
}

export interface MemberBlockItem {
  id: string;
  name: string;
  username: string | null;
  direction: "blocks" | "blocked_by";
  createdAt: string;
}

export interface MemberGroupItem {
  id: string;
  name: string;
  role: string;
  joinedAt: string;
  archived: boolean;
}

export interface MemberPostItem {
  id: string;
  body: string;
  hasPhoto: boolean;
  music: string | null;
  createdAt: string;
  reactions: number;
  comments: number;
  pinnedEveryone: boolean;
}

export interface MemberCommentItem {
  id: string;
  postId: string;
  body: string;
  createdAt: string;
  postAuthor: string | null;
}

export interface MemberMomentItem {
  id: string;
  caption: string;
  audience: string;
  createdAt: string;
  expiresAt: string;
  live: boolean;
}

/** One member's full operational view inside /admin/members (?user=). */
export interface MemberDetail {
  id: string;
  name: string;
  displayName: string;
  username: string | null;
  bio: string | null;
  email: string | null;
  lastSignInAt: string | null;
  authSessions: number;
  authProviders: string[];
  avatarUrl: string | null;
  joinedAt: string;
  timeZone: string | null;
  admin: boolean;
  cryptoAdmin: boolean;
  bot: boolean;
  test: boolean;
  suspendedUntil: string | null;
  mutedUntil: string | null;
  muteReason: string | null;
  lastActive: string | null;
  activeDays: string[];
  friends: number;
  groups: number;
  actions30d: number;
  last30: { moments: number; messages: number; posts: number; practiceMinutes: number; wishes: number };
  devices: { service: string; since: string }[];
  reports: { kind: ReportKind; reason: string; status: ReportState; createdAt: string; excerpt: string | null }[];
  roles: MemberRoleEntry[];
  features: string[];
  friendsList: MemberFriendItem[];
  blocksList: MemberBlockItem[];
  groupsList: MemberGroupItem[];
  posts: MemberPostItem[];
  comments: MemberCommentItem[];
  moments: MemberMomentItem[];
  history: AdminTouch[];
}

export type SecurityRole = "crypto_admin" | "security_auditor";

/** What an admin can do to an account from /admin (public.admin_account_action, 0124 + 0126). */
export type AccountAction =
  | { action: "account.suspend"; hours: 0 | 1 | 24 | 168 | 720 }
  | { action: "account.unsuspend" }
  | { action: "account.sign_out" }
  | { action: "profile.update"; displayName: string; username: string; bio: string }
  | { action: "profile.clear_avatar" }
  | { action: "role.grant" | "role.revoke"; role: SecurityRole }
  | { action: "feature.grant" | "feature.revoke"; feature: string }
  | { action: "friend.add" | "friend.remove" | "relationship.remove" | "block.remove"; otherId: string }
  | { action: "post.delete"; postId: string }
  | { action: "comment.delete"; commentId: string }
  | { action: "moment.delete"; momentId: string }
  | { action: "content.purge_public"; days: number }
  | { action: "notify.send"; title: string; body: string }
  | { action: "push.reset" };

export type BulkActionRequest =
  | { action: "notify.send"; title: string; body: string }
  | { action: "mute.set"; minutes: 60 | 1440 | 10080 | 43200 };

/** The arguments the server takes for an action. */
export function actionArgs(request: AccountAction): Record<string, unknown> {
  switch (request.action) {
    case "account.suspend": return { hours: request.hours };
    case "profile.update": return { display_name: request.displayName, username: request.username, bio: request.bio };
    case "role.grant": case "role.revoke": return { role: request.role };
    case "feature.grant": case "feature.revoke": return { feature: request.feature };
    case "friend.add": case "friend.remove": case "relationship.remove": case "block.remove": return { other_id: request.otherId };
    case "post.delete": return { post_id: request.postId };
    case "comment.delete": return { comment_id: request.commentId };
    case "moment.delete": return { moment_id: request.momentId };
    case "content.purge_public": return { days: request.days };
    case "notify.send": return { title: request.title, body: request.body };
    default: return {};
  }
}

export type PublicKind = "message" | "wish";

export interface AdminFeedPost {
  id: string;
  authorId: string;
  authorName: string;
  authorAvatar: string | null;
  body: string;
  hasPhoto: boolean;
  musicTitle: string | null;
  reactions: number;
  comments: number;
  reports: number;
  pinnedEveryone: boolean;
  createdAt: string;
}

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

export type FeedbackState = "unread" | "read" | "all";

export interface FeedbackItem {
  id: string;
  senderId: string;
  senderName: string;
  senderUsername: string | null;
  senderAvatar: string | null;
  message: string;
  createdAt: string;
  readAt: string | null;
}

export type GroupFilter = "active" | "empty" | "archived" | "all";

export interface AdminGroup {
  id: string;
  name: string;
  description: string | null;
  avatarUrl: string | null;
  ownerId: string;
  ownerName: string;
  memberCount: number;
  messageCount: number;
  momentCount: number;
  activeDays: number;
  badgeTier: string;
  archivedAt: string | null;
  createdAt: string;
}

export type PinKind = "feed_post" | "channel_message";

export interface AdminPin {
  kind: PinKind;
  id: string;
  conversationId: string | null;
  authorId: string;
  authorName: string;
  excerpt: string;
  pinnedByName: string | null;
  pinnedAt: string;
}

export type BannerTone = "info" | "warn" | "promo";
export type PublicChatMode = "open" | "username_only" | "locked";
export type SlowSeconds = 0 | 10 | 30 | 60;

export interface RuntimeConfig {
  bannerEnabled: boolean;
  bannerTone: BannerTone;
  bannerTitle: string;
  bannerBody: string;
  bannerPath: string;
  publicChatMode: PublicChatMode;
  publicChatSlowSeconds: SlowSeconds;
  publicWelcomeEnabled: boolean;
  updatedAt: string | null;
  updatedByName: string | null;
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

export type Audience = "all" | "active14" | "active30" | "no_username" | "no_push" | "no_friends";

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
  dashboard(days: Period): Promise<Dashboard>;
  analytics(days: Period): Promise<Analytics>;
  cohorts(weeks: number): Promise<Cohorts>;
  reports(state?: ReportState): Promise<Report[]>;
  resolve(kind: ReportKind, id: string, action: "remove" | "dismiss", muteMinutes: number): Promise<void>;
  members(query: string, filter: MemberFilter, sort: MemberSort, limit: number): Promise<MemberPage>;
  member(id: string): Promise<MemberDetail>;
  act(userId: string, request: AccountAction, reason: string): Promise<Record<string, unknown>>;
  bulkAct(userIds: string[], request: BulkActionRequest, reason: string): Promise<number>;
  /** Deletes the account for good (the Edge Function admin-delete-account). */
  deleteAccount(userId: string, confirm: string, reason: string): Promise<void>;
  recent(kind: PublicKind, before?: string): Promise<PublicItem[]>;
  recentFeedPosts(before?: string): Promise<AdminFeedPost[]>;
  remove(kind: ReportKind, id: string, reason: string): Promise<void>;
  pinContent(kind: PinKind, id: string, pinned: boolean, reason: string): Promise<void>;
  postPublicMessage(body: string, pin: boolean, reason: string): Promise<string>;
  mutes(): Promise<Mute[]>;
  /** 0 minutes lifts the mute. */
  mute(userId: string, minutes: number, reason: string): Promise<void>;
  feedback(state: FeedbackState): Promise<FeedbackItem[]>;
  markFeedback(ids: string[], read: boolean): Promise<number>;
  replyFeedback(id: string, reply: string): Promise<void>;
  groups(query: string, filter: GroupFilter): Promise<AdminGroup[]>;
  archiveGroup(id: string, archive: boolean, reason: string): Promise<void>;
  pins(): Promise<AdminPin[]>;
  unpin(kind: PinKind, id: string, reason: string): Promise<void>;
  runtimeConfig(): Promise<RuntimeConfig>;
  updateRuntimeConfig(patch: Partial<Omit<RuntimeConfig, "updatedAt" | "updatedByName">>, reason: string): Promise<RuntimeConfig>;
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
  requestApproval(kind: "role_grant" | "account_delete", target: string, args: Record<string, unknown>, reason: string): Promise<AdminApproval>;
  myApprovals(target?: string): Promise<AdminApproval[]>;
  cancelApproval(id: string): Promise<AdminApproval>;
}

export interface AdminApproval {
  id: string;
  kind: "role_grant" | "account_delete" | "key_retire";
  target: string;
  targetName: string | null;
  targetUsername: string | null;
  args: Record<string, unknown>;
  reason: string;
  status: "pending" | "approved" | "rejected" | "cancelled" | "expired" | "executed";
  requestedBy: string;
  requestedAt: string;
  expiresAt: string;
  decidedBy: string | null;
  deciderName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  selfApproved: boolean;
  executeBy: string | null;
  executedAt: string | null;
}

// ── Pure helpers for the pages: tested in admin.test.ts ─────────────────────────────────────────────────

/** "12%": a share of the members, rounded; a dash with nobody to count. */
export const share = (part: number, whole: number) => whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—";

/** A part of a whole as a number from 0 to 100, or null without a whole. */
export const percent = (part: number, whole: number): number | null => whole > 0 ? (part / whole) * 100 : null;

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

/**
 * How a number moved against the period before. A count moves by a share of itself ("+12%"), a rate by points
 * ("+5"): `points` says which. Nothing to compare with gives no direction.
 */
export function change(current: number | null, previous: number | null, points = false): { value: number | null; direction: "up" | "down" | "flat" } {
  if (current === null || previous === null || !Number.isFinite(current) || !Number.isFinite(previous)) return { value: null, direction: "flat" };
  const value = points ? current - previous : previous === 0 ? null : ((current - previous) / previous) * 100;
  if (value === null) return { value: null, direction: current > 0 ? "up" : "flat" };
  const rounded = Math.round(value * 10) / 10;
  return { value: rounded, direction: Math.abs(rounded) < 0.5 ? "flat" : rounded > 0 ? "up" : "down" };
}

/** Round steps from 0 that cover `max`: 0, 5, 10, 15… with about `count` of them. */
export function ticks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const rough = max / count;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map(factor => factor * magnitude).find(candidate => candidate >= rough) ?? 10 * magnitude;
  const top = Math.ceil(max / step) * step;
  const steps: number[] = [];
  for (let value = 0; value <= top + step / 2; value += step) steps.push(Math.round(value * 1000) / 1000);
  return steps;
}

/** The average of the last `size` days for each day, over the days known so far; null where none is known. */
export function movingAverage(values: (number | null)[], size = 7): (number | null)[] {
  return values.map((_, index) => {
    const window = values.slice(Math.max(0, index - size + 1), index + 1).filter((value): value is number => value !== null);
    return window.length ? Math.round((window.reduce((sum, value) => sum + value, 0) / window.length) * 10) / 10 : null;
  });
}

/** Which of `steps` shades a value: 0 for nothing, the darkest for the most. */
export function shadeOf(value: number | null, max: number, steps: number): number | null {
  if (value === null) return null;
  if (value <= 0 || max <= 0) return 0;
  return Math.min(steps - 1, 1 + Math.floor((value / max) * (steps - 1 - 0.0001)));
}

/** Rows as CSV: quoted where needed, numbers as they are, empty for nothing. */
export function toCsv(rows: readonly (readonly (string | number | null | undefined)[])[]): string {
  const cell = (value: string | number | null | undefined) => {
    if (value === null || value === undefined) return "";
    const text = String(value);
    return /[",\n\r;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return rows.map(row => row.map(cell).join(",")).join("\r\n");
}

/** The pages of the admin area, in the order of its sidebar. */
export const adminTabs = ["", "analytics", "members", "moderation", "feedback", "community", "push", "challenge", "controls", "system", "log"] as const;
export type AdminTab = typeof adminTabs[number];
