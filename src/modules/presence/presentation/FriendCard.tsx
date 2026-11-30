import { MessageCircle, Star } from "lucide-react";
import { memo, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { warmHandlers } from "../../../kernel/module";
import { useRegistry } from "../../../kernel/session";
import type { RankedFriend } from "../domain/FriendRanking";
import { onlineLabel, type OnlineFriend } from "../domain/Online";
import { MemberAvatar } from "./MemberAvatar";
import { choiceOf, modeInkColor, reasonIcon, timeLeft } from "./modes";
import { t } from "../../../kernel/i18n";

export interface Pins {
  available: boolean;
  pending: boolean;
  toggle(userId: string): void;
}

/** What the person says they are doing, then whether their app is open, when they share that and it was open lately. */
const modeLine = (item: RankedFriend, now: number, online?: OnlineFriend) => {
  const choice = choiceOf(item.mode?.mode, item.mode);
  const mode = choice && item.mode ? `${choice.label} · ${timeLeft(item.mode.expiresAt, now)}` : t("Chưa bật mode");
  return online && online.state !== "idle" ? `${mode} · ${onlineLabel(online, new Date(now))}` : mode;
};

function PinButton({ item, pins }: { item: RankedFriend; pins: Pins }) {
  if (!pins.available) return null;
  const name = item.friend.displayName;
  return <button type="button" aria-pressed={item.pinned} aria-label={item.pinned ? t("Bỏ ghim {0}", name) : t("Ghim {0}", name)} disabled={pins.pending} onClick={() => pins.toggle(item.friend.userId)}
    className="grid size-11 shrink-0 place-items-center rounded-full text-[var(--muted)] transition-transform duration-300 ease-[var(--ease-spring)] hover:scale-110 active:scale-90 disabled:opacity-50">
    <Star size={19} aria-hidden="true" className={item.pinned ? "fill-[var(--warn)] text-[var(--warn)]" : ""} />
  </button>;
}

/** A friend worth noticing right now: who, what they are doing, and why they are up here. */
/** The relationship two friends share, as a small colored chip. */
export interface RelationshipChip { label: string; emoji: string; color: string }
const Chip = ({ relationship }: { relationship?: RelationshipChip }) => relationship
  ? <span className="ml-1.5 inline-flex max-w-[8rem] items-center gap-1 truncate rounded-full bg-[var(--soft)] px-2 py-0.5 align-middle text-xs font-bold" style={{ color: relationship.color }}><span aria-hidden>{relationship.emoji}</span>{relationship.label}</span>
  : null;

export const FeaturedFriend = memo(function FeaturedFriend({ item, now, pins, online, relationship }: { item: RankedFriend; now: number; pins: Pins; online?: OnlineFriend; relationship?: RelationshipChip }) {
  const { routes } = useRegistry();
  const choice = choiceOf(item.mode?.mode, item.mode);
  const name = item.friend.displayName;
  const chatTo = `/chat/with/${item.friend.userId}`;
  return <li data-flip={item.friend.userId} style={choice ? { "--mode": choice.color } as CSSProperties : undefined}
    className={`rounded-[var(--r-lg)] bg-[var(--surface)] p-3 ${choice ? "border-[1.5px] mode-glow" : "border border-[var(--border)] shadow-[var(--e1)]"}`}>
    <div className="flex items-center gap-1">
      <Link to={chatTo} {...warmHandlers(routes, chatTo)} aria-label={t("Nhắn tin cho {0}", name)} className="pressable flex min-w-0 flex-1 items-center gap-3 rounded-2xl p-1">
        <MemberAvatar name={name} src={item.friend.avatarUrl} choice={choice} online={online?.state} />
        <span className="min-w-0">
          <b className="block truncate text-lg">{name}<Chip relationship={relationship} /></b>
          <span className="block truncate text-sm text-[var(--muted)]">{modeLine(item, now, online)}</span>
        </span>
        <MessageCircle size={18} aria-hidden="true" className="ml-auto shrink-0 text-[var(--muted)]" />
      </Link>
      <PinButton item={item} pins={pins} />
    </div>
    {item.reasons.length > 0 && <ul aria-label={t("Vì sao {0} ở trên", name)} className="mt-2 flex flex-wrap gap-2">
      {item.reasons.slice(0, 2).map(reason => {
        const Icon = reasonIcon(reason.kind);
        const chip = <><Icon size={14} aria-hidden="true" className="shrink-0" /> <span className="truncate">{reason.label}</span></>;
        const look = "inline-flex max-w-full min-h-11 items-center gap-1.5 rounded-full bg-[var(--soft)] px-3 text-xs font-semibold";
        return <li key={reason.kind} className="min-w-0">{reason.to ? <Link to={reason.to} {...warmHandlers(routes, reason.to)} className={`${look} pressable hover:underline`}>{chip}</Link> : <span className={look}>{chip}</span>}</li>;
      })}
    </ul>}
  </li>;
});

/**
 * One friend on the opening Mode row: face, name, and the mode they have on.
 * A photo of the day opens from the face; the name still opens the chat.
 */
export const FriendModeTile = memo(function FriendModeTile({ item, online, photo }: {
  item: RankedFriend; online?: OnlineFriend; photo?: { state: "new" | "seen"; momentId: string };
}) {
  const { routes } = useRegistry();
  const name = item.friend.displayName;
  const choice = choiceOf(item.mode?.mode, item.mode);
  const chatTo = `/chat/with/${item.friend.userId}`;
  const momentTo = photo ? `/moments/${item.friend.userId}/${photo.momentId}` : null;
  const label = choice?.label ?? t("Chưa bật mode");
  const face = <MemberAvatar name={name} src={item.friend.avatarUrl} choice={choice} online={online?.state} photo={photo?.state} />;
  const caption = <span className="block w-full min-w-0 overflow-hidden">
    <b className="block truncate text-xs leading-4">{name}</b>
    <span className="mt-0.5 block truncate text-xs font-semibold leading-4 text-[var(--muted)]" style={choice ? { color: modeInkColor(choice.color) } : undefined}>{label}</span>
  </span>;
  return <li className="flex w-[5.25rem] shrink-0 flex-col items-center gap-1.5 text-center">
    {momentTo
      ? <>
        <Link to={momentTo} {...warmHandlers(routes, momentTo)} aria-label={choice ? t("{0}: {1}", name, choice.label) : t("Mở ảnh của {0}", name)} className="pressable rounded-full">{face}</Link>
        <Link to={chatTo} {...warmHandlers(routes, chatTo)} aria-label={t("Nhắn tin cho {0}", name)} className="pressable flex min-h-11 w-full min-w-0 flex-col justify-center overflow-hidden rounded-xl px-0.5">{caption}</Link>
      </>
      : <Link to={chatTo} {...warmHandlers(routes, chatTo)} aria-label={t("Nhắn tin cho {0}", name)} className="pressable flex w-full min-w-0 flex-col items-center gap-1.5 overflow-hidden rounded-2xl">
        {face}
        <span className="flex min-h-11 w-full min-w-0 flex-col justify-center overflow-hidden px-0.5">{caption}</span>
      </Link>}
  </li>;
});

/** Everyone else, one compact row each. */
export const FriendRow = memo(function FriendRow({ item, now, pins, online, relationship, photo }: { item: RankedFriend; now: number; pins: Pins; online?: OnlineFriend; relationship?: RelationshipChip; photo?: "new" | "seen" }) {
  const { routes } = useRegistry();
  const name = item.friend.displayName;
  const chatTo = `/chat/with/${item.friend.userId}`;
  return <li data-flip={item.friend.userId} style={{ contentVisibility: "auto", containIntrinsicSize: "auto 68px" }} className="flex items-center gap-1 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-1.5">
    <Link to={chatTo} {...warmHandlers(routes, chatTo)} aria-label={t("Nhắn tin cho {0}", name)} className="pressable flex min-w-0 flex-1 items-center gap-3 rounded-xl p-1">
        <MemberAvatar name={name} src={item.friend.avatarUrl} choice={choiceOf(item.mode?.mode, item.mode)} size="sm" online={online?.state} photo={photo} />
      <span className="min-w-0">
        <b className="block truncate">{name}<Chip relationship={relationship} /></b>
        <span className="block truncate text-xs text-[var(--muted)]">{modeLine(item, now, online)}</span>
      </span>
    </Link>
    <PinButton item={item} pins={pins} />
  </li>;
});
