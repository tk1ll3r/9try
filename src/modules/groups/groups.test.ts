import { describe, expect, it } from "vitest";
import { groupBadgeInfo, groupBadgeRank, Membership, nextGroupBadge, parseGroupBadgeTier, type GroupMember } from "./domain/Group";

const member = (userId: string, role: GroupMember["role"]): GroupMember => ({ userId, role, displayName: userId, username: null, avatarUrl: null, joinedAt: "" });
const owner = member("owner", "owner"), admin = member("admin", "admin"), other = member("other", "member");

describe("group membership rules", () => {
  it("lets only the owner change roles, and never the owner's own", () => {
    expect(new Membership(owner).canManageRole(other)).toBe(true);
    expect(new Membership(owner).canManageRole(owner)).toBe(false);
    expect(new Membership(admin).canManageRole(other)).toBe(false);
  });
  it("lets admins remove members but not each other, themselves or the owner", () => {
    expect(new Membership(admin).canRemove(other)).toBe(true);
    expect(new Membership(admin).canRemove(member("admin2", "admin"))).toBe(false);
    expect(new Membership(admin).canRemove(admin)).toBe(false);
    expect(new Membership(admin).canRemove(owner)).toBe(false);
    expect(new Membership(owner).canRemove(admin)).toBe(true);
    expect(new Membership(other).canRemove(admin)).toBe(false);
  });
  it("keeps the owner from leaving before handing the group over", () => {
    expect(new Membership(owner).canLeave).toBe(false);
    expect(new Membership(other).canLeave).toBe(true);
    expect(new Membership(undefined).canLeave).toBe(false);
  });
  it("lets every active member edit the group name and avatar", () => {
    expect(new Membership(owner).canEditProfile).toBe(true);
    expect(new Membership(admin).canEditProfile).toBe(true);
    expect(new Membership(other).canEditProfile).toBe(true);
    expect(new Membership(undefined).canEditProfile).toBe(false);
  });
});

describe("group activity badges", () => {
  it("parses valid badge tiers and ranks them monotonically", () => {
    expect(parseGroupBadgeTier("spark")).toBe("spark");
    expect(parseGroupBadgeTier("legend")).toBe("legend");
    expect(parseGroupBadgeTier("unknown")).toBe("none");
    expect(groupBadgeRank("legend")).toBeGreaterThan(groupBadgeRank("bonded"));
    expect(groupBadgeInfo("none")).toBeNull();
    expect(groupBadgeInfo("active")?.icon).toBe("🔥");
  });

  it("computes remaining messages and active days toward the next milestone", () => {
    const start = nextGroupBadge({ badgeTier: "none", messageCount: 5, momentCount: 0, activeDays: 1 });
    expect(start.next?.tier).toBe("spark");
    expect(start.remainingMessages).toBe(5);
    expect(start.remainingDays).toBe(1);
    expect(start.percent).toBe(50);

    const byMoments = nextGroupBadge({ badgeTier: "none", messageCount: 1, momentCount: 3, activeDays: 1 });
    expect(byMoments.remainingMessages).toBe(0);
    expect(byMoments.remainingDays).toBe(1);
    expect(byMoments.percent).toBe(75);

    const maxed = nextGroupBadge({ badgeTier: "legend", messageCount: 2000, momentCount: 40, activeDays: 90 });
    expect(maxed.next).toBeNull();
    expect(maxed.percent).toBe(100);
  });
});
