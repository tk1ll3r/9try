// Accounts as the admin sees and changes them.

export type AccountFilter = "all" | "admins" | "suspended" | "new";

export interface AccountRow {
  id: string;
  username: string | null;
  display_name: string;
  email: string | null;
  created_at: string;
  last_sign_in_at: string | null;
  suspended_until: string | null;
  roles: string[];
  features: string[];
  friends: number;
  posts: number;
}

export interface AccountList {
  generated_at: string;
  total: number;
  totals: { accounts: number; admins: number; suspended: number; new: number };
  items: AccountRow[];
}

export interface PersonRef { id: string; username: string | null; display_name: string }

export interface AccountDetail {
  generated_at: string;
  profile: PersonRef & { bio: string | null; avatar_url: string | null; birthday: string | null; timezone: string; created_at: string; updated_at: string };
  auth: { email: string | null; created_at: string; last_sign_in_at: string | null; suspended_until: string | null; sessions: number; providers: string[] } | null;
  roles: { role: string; scope: string; granted_at: string; revoked_at: string | null; granted_by: string | null }[];
  features: { feature: string; granted_at: string; revoked_at: string | null }[];
  friends: (PersonRef & { status: "pending" | "accepted" | "declined" | "canceled"; direction: "sent" | "received"; since: string; relationship: string | null })[];
  blocks: (PersonRef & { direction: "blocks" | "blocked_by"; created_at: string })[];
  groups: { id: string; name: string; role: string; joined_at: string; archived: boolean }[];
  posts: { id: string; body: string; has_photo: boolean; music: string | null; created_at: string; reactions: number; comments: number }[];
  comments: { id: string; post_id: string; body: string; created_at: string; post_author: string | null }[];
  moments: { id: string; caption: string; audience: string; created_at: string; expires_at: string; live: boolean }[];
  counts: { friends: number; pending: number; posts: number; comments: number; moments: number; groups: number; messages: number };
  admin_actions: { id: number; event_time: string; action: string; reason: string; actor: string | null; detail: Record<string, unknown> }[];
}

/** The changes the admin can make. The gateway and the database accept exactly these. */
export type AccountActionName =
  | "profile.update" | "profile.clear_avatar"
  | "role.grant" | "role.revoke" | "feature.grant" | "feature.revoke"
  | "friend.add" | "friend.remove" | "relationship.remove" | "block.remove"
  | "post.delete" | "comment.delete" | "moment.delete"
  | "account.suspend" | "account.unsuspend" | "account.sign_out";

export interface AccountActionResult { ok: boolean; action: AccountActionName; event_id: number; before: unknown; after: unknown }

/** One change, described for the person who confirms it. */
export interface AccountChange {
  action: AccountActionName;
  args?: Record<string, string | number>;
  title: string;
  /** What will happen, in a sentence or two. */
  body: string;
  /** Takes something away or locks someone out. */
  danger?: boolean;
}

export const ROLES: Record<string, { label: string; note: string }> = {
  crypto_admin: { label: "Admin", note: "Opens CryptoTrust (/crypto) and manages every account." },
  security_auditor: { label: "Security auditor", note: "Recorded role for audit duties; it does not open the console by itself." },
};

/** Features the app knows by name. Others can be typed in. */
export const FEATURES: Record<string, string> = {
  couple_expenses: "Expense books: may create books of their own",
};

export const SUSPEND_CHOICES = [
  { hours: 1, label: "1 hour" },
  { hours: 24, label: "1 day" },
  { hours: 168, label: "7 days" },
  { hours: 720, label: "30 days" },
  { hours: 0, label: "Until lifted" },
] as const;

export const nameOf = (person: { display_name?: string | null; username?: string | null; email?: string | null }) =>
  person.display_name?.trim() || (person.username ? `@${person.username}` : person.email ? person.email.split("@")[0] : "Unnamed account");
