import { t } from "../../../kernel/i18n";

export type GroupRole = "owner" | "admin" | "member";

export type GroupBadgeTier = "none" | "spark" | "active" | "close" | "bonded" | "legend";

export interface GroupBadgeMilestone {
  tier: Exclude<GroupBadgeTier, "none">;
  icon: string;
  label: string;
  minMessages: number;
  minMoments?: number;
  minDays: number;
}

/** The five progressive activity milestones a group unlocks by chatting and sharing photos across days. */
export const groupBadgeMilestones: readonly GroupBadgeMilestone[] = [
  { tier: "spark", icon: "🌱", label: t("Khởi Động"), minMessages: 10, minMoments: 3, minDays: 2 },
  { tier: "active", icon: "🔥", label: t("Năng Nổ"), minMessages: 50, minDays: 5 },
  { tier: "close", icon: "⚡", label: t("Thân Thiết"), minMessages: 200, minMoments: 15, minDays: 14 },
  { tier: "bonded", icon: "⭐", label: t("Gắn Kết"), minMessages: 500, minDays: 30 },
  { tier: "legend", icon: "👑", label: t("Huyền Thoại"), minMessages: 1500, minDays: 60 },
];

const rankTable: Record<GroupBadgeTier, number> = { none: 0, spark: 1, active: 2, close: 3, bonded: 4, legend: 5 };

export const groupBadgeRank = (tier: GroupBadgeTier | null | undefined): number => (tier ? rankTable[tier] ?? 0 : 0);

export const groupBadgeInfo = (tier: GroupBadgeTier | null | undefined): GroupBadgeMilestone | null =>
  groupBadgeMilestones.find(item => item.tier === tier) ?? null;

export function parseGroupBadgeTier(value: unknown): GroupBadgeTier {
  return value === "spark" || value === "active" || value === "close" || value === "bonded" || value === "legend" ? value : "none";
}

export interface GroupSummary {
  id: string;
  name: string;
  description: string;
  avatarUrl: string | null;
  role: GroupRole;
  memberCount: number;
  badgeTier: GroupBadgeTier;
  messageCount: number;
  momentCount: number;
  activeDays: number;
  badgeUnlockedAt: string | null;
}

export interface NextGroupBadgeProgress {
  next: GroupBadgeMilestone | null;
  percent: number;
  remainingMessages: number;
  remainingDays: number;
}

/** How close a group is to its next activity badge milestone. */
export function nextGroupBadge(group: Pick<GroupSummary, "badgeTier" | "messageCount" | "momentCount" | "activeDays">): NextGroupBadgeProgress {
  const rank = groupBadgeRank(group.badgeTier);
  const next = groupBadgeMilestones[rank] ?? null;
  if (!next) return { next: null, percent: 100, remainingMessages: 0, remainingDays: 0 };
  const volumeShare = Math.min(
    1,
    Math.max(
      group.messageCount / next.minMessages,
      next.minMoments ? group.momentCount / next.minMoments : 0,
    ),
  );
  const dayShare = Math.min(1, group.activeDays / next.minDays);
  const percent = Math.round(((volumeShare + dayShare) / 2) * 100);
  const remainingMessages = next.minMoments && group.momentCount >= next.minMoments ? 0 : Math.max(0, next.minMessages - group.messageCount);
  const remainingDays = Math.max(0, next.minDays - group.activeDays);
  return { next, percent, remainingMessages, remainingDays };
}

export interface GroupMember {
  userId: string;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  role: GroupRole;
  joinedAt: string;
}

/** An invite link that can still be used. The link itself is only shown when it is created. */
export interface GroupInvite {
  id: string;
  expiresAt: string;
  usesLeft: number;
}

/**
 * What one member may do in a group. The database enforces the same rules;
 * this class only decides which buttons to show.
 */
export class Membership {
  constructor(private readonly me: GroupMember | undefined) {}

  get isOwner() { return this.me?.role === "owner"; }
  get isAdmin() { return this.me?.role === "owner" || this.me?.role === "admin"; }
  /** Any active member may rename the group or change its avatar (Messenger-style). */
  get canEditProfile() { return !!this.me; }
  /** The owner has to hand the group over before leaving. */
  get canLeave() { return !!this.me && !this.isOwner; }

  canRemove(target: GroupMember) {
    if (!this.isAdmin || target.userId === this.me?.userId || target.role === "owner") return false;
    return this.isOwner || target.role === "member";
  }

  /** Only the owner changes roles or hands the group over, and never for themselves. */
  canManageRole(target: GroupMember) {
    return this.isOwner && target.role !== "owner";
  }
}

export interface GroupProfileUpdate {
  name?: string;
  avatarUrl?: string | null;
  avatarChanged?: boolean;
}

/** The signed-in user's groups. */
export interface GroupRepository {
  list(): Promise<GroupSummary[]>;
  members(groupId: string): Promise<GroupMember[]>;
  create(name: string, description: string): Promise<void>;
  /** The owner or an admin changes the name and the description. */
  update(groupId: string, name: string, description: string): Promise<void>;
  /** Any active member changes the group's name and/or avatar directly from chat or group page. */
  updateProfile(groupId: string, changes: GroupProfileUpdate): Promise<void>;
  /** The owner or an admin adds friends; those already in are skipped. Returns how many came in. */
  addMembers(groupId: string, userIds: readonly string[]): Promise<number>;
  createInvite(groupId: string, maxUses: number): Promise<{ token: string; expiresAt: string }>;
  listInvites(groupId: string): Promise<GroupInvite[]>;
  revokeInvite(inviteId: string): Promise<void>;
  claimInvite(token: string): Promise<string>;
  transferOwnership(groupId: string, newOwnerId: string): Promise<void>;
  setRole(groupId: string, userId: string, role: "admin" | "member"): Promise<void>;
  removeMember(groupId: string, userId: string): Promise<void>;
  leave(groupId: string): Promise<void>;
  archive(groupId: string): Promise<void>;
  /** Whether the user lets this group's members see their busy times. */
  sharesAvailability(groupId: string): Promise<boolean>;
  setAvailabilityShare(groupId: string, enabled: boolean): Promise<void>;
}
