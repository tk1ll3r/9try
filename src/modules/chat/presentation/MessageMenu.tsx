import { Copy, CornerUpLeft, Flag, MicOff, Pencil, Pin, PinOff, Undo2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { menuRows } from "../../../kernel/ui/MoreMenu";
import { ReactionBar } from "../../../kernel/ui/ReactionBar";
import type { MessageReaction } from "../domain/Chat";
import { t } from "../../../kernel/i18n";

/** What can be done with one message. A step that is not offered for it is left out. */
export interface MessageActions {
  react(reaction: MessageReaction | null): void;
  reply(): void;
  copy?(): void;
  edit?(): void;
  /** Pins the message at the top of the conversation, or takes the pin off (`pinned`). */
  pin?(): void;
  pinned?: boolean;
  unsend?(): void;
  /** In the public channel, someone else's message: to the admins (ReportDialog). */
  report?(): void;
  /** For an app admin in the public channel: keep the writer from writing there for a while. */
  mute?(): void;
}

// The row of six reactions is about 290px wide (six 44px signs, their gaps, its padding and edge).
const barHeight = 54, barWidth = 290, gap = 8, edge = 12, rowHeight = 44;

/**
 * What opens over the thread for one message: the message itself lifted out of the thread, the six
 * reactions above it and the steps under it. It is placed where the message is (`rect`), moved only as far
 * as the screen needs to show all three. A finger that opened it with a long press and has not let go can
 * slide onto a reaction: `hot` is the one under it.
 */
export function MessageMenu({ rect, mine, myReaction, hot, actions, onClose, children }: {
  rect: DOMRect; mine: boolean; myReaction: MessageReaction | null; hot: MessageReaction | null; actions: MessageActions; onClose(): void;
  /** The message as it looks in the thread. */
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  // The keyboard goes into the menu and comes back to where it was.
  useLayoutEffect(() => {
    opener.current = document.activeElement;
    // The menu itself takes the keyboard; Tab goes to the reactions. No sign looks chosen before it is.
    panel.current?.focus({ preventScroll: true });
    return () => { if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus({ preventScroll: true }); };
  }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.stopPropagation(); onClose(); }
      if (event.key !== "Tab") return;
      // The menu keeps the keyboard while it is open.
      const stops = [...panel.current?.querySelectorAll<HTMLElement>("button") ?? []];
      const first = stops[0], last = stops[stops.length - 1];
      const inside = stops.includes(document.activeElement as HTMLElement);
      if (event.shiftKey && (document.activeElement === first || !inside)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !inside)) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", key, true);
    // A thread that scrolls or a screen that turns would leave the menu beside its message.
    window.addEventListener("resize", onClose);
    return () => { document.removeEventListener("keydown", key, true); window.removeEventListener("resize", onClose); };
  }, [onClose]);

  const steps = 1 + Number(!!actions.copy) + Number(!!actions.edit) + Number(!!actions.pin) + Number(!!actions.unsend) + Number(!!actions.report) + Number(!!actions.mute);
  const stepsHeight = steps * rowHeight + 12;
  const width = window.innerWidth, height = window.visualViewport?.height ?? window.innerHeight;
  const topOffset = Math.max(0, window.visualViewport?.offsetTop ?? 0);
  // Reserve safe top clearance on phones so the reaction bar never sits behind the iOS status bar / notch.
  const safeTop = topOffset + (width < 1024 ? 56 : edge);
  const safeBottom = topOffset + height - edge;
  const avail = Math.max(160, safeBottom - safeTop);
  const maxSteps = Math.min(stepsHeight, Math.max(100, avail - barHeight - 44 - gap * 2));
  // The message keeps its place when the row above it and the list under it fit; otherwise it moves, and a
  // very tall one is cut at the bottom while the actions stay scrollable above the keyboard.
  const shown = Math.max(44, Math.min(rect.height, avail - barHeight - maxSteps - gap * 2));
  const top = Math.max(safeTop + barHeight + gap, Math.min(rect.top, safeBottom - maxSteps - gap - shown));
  const side = mine ? { right: Math.max(edge, width - rect.right) } : { left: Math.max(edge, Math.min(rect.left, Math.max(edge, width - 260))) };
  // The reactions are wider than the steps: on a narrow phone they are moved in from the side so that none is cut off.
  const barSide = mine ? { right: Math.max(edge, Math.min(width - rect.right, width - barWidth - edge)) } : { left: Math.max(edge, Math.min(rect.left, width - barWidth - edge)) };
  const act = (step: () => void) => () => { onClose(); step(); };
  // Each part grows out of the corner of the message it belongs to.
  const origin = (y: string) => ({ "--bar-from": `${mine ? "100%" : "0%"} ${y}` }) as CSSProperties;

  return createPortal(<div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t("Thao tác với tin nhắn")} className="message-scrim outline-none" onPointerDown={event => event.stopPropagation()} onClick={onClose} onContextMenu={event => event.preventDefault()}>
    <div className="fixed" style={{ top: top - barHeight - gap, ...barSide, ...origin("100%") }} onClick={event => event.stopPropagation()}>
      <ReactionBar mine={myReaction} hot={hot} onPick={reaction => { onClose(); actions.react(reaction); }} />
    </div>
    <div aria-hidden className="pointer-events-none fixed overflow-hidden rounded-[20px]" style={{ top, left: mine ? undefined : rect.left, right: mine ? Math.max(0, window.innerWidth - rect.right) : undefined, width: Math.ceil(rect.width) + 1, height: shown }}>{children}</div>
    <div className={`message-actions glass-sheet fixed w-56 overflow-y-auto overscroll-contain rounded-2xl p-1.5 text-[var(--ink)] ${menuRows}`} style={{ top: top + shown + gap, maxHeight: maxSteps, ...side, ...origin("0%") }} onClick={event => event.stopPropagation()}>
      <button type="button" onClick={act(actions.reply)}><CornerUpLeft size={17} /> {t("Trả lời")}</button>
      {actions.copy && <button type="button" onClick={act(actions.copy)}><Copy size={17} /> {t("Sao chép")}</button>}
      {actions.edit && <button type="button" onClick={act(actions.edit)}><Pencil size={17} /> {t("Sửa")}</button>}
      {actions.pin && <button type="button" onClick={act(actions.pin)}>{actions.pinned ? <><PinOff size={17} /> {t("Bỏ ghim")}</> : <><Pin size={17} /> {t("Ghim tin nhắn")}</>}</button>}
      {actions.unsend && <button type="button" className="text-[var(--danger)]" onClick={act(actions.unsend)}><Undo2 size={17} /> {t("Thu hồi tin nhắn")}</button>}
      {actions.report && <button type="button" onClick={act(actions.report)}><Flag size={17} /> {t("Báo cáo")}</button>}
      {actions.mute && <button type="button" className="text-[var(--danger)]" onClick={act(actions.mute)}><MicOff size={17} /> {t("Tắt tiếng người viết")}</button>}
    </div>
  </div>, document.body);
}
