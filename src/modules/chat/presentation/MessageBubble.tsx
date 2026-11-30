import { ArrowUpRight, CornerUpLeft, SmilePlus } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { isPlainPath } from "../../../kernel/module";
import { MomentCard } from "../../moments";
import { warmImages } from "../../../kernel/warmImages";
import { reactionNames } from "../../../kernel/reactions";
import { Avatar } from "../../../kernel/ui/Avatar";
import { Lightbox } from "../../../kernel/ui/Lightbox";
import { Linkified } from "../../../kernel/ui/Linkified";
import { SmoothImage } from "../../../kernel/ui/SmoothImage";
import { mentionParts } from "../domain/mentions";
import { dateFormat } from "../../../kernel/formats";
import "./mentions.css";
import { isJumbo, messageReactions, type Attachment, type ChatMessage, type MessageReaction } from "../domain/Chat";
import { MessageMenu, type MessageActions } from "./MessageMenu";
import { locale, t } from "../../../kernel/i18n";

/** The photos of a message full screen, one at a time, with pinch-to-zoom, pan and swipe navigation. */
function PhotoViewer({ photos, addresses, at, onAt }: { photos: Attachment[]; addresses: Map<string, string>; at: number | null; onAt(index: number | null): void }) {
  const queued = photos.map(photo => addresses.get(photo.path) ?? "").join("\n");
  // Made the first time it opens, and kept for its closing: a thread opens without a viewer (a dialog and its parts)
  // waiting under each photo nobody has tapped.
  const [used, setUsed] = useState(at !== null);
  if (at !== null && !used) setUsed(true);
  useEffect(() => {
    if (at === null) return;
    warmImages(queued.split("\n"));
  }, [at, queued]);
  if (!used) return null;
  const items = photos.map((photo, index) => ({
    src: addresses.get(photo.path),
    alt: t("Ảnh {0}/{1}", index + 1, photos.length),
  }));
  return <Lightbox
    items={items}
    index={at ?? 0}
    onIndexChange={next => onAt(next)}
    open={at !== null}
    onOpenChange={open => { if (!open) onAt(null); }}
  />;
}

/** One photo keeps its own shape; several stand in a grid of squares. A tap opens them full screen. */
function Photos({ photos, addresses }: { photos: Attachment[]; addresses: Map<string, string> }) {
  const [at, setAt] = useState<number | null>(null);
  const single = photos.length === 1;
  const warmAlbum = () => warmImages(photos.flatMap(item => {
    const url = addresses.get(item.path);
    return url ? [url] : [];
  }));
  return <>
    <div className={`grid gap-0.5 overflow-hidden rounded-2xl ${single ? "" : photos.length === 2 || photos.length === 4 ? "grid-cols-2" : "grid-cols-3"}`}>
      {photos.map((photo, index) => {
        const source = addresses.get(photo.path);
        const w = photo.width > 0 && photo.height > 0 ? photo.width : 4;
        const h = photo.width > 0 && photo.height > 0 ? photo.height : 3;
        return <button key={photo.path} type="button" aria-label={t("Mở ảnh {0}/{1}", index + 1, photos.length)} onPointerDown={warmAlbum} onClick={() => setAt(index)} disabled={!source}
          className="relative block overflow-hidden bg-black/10" style={single ? { aspectRatio: `${w} / ${h}`, width: `min(15rem, ${(20 * w / h).toFixed(2)}rem)`, maxWidth: "100%" } : { aspectRatio: "1" }}>
          <SmoothImage src={source} alt="" draggable={false} className="size-full object-cover" />
        </button>;
      })}
    </div>
    {at !== null && <PhotoViewer photos={photos} addresses={addresses} at={at} onAt={setAt} />}
  </>;
}

interface Props {
  message: ChatMessage;
  mine: boolean;
  /** The reader: their own name in a message stands out. */
  me?: string;
  /** In a group or a room: say who wrote, above the first message of a run, and show their face beside the last. */
  showName: boolean;
  first: boolean;
  last: boolean;
  addresses: Map<string, string>;
  /** The sender's picture, for a group or a room. */
  avatarUrl?: string | null;
  /** Lit for a moment after the thread jumped to this message. */
  lit: boolean;
  /** Arrived while the thread was open: it grows into place. */
  fresh?: boolean;
  /** What can be done with this message; without it the message is only read (a closed room, a message still being sent). */
  actions?: MessageActions;
  onJump(messageId: string): void;
  /** The line under the message, such as who has read this far. */
  below?: ReactNode;
}

/** The photo a card opens, when it opens one: `/moments/<owner>/<photo>`. */
const momentPath = /^\/moments\/([0-9a-f-]{36})\/([0-9a-f-]{36})$/;
const momentOf = (path: string) => { const found = momentPath.exec(path); return found ? { ownerId: found[1], momentId: found[2] } : null; };

const longPressMs = 380;
const doubleTapMs = 280;

/**
 * One message: what it answers, its photos, its card, its words, its reactions. A long press (or the smile
 * beside it under a mouse) lifts it out of the thread with the six reactions and the steps; a finger that has
 * not let go slides onto a reaction. Two quick taps give a heart, one tap shows the time, and a swipe to the
 * right starts an answer.
 */
export const MessageBubble = memo(function MessageBubble({ message, mine, me, showName, first, last, addresses, avatarUrl, lit, fresh = false, actions, onJump, below }: Props) {
  const row = useRef<HTMLDivElement>(null);
  const replyHint = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number; timer: number; swiping: boolean; held: boolean } | null>(null);
  const pullRef = useRef(0);
  const pullRafRef = useRef(0);
  const hitRafRef = useRef(0);
  const hitPosRef = useRef<{ x: number; y: number } | null>(null);
  const lastTap = useRef(0);
  const menuOpen = useRef(false);
  const [menu, setMenu] = useState<DOMRect | null>(null);
  const [hot, setHot] = useState<MessageReaction | null>(null);
  const [timeShown, setTimeShown] = useState(false);
  const [burst, setBurst] = useState(0);
  menuOpen.current = !!menu;

  const paintPull = (px: number, dragging: boolean) => {
    const rowEl = row.current;
    if (rowEl) {
      rowEl.style.transition = dragging ? "none" : "";
      rowEl.style.transform = px > 0 ? `translateX(${px}px)` : "";
    }
    const hintEl = replyHint.current;
    if (hintEl) {
      const ratio = Math.min(1, px / 52);
      hintEl.style.opacity = px > 0 ? String(ratio) : "0";
      hintEl.style.transform = px > 0 ? `scale(${Math.max(0.5, ratio)})` : "scale(0.5)";
    }
  };

  // While the menu is open under a finger that has not let go, or the message is being pulled aside, the thread must
  // not scroll with that finger. The listener is there only while a finger is on this message (from its touch to its
  // lift), not on every message all the time.
  const hold = useRef((event: TouchEvent) => { if (menuOpen.current || touch.current?.swiping) event.preventDefault(); });
  const holding = (on: boolean) => {
    if (on) row.current?.addEventListener("touchmove", hold.current, { passive: false });
    else row.current?.removeEventListener("touchmove", hold.current);
  };
  // The press shows only once the finger has stayed a moment: a finger that starts a scroll no longer makes the message
  // under it shrink and come back on every scroll. Set on the element, so a press draws nothing again.
  const pressTimer = useRef(0);
  const pressed = (on: boolean) => {
    window.clearTimeout(pressTimer.current);
    if (on) pressTimer.current = window.setTimeout(() => bubble.current?.classList.add("bubble-pressed"), 120);
    else bubble.current?.classList.remove("bubble-pressed");
  };
  useEffect(() => () => {
    window.clearTimeout(pressTimer.current);
    if (touch.current?.timer) window.clearTimeout(touch.current.timer);
    if (pullRafRef.current) cancelAnimationFrame(pullRafRef.current);
    if (hitRafRef.current) cancelAnimationFrame(hitRafRef.current);
    row.current?.removeEventListener("touchmove", hold.current);
  }, []);

  const openMenu = () => {
    if (!actions || !bubble.current) return;
    pressed(false);
    // Measured without the press: the bubble is still drawn at 97% at this moment, and a copy that narrow would wrap its words.
    const seen = bubble.current.getBoundingClientRect(), width = bubble.current.offsetWidth, height = bubble.current.offsetHeight;
    setMenu(new DOMRect(seen.left + (seen.width - width) / 2, seen.top + (seen.height - height) / 2, width, height));
    try { navigator.vibrate?.(8); } catch { /* No haptics on this device. */ }
  };
  const closeMenu = useCallback(() => { setMenu(null); setHot(null); }, []);
  const reactionAtXY = (x: number, y: number) => (document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-reaction]")?.dataset.reaction ?? null) as MessageReaction | null;

  const down = (event: PointerEvent) => {
    if (!actions || event.pointerType === "mouse") return;
    // Ignore multi-touch (e.g. pinch-to-zoom) and any interaction inside a portaled dialog/photo viewer.
    if (!event.isPrimary || (event.target as HTMLElement | null)?.closest('[role="dialog"]')) {
      if (touch.current) { window.clearTimeout(touch.current.timer); touch.current = null; }
      pressed(false);
      holding(false);
      return;
    }
    pressed(true);
    holding(true);
    const timer = window.setTimeout(() => { if (touch.current) touch.current.held = true; openMenu(); }, longPressMs);
    touch.current = { x: event.clientX, y: event.clientY, timer, swiping: false, held: false };
  };
  const move = (event: PointerEvent) => {
    const start = touch.current;
    if (!start) return;
    if (start.held) {
      hitPosRef.current = { x: event.clientX, y: event.clientY };
      if (!hitRafRef.current) {
        hitRafRef.current = requestAnimationFrame(() => {
          hitRafRef.current = 0;
          if (!touch.current?.held || !hitPosRef.current) return;
          setHot(reactionAtXY(hitPosRef.current.x, hitPosRef.current.y));
        });
      }
      return;
    }
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) { window.clearTimeout(start.timer); pressed(false); }
    if (!start.swiping && dx > 14 && Math.abs(dx) > Math.abs(dy) * 1.5) start.swiping = true;
    if (start.swiping) {
      pullRef.current = Math.max(0, Math.min(72, dx));
      if (!pullRafRef.current) {
        pullRafRef.current = requestAnimationFrame(() => {
          pullRafRef.current = 0;
          paintPull(pullRef.current, true);
        });
      }
    }
  };
  const up = (event: PointerEvent) => {
    const start = touch.current;
    touch.current = null;
    pressed(false);
    holding(false);
    if (pullRafRef.current) { cancelAnimationFrame(pullRafRef.current); pullRafRef.current = 0; }
    if (hitRafRef.current) { cancelAnimationFrame(hitRafRef.current); hitRafRef.current = 0; }
    if (!start) return;
    window.clearTimeout(start.timer);
    if (start.held) {
      // The click a browser may send for the lifted finger would land on the menu's backdrop, which closes it: the
      // menu opened and was gone as the finger lifted. That one click is swallowed.
      const swallow = (click: MouseEvent) => { click.preventDefault(); click.stopPropagation(); };
      window.addEventListener("click", swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 400);
      // Let go on a reaction: that is the choice. Let go anywhere else: the menu stays for a tap.
      const picked = event.type === "pointerup" ? reactionAtXY(event.clientX, event.clientY) : null;
      setHot(null);
      if (picked) { closeMenu(); actions?.react(message.myReaction === picked ? null : picked); }
      return;
    }
    const finalPull = pullRef.current;
    pullRef.current = 0;
    paintPull(0, false);
    if (start.swiping && finalPull > 52) actions?.reply();
  };
  // One tap shows when it was sent; a second one right after gives a heart.
  const tap = (event: React.MouseEvent) => {
    if ((event.target as HTMLElement).closest("a, button")) return;
    const now = Date.now();
    if (actions && !message.deleted && now - lastTap.current < doubleTapMs) {
      lastTap.current = 0;
      setBurst(now);
      if (message.myReaction !== "heart") actions.react("heart");
      return;
    }
    lastTap.current = now;
    setTimeShown(shown => !shown);
  };

  const counts = messageReactions.filter(([key]) => message.reactions[key]);
  const card = message.card && isPlainPath(message.card.path) ? message.card : null;
  // A newcomer's greeting in the public channel (0120): their words, said in the reader's language.
  const joined = !!card && card.path === `/chat/with/${message.senderId}`;
  const jumbo = !message.deleted && !message.replyTo && !card && message.photos.length === 0 && isJumbo(message.body);
  const onlyPhotos = !message.deleted && message.photos.length > 0 && !message.body && !card && !message.replyTo;
  const time = useMemo(() => dateFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(new Date(message.createdAt)), [message.createdAt]);
  const tone = mine ? "bubble-me" : "bubble-them";
  const shape = `${first ? "" : "bubble-join-top"} ${last ? "" : "bubble-join-bottom"}`;

  // The message's own content, drawn in the thread and again in the menu that lifts it out.
  const content = jumbo
    ? <p className="select-none px-1 text-5xl leading-tight" aria-label={message.body}>{message.body}</p>
    : <div className={`bubble ${tone} ${shape} ${onlyPhotos ? "bubble-media" : ""}`}>
      {showName && first && !mine && <p className="mb-0.5 text-xs font-bold text-[var(--lime-strong)]">{message.senderName}</p>}
      {message.replyTo && <button type="button" onClick={() => onJump(message.replyTo!.id)} className={`mb-1.5 flex min-h-11 w-full flex-col justify-center rounded-xl border-l-[3px] px-2.5 py-1 text-left text-xs leading-5 ${mine ? "border-[color-mix(in_srgb,var(--on-brand)_65%,transparent)] bg-[color-mix(in_srgb,var(--on-brand)_14%,transparent)]" : "border-[var(--accent)] bg-black/5 dark:bg-white/5"}`}>
        <b className="block">{message.replyTo.senderName}</b>
        <span className="line-clamp-2 break-words opacity-85">{message.replyTo.deleted ? t("Tin nhắn đã thu hồi") : message.replyTo.body}</span>
      </button>}
      {message.deleted ? <p className="italic opacity-70">{t("Tin nhắn đã thu hồi")}</p> : <>
        {message.photos.length > 0 && <div className={message.body || card ? "-mx-1.5 -mt-0.5 mb-1.5" : ""}><Photos photos={message.photos} addresses={addresses} /></div>}
        {card && momentOf(card.path) && <MomentCard {...momentOf(card.path)!} title={card.title || t("Đã đăng một tấm ảnh")} ownerName={message.senderName} caption={message.body} mine={mine} />}
        {joined && <p className="mb-1.5 font-semibold">{t("👋 Xin chào mọi người, mình vừa tham gia Gnouht Together!")}</p>}
        {joined && !mine && <Link to={card!.path} className="mb-1 flex min-h-11 items-center gap-2 rounded-xl bg-[var(--surface)] px-3 py-2 font-semibold">
          <span className="min-w-0 flex-1 break-words">{t("Nhắn lời chào {0}", message.senderName)}</span><ArrowUpRight size={16} aria-hidden className="shrink-0" />
        </Link>}
        {card && !joined && !momentOf(card.path) && <Link to={card.path} className={`mb-1 flex min-h-11 items-center gap-2 rounded-xl px-3 py-2 font-semibold ${mine ? "bg-[color-mix(in_srgb,var(--on-brand)_14%,transparent)]" : "bg-[var(--surface)]"}`}>
          <span className="min-w-0 flex-1 break-words">{card.title || t("Mở trong ứng dụng")}</span><ArrowUpRight size={16} aria-hidden className="shrink-0" />
        </Link>}
        {message.body && !joined && <p className="whitespace-pre-wrap break-words">{message.mentions?.length
          // The names it gives with "@" are drawn apart; the reader's own (or everyone) stands out.
          ? mentionParts(message.body, message.mentions).map((part, index) => part.mention
            ? <span key={index} className="mention" data-me={part.mention.id === null || part.mention.id === me || undefined}>{part.text}</span>
            : <Linkified key={index} text={part.text} />)
          : <Linkified text={message.body} />}</p>}
      </>}
    </div>;

  return <div id={`msg-${message.id}`} className={`${first ? "mt-3" : "mt-0.5"} flex flex-col ${mine ? "items-end" : "items-start"} ${fresh ? "bubble-new" : ""}`} style={fresh ? { transformOrigin: mine ? "100% 100%" : "0% 100%" } : undefined}>
    <div ref={row} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onContextMenu={event => { if (actions && touch.current) event.preventDefault(); }}
      className={`group relative flex w-full touch-pan-y items-end gap-1.5 transition-transform duration-300 ease-[var(--spring-snappy)] ${mine ? "flex-row-reverse" : ""}`}>
      {/* The arrow that appears as the message is pulled aside to answer it (updated directly via rAF). */}
      <span ref={replyHint} aria-hidden className="pointer-events-none absolute -left-9 bottom-1 grid size-8 place-items-center rounded-full bg-[var(--soft)] text-[var(--muted)]" style={{ opacity: 0, transform: "scale(0.5)" }}><CornerUpLeft size={16} /></span>
      {showName && !mine && (last ? <Avatar name={message.senderName} src={avatarUrl} className="size-7 shrink-0 bg-[var(--ink)] text-xs font-black text-[var(--paper)]" /> : <span aria-hidden className="w-7 shrink-0" />)}
      <div ref={bubble} onClick={tap} className={`relative min-w-0 max-w-[min(78%,34rem)] [-webkit-touch-callout:none] pointer-coarse:select-none ${lit ? "bubble-lit" : ""} rounded-[20px] transition-[transform,opacity] duration-200`}>
        {content}
        {burst > 0 && <span key={burst} aria-hidden className="heart-burst" onAnimationEnd={() => setBurst(0)}>❤️</span>}
        {/* On its way: a small ring beside the message, as on Messenger. It takes no room, so nothing moves when it goes. */}
        {message.pending && <span className="sending-ring" role="status"><span className="sr-only">{t("Đang gửi…")}</span></span>}
      </div>
      {actions && <button type="button" aria-label={t("Thao tác với tin nhắn")} aria-haspopup="dialog" aria-expanded={!!menu} onClick={openMenu}
        className="message-actions-trigger grid size-11 shrink-0 place-items-center self-center rounded-full text-[var(--muted)] hover:bg-[var(--soft)]"><SmilePlus size={18} /></button>}
    </div>
    {counts.length > 0 && <div className={`relative z-[1] -mb-1 -mt-3 flex flex-wrap gap-0.5 ${mine ? "justify-end pr-2" : showName ? "pl-10" : "pl-2"}`}>
      {counts.map(([key, sign]) => <button key={key} type="button" disabled={!actions} aria-pressed={message.myReaction === key} aria-label={t("{0}: {1}", reactionNames[key], message.reactions[key])}
        onClick={() => actions?.react(message.myReaction === key ? null : key as MessageReaction)}
        className="-mx-0.5 inline-flex min-h-11 items-center px-0.5">
        <span className="reaction-badge" data-mine={message.myReaction === key}><span key={`${key}-${message.myReaction === key}`} aria-hidden className="reaction-land">{sign}</span>{message.reactions[key]}</span>
      </button>)}
    </div>}
    {message.edited && !message.pending && !message.deleted && <p className={`mt-0.5 px-2 text-xs text-[var(--muted)] ${showName && !mine ? "pl-10" : ""}`}>{t("đã sửa")}</p>}
    <div className="bubble-time" data-open={timeShown}><p className={`px-2 text-xs text-[var(--muted)] ${showName && !mine ? "pl-10" : ""}`}><time dateTime={message.createdAt}>{time}</time></p></div>
    {below}
    {menu && actions && <MessageMenu rect={menu} mine={mine} myReaction={message.myReaction} hot={hot} actions={actions} onClose={closeMenu}>{content}</MessageMenu>}
  </div>;
}, (prev: Props, next: Props): boolean => {
  if (prev.message !== next.message) return false;
  if (prev.mine !== next.mine) return false;
  if (prev.me !== next.me) return false;
  if (prev.showName !== next.showName) return false;
  if (prev.first !== next.first) return false;
  if (prev.last !== next.last) return false;
  if (prev.avatarUrl !== next.avatarUrl) return false;
  if (prev.lit !== next.lit) return false;
  if (prev.fresh !== next.fresh) return false;
  if (prev.actions !== next.actions) return false;
  if (prev.onJump !== next.onJump) return false;
  if (prev.below !== next.below) return false;
  if (prev.message.photos.length > 0 && prev.addresses !== next.addresses) {
    for (const p of prev.message.photos) {
      if (prev.addresses.get(p.path) !== next.addresses.get(p.path)) return false;
    }
  }
  return true;
});
