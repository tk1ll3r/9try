import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck2, Camera, HeartHandshake, Radio, UserPlus } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { warmHandlers } from "../../../kernel/module";
import { missedEventMs } from "../../../kernel/realtime";
import { useFriendSignals, useModule, useRegistry, useUserId } from "../../../kernel/session";
import { useAction } from "../../../kernel/useAction";
import { useFlip } from "../../../kernel/useFlip";
import { Button } from "../../../kernel/ui/Button";
import { Card } from "../../../kernel/ui/Card";
import { chatSignals, useConversations, useRooms } from "../../chat";
import { relationshipEmoji, relationshipKindColor, useAcceptedFriends, useFriendPins, useRelationshipInvites, useSharedRelationships } from "../../friends";
import { MomentFrame, momentSignals, useMomentPeople, useMoments } from "../../moments";
import type { ActiveMode, ActivityMode, CustomActivityMode } from "../domain/ActivityMode";
import { featured, FriendRanking, type RankedFriend } from "../domain/FriendRanking";
import { presenceModule } from "../presence.module";
import { FeaturedFriend, FriendRow } from "./FriendCard";
import { MemberAvatar } from "./MemberAvatar";
import { choiceOf, choices, presenceKey, quickDefaults } from "./modes";
import { setAuroraTint } from "../../../kernel/theme";
import { MyModeHero } from "./MyModeHero";
import { useFriendPresence } from "./useOnline";
import { t } from "../../../kernel/i18n";
import { useCustomModes } from "./useCustomModes";

// Opened now and then, so the dialog code stays out of the home screen's download.
const ModePicker = lazy(() => import("./ModePicker").then(m => ({ default: m.ModePicker })));

const ranking = new FriendRanking();
const minutesKey = "gnouht-mode-minutes";
const recentKey = "gnouht-mode-recent";
/** How many activities the one-tap row offers. */
const quickCount = 5;
/** Friends without a mode shown before "Xem thêm". */
const idleShown = 8;

function rememberedMinutes(): number {
  try { return Number(localStorage.getItem(minutesKey)) || 120; } catch { return 120; }
}
/** The activities this person turned on last, on this device. */
function rememberedRecent(): string[] {
  try { return JSON.parse(localStorage.getItem(recentKey) ?? "[]") as string[]; } catch { return []; }
}

/**
 * The app's home screen: what each friend is doing right now. The friends who matter most at this
 * moment (a meetup soon, unread messages, a live location, a pin) come first, each with the reason.
 */
export function ModePage() {
  const presence = useModule(presenceModule).modes;
  const online = useFriendPresence();
  const userId = useUserId();
  const { routes } = useRegistry();
  const friends = useAcceptedFriends();
  const pins = useFriendPins();
  const shared = useSharedRelationships();
  const relationshipInvites = useRelationshipInvites();
  const waitingInvites = (relationshipInvites.data ?? []).filter(invite => invite.direction === "incoming").length;
  const relationshipOf = useMemo(() => new Map((shared.data ?? []).map(item => [item.friendId, { label: item.relationship, emoji: relationshipEmoji(item.kind), color: relationshipKindColor(item.kind) }])), [shared.data]);
  // Who has a photo of the day: their face gets a camera, and a tap on it opens the photos.
  const photos = useMomentPeople();
  const momentList = useMoments();
  const conversations = useConversations();
  const rooms = useRooms();
  const customModes = useCustomModes();
  const loadSignals = useFriendSignals();
  // Realtime reloads these when they change. The timers only cover an event that was missed.
  const list = useQuery({ queryKey: presenceKey, queryFn: () => presence.list(), refetchInterval: missedEventMs, staleTime: missedEventMs });
  const signals = useQuery({ queryKey: [...presenceKey, "signals"], queryFn: loadSignals, refetchInterval: missedEventMs, staleTime: missedEventMs });
  // The mode changes on screen at once; the server's answer and the reload follow.
  const { run, pending, error } = useAction(presenceKey, { settle: "mutation" });
  const queryClient = useQueryClient();
  const [minutes, setMinutes] = useState(rememberedMinutes);
  const [recent, setRecent] = useState(rememberedRecent);
  const [picking, setPicking] = useState(false);
  const [captureRequest, setCaptureRequest] = useState(0);
  const [filter, setFilter] = useState("all");
  const [showIdle, setShowIdle] = useState(false);
  const [now, setNow] = useState(Date.now());

  // Modes end by the clock, so the screen looks at the clock twice a minute.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const mine = (list.data ?? []).find(item => item.userId === userId && Date.parse(item.expiresAt) > now);
  // The lights behind every screen take the color of what the person is doing.
  const mineColor = mine ? choiceOf(mine.mode, mine)?.color ?? null : null;
  useEffect(() => { if (list.isSuccess) setAuroraTint(mineColor); }, [mineColor, list.isSuccess]);
  const reasons = useMemo(() => [
    ...chatSignals(conversations.data ?? [], new Date(now), rooms.data ?? []),
    ...momentSignals(momentList.data ?? [], new Date(now)),
    ...(signals.data ?? []),
  ], [conversations.data, rooms.data, momentList.data, signals.data, now]);
  const ranked = useMemo(() => ranking.rank(friends, list.data ?? [], reasons, pins.pinned, new Date(now)),
    [friends, list.data, reasons, pins.pinned, now]);

  const hasMeetup = (item: RankedFriend) => item.reasons.some(reason => reason.kind === "meetup" || reason.kind === "invite");
  const active = ranked.filter(item => item.mode);
  const visibleModeChoices = [...new Map([
    ...choices,
    ...(customModes.data ?? []).map(mode => choiceOf(mode.mode, mode)!),
    ...active.flatMap(item => item.mode && !choices.some(choice => choice.id === item.mode!.mode) ? [choiceOf(item.mode.mode, item.mode)!] : []),
  ].map(choice => [choice.id, choice] as const)).values()];
  const filters = [
    { id: "all", label: t("Tất cả"), count: ranked.length, Icon: undefined, color: undefined },
    { id: "meetup", label: t("Có hẹn"), count: ranked.filter(hasMeetup).length, Icon: CalendarCheck2, color: "var(--ink)" },
    ...visibleModeChoices.map(choice => ({ id: choice.id, label: choice.label, count: active.filter(item => item.mode!.mode === choice.id).length, Icon: choice.Icon, color: choice.color })),
  ].filter(item => item.id === "all" || item.count > 0);
  // The activities offered for one tap: the ones used last on this device, then the usual ones.
  const quick = [...new Set([...recent, ...quickDefaults])].flatMap(id => {
    const builtin = choices.find(choice => choice.id === id);
    if (builtin) return [builtin];
    const custom = customModes.data?.find(mode => mode.mode === id);
    return custom ? [choiceOf(custom.mode, custom)!] : [];
  }).slice(0, quickCount);
  // A filter whose last person left falls back to everyone.
  const shown = filters.some(item => item.id === filter) ? filter : "all";
  const visible = ranked.filter(item => shown === "all" || (shown === "meetup" ? hasMeetup(item) : item.mode?.mode === shown));
  const top = shown === "all" ? featured(visible) : [];
  const rest = visible.filter(item => !top.includes(item));
  const idle = rest.filter(item => !item.mode);
  const rows = showIdle ? rest : [...rest.filter(item => item.mode), ...idle.slice(0, idleShown)];
  const board = useFlip<HTMLDivElement>(visible.map(item => item.friend.userId).join());
  const problem = error || pins.error || (list.isError ? errorMessage(list.error, t("Không tải được mode.")) : customModes.isError ? errorMessage(customModes.error, t("Không tải được mode.")) : "");

  function setMode(mode: ActivityMode | null) {
    const custom = mode ? customModes.data?.find(item => item.mode === mode) : undefined;
    queryClient.setQueryData<ActiveMode[]>(presenceKey, list => {
      const others = (list ?? []).filter(item => item.userId !== userId);
      if (!mode) return others;
      const at = Date.now();
      return [...others, { userId, mode, startedAt: new Date(at).toISOString(), expiresAt: new Date(at + minutes * 60_000).toISOString(),
        ...(custom ? { modeLabel: custom.label, modeIcon: custom.icon, modeColor: custom.color } : {}) }];
    });
    run(() => presence.set(mode, minutes), () => {
      setPicking(false);
      if (!mode) return;
      const next = [mode, ...recent.filter(id => id !== mode)].slice(0, quickCount);
      setRecent(next);
      try { localStorage.setItem(recentKey, JSON.stringify(next)); } catch { /* The row then keeps the usual activities. */ }
    });
  }
  function chooseMinutes(value: number) {
    setMinutes(value);
    try { localStorage.setItem(minutesKey, String(value)); } catch { /* The choice then lasts for this visit only. */ }
  }

  return <div className="space-y-4">
    <header className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-sm font-semibold text-[var(--muted)]"><Radio size={16} className="text-[var(--lime-strong)]" /> {friends.length ? t("{0}/{1} bạn đang bật mode", active.length, friends.length) : t("Tự chọn, tự tắt, chỉ bạn bè thấy")}</p>
        <h1 className="mt-1 text-3xl font-black tracking-[-.04em] sm:text-4xl">{t("Mọi người đang làm gì?")}</h1>
      </div>
      <div className="flex shrink-0 items-center gap-2">
      <Link to="/me/relationships" {...warmHandlers(routes, "/me/relationships")} aria-label={waitingInvites ? t("Quan hệ · {0} lời mời", waitingInvites) : t("Quan hệ")}
        className="pressable relative inline-flex min-h-11 items-center gap-1.5 rounded-2xl bg-[var(--soft)] px-3 text-sm font-semibold">
        <HeartHandshake size={17} /><span className="hidden sm:inline">{t("Quan hệ")}</span>
        {waitingInvites > 0 && <span className="absolute -right-1 -top-1 grid min-w-5 place-items-center rounded-full bg-[var(--lime-strong)] px-1 text-[11px] font-bold text-white">{waitingInvites}</span>}
      </Link>
      <Button variant="secondary" className="shrink-0" onClick={() => setCaptureRequest(value => value + 1)}><Camera size={17}/><span className="hidden sm:inline">{t("Chụp khoảnh khắc")}</span><span className="sm:hidden">{t("Chụp")}</span></Button>
      </div>
    </header>

    {/* On a wide screen the photo frame stands beside the person's own mode and the people who are active; on a phone it comes right under the mode. */}
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,0.9fr)] lg:grid-rows-[auto_auto_auto_1fr] lg:items-start">
    <div className="min-w-0 lg:col-start-1"><MyModeHero mine={mine} now={now} minutes={minutes} quick={quick} pending={pending} onSet={setMode} onPick={() => setPicking(true)} /></div>
    <MomentFrame mode={mine?.mode} modeMinutes={minutes} captureRequest={captureRequest} className="lg:col-start-2 lg:row-span-4 lg:row-start-1" />
    {picking && <Suspense fallback={null}><ModePicker open onOpenChange={setPicking} mine={mine} minutes={minutes} customModes={customModes.data ?? []} onMinutes={chooseMinutes} pending={pending} onSet={setMode} onCreate={(mode: CustomActivityMode) => {
      const next = [mode.mode, ...recent.filter(id => id !== mode.mode)].slice(0, quickCount);
      setRecent(next); try { localStorage.setItem(recentKey, JSON.stringify(next)); } catch { /* It remains available in the full picker. */ }
    }} /></Suspense>}

    {problem && <div role="alert" className="rounded-2xl bg-[var(--soft)] p-4 text-sm text-[var(--danger)] lg:col-start-1">{problem} <Button variant="ghost" disabled={list.isFetching || customModes.isFetching} onClick={() => { void list.refetch(); void customModes.refetch(); }}>{t("Thử tải lại")}</Button></div>}

    {/* Everyone who has a mode on, at a glance: a face, a ring in the activity's color and its icon. */}
    {active.length > 0 && <section aria-label={t("Đang hoạt động")} className="min-w-0 lg:col-start-1">
      <h2 className="mb-1 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Đang hoạt động · {0}", active.length)}</h2>
      <ul className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-2 pt-2 sm:mx-0 sm:px-1">
        {active.map(item => {
          const choice = choiceOf(item.mode!.mode, item.mode)!;
          const to = photos.get(item.friend.userId) ? `/moments/${item.friend.userId}/${photos.get(item.friend.userId)!.momentId}` : `/chat/with/${item.friend.userId}`;
          return <li key={item.friend.userId} className="w-[4.75rem] shrink-0">
            <Link to={to} {...warmHandlers(routes, to)} aria-label={`${item.friend.displayName}: ${choice.label}`} className="pressable flex flex-col items-center gap-1.5 text-center">
              <MemberAvatar name={item.friend.displayName} src={item.friend.avatarUrl} choice={choice} online={online.get(item.friend.userId)?.state} photo={photos.get(item.friend.userId)?.state} />
              <b className="max-w-full truncate text-sm">{item.friend.displayName}</b>
              <span className="-mt-1.5 max-w-full truncate text-[11px] text-[var(--muted)]">{choice.label}</span>
            </Link>
          </li>;
        })}
      </ul>
    </section>}

    {friends.length > 0 && filters.length > 1 && <div role="group" aria-label={t("Lọc bạn bè")} className="-mx-4 flex min-w-0 gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0 lg:col-start-1">
      {filters.map(item => <button key={item.id} type="button" aria-pressed={shown === item.id} onClick={() => setFilter(item.id)}
        className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-semibold transition-colors duration-200 ${shown === item.id ? "bg-[var(--ink)] text-[var(--paper)]" : "bg-[var(--soft)] text-[var(--muted)]"}`}>
        {item.Icon && <item.Icon size={15} style={shown === item.id ? undefined : { color: item.color }} />}
        {item.label}{item.id !== "all" && ` · ${item.count}`}
      </button>)}
    </div>}
    </div>

    <div ref={board} className="space-y-4">
      {top.length > 0 && <section aria-label={t("Nổi bật")}>
        <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Nổi bật")}</h2>
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{top.map(item => <FeaturedFriend key={item.friend.userId} item={item} now={now} pins={pins} online={online.get(item.friend.userId)} relationship={relationshipOf.get(item.friend.userId)} />)}</ul>
      </section>}

      {rows.length > 0 && <section aria-label={t("Mọi người")}>
        {top.length > 0 && <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Mọi người")}</h2>}
        <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">{rows.map(item => <FriendRow key={item.friend.userId} item={item} now={now} pins={pins} online={online.get(item.friend.userId)} relationship={relationshipOf.get(item.friend.userId)} />)}</ul>
        {!showIdle && idle.length > idleShown && <Button variant="ghost" className="mt-2 w-full" onClick={() => setShowIdle(true)}>{t("Xem thêm {0} người", idle.length - idleShown)}</Button>}
      </section>}
    </div>

    {list.isPending && friends.length > 0 && <div role="status" aria-label={t("Đang tải mode")} className="space-y-2"><div className="skeleton h-16" /><div className="skeleton h-16" /></div>}
    {friends.length > 0 && visible.length === 0 && !list.isPending && <p className="py-6 text-center text-sm text-[var(--muted)]">{t("Không có ai trong mục này.")}</p>}

    {friends.length === 0 && <Card>
      <div className="py-6 text-center">
        <p className="text-[var(--muted)]">{t("Kết bạn để thấy mode của nhau. Chỉ bạn bè đã kết nối mới thấy mode của bạn.")}</p>
        <Link to="/me/friends" className="pressable mt-4 inline-flex min-h-11 items-center gap-2 rounded-2xl bg-[var(--lime)] px-4 font-semibold text-[var(--ink)]"><UserPlus size={17} /> {t("Thêm bạn bè")}</Link>
      </div>
    </Card>}

    {friends.length > 0 && <p className="text-xs leading-5 text-[var(--muted)]">{t("Xếp theo: người bạn ghim, cuộc hẹn sắp tới, tin chưa đọc, người đang thiền, mức trò chuyện, rồi mode. Mode do mỗi người tự chọn.")}</p>}
  </div>;
}
