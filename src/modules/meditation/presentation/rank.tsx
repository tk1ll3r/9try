import { Avatar } from "../../../kernel/ui/Avatar";
import { levels, type Level } from "../domain/Meditation";

/** The colour of each level: lam (the lay robe), saffron (Sa di), gold (Đại đức). */
const ring: Record<Level, string> = {
  0: "ring-[var(--border)]",
  1: "ring-[#9fb3cf]",
  2: "ring-amber-500",
  3: "ring-yellow-300 shadow-[0_0_14px_rgb(253_224_71/.7)]",
};
const chip: Record<Level, string> = {
  0: "",
  1: "bg-[#9fb3cf]/20 text-[#4f6688] dark:text-[#c3d1e4]",
  2: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  3: "bg-yellow-400/20 text-yellow-700 dark:text-yellow-200",
};

/** A face with the ring of its level. */
export function RankAvatar({ name, src, level, className = "size-12" }: { name: string; src: string | null; level: Level; className?: string }) {
  return <span className={`grid shrink-0 place-items-center rounded-full ring-2 ring-offset-2 ring-offset-transparent ${ring[level]} ${className}`}>
    <Avatar name={name} src={src} className="size-full bg-amber-100 text-sm font-black text-[#3b1230]" />
  </span>;
}

/** The title of a level as a small pill; nothing below Phật tử. */
export function LevelChip({ level, className = "" }: { level: Level; className?: string }) {
  if (!level) return null;
  return <span className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold ${chip[level]} ${className}`}>{levels[level].title}</span>;
}
