import { t } from "../../../kernel/i18n";
import { levels, type Level } from "./Meditation";

export type WishVisibility = "public" | "anonymous" | "private";
export type WishRibbon = "red" | "jade" | "rose" | "saffron" | "gold";
export type WishGrantSource = "daily_monk" | "level_up" | "moment_streak" | "meditation_streak";

export interface WishTicket {
  source: WishGrantSource;
  key: string;
}

export interface BodhiQuota {
  level: Level;
  dailyLimit: number;
  dailyUsed: number;
  momentLongestStreak: number;
  meditationLongestStreak: number;
  availableCount: number;
  tickets: WishTicket[];
  allowedRibbons: WishRibbon[];
}

export interface BodhiWish {
  id: string;
  userId: string | null;
  name: string | null;
  avatarUrl: string | null;
  authorDharmaName: string | null;
  authorLevel: Level;
  body: string;
  visibility: WishVisibility;
  ribbon: WishRibbon;
  grantSource: WishGrantSource;
  grantKey: string;
  createdAt: string;
  isMe: boolean;
  blessings: number;
  blessedByMe: boolean;
}

export interface BodhiTreeData {
  totalWishes: number;
  totalBlessings: number;
  contributors: number;
  myQuota: BodhiQuota;
  wishes: BodhiWish[];
  serverNow: string;
}

export interface HangWishAnswer {
  id: string;
  grantSource: WishGrantSource;
  grantKey: string;
  ribbon: WishRibbon;
  visibility: WishVisibility;
  createdAt: string;
}

export interface BlessAnswer {
  wishId: string;
  blessed: boolean;
  blessings: number;
}

export interface TreeStage {
  stage: 1 | 2 | 3 | 4 | 5;
  minWishes: number;
  name: string;
  description: string;
}

export const treeStages: readonly TreeStage[] = [
  { stage: 1, minWishes: 0, name: t("Mầm Bồ Đề"), description: t("Cây mới ươm mầm từ những lời nguyện đầu tiên.") },
  { stage: 2, minWishes: 5, name: t("Cây Non Vươn Cành"), description: t("Rễ đã bén sâu, cành non bắt đầu vươn cao đón nắng.") },
  { stage: 3, minWishes: 20, name: t("Tán Xanh Sum Suê"), description: t("Tán lá bồ đề xanh mướt rợp bóng mát cho cả cộng đồng.") },
  { stage: 4, minWishes: 50, name: t("Cổ Thụ Ngàn Năm"), description: t("Thân cây vững chãi, trăm điều ước đung đưa trong gió lành.") },
  { stage: 5, minWishes: 150, name: t("Đại Thụ Bồ Đề Linh Thiêng"), description: t("Cổ thụ tỏa ánh vàng an lạc, chở che muôn lời nguyện ước.") },
];

export function treeStageOf(totalWishes: number): TreeStage {
  const safe = Math.max(0, Math.floor(totalWishes));
  return [...treeStages].reverse().find(item => safe >= item.minWishes) ?? treeStages[0];
}

export function treeGrowthProgress(totalWishes: number): {
  stage: TreeStage;
  next: TreeStage | null;
  remaining: number;
  ratio: number;
} {
  const safe = Math.max(0, Math.floor(totalWishes));
  const stage = treeStageOf(safe);
  const next = treeStages.find(item => item.stage === stage.stage + 1) ?? null;
  if (!next) return { stage, next: null, remaining: 0, ratio: 1 };
  const span = Math.max(1, next.minWishes - stage.minWishes);
  const ratio = Math.min(1, Math.max(0, (safe - stage.minWishes) / span));
  return { stage, next, remaining: Math.max(0, next.minWishes - safe), ratio };
}

export interface RibbonMeta {
  id: WishRibbon;
  label: string;
  meaning: string;
  minLevel: Level;
  fill: string;
  stroke: string;
  badgeClass: string;
}

export const wishRibbons: readonly RibbonMeta[] = [
  { id: "red", label: t("Đỏ bình an"), meaning: t("Gia đạo bình an"), minLevel: 0, fill: "#dc2626", stroke: "#fca5a5", badgeClass: "bg-red-500/15 text-red-700 dark:text-red-300" },
  { id: "jade", label: t("Ngọc sức khỏe"), meaning: t("Thân tâm an khang"), minLevel: 0, fill: "#059669", stroke: "#6ee7b7", badgeClass: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  { id: "rose", label: t("Hồng hoan hỷ"), meaning: t("Duyên lành thương yêu"), minLevel: 0, fill: "#db2777", stroke: "#f9a8d4", badgeClass: "bg-pink-500/15 text-pink-700 dark:text-pink-300" },
  { id: "saffron", label: t("Cam nghệ Tăng đoàn"), meaning: t("Từ bậc Sa di"), minLevel: 5, fill: "#d97706", stroke: "#fde68a", badgeClass: "bg-amber-500/15 text-amber-800 dark:text-amber-200" },
  { id: "gold", label: t("Vàng kim Tôn túc"), meaning: t("Tán cao · Đại đức trở lên"), minLevel: 7, fill: "#eab308", stroke: "#fef08a", badgeClass: "bg-yellow-400/25 text-yellow-800 dark:text-yellow-200" },
];

export function ribbonMeta(ribbon: WishRibbon): RibbonMeta {
  return wishRibbons.find(item => item.id === ribbon) ?? wishRibbons[0];
}

export function ticketLabel(source: WishGrantSource, key: string): string {
  if (source === "daily_monk") return t("Đặc quyền tu tập hôm nay");
  if (source === "level_up") {
    const lvl = Number(key.replace("level:", "")) as Level;
    const title = levels[lvl]?.title;
    return title ? t("Thành tựu lên bậc {0}", title) : t("Thành tựu lên bậc mới");
  }
  if (source === "moment_streak") {
    const days = Number(key.replace("mstreak:", "")) || 0;
    return t("Chuỗi đăng tin {0} ngày", days);
  }
  const days = Number(key.replace("sstreak:", "")) || 0;
  return t("Chuỗi thiền {0} ngày", days);
}

export const momentStreakMilestones = [3, 7, 14, 30, 60, 100] as const;
export const meditationStreakMilestones = [3, 7, 30] as const;

export type MissionStatus = "ready" | "claimed" | "locked";

/**
 * Resolves a milestone mission's state from server-reported progress and unused tickets:
 * - "locked": threshold not yet reached
 * - "ready": threshold reached and ticket is currently waiting to be spent
 * - "claimed": threshold reached and ticket was already spent on a wish
 */
export function missionStatusOf(
  achieved: boolean,
  source: WishGrantSource,
  key: string,
  tickets: readonly WishTicket[],
): MissionStatus {
  if (!achieved) return "locked";
  return tickets.some(item => item.source === source && item.key === key) ? "ready" : "claimed";
}

/** Short privilege summary unlocked at milestone ranks, shown on the 9-level ladder and missions dialog. */
export function rankPrivilegeHint(level: Level): string | null {
  if (level === 3) return t("Pháp danh · 1 ước/ngày");
  if (level === 5) return t("Mở lụa Cam nghệ");
  if (level === 7) return t("2 ước/ngày · Lụa Vàng · Chuông");
  return null;
}
