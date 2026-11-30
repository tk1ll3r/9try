import { ChevronDown, Pin, PinOff } from "lucide-react";
import { memo, useState } from "react";
import { Linkified } from "../../../kernel/ui/Linkified";
import type { PinnedMessage } from "../domain/Chat";
import { t } from "../../../kernel/i18n";

/**
 * The pinned messages, at the top of a conversation: the newest pin on one line, the others (and the
 * whole of a long one, such as the rules of the public channel) when it is opened. A tap on a message
 * goes to it in the thread. Whoever may pin there can take a pin off.
 */
export const PinnedBar = memo(function PinnedBar({ pins, canPin, onJump, onUnpin }: { pins: readonly PinnedMessage[]; canPin: boolean; onJump(id: string): void; onUnpin(id: string): void }) {
  const [open, setOpen] = useState(false);
  const first = pins[0];
  return <section aria-label={t("Tin nhắn đã ghim")} className="pinned-bar" data-open={open || undefined}>
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-11 w-full items-center gap-2.5 text-left">
      <span className="pinned-bar-icon"><Pin size={15} aria-hidden /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-bold uppercase tracking-wide text-[var(--brand-ink)]">{pins.length > 1 ? t("{0} tin đã ghim", pins.length) : t("Tin đã ghim")}</span>
        {!open && <span className="block truncate text-sm font-semibold">{first.body}</span>}
      </span>
      <ChevronDown size={18} aria-hidden className={`shrink-0 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
    </button>
    {open && <ul className="pinned-list">
      {pins.map(pin => <li key={pin.id} className="pinned-item">
        <div className="min-w-0 flex-1">
          <button type="button" onClick={() => { setOpen(false); onJump(pin.id); }} className="flex min-h-11 w-full items-center text-left text-xs font-semibold text-[var(--brand-ink)] hover:underline">
            {pin.pinnedByName ? t("{0} · ghim bởi {1}", pin.senderName, pin.pinnedByName) : pin.senderName}
          </button>
          <p className="whitespace-pre-wrap break-words text-sm leading-6 text-[var(--ink)]"><Linkified text={pin.body} /></p>
        </div>
        {canPin && <button type="button" aria-label={t("Bỏ ghim tin của {0}", pin.senderName)} onClick={() => onUnpin(pin.id)}
          className="grid size-11 shrink-0 place-items-center rounded-xl text-[var(--muted)] hover:bg-[var(--soft)]"><PinOff size={17} /></button>}
      </li>)}
    </ul>}
  </section>;
});
