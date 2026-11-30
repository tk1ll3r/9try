import { ArrowLeft, CalendarCheck2, UserPlus } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { t } from "../../../kernel/i18n";
import { useFlip } from "../../../kernel/useFlip";
import { Button } from "../../../kernel/ui/Button";
import { Card } from "../../../kernel/ui/Card";
import { featured, type RankedFriend } from "../domain/FriendRanking";
import { FeaturedFriend, FriendRow } from "./FriendCard";
import { choiceOf, choices } from "./modes";
import { useModeBoard } from "./useModeBoard";

/** Friends without a mode shown before "Xem thêm". */
const idleShown = 8;

const hasMeetup = (item: RankedFriend) => item.reasons.some(reason => reason.kind === "meetup" || reason.kind === "invite");

/**
 * The board of every friend, reached from the home screen's "Xem tất cả bạn bè" and from the alert that a
 * pinned friend turned a mode on. The friends who matter most at this moment (a meetup soon, unread
 * messages, a photo, a pin) come first, each with the reason. The person's own mode and the photo frame
 * are on the home screen.
 */
export function ModePage() {
  const board = useModeBoard();
  const { friends, ranked, active, pins, online, relationshipOf, now } = board;
  const [filter, setFilter] = useState("all");
  const [showIdle, setShowIdle] = useState(false);

  const filters = useMemo(() => {
    const visibleModeChoices = [...new Map([
      ...choices,
      ...board.customModes.map(mode => choiceOf(mode.mode, mode)!),
      ...active.flatMap(item => item.mode && !choices.some(choice => choice.id === item.mode!.mode) ? [choiceOf(item.mode.mode, item.mode)!] : []),
    ].map(choice => [choice.id, choice] as const)).values()];
    return [
      { id: "all", label: t("Tất cả"), count: ranked.length, Icon: undefined, color: undefined },
      { id: "meetup", label: t("Có hẹn"), count: ranked.filter(hasMeetup).length, Icon: CalendarCheck2, color: "var(--ink)" },
      ...visibleModeChoices.map(choice => ({ id: choice.id, label: choice.label, count: active.filter(item => item.mode!.mode === choice.id).length, Icon: choice.Icon, color: choice.color })),
    ].filter(item => item.id === "all" || item.count > 0);
  }, [board.customModes, active, ranked]);
  // A filter whose last person left falls back to everyone.
  const shown = filters.some(item => item.id === filter) ? filter : "all";
  const visible = useMemo(() => ranked.filter(item => shown === "all" || (shown === "meetup" ? hasMeetup(item) : item.mode?.mode === shown)), [ranked, shown]);
  const top = useMemo(() => shown === "all" ? featured(visible) : [], [visible, shown]);
  const { rest, idle, rows } = useMemo(() => {
    const topSet = new Set(top);
    const nextRest = visible.filter(item => !topSet.has(item));
    const nextIdle = nextRest.filter(item => !item.mode);
    const nextRows = showIdle ? nextRest : [...nextRest.filter(item => item.mode), ...nextIdle.slice(0, idleShown)];
    return { rest: nextRest, idle: nextIdle, rows: nextRows };
  }, [visible, top, showIdle]);
  void rest;
  const list = useFlip<HTMLDivElement>(visible.map(item => item.friend.userId).join());

  return <div className="mode-stage-canvas space-y-4">
    <header className="flex items-center gap-2">
      <Link to="/" aria-label={t("Về Mode")} className="mode-pill-pop pressable grid size-11 shrink-0 place-items-center rounded-full"><ArrowLeft size={18} /></Link>
      <div className="min-w-0">
        <h1 className="text-2xl font-black tracking-tight sm:text-3xl"><span className="mode-hero-mark">{t("Tất cả bạn bè")}</span></h1>
        <p className="text-sm font-semibold text-[var(--muted)]">{friends.length ? t("{0}/{1} bạn đang bật mode", active.length, friends.length) : t("Tự chọn, tự tắt, chỉ bạn bè thấy")}</p>
      </div>
    </header>

    {board.problem && <div role="alert" className="rounded-2xl bg-[var(--soft)] p-4 text-sm text-[var(--danger)]">{board.problem} <Button variant="ghost" disabled={board.retrying} onClick={board.retry}>{t("Thử tải lại")}</Button></div>}

    {friends.length > 0 && filters.length > 1 && <div role="group" aria-label={t("Lọc bạn bè")} className="-mx-4 flex min-w-0 gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
      {filters.map(item => <button key={item.id} type="button" aria-pressed={shown === item.id} onClick={() => setFilter(item.id)}
        className={`pressable inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-semibold transition-colors duration-200 ${shown === item.id ? "bg-[var(--ink)] text-[var(--paper)]" : "bg-[var(--soft)] text-[var(--muted)]"}`}>
        {item.Icon && <item.Icon size={15} aria-hidden="true" style={shown === item.id ? undefined : { color: item.color }} />}
        {item.label}{item.id !== "all" && ` · ${item.count}`}
      </button>)}
    </div>}

    <div ref={list} className="space-y-4">
      {top.length > 0 && <section aria-label={t("Nổi bật")}>
        <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Nổi bật")}</h2>
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-2 xl:grid-cols-3">{top.map(item => <FeaturedFriend key={item.friend.userId} item={item} now={now} pins={pins} online={online.get(item.friend.userId)} relationship={relationshipOf.get(item.friend.userId)} />)}</ul>
      </section>}

      {rows.length > 0 && <section aria-label={t("Mọi người")}>
        {top.length > 0 && <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Mọi người")}</h2>}
        <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">{rows.map(item => <FriendRow key={item.friend.userId} item={item} now={now} pins={pins} online={online.get(item.friend.userId)} relationship={relationshipOf.get(item.friend.userId)} />)}</ul>
        {!showIdle && idle.length > idleShown && <Button variant="ghost" className="mt-2 w-full" onClick={() => setShowIdle(true)}>{t("Xem thêm {0} người", idle.length - idleShown)}</Button>}
      </section>}
    </div>

    {board.loading && <div role="status" aria-label={t("Đang tải mode")} className="space-y-2"><div className="skeleton h-16" /><div className="skeleton h-16" /></div>}
    {friends.length > 0 && visible.length === 0 && !board.loading && <p className="py-6 text-center text-sm text-[var(--muted)]">{t("Không có ai trong mục này.")}</p>}

    {friends.length === 0 && !board.loading && <Card>
      <div className="py-6 text-center">
        <p className="text-[var(--muted)]">{t("Kết bạn để thấy mode của nhau. Chỉ bạn bè đã kết nối mới thấy mode của bạn.")}</p>
        <Link to="/me/friends" className="pressable mt-4 inline-flex min-h-11 items-center gap-2 rounded-2xl bg-[var(--lime)] px-4 font-semibold text-[#2b1422] shadow-[var(--e1)]"><UserPlus size={17} aria-hidden="true" /> {t("Thêm bạn bè")}</Link>
      </div>
    </Card>}

    {friends.length > 0 && <p className="text-xs leading-5 text-[var(--muted)]">{t("Xếp theo: người bạn ghim, cuộc hẹn sắp tới, tin chưa đọc, người đang thiền, mức trò chuyện, rồi mode. Mode do mỗi người tự chọn.")}</p>}
  </div>;
}
