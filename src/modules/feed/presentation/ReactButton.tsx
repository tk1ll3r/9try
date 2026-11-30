import { Heart, SmilePlus } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { reactionNames, reactionSign, type Reaction } from "../../../kernel/reactions";
import { ReactionBar } from "../../../kernel/ui/ReactionBar";
import { t } from "../../../kernel/i18n";

const longPressMs = 380;

/**
 * The reaction to a post. A tap gives a heart, or takes the reaction back; the smile beside it, or a long
 * press, opens the six signs, and a finger that has not let go slides onto one.
 */
export function ReactButton({ mine, disabled, onReact }: { mine: Reaction | null; disabled?: boolean; onReact(reaction: Reaction | null): void }) {
  const box = useRef<HTMLDivElement>(null);
  const hold = useRef<{ timer: number; held: boolean } | null>(null);
  const openRef = useRef(false);
  const [open, setOpen] = useState(false);
  const [hot, setHot] = useState<Reaction | null>(null);
  openRef.current = open;

  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, [open]);
  // While the signs are open under a finger that has not let go, the page must not scroll with that finger.
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const stay = (event: TouchEvent) => { if (openRef.current && hold.current?.held) event.preventDefault(); };
    element.addEventListener("touchmove", stay, { passive: false });
    return () => {
      element.removeEventListener("touchmove", stay);
      if (hold.current?.timer) window.clearTimeout(hold.current.timer);
    };
  }, []);

  const at = (event: PointerEvent) => (document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-reaction]")?.dataset.reaction ?? null) as Reaction | null;
  const down = (event: PointerEvent) => {
    if (disabled || event.pointerType === "mouse") return;
    const state = { held: false, timer: window.setTimeout(() => { state.held = true; setOpen(true); try { navigator.vibrate?.(8); } catch { /* No haptics here. */ } }, longPressMs) };
    hold.current = state;
  };
  const move = (event: PointerEvent) => { if (hold.current?.held) setHot(at(event)); };
  const up = (event: PointerEvent) => {
    const state = hold.current;
    if (!state) return;
    window.clearTimeout(state.timer);
    const picked = state.held && event.type === "pointerup" ? at(event) : null;
    setHot(null);
    if (picked) { setOpen(false); onReact(mine === picked ? null : picked); }
    // The tap that follows a long press must not also give a heart.
    window.setTimeout(() => { hold.current = null; }, 0);
  };
  const pick = (reaction: Reaction | null) => { setOpen(false); onReact(reaction); };

  return <div ref={box} className="relative flex items-center">
    {open && <div className="absolute bottom-full left-0 z-20 mb-2" style={{ "--bar-from": "0% 100%" } as CSSProperties}><ReactionBar mine={mine} hot={hot} onPick={pick} /></div>}
    <button type="button" disabled={disabled} aria-pressed={mine !== null} aria-label={mine ? t("Bỏ cảm xúc: {0}", reactionNames[mine]) : t("Thả tim")}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onContextMenu={event => { if (hold.current) event.preventDefault(); }}
      onClick={() => { if (hold.current?.held) return; onReact(mine ? null : "heart"); }}
      className="feed-action touch-pan-y select-none [-webkit-touch-callout:none] disabled:opacity-50">
      {mine ? <span key={mine} aria-hidden className="reaction-land text-lg leading-none">{reactionSign(mine)}</span> : <Heart size={19} />}
      <span>{mine ? reactionNames[mine] : t("Thích")}</span>
    </button>
    <button type="button" disabled={disabled} aria-label={t("Chọn cảm xúc")} aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(value => !value)}
      className="feed-action -ml-2 min-w-11 min-h-11 justify-center disabled:opacity-50"><SmilePlus size={18} /></button>
  </div>;
}
