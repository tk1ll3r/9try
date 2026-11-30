import { choiceOf, modeOnColor } from "../../presence";
import type { CustomModeIcon } from "../../presence";

/** The activity a photo was taken during, in that activity's color. Nothing for a photo without one. */
export function ModeChip({ mode, label, icon, color, className = "" }: { mode: string | null; label?: string | null; icon?: CustomModeIcon | null; color?: string | null; className?: string }) {
  const choice = choiceOf(mode ?? undefined, label && icon && color ? { label, icon, color } : null);
  if (!choice) return null;
  return <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold ${className}`} style={{ background: choice.color, color: modeOnColor(choice.color) }}><choice.Icon size={11} aria-hidden="true" /> {choice.label}</span>;
}
