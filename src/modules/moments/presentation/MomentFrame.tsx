import { Camera, ChevronLeft, ChevronRight, Flame, HeartHandshake, Images, Plus, Repeat2, UsersRound } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Avatar } from "../../../kernel/ui/Avatar";
import { Button } from "../../../kernel/ui/Button";
import { SmoothImage } from "../../../kernel/ui/SmoothImage";
import { useUserId } from "../../../kernel/session";
import { ago, byPerson, frameOrder, homeWarmPaths, live, openingMoment, repostLine, slideKey } from "../domain/Moment";
import { ModeChip } from "./ModeChip";
import { useMomentStreaks, useMoments, useNow, useSeen, useWarmedAddresses } from "./useMoments";
import { t } from "../../../kernel/i18n";

// Opened now and then, so the form and group badges stay out of the home screen's initial download.
const MomentComposer = lazy(() => import("./MomentComposer").then(m => ({ default: m.MomentComposer })));
const GroupBadgeStrip = lazy(() => import("../../groups").then(m => ({ default: m.GroupBadgeStrip })));
const GroupMomentBadge = lazy(() => import("../../groups").then(m => ({ default: m.GroupMomentBadge })));

/**
 * The tin on the Mode screen, as a large stage: the photo itself, newest first, with the faces of who
 * posted in the last 24 hours across its top. A face jumps to that person's photo. The edges turn to the
 * next and the previous photo, the middle opens that friend's photos, and the plus posts one.
 * `mode` is the activity the person has on; `foot` stands under the photo as part of the stage (the
 * person's own mode), in `accent`, the colour of that mode.
 */
export function MomentFrame({ mode, modeMinutes = 120, className = "", foot, accent }: {
  mode?: string; modeMinutes?: number; className?: string; foot?: ReactNode; accent?: string;
}) {
  const moments = useMoments();
  const streaks = useMomentStreaks();
  const userId = useUserId();
  const now = useNow();
  const [at, setAt] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const swipe = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  const alive = useMemo(() => live(moments.data ?? [], now), [moments.data, now]);
  // Keep slide & person order stable as seen flags flip, while reading fresh unseen counts from `alive`.
  const set = alive.map(slideKey).sort().join();
  const personOrder = useMemo(() => byPerson(alive, now).map(person => person.ownerId), [set]);
  const people = useMemo(() => {
    const fresh = new Map(byPerson(alive, now).map(person => [person.ownerId, person]));
    return personOrder.flatMap(id => { const item = fresh.get(id); return item ? [item] : []; });
  }, [alive, now, personOrder]);
  const order = useMemo(() => frameOrder(alive, now).map(slideKey), [set]);
  const byId = useMemo(() => new Map(alive.map(moment => [slideKey(moment), moment])), [alive]);
  const shown = useMemo(() => order.flatMap(id => { const moment = byId.get(id); return moment ? [moment] : []; }), [order, byId]);
  const selectedIndex = selectedId ? shown.findIndex(moment => slideKey(moment) === selectedId) : -1;
  const index = selectedIndex >= 0 ? selectedIndex : Math.min(at, Math.max(0, shown.length - 1));
  const current = shown[index];
  const currentKey = current ? slideKey(current) : null;
  useEffect(() => { if (currentKey && currentKey !== selectedId) setSelectedId(currentKey); }, [currentKey, selectedId]);
  // The photo on screen, two ahead, and the photo each next person opens on. One sign request,
  // then the files start. The rest of a long day waits until the run reaches it.
  const openings = useMemo(() => people.map(person => openingMoment(person).path), [people]);
  const addresses = useWarmedAddresses(homeWarmPaths(shown.map(moment => moment.path), index, openings));
  useSeen(current);
  const composer = posting && <Suspense fallback={null}><MomentComposer open onOpenChange={setPosting} onPosted={() => { setAt(0); setSelectedId(null); }} mode={mode} modeMinutes={modeMinutes} /></Suspense>;

  const stageStyle = { "--story": accent ?? "var(--edge)" } as CSSProperties;

  if (moments.isError) return <section aria-label={t("Khoảnh khắc")} className={className}>
    <div className="story-stage" style={stageStyle}>
      <div className="story-empty">
        <p role="alert" className="text-sm font-semibold text-[var(--danger)]">{t("Chưa tải được ảnh.")}</p>
        <Button variant="secondary" disabled={moments.isFetching} onClick={() => void moments.refetch()}>{t("Thử tải lại")}</Button>
      </div>
      {foot}
    </div>
    {composer}
  </section>;

  if (!current) return <section aria-label={t("Khoảnh khắc")} className={className}>
    <Suspense fallback={null}><GroupBadgeStrip className="mb-2" /></Suspense>
    <div className="story-stage" style={stageStyle}>
      {moments.isPending ? <div role="status" aria-label={t("Đang tải ảnh")} className="skeleton aspect-[4/5] max-h-[72svh] w-full !rounded-none" /> : <div className="story-empty">
        <button id="post-moment" type="button" aria-label={t("Đăng ảnh")} onClick={() => setPosting(true)} className="story-empty-camera pressable"><Camera size={30} aria-hidden /></button>
        <p className="max-w-[17rem] text-sm leading-6 text-[var(--muted)]"><b className="font-display block text-lg text-[var(--ink)]">{t("Khoảnh khắc")}</b>{t("Chưa có ảnh nào trong 24 giờ qua. Đăng một tấm để bạn bè thấy bạn đang làm gì.")}{(streaks.get(userId) ?? 0) >= 3 && <span className="mt-1 inline-flex items-center gap-1 font-bold text-[var(--ink)]"><Flame size={14} aria-hidden className="shrink-0 text-amber-600 dark:text-amber-400" /> {t("Chuỗi đăng tin {0} ngày", streaks.get(userId)!)}</span>}</p>
      </div>}
      {foot}
    </div>
    {!moments.isPending && <Link to="/moments/archive" className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-semibold text-[var(--muted)] hover:bg-[var(--soft)]"><Images size={17} aria-hidden /> {t("Mở kho ảnh đã lưu")}</Link>}
    {composer}
  </section>;

  const turn = (step: number) => {
    const next = Math.min(shown.length - 1, Math.max(0, index + step));
    setAt(next);
    setSelectedId(shown[next] ? slideKey(shown[next]) : null);
  };
  // A horizontal drag across the frame turns the page; vertical scrolls and taps pass through.
  const down = (event: PointerEvent) => {
    if ((event.target as Element).closest("nav, button")) return;
    swipe.current = { x: event.clientX, y: event.clientY, moved: false };
  };
  const up = (event: PointerEvent) => {
    const drag = swipe.current;
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) { drag.moved = true; turn(dx < 0 ? 1 : -1); }
    // The browser dispatches the corresponding click immediately after pointerup. Clear the guard
    // on the next task too, in case a drag does not produce that click (or the user activates by keyboard).
    window.setTimeout(() => { swipe.current = null; }, 0);
  };
  const address = addresses.get(current.path);
  const who = current.mine ? t("Bạn") : current.ownerName;
  const shared = repostLine(current, userId);
  const edge = "absolute inset-y-0 z-10 flex w-1/4 items-center text-white/0 transition-colors hover:text-white focus-visible:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus)] disabled:hidden";
  const showPerson = (ownerId: string) => {
    const person = people.find(item => item.ownerId === ownerId);
    if (!person) return;
    const target = openingMoment(person);
    const next = shown.findIndex(moment => moment.id === target.id && !moment.repostId);
    if (next < 0) return;
    setAt(next);
    setSelectedId(slideKey(shown[next]));
  };

  return <section aria-label={t("Khoảnh khắc")} className={className}>
    <Suspense fallback={null}><GroupBadgeStrip className="mb-2" /></Suspense>
    <div className="story-stage" style={stageStyle}>
    <div onPointerDown={down} onPointerUp={up} onPointerCancel={() => { swipe.current = null; }} onClickCapture={event => { if (swipe.current?.moved) { event.preventDefault(); event.stopPropagation(); swipe.current = null; } }}
      className="story-screen touch-pan-y select-none">
      {address
        ? <SmoothImage key={currentKey} src={address} draggable={false} loading="eager" alt={current.caption ? t("Ảnh của {0}: {1}", who, current.caption) : t("Ảnh của {0}", who)} fetchPriority="high" className="story-photo absolute inset-0 size-full object-cover" />
        : <div role="status" aria-label={t("Đang tải ảnh")} className="skeleton absolute inset-0 !rounded-none" />}
      <div aria-hidden className="absolute inset-x-3 top-3 z-10 flex gap-1">{shown.slice(0, 16).map((moment, tick) => <span key={slideKey(moment)} className={`h-1 flex-1 rounded-full ${tick === index ? "bg-white" : "bg-white/40"}`} />)}</div>
      <Link to={`/moments/${current.ownerId}/${current.id}`} aria-label={t("Mở ảnh của {0}", who)} className="absolute inset-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus)]" />
      <button type="button" aria-label={t("Ảnh trước")} disabled={index === 0} onClick={() => turn(-1)} className={`${edge} left-0 justify-start pl-1`}><ChevronLeft size={26} aria-hidden /></button>
      <button type="button" aria-label={t("Ảnh sau")} disabled={index === shown.length - 1} onClick={() => turn(1)} className={`${edge} right-0 justify-end pr-1`}><ChevronRight size={26} aria-hidden /></button>
      {/* Who posted, across the top of the photo; the plus at the end posts one. */}
      <div className="absolute inset-x-0 top-6 z-20 flex items-center gap-2 pl-2 pr-3">
        {people.length > 0 && <nav aria-label={t("Người có ảnh")} className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
          {people.map(person => {
            const on = current.ownerId === person.ownerId && !current.repostId;
            const personName = person.mine ? t("Bạn") : person.ownerName;
            return <button key={person.ownerId} type="button" aria-pressed={on} onClick={() => showPerson(person.ownerId)}
              aria-label={person.unseen ? t("{0}: {1} ảnh mới", personName, person.unseen) : t("{0}: {1} ảnh", personName, person.moments.length)}
              className="story-face pressable" data-unseen={person.unseen > 0}>
              <Avatar name={person.ownerName} src={person.ownerAvatarUrl} className="size-9 bg-[var(--soft)] text-sm font-black text-[var(--ink)]" />
            </button>;
          })}
        </nav>}
        <button id="post-moment" type="button" aria-label={t("Đăng ảnh")} onClick={() => setPosting(true)} className="pressable ml-auto grid size-11 shrink-0 place-items-center rounded-full border-2 border-[#2b1422] bg-[var(--lime)] text-[#2b1422] shadow-[2.5px_2.5px_0_#2b1422]"><Plus size={22} aria-hidden /></button>
      </div>
      <div className="pointer-events-none absolute inset-x-3 bottom-3 z-10 rounded-2xl bg-black/60 p-2.5 text-white backdrop-blur-sm">
        {shared && <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-white/90"><Repeat2 size={14} aria-hidden /> {shared}</p>}
        <div className="flex items-center gap-2">
          <Avatar name={current.ownerName} src={current.ownerAvatarUrl} className="size-8 shrink-0 bg-white text-sm font-black text-[#24151f]" />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5"><b className="block truncate text-sm">{who}</b>{(streaks.get(current.ownerId) ?? 0) >= 3 && <span aria-label={t("Chuỗi đăng tin {0} ngày", streaks.get(current.ownerId)!)} className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[var(--lime)] px-1.5 py-0.5 text-xs font-bold text-[#2b1422]"><Flame size={12} aria-hidden /> {streaks.get(current.ownerId)}</span>}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-white/85">
              <span className="shrink-0">{ago(current.createdAt, now)}</span>
              {current.groupName && <span className="inline-flex min-w-0 flex-1 items-center gap-1 overflow-hidden"><span className="shrink-0">·</span><UsersRound size={12} aria-hidden className="shrink-0" /><span className="min-w-0 truncate">{current.groupName}</span>{current.groupId && <Suspense fallback={null}><GroupMomentBadge groupId={current.groupId} /></Suspense>}</span>}
              {!current.seen && <span className="shrink-0">· <b className="text-[#fecdd3]">{t("mới")}</b></span>}
            </span>
          </span>
          <ModeChip mode={current.mode} label={current.modeLabel} icon={current.modeIcon} color={current.modeColor} />
        </div>
        {current.relationshipTag && <p className="mt-1 flex items-center gap-1 truncate text-xs font-semibold text-pink-100"><HeartHandshake size={13} aria-hidden className="shrink-0" /> <span className="truncate">{t("{0} · {1}", current.relationshipTag.relationship, current.relationshipTag.name)}</span></p>}
        {current.caption && <p className="mt-1.5 line-clamp-3 break-words text-[15px] leading-5">{current.caption}</p>}
      </div>
    </div>
    {foot}
    </div>
    <div className="mt-2 flex items-center justify-between gap-2 text-xs text-[var(--muted)]">
      <p>{t("Ảnh {0}/{1} trong story 24 giờ.", index + 1, shown.length)}</p>
      <Link to="/moments/archive" className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl px-2 font-semibold hover:bg-[var(--soft)]"><Images size={15} aria-hidden /> {t("Kho ảnh")}</Link>
    </div>
    {!current.mine && (streaks.get(userId) ?? 0) >= 3 && <p role="status" className="mt-1 inline-flex items-center gap-1 rounded-full bg-[var(--lime)] px-3 py-1 text-xs font-bold text-[#1f1524]"><Flame size={13} aria-hidden /> {t("Chuỗi đăng tin {0} ngày", streaks.get(userId)!)}</p>}
    {composer}
  </section>;
}
