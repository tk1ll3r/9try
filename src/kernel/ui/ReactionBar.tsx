import type { CSSProperties } from "react";
import { reactionNames, reactionSigns, type Reaction } from "../reactions";
import { t } from "../i18n";

/**
 * The six signs in a floating row. A tap on the one already given takes it back. `hot` is the sign a
 * finger is sliding over, when the row was opened by a press that has not been let go.
 */
export function ReactionBar({ mine, hot, onPick, className = "" }: { mine: Reaction | null; hot?: Reaction | null; onPick(reaction: Reaction | null): void; className?: string }) {
  return <div role="group" aria-label={t("Thả cảm xúc")} className={`reaction-bar glass-sheet ${className}`}>
    {reactionSigns.map(([key, sign], index) => <button key={key} type="button" data-reaction={key} data-hot={hot === key || undefined} style={{ "--i": index } as CSSProperties}
      aria-label={reactionNames[key]} aria-pressed={mine === key} onClick={() => onPick(mine === key ? null : key)}>{sign}</button>)}
  </div>;
}
