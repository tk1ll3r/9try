import { Award, Medal, Trophy } from "lucide-react";
import { t } from "../../../kernel/i18n";
import { Avatar } from "../../../kernel/ui/Avatar";
import { levels, type Level } from "../domain/Meditation";

/** The colour of each part of the path: lam (the lay robe), saffron (the ordained), gold (the elders). */
const ring = {
  none: "ring-[var(--border)]",
  lay: "ring-[#9fb3cf]",
  ordained: "ring-amber-500",
  elder: "ring-yellow-300 shadow-[0_0_14px_rgb(253_224_71/.7)]",
};
const chip = {
  lay: "bg-slate-200 text-slate-800 dark:bg-slate-700/70 dark:text-slate-100",
  ordained: "bg-[var(--warn-bg)] text-amber-800 dark:text-amber-200",
  elder: "bg-amber-300 text-[#1f1524]",
};

/** A face with the ring of its level. */
export function RankAvatar({ name, src, level, className = "size-12" }: { name: string; src: string | null; level: Level; className?: string }) {
  return <span className={`grid shrink-0 place-items-center rounded-full ring-2 ring-offset-2 ring-offset-transparent ${ring[level ? levels[level].tier : "none"]} ${className}`}>
    <Avatar name={name} src={src} className="size-full bg-amber-100 text-sm font-black text-[#1f1524]" />
  </span>;
}

/** The title of a level as a small pill; nothing before the first step. */
export function LevelChip({ level, className = "" }: { level: Level; className?: string }) {
  if (!level) return null;
  return <span className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${chip[levels[level].tier]} ${className}`}>{levels[level].title}</span>;
}

/** Crisp Vibrant Block rank badge for 1st, 2nd, 3rd place (replaces raw medal emojis with WCAG AA contrast). */
export function RankMedalBadge({ rank, size = "sm" }: { rank: number; size?: "sm" | "md" }) {
  if (rank === 1) {
    return <span aria-label={t("Hạng {0}", 1)}
      className={`inline-flex shrink-0 items-center justify-center gap-1 rounded-full border-2 border-amber-700 bg-amber-300 font-black tabular-nums text-[#1f1524] ${size === "md" ? "px-2.5 py-0.5 text-xs" : "px-2 py-0.5 text-xs"}`}>
      <Trophy size={size === "md" ? 13 : 12} strokeWidth={2.5} aria-hidden />
      <span>1</span>
    </span>;
  }
  if (rank === 2) {
    return <span aria-label={t("Hạng {0}", 2)}
      className={`inline-flex shrink-0 items-center justify-center gap-1 rounded-full border-2 border-slate-500 bg-slate-200 font-black tabular-nums text-[#1f1524] ${size === "md" ? "px-2.5 py-0.5 text-xs" : "px-2 py-0.5 text-xs"}`}>
      <Medal size={size === "md" ? 13 : 12} strokeWidth={2.5} aria-hidden />
      <span>2</span>
    </span>;
  }
  if (rank === 3) {
    return <span aria-label={t("Hạng {0}", 3)}
      className={`inline-flex shrink-0 items-center justify-center gap-1 rounded-full border-2 border-orange-700 bg-orange-200 font-black tabular-nums text-[#1f1524] ${size === "md" ? "px-2.5 py-0.5 text-xs" : "px-2 py-0.5 text-xs"}`}>
      <Award size={size === "md" ? 13 : 12} strokeWidth={2.5} aria-hidden />
      <span>3</span>
    </span>;
  }
  return <span className="inline-flex min-w-7 shrink-0 items-center justify-center text-sm font-black tabular-nums text-[var(--muted)]">{rank}</span>;
}
