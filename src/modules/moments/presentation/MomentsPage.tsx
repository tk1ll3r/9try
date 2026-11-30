import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Camera, ChevronLeft, ChevronRight, Eye, Flame, HeartHandshake, Images, MessageCircle, Repeat2, Trash2, UsersRound } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState, type PointerEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { useModule, useUserId } from "../../../kernel/session";
import { Avatar } from "../../../kernel/ui/Avatar";
import { Button } from "../../../kernel/ui/Button";
import { useConfirm } from "../../../kernel/ui/Confirm";
import { SmoothImage } from "../../../kernel/ui/SmoothImage";
import { ShareToChatButton } from "../../chat";
import { useFriendModes } from "../../presence";
import { ago, byPerson, openingMoment, reactionSigns, repostLine, signOf, viewerWarmPaths, type Moment, type Reaction } from "../domain/Moment";
import { momentsModule } from "../moments.module";
import { ModeChip } from "./ModeChip";
import { momentsKey, useMomentStreaks, useMoments, useNow, useSeen, useWarmedAddresses } from "./useMoments";
import { locale, t } from "../../../kernel/i18n";

const reactionNames: Record<Reaction, string> = { heart: t("Tim"), laugh: t("Cười"), wow: t("Ngạc nhiên"), sad: t("Buồn"), fire: t("Lửa"), like: t("Thích") };
const MomentComposer = lazy(() => import("./MomentComposer").then(m => ({ default: m.MomentComposer })));

/**
 * One person's photos of the last 24 hours, one at a time in the order they were taken, with the
 * other people who have photos along the top. Under a friend's photo: a reaction and a reply. Under
 * one's own: who looked, and a way to remove it.
 */
export function MomentsPage() {
  const { userId: wanted, momentId: wantedMoment } = useParams();
  const repository = useModule(momentsModule);
  const queries = useQueryClient();
  const userId = useUserId();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const moments = useMoments();
  const streaks = useMomentStreaks();
  const now = useNow();
  const [asked, setAsked] = useState("");
  const [posting, setPosting] = useState(false);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const mineMode = useFriendModes().get(userId)?.id;

  const reactMutation = useMutation({
    mutationFn: ({ id, reaction }: { id: string; reaction: Reaction | null }) => repository.react(id, reaction),
    onSuccess: (_data, { id, reaction }) => {
      queries.setQueryData<Moment[]>(momentsKey, items =>
        items?.map(item => item.id === id ? { ...item, myReaction: reaction, seen: true } : item)
      );
      void queries.invalidateQueries({ queryKey: momentsKey, exact: true });
    },
  });
  const removeMutation = useMutation({
    mutationFn: (id: string) => repository.remove(id),
    onSuccess: () => {
      void queries.invalidateQueries({ queryKey: momentsKey, exact: true });
      void queries.invalidateQueries({ queryKey: [...momentsKey, "archive"] });
    },
  });
  const actionError = reactMutation.isError
    ? errorMessage(reactMutation.error, t("Thao tác chưa thành công. Hãy thử lại."))
    : removeMutation.isError
      ? errorMessage(removeMutation.error, t("Thao tác chưa thành công. Hãy thử lại."))
      : "";

  const people = byPerson(moments.data ?? [], now);
  const person = wanted ? people.find(item => item.ownerId === wanted) : people[0];
  // A photo URL always selects that ID. A missing/expired photo stays unavailable instead of
  // falling through to a newer photo from the same person.
  const exactIndex = person && wantedMoment ? person.moments.findIndex(moment => moment.id === wantedMoment) : -1;
  const invalidTarget = !!wantedMoment && (!person || exactIndex < 0);
  const opening = person ? person.moments.findIndex(moment => moment.id === openingMoment(person).id) : 0;
  const index = wantedMoment ? exactIndex : opening;
  const current = person && index >= 0 ? person.moments[index] : undefined;
  const place = people.findIndex(item => item.ownerId === person?.ownerId);
  const nextPerson = people[place + 1];
  const addresses = useWarmedAddresses(person && index >= 0
    ? viewerWarmPaths(person.moments.map(moment => moment.path), index, nextPerson ? openingMoment(nextPerson).path : null)
    : []);
  useSeen(current);
  const viewers = useQuery({ queryKey: [...momentsKey, "viewers", current?.id], queryFn: () => repository.viewers(current!.id), enabled: !!current?.mine && asked === current.id });

  // Lock URL to the specific moment ID so background query invalidation upon viewing
  // does not re-sort people array out from underneath the active story viewer.
  useEffect(() => {
    if (!wanted && person && current) {
      navigate(`/moments/${person.ownerId}/${current.id}`, { replace: true });
    }
  }, [wanted, person?.ownerId, current?.id]);

  function turn(step: number) {
    if (!person) return;
    const next = index + step;
    if (next >= 0 && next < person.moments.length) { navigate(`/moments/${person.ownerId}/${person.moments[next].id}`, { replace: true }); return; }
    // Past the last photo of one person comes the next person; before the first, the one before.
    const other = people[place + step];
    if (other && other.moments.length > 0) {
      const target = step < 0 ? other.moments[other.moments.length - 1] : openingMoment(other);
      navigate(`/moments/${other.ownerId}/${target.id}`, { replace: true });
    }
  }

  const turnRef = useRef(turn);
  turnRef.current = turn;
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement).closest("input, textarea, [role=dialog], [role=alertdialog]")) return;
      if (event.key === "ArrowRight") turnRef.current(1);
      if (event.key === "ArrowLeft") turnRef.current(-1);
      if (event.key === "Escape") navigate("/");
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [navigate]);

  const onStageDown = (event: PointerEvent) => {
    if ((event.target as Element).closest("button")) return;
    swipe.current = { x: event.clientX, y: event.clientY };
  };
  const onStageUp = (event: PointerEvent) => {
    const drag = swipe.current;
    swipe.current = null;
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) turn(dx < 0 ? 1 : -1);
  };

  const who = (name: string, mine: boolean) => mine ? t("Bạn") : name;
  const side = "absolute inset-y-0 z-10 flex w-1/4 items-center text-white/0 transition-colors hover:text-white focus-visible:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus)]";
  const address = current && addresses.get(current.path);
  const taken = current && new Date(current.createdAt).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  const shared = current ? repostLine(current, userId) : "";
  const safeW = current && current.width > 0 && current.height > 0 ? current.width : 4;
  const safeH = current && current.width > 0 && current.height > 0 ? current.height : 5;

  return <div className="mx-auto max-w-3xl space-y-4">
    <header className="flex items-center gap-2">
      <Link to="/" aria-label={t("Về Mode")} className="grid size-11 shrink-0 place-items-center rounded-xl hover:bg-[var(--soft)]"><ArrowLeft size={18} aria-hidden /></Link>
      <div className="min-w-0 flex-1"><h1 className="text-2xl font-black tracking-tight">{t("Khoảnh khắc")}</h1><p className="text-xs text-[var(--muted)]">{t("Story hiện trong 24 giờ. Ảnh được lưu ngay vào kho riêng.")}</p>{(streaks.get(userId) ?? 0) >= 3 && <p className="mt-1 inline-flex items-center gap-1 text-xs font-bold text-[var(--ink)]"><Flame size={13} aria-hidden className="shrink-0 text-amber-600 dark:text-amber-400" /> {t("Chuỗi đăng tin {0} ngày", streaks.get(userId)!)}</p>}</div>
      <button type="button" aria-label={t("Đăng ảnh")} onClick={() => setPosting(true)} className="pressable inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--soft)] px-3 text-sm font-semibold"><Camera size={17} aria-hidden /><span className="hidden sm:inline">{t("Đăng ảnh")}</span></button>
      <Link to="/moments/archive" aria-label={t("Kho ảnh")} className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold hover:bg-[var(--soft)]"><Images size={17} aria-hidden /><span className="hidden sm:inline">{t("Kho ảnh")}</span></Link>
    </header>
    {posting && <Suspense fallback={null}><MomentComposer open onOpenChange={setPosting} mode={mineMode} /></Suspense>}

    {moments.isPending && <div role="status" aria-label={t("Đang tải ảnh")} className="skeleton mx-auto aspect-[4/5] max-w-sm" />}
    {moments.isError && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-4 text-sm text-[var(--danger)]">
      <span>{errorMessage(moments.error, t("Chưa tải được ảnh."))}</span>
      <Button variant="secondary" disabled={moments.isFetching} onClick={() => void moments.refetch()}>{t("Thử tải lại")}</Button>
    </div>}

    {people.length > 0 && <nav aria-label={t("Người có ảnh")} className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 pt-1 sm:mx-0 sm:px-1">
      {people.map(item => <Link key={item.ownerId} to={`/moments/${item.ownerId}`} replace aria-current={item.ownerId === person?.ownerId ? "page" : undefined}
        aria-label={item.unseen ? t("{0}: {1} ảnh mới", who(item.ownerName, item.mine), item.unseen) : t("{0}: {1} ảnh", who(item.ownerName, item.mine), item.moments.length)}
        className="flex w-16 shrink-0 flex-col items-center gap-1 text-center">
        <span className={`rounded-full p-[3px] ${item.unseen ? "bg-[var(--lime-strong)]" : item.ownerId === person?.ownerId ? "bg-[var(--ink)]" : "bg-[var(--border)]"}`}>
          <Avatar name={item.ownerName} src={item.ownerAvatarUrl} className="size-12 border-2 border-[var(--surface)] bg-[var(--soft)] font-black" />
        </span>
        <span className="max-w-full truncate text-xs font-semibold">{who(item.ownerName, item.mine)}</span>
        {(streaks.get(item.ownerId) ?? 0) >= 3 && <span aria-label={t("Chuỗi đăng tin {0} ngày", streaks.get(item.ownerId)!)} className="inline-flex items-center gap-0.5 rounded-full bg-[var(--lime)] px-1.5 py-0.5 text-xs font-bold text-[#1f1524]"><Flame size={11} aria-hidden /> {streaks.get(item.ownerId)}</span>}
      </Link>)}
    </nav>}

    {moments.isSuccess && !current && <div className="rounded-3xl border border-[var(--border)] bg-[var(--soft)] p-6 text-center text-sm leading-6 text-[var(--muted)]">
      <p>{invalidTarget ? t("Ảnh này không còn, đã hết hạn hoặc bạn không thể xem.") : wanted && people.length ? t("Người này không còn ảnh nào trong 24 giờ qua.") : t("Chưa có ảnh nào trong 24 giờ qua.")}</p>
      <div className="mt-2 flex flex-wrap justify-center gap-3">
        {invalidTarget && person && <Link to={`/moments/${person.ownerId}`} className="inline-flex min-h-11 items-center font-semibold underline">{t("Mở ảnh còn lại của người này")}</Link>}
        <Link to="/" className="inline-flex min-h-11 items-center font-semibold underline">{t("Về Mode")}</Link>
      </div>
    </div>}

    {person && current && <article aria-label={t("Ảnh của {0}", who(person.ownerName, person.mine))}>
      <div onPointerDown={onStageDown} onPointerUp={onStageUp} onPointerCancel={() => { swipe.current = null; }}
        className="relative mx-auto w-full touch-pan-y select-none overflow-hidden rounded-[2rem] border border-[var(--border)] bg-[#1a1218]" style={{ aspectRatio: `${safeW} / ${safeH}`, maxHeight: "68svh", maxWidth: `calc(68svh * ${safeW} / ${safeH})` }}>
        {address
          ? <SmoothImage key={current.id} src={address} draggable={false} loading="eager" alt={current.caption ? t("Ảnh của {0}: {1}", who(person.ownerName, person.mine), current.caption) : t("Ảnh của {0}", who(person.ownerName, person.mine))} fetchPriority="high" className="absolute inset-0 size-full object-contain" />
          : <div role="status" aria-label={t("Đang tải ảnh")} className="skeleton absolute inset-0 !rounded-none" />}
        <div aria-hidden className="absolute inset-x-3 top-3 z-10 flex gap-1">{person.moments.map((moment, tick) => <span key={moment.id} className={`h-1 flex-1 rounded-full ${tick === index ? "bg-white" : "bg-white/40"}`} />)}</div>
        {(index > 0 || place > 0) && <button type="button" aria-label={t("Ảnh trước")} onClick={() => turn(-1)} className={`${side} left-0 justify-start pl-1`}><ChevronLeft size={28} aria-hidden /></button>}
        {(index < person.moments.length - 1 || place < people.length - 1) && <button type="button" aria-label={t("Ảnh sau")} onClick={() => turn(1)} className={`${side} right-0 justify-end pr-1`}><ChevronRight size={28} aria-hidden /></button>}
      </div>

      <div className="mt-3 flex items-center gap-3">
        <Avatar name={person.ownerName} src={person.ownerAvatarUrl} className="size-10 shrink-0 bg-[var(--ink)] font-black text-[var(--paper)]" />
        <div className="min-w-0 flex-1"><b className="block truncate">{who(person.ownerName, person.mine)}</b><span className="flex flex-wrap items-center gap-1 text-xs text-[var(--muted)]"><span>{t("{0} · ảnh {1}/{2}", ago(current.createdAt, now), index + 1, person.moments.length)}</span>{current.groupName && <span className="inline-flex items-center gap-1">· <UsersRound size={12} aria-hidden /> {current.groupName}</span>}</span></div>
        <ModeChip mode={current.mode} label={current.modeLabel} icon={current.modeIcon} color={current.modeColor} className="!text-xs" />
      </div>
      {current.relationshipTag && <p className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-full bg-[var(--soft)] px-3 py-1.5 text-sm font-semibold text-[var(--lime-strong)]"><HeartHandshake size={15} aria-hidden className="shrink-0" /> <span className="truncate">{current.relationshipTag.relationship} · {current.relationshipTag.name}</span></p>}
      {current.caption && <p className="mt-2 break-words leading-6">{current.caption}</p>}
      {shared && <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-[var(--muted)]"><Repeat2 size={16} aria-hidden /> {shared}</p>}
      {actionError && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{actionError}</p>}

      {!current.mine && <div className="mt-3 flex flex-wrap items-center gap-2">
        <div role="group" aria-label={t("Thả cảm xúc")} className="flex max-w-full gap-0.5 overflow-x-auto rounded-full border border-[var(--border)] bg-[var(--soft)] p-1">
          {reactionSigns.map(([key, sign]) => <button key={key} type="button" aria-label={reactionNames[key]} aria-pressed={current.myReaction === key} disabled={reactMutation.isPending}
            onClick={() => reactMutation.mutate({ id: current.id, reaction: current.myReaction === key ? null : key })}
            className={`grid size-11 shrink-0 place-items-center rounded-full text-xl transition-transform duration-200 ease-[var(--ease-spring)] hover:scale-110 active:scale-90 ${current.myReaction === key ? "bg-[var(--surface)] shadow" : ""}`}>{sign}</button>)}
        </div>
        {/* The answer goes to the chat with that friend, with the photo attached as a card. */}
        <Link to={`${current.groupId ? `/chat/group/${current.groupId}` : `/chat/with/${person.ownerId}`}?ref=${encodeURIComponent(`/moments/${person.ownerId}/${current.id}`)}&title=${encodeURIComponent(t("Ảnh của {0} lúc {1}", person.ownerName, taken))}`} className="pressable inline-flex min-h-11 items-center gap-2 rounded-2xl bg-[var(--ink)] px-4 text-sm font-semibold text-[var(--paper)]"><MessageCircle size={17} aria-hidden /> {t("Trả lời")}</Link>
        <ShareToChatButton path={`/moments/${person.ownerId}/${current.id}`} title={t("Ảnh của {0} lúc {1}", person.ownerName, taken)} />
      </div>}

      {current.mine && <div className="mt-3 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" aria-expanded={asked === current.id} onClick={() => setAsked(asked === current.id ? "" : current.id)}><Eye size={17} aria-hidden /> {t("{0} người đã xem", current.views)}</Button>
          {Object.entries(current.reactions).map(([key, count]) => <span key={key} className="inline-flex min-h-9 items-center gap-1 rounded-full bg-[var(--soft)] px-3 text-sm font-semibold">{signOf(key)} {count}</span>)}
          <Button variant="ghost" className="ml-auto text-[var(--danger)]" disabled={removeMutation.isPending} onClick={async () => {
          if (await confirm({ title: t("Xóa ảnh này?"), body: t("Ảnh bị xóa khỏi story và kho lưu trữ."), action: t("Xóa ảnh") })) {
            removeMutation.mutate(current.id, { onSuccess: () => { if (person.moments.length === 1) navigate("/"); } });
          }
          }}><Trash2 size={17} aria-hidden /> {t("Xóa ảnh")}</Button>
        </div>
        <p className="text-xs text-[var(--muted)]">{current.audience === "group" ? t("Ảnh này hiện với mọi người trong nhóm {0}.", current.groupName ?? "") : current.audience === "friends" ? t("Ảnh này hiện với mọi bạn bè của bạn.") : t("Ảnh này chỉ hiện với những người bạn đã chọn.")}</p>
        {asked === current.id && <div className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3 text-sm">
          {viewers.isPending && <div role="status" aria-label={t("Đang tải…")} className="space-y-2">{[0, 1, 2].map(n => <div key={n} className="skeleton h-9 rounded-xl" />)}</div>}
          {viewers.isError && <p role="alert" className="text-[var(--danger)]">{errorMessage(viewers.error, t("Chưa tải được danh sách."))}</p>}
          {viewers.data?.length === 0 && <p className="text-[var(--muted)]">{t("Chưa ai xem ảnh này.")}</p>}
          <ul className="space-y-2">{viewers.data?.map(viewer => <li key={viewer.userId} className="flex items-center gap-2">
            <Avatar name={viewer.name} src={viewer.avatarUrl} className="size-8 shrink-0 bg-[var(--surface)] text-xs font-black" />
            <span className="min-w-0 flex-1 truncate font-semibold">{viewer.name}</span>
            {viewer.reaction && <span aria-label={reactionNames[viewer.reaction]}>{signOf(viewer.reaction)}</span>}
            <span className="shrink-0 text-xs text-[var(--muted)]">{ago(viewer.seenAt, now)}</span>
          </li>)}</ul>
        </div>}
      </div>}
    </article>}
  </div>;
}
