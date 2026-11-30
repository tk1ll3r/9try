import { ChevronRight, Flower2, HeartHandshake, Radio } from "lucide-react";
import { lazy, Suspense, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { t } from "../../../kernel/i18n";
import { warmHandlers } from "../../../kernel/module";
import { useRegistry } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { InviteFriends } from "../../friends";
import { MomentFrame } from "../../moments";
import { FriendModeTile } from "./FriendCard";
import { MyModeHero } from "./MyModeHero";
import { choiceOf } from "./modes";
import { useModeBoard } from "./useModeBoard";

/** Friends without a mode, shown on the opening row only when nobody has one on. */
const idleShown = 8;

// Opened now and then, so the dialog code stays out of the home screen's download.
const ModePicker = lazy(() => import("./ModePicker").then(m => ({ default: m.ModePicker })));

/**
 * The Mode screen. The tin is the stage: a large photo frame with everyone's modes above it (outside the
 * frame) and the person's own mode at its foot. Whatever the screen puts in (the feed) comes under it on a
 * phone and beside it on a wide screen, where the stage stays in place while the feed scrolls.
 * The board of every friend is the Mọi người tab at /mode.
 * `headerActions` are buttons the screen adds beside Quan hệ and Thiền.
 */
export function ModeNow({ headerActions, children }: { headerActions?: ReactNode; children?: ReactNode }) {
  const { routes } = useRegistry();
  const board = useModeBoard();
  const { friends, ranked, active, mine, minutes, waitingInvites, photos, online } = board;
  const choice = choiceOf(mine?.mode, mine);
  // Modes first. People with nothing on appear here only when nobody has a mode, so a quiet list
  // still says "Chưa bật mode" without pushing the photos and the feed off the screen.
  const strip = board.loading ? [] : active.length ? active : ranked.slice(0, idleShown);
  const pill = "mode-pill-pop pressable relative inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-2xl px-3 text-sm font-semibold";

  return <div className="mode-stage-canvas space-y-4">
    <header className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-black tracking-[-.04em] sm:text-3xl"><span className="mode-hero-mark">{t("Mọi người đang làm gì?")}</span></h1>
        <p className="mt-1 flex items-center gap-2 text-sm font-semibold text-[var(--muted)]"><Radio size={16} className="text-[var(--lime-strong)]" /> {friends.length ? t("{0}/{1} bạn đang bật mode", active.length, friends.length) : t("Tự chọn, tự tắt, chỉ bạn bè thấy")}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {headerActions}
        <Link to="/me/relationships" {...warmHandlers(routes, "/me/relationships")} aria-label={waitingInvites ? t("Quan hệ · {0} lời mời", waitingInvites) : t("Quan hệ")} className={pill}>
          <HeartHandshake size={17} aria-hidden="true" /><span className="hidden sm:inline">{t("Quan hệ")}</span>
          {waitingInvites > 0 && <span data-dense className="absolute -right-1 -top-1 grid min-w-5 place-items-center rounded-full bg-[var(--brand)] px-1 text-[11px] font-bold text-[var(--on-brand)]">{waitingInvites}</span>}
        </Link>
        <Link to="/meditate" {...warmHandlers(routes, "/meditate")} aria-label={t("Thiền")} className={pill}>
          <Flower2 size={17} aria-hidden="true" /><span className="hidden sm:inline">{t("Thiền")}</span>
        </Link>
      </div>
    </header>

    <div className="mode-home">
      <div className="mode-home-stage">
        {/* Everyone's modes, on top of the tin but outside its frame. */}
        <section aria-label={t("Mọi người")} className="stage-rail min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-x-3">
            <h2 className="flex min-w-0 items-center gap-2 truncate text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
              {active.length > 0 && <span aria-hidden className="live-dot shrink-0" />}
              {active.length ? t("Đang hoạt động · {0}", active.length) : t("Mọi người")}
            </h2>
            {friends.length > 0 && <Link to="/mode" {...warmHandlers(routes, "/mode")} className="pressable inline-flex min-h-11 shrink-0 items-center gap-0.5 text-sm font-semibold">
              {t("Xem tất cả bạn bè ({0})", friends.length)} <ChevronRight size={16} aria-hidden="true" className="text-[var(--muted)]" />
            </Link>}
          </div>
          {board.problem && <div role="alert" className="rounded-2xl bg-[var(--soft)] p-4 text-sm text-[var(--danger)]">{board.problem} <Button variant="ghost" disabled={board.retrying} onClick={board.retry}>{t("Thử tải lại")}</Button></div>}
          {strip.length > 0 && <ul className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 pt-1 sm:mx-0 sm:px-0">
            {strip.map(item => <FriendModeTile key={item.friend.userId} item={item} online={online.get(item.friend.userId)} photo={photos.get(item.friend.userId)} />)}
          </ul>}
          {board.loading && strip.length === 0 && <div role="status" aria-label={t("Đang tải mode")} className="flex gap-3 pt-1"><div className="skeleton size-14 !rounded-full" /><div className="skeleton size-14 !rounded-full" /><div className="skeleton size-14 !rounded-full" /></div>}
          {friends.length === 0 && !board.loading && <InviteFriends />}
        </section>

        {/* The tin, large, with the person's own mode standing at its foot. */}
        <MomentFrame mode={mine?.mode} modeMinutes={minutes} accent={choice?.color}
          foot={<MyModeHero mine={mine} now={board.now} minutes={minutes} quick={board.quick} pending={board.pending} onSet={board.setMode} onPick={() => board.setPicking(true)} />} />
      </div>
      {children && <div className="mode-home-feed min-w-0">{children}</div>}
    </div>

    {board.picking && <Suspense fallback={null}><ModePicker open onOpenChange={board.setPicking} mine={mine} minutes={minutes} customModes={board.customModes} onMinutes={board.chooseMinutes} pending={board.pending} onSet={board.setMode} onCreate={board.rememberCreated} /></Suspense>}
  </div>;
}
