/** What the admin page shows. Every call is refused by the server for anyone but an app admin. */
export interface Health {
  users: number;
  new7d: number;
  dau: number;
  wau: number;
  mau: number;
  daily: { day: string; active: number }[];
  pushUsers: number;
  pushServices: [name: string, devices: number][];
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

export type ReportKind = "message" | "wish" | "feed_post";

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
}

export interface ClientError {
  kind: string;
  message: string;
  stack: string | null;
  path: string | null;
  release: string | null;
  agent: string | null;
  count: number;
  lastSeen: string;
}

export interface AdminRepository {
  health(): Promise<Health>;
  reports(): Promise<Report[]>;
  resolve(kind: ReportKind, id: string, action: "remove" | "dismiss", muteMinutes: number): Promise<void>;
  errors(): Promise<ClientError[]>;
  startChallenge(startsOn: string, title: string): Promise<void>;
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
