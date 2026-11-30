import { Crown, Flame } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { errorMessage } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";
import { Chip } from "../../../kernel/ui/Chip";
import { Segmented } from "../../../kernel/ui/Segmented";
import { useFlip } from "../../../kernel/useFlip";
import { useMyGroups } from "../../groups";
import { clock, duration, meditationName, rankLive, type BoardPeriod, type BoardRow, type BoardScope } from "../domain/Meditation";
import { LevelChip, RankAvatar, RankMedalBadge } from "./rank";
import { useBoard } from "./useMeditation";

const periods: { value: BoardPeriod; label: string }[] = [
  { value: "day", label: t("Hôm nay") }, { value: "week", label: t("Tuần") }, { value: "month", label: t("Tháng") }, { value: "all", label: t("Tất cả") },
];

/**
 * The race: everyone on the board, ordered by the time that counted. A sit going on ticks here between the
 * server's answers, so people overtake each other live; the list glides to its new order.
 */
export function BoardPage() {
  const [period, setPeriod] = useState<BoardPeriod>("day");
  const [scope, setScope] = useState<BoardScope>("all");
  const groups = useMyGroups();
  const [groupId, setGroupId] = useState<string | null>(null);
  const board = useBoard(period, scope, scope === "group" ? groupId ?? groups.data?.[0]?.id ?? null : null);
  const [now, setNow] = useState(Date.now());
  const live = (board.data ?? []).some(row => row.liveState === "focus");
  useEffect(() => {
    if (!live) return;
    let timer: number | null = null;
    const start = () => {
      if (timer === null && !document.hidden) {
        timer = window.setInterval(() => setNow(Date.now()), 1000);
      }
    };
    const stop = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    const onVisibility = () => {
      if (document.hidden) stop();
      else { setNow(Date.now()); start(); }
    };
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [live]);
  // How far this phone's clock is from the server's, so a tick is the same on every phone.
  const skew = useMemo(() => board.data?.[0] ? Date.now() - Date.parse(board.data[0].serverNow) : 0, [board.data]);
  const ordered = useMemo(() => rankLive(board.data ?? [], now, skew), [board.data, now, skew]);
  const list = useFlip<HTMLOListElement>(ordered.map(item => item.row.userId).join());
  const podium = ordered.slice(0, 3);

  return <div className="space-y-4">
    <header>
      <p className="text-sm font-semibold text-[var(--muted)]">{t("Thời gian thiền được máy chủ xác nhận")}</p>
      <h1 className="mt-1 text-3xl font-black tracking-[-.04em]">{t("Bảng xếp hạng")}</h1>
    </header>
    <Segmented label={t("Khoảng thời gian")} value={period} options={periods} onChange={setPeriod} />
    <div role="group" aria-label={t("Phạm vi")} className="-mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <Chip pressed={scope === "all"} onClick={() => setScope("all")}>{t("Toàn app")}</Chip>
      <Chip pressed={scope === "friends"} onClick={() => setScope("friends")}>{t("Bạn bè")}</Chip>
      {(groups.data ?? []).map(group => <Chip key={group.id} pressed={scope === "group" && (groupId ?? groups.data?.[0]?.id) === group.id} onClick={() => { setScope("group"); setGroupId(group.id); }}>{group.name}</Chip>)}
    </div>

    {board.isError && <p role="alert" className="rounded-2xl bg-[var(--soft)] p-4 text-sm text-[var(--danger)]">{errorMessage(board.error, t("Không tải được bảng xếp hạng."))}</p>}
    {board.isPending && <div role="status" aria-label={t("Đang tải bảng xếp hạng")} className="space-y-2"><div className="skeleton h-40" /><div className="skeleton h-16" /><div className="skeleton h-16" /></div>}

    {podium.length > 0 && <section aria-label={t("Dẫn đầu")} className="sit-screen grid grid-cols-3 items-end gap-2 rounded-[var(--r-xl)] border border-[var(--border)] p-4 pt-6 text-center shadow-e3">
      {[1, 0, 2].map(place => {
        const item = podium[place];
        if (!item) return <div key={place} />;
        return <div key={item.row.userId} className={`flex flex-col items-center ${place === 0 ? "pb-3" : ""}`}>
          <RankMedalBadge rank={place + 1} size="md" />
          <RankAvatar name={item.row.name} src={item.row.avatarUrl} level={item.row.level} className={`${place === 0 ? "size-16" : "size-12"} mt-1.5`} />
          <b className="mt-2 max-w-full truncate text-sm">{meditationName(item.row)}</b>
          <span className="text-xs tabular-nums text-pink-100/85">{clock(item.shown)}</span>
          {item.row.liveState === "focus" && <span className="mt-1 inline-flex items-center gap-1 text-xs text-emerald-300"><span className="live-dot" />{t("đang thiền")}</span>}
        </div>;
      })}
    </section>}

    {ordered.length > 0 && <ol ref={list} className="space-y-2" aria-label={t("Bảng xếp hạng")}>
      {ordered.map((item, index) => <Row key={item.row.userId} row={item.row} place={index + 1} shown={item.shown} />)}
    </ol>}
    {board.isSuccess && ordered.length <= 1 && <p className="py-4 text-center text-sm text-[var(--muted)]">{t("Chưa ai thiền trong khoảng này. Một phiên 5 phút là đủ để lên bảng.")}</p>}
  </div>;
}

function Row({ row, place, shown }: { row: BoardRow; place: number; shown: number }) {
  return <li data-flip={row.userId} className={`flex items-center gap-3 rounded-[var(--r-md)] border-2 p-3 ${row.isMe ? "border-[var(--brand)] bg-[var(--soft)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
    <span className="flex w-10 shrink-0 justify-center"><RankMedalBadge rank={place} /></span>
    <span className="relative shrink-0">
      <RankAvatar name={row.name} src={row.avatarUrl} level={row.level} className="size-10" />
      {row.liveState === "focus" && <span className="absolute -bottom-0.5 -right-0.5 live-dot" aria-label={t("đang thiền")} />}
    </span>
    <span className="min-w-0 flex-1">
      <b className="block truncate">{meditationName(row)}{row.isMe && <span className="ml-1 text-xs font-semibold text-[var(--muted)]">{t("(bạn)")}</span>}</b>
      <small className="flex items-center gap-2 text-xs text-[var(--muted)]">
        <LevelChip level={row.level} />{row.dharmaName && <span className="truncate">{row.name}</span>}
        {row.streak > 0 && <span className="inline-flex items-center gap-0.5"><Flame size={12} className="text-orange-500" />{row.streak}</span>}
        {row.liveState === "focus" ? t("đang thiền") : row.liveState === "paused" ? t("tạm dừng") : duration(shown)}
      </small>
    </span>
    <span className="shrink-0 text-right font-black tabular-nums">{clock(shown)}</span>
    {place === 1 && <Crown size={16} className="shrink-0 text-amber-500" aria-hidden />}
  </li>;
}
