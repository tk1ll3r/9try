import * as Dialog from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, X, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { closeGuide, markGuideShown, type GuideId } from "../guide";
import { t } from "../i18n";
import { useUserId } from "../session";
import { Button } from "./Button";

export interface GuideStep {
  icon: LucideIcon;
  title: string;
  body: string;
  /** The step's colour, for its picture only (never behind text). */
  hue: string;
  /** Small icons floating around the big one. */
  orbit?: LucideIcon[];
  /** Optional interactive panel rendered below the description (e.g. quick onboarding setup). */
  content?: ReactNode | ((close: () => void) => ReactNode);
  /** Uses a shorter illustration header so interactive content fits comfortably on phones. */
  compactArt?: boolean;
}

// Where the small icons float, around the big one in the middle.
const spots = [{ left: "14%", top: "20%" }, { left: "78%", top: "14%" }, { left: "74%", top: "64%" }, { left: "18%", top: "62%" }];

/**
 * A guide of a few steps that floats over a screen on its first visits (see `guide.ts`). A picture per step,
 * a swipe or the arrows move between steps, and "Không hiện lại" stops it for good on this device.
 * Loaded only when it is due, so it costs nothing to the screens it sits on afterwards.
 */
export function GuideSheet({ guide, label, steps, initialStep = 0, manual = false, onClose }: {
  guide: GuideId;
  label: string;
  steps: GuideStep[];
  /** Step index to open on (clamped to valid range). */
  initialStep?: number;
  /** Opened explicitly by the user (e.g. from the onboarding banner): opens immediately without consuming a first-visit count. */
  manual?: boolean;
  /** Called after the sheet closes. */
  onClose?: () => void;
}) {
  const userId = useUserId();
  const safeStart = Math.max(0, Math.min(steps.length - 1, initialStep));
  const [open, setOpen] = useState(manual);
  const [index, setIndex] = useState(safeStart);
  const [direction, setDirection] = useState(1);
  const [off, setOff] = useState(false);
  const swipe = useRef<{ x: number; y: number } | null>(null);

  // A moment after the screen is drawn, so the guide comes over something rather than a blank page.
  // A kept tab runs this again when it comes back on screen; the guide does not.
  useEffect(() => {
    if (manual) return;
    const timer = window.setTimeout(() => { if (markGuideShown(guide, userId)) setOpen(true); }, 600);
    return () => window.clearTimeout(timer);
  }, [guide, userId, manual]);

  const step = steps[index]!;
  const last = index === steps.length - 1;
  const go = (to: number) => {
    if (to < 0 || to >= steps.length || to === index) return;
    setDirection(to > index ? 1 : -1);
    setIndex(to);
  };
  const close = () => {
    if (!manual) closeGuide(guide, userId, off);
    setOpen(false);
    onClose?.();
  };

  const onPointerDown = (event: PointerEvent) => {
    if ((event.target as HTMLElement).closest("input, textarea, select, button, a, label")) return;
    swipe.current = { x: event.clientX, y: event.clientY };
  };
  const onPointerUp = (event: PointerEvent) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) go(index + (dx < 0 ? 1 : -1));
  };

  return <Dialog.Root open={open} onOpenChange={value => { if (!value) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay fixed inset-0 z-50 bg-[var(--overlay)]" />
      <Dialog.Content data-guide={guide} style={{ "--hue": step.hue, "--dir": direction } as CSSProperties}
        onOpenAutoFocus={event => {
          const next = (event.currentTarget as HTMLElement).querySelector<HTMLElement>("[data-guide-next]");
          if (next) { event.preventDefault(); next.focus(); }
        }}
        onKeyDown={event => {
          if ((event.target as HTMLElement).closest("input, textarea, select, [contenteditable]")) return;
          if (event.key === "ArrowRight") go(index + 1);
          else if (event.key === "ArrowLeft") go(index - 1);
        }}
        className="dialog-content guide-sheet fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom,0px)+.75rem)] z-50 mx-auto max-h-[calc(100svh-1.5rem)] max-w-md overflow-y-auto rounded-[var(--r-xl)] border border-[var(--border)] bg-[var(--surface)] p-3 text-[var(--ink)] shadow-[var(--e3)] sm:bottom-auto sm:top-1/2 sm:-translate-y-1/2">
        <div className="flex items-center gap-3 px-2 pt-1">
          <p className="min-w-0 flex-1 truncate text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Hướng dẫn nhanh · {0}", label)}</p>
          <Dialog.Close aria-label={t("Đóng hướng dẫn")} className="pressable -mr-1 grid size-11 shrink-0 place-items-center rounded-xl hover:bg-[var(--soft)]"><X size={20} aria-hidden="true" /></Dialog.Close>
        </div>

        <div onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerCancel={() => { swipe.current = null; }} className="touch-pan-y select-none">
          <div key={`art-${index}`} aria-hidden="true" className={`guide-art ${step.compactArt ? "guide-art-compact" : ""}`}>
            {(step.orbit ?? []).slice(0, spots.length).map((Icon, i) =>
              <span key={i} className="guide-chip" style={{ ...spots[i], animationDelay: `${0.12 + i * 0.08}s, ${i * 0.7}s` }}><Icon size={18} /></span>)}
            <span className="guide-tile"><step.icon size={step.compactArt ? 32 : 40} strokeWidth={1.8} /></span>
          </div>

          <div key={`text-${index}`} className="guide-text px-2 pb-1 pt-4">
            <Dialog.Title className="font-display text-[1.375rem] font-extrabold leading-tight">{step.title}</Dialog.Title>
            <Dialog.Description className="mt-1.5 text-[.9375rem] leading-6 text-[var(--muted)]">{step.body}</Dialog.Description>
          </div>
        </div>

        {step.content && <div className="mt-3 px-1">{typeof step.content === "function" ? step.content(close) : step.content}</div>}

        <div className="flex items-center justify-center gap-1.5 py-3" aria-label={t("Bước {0}/{1}", index + 1, steps.length)} role="img">
          {steps.map((_, i) => <span key={i} aria-hidden="true" className={`guide-dot ${i === index ? "is-on" : ""}`} />)}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] px-1 pt-2">
          {!manual && <label className="flex min-h-11 cursor-pointer items-center gap-2.5 px-1 text-sm font-semibold text-[var(--muted)]">
            <input type="checkbox" role="switch" checked={off} onChange={event => setOff(event.target.checked)} className="guide-switch" />
            {t("Không hiện lại")}
          </label>}
          <div className="ml-auto flex items-center gap-2">
            {index > 0 && <button type="button" onClick={() => go(index - 1)} aria-label={t("Xem bước trước")}
              className="pressable grid size-11 place-items-center rounded-2xl border border-[var(--border)] hover:bg-[var(--soft)]"><ChevronLeft size={20} aria-hidden="true" /></button>}
            <Button data-guide-next onClick={() => last ? close() : go(index + 1)} className="min-w-[7.5rem]">
              {last ? t("Bắt đầu thôi") : <>{t("Tiếp")} <ChevronRight size={17} aria-hidden="true" /></>}
            </Button>
          </div>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
