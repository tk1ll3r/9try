/** One entry of the in-app notification center. */
export interface AppNotification {
  id: string;
  /** The kind the database wrote ("feed_post", "chat_message", …); it picks the icon and colour. */
  category: string;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
  actionPath: string | null;
  /** The face of who it is about (a message's sender), a small picture inside the text, or none. */
  icon?: string | null;
}

export interface NotificationPreferences {
  pushEnabled: boolean;
  quietStart: string;
  quietEnd: string;
  /** By kind of notification. A kind that is not listed is on, except "friend_mode", which is off until asked for. */
  categoryPush: Record<string, boolean>;
  /** A push then says only that something arrived, not who or what. */
  privatePreviews: boolean;
}

/** The signed-in user's notification center. */
export interface NotificationRepository {
  /** `pageSize` notifications starting at offset `from`, newest first. */
  list(from: number, pageSize: number): Promise<AppNotification[]>;
  countUnread(): Promise<number>;
  markRead(id: string): Promise<void>;
  markAllRead(): Promise<void>;
  /** Asks the server to notify the user at `dueAt`. The notification opens `actionPath`. */
  scheduleReminder(reminder: { dueAt: Date; title: string; body: string; actionPath: string }): Promise<void>;
}

/**
 * Where a notification may take the user. `actionPath` is database text, so it only counts
 * when `safePath` recognizes it as a route of the app.
 */
export function notificationTarget(actionPath: string | null, safePath: (path: string) => string): string | null {
  if (!actionPath) return null;
  const safe = safePath(actionPath);
  return safe !== "/" || actionPath === "/" ? safe : null;
}
