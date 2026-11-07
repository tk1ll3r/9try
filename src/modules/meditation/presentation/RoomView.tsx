import { Crown, Flame, Moon, Play, Sparkles, Trophy } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";
import { warmHandlers } from "../../../kernel/module";
import { useModule, useRegistry } from "../../../kernel/session";
import { Chip } from "../../../kernel/ui/Chip";
import { useAcceptedFriends } from "../../friends";
import { useMyGroups } from "../../groups";
import { useFriendPresence } from "../../presence";
import { allLengths, breathPatterns, clock, duration, haloGlow, levels, meditationName, quickLengths, toNextLevel } from "../domain/Meditation";
import { meditationModule } from "../meditation.module";
import { buzz } from "./device";
import { DharmaNameSheet } from "./DharmaNameSheet";
import { Halo } from "./Halo";
import { LevelChip } from "./rank";
import { Residents, type OnlinePerson } from "./Residents";
import { loadChoices, saveChoices, useMeditationProfile, useNow, useRoom, useSit, useSkew, type SitChoices } from "./useMeditation";

/**
 * Thiền, as one room: the Buddha's light on top, as bright as the time everyone in the room has sat; the way in
 * (or back) to a sit; the residents below, sitting or online; and where you are on the path of practice.
 * `groupId` null is the shared room, the screen of the Thiền tab; a group's room looks the same.
 */
export function RoomView({ groupId }: { groupId: string | null }) {
  const { sound } = useModule(meditationModule);
  const { sit, view } = useSit();
  const { routes } = useRegistry();
  const navigate = useNavigate();
  const [choices, setChoices] = useState<SitChoices>(loadChoices);
  const [problem, setProblem] = useState("");
  const [naming, setNaming] = useState(false);
  const room = useRoom(groupId);
  const groups = useMyGroups();
  const profile = useMeditationProfile();
  const members = useMemo(() => room.data ?? [], [room.data]);
  const now = useNow(members.some(member => member.state === "focus"));
  const skew = useSkew(room.data);
  const halo = haloGlow(members, now, skew);
  const online = useOnlineNotSitting(groupId === null, members);
  const going = view.phase === "sitting" || view.phase === "paused" || view.phase === "away";
  const evening = new Date().getHours() >= 21 || new Date().getHours() < 4;
  const name = groupId ? groups.data?.find(group => group.id === groupId)?.name ?? t("Phòng nhóm") : t("Phòng chung");
  const me = profile.data;
  const next = me ? toNextLevel(me.totalSeconds) : null;

  const choose = (next: Partial<SitChoices>) => { const merged = { ...choices, ...next }; setChoices(merged); saveChoices(merged); };
  async function begin(minutes = choices.minutes) {
    setProblem("");
    // Sound is allowed only from inside a tap, so it is unlocked here, before anything waits.
    if (choices.sound !== "none" || choices.bell) sound.unlock();
    buzz(18);
    try {
      await sit.start(minutes * 60, groupId);
      navigate("/meditate/session");
    } catch (error) { setProblem(errorMessage(error, t("Chưa bắt đầu được. Hãy thử lại."))); }
  }

  return <div className="space-y-5">
    <header className="flex items-end justify-between gap-3">
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-[var(--muted)]">{name} · {halo.sitting ? t("{0} người đang thiền", halo.sitting) : t("Phòng đang yên lặng")}</p>
        <h1 className="mt-1 text-3xl font-black tracking-[-.04em] sm:text-4xl">{t("Thiền")}</h1>
      </div>
      <div className="flex shrink-0 gap-2">
        <Link to="/meditate/board" {...warmHandlers(routes, "/meditate/board")} className="pressable glass-pill grid size-11 place-items-center rounded-full" aria-label={t("Bảng xếp hạng")}><Trophy size={19} /></Link>
        <Link to="/meditate/hall" {...warmHandlers(routes, "/meditate/hall")} className="pressable glass-pill grid size-11 place-items-center rounded-full" aria-label={t("Bảng vinh danh")}><Crown size={19} /></Link>
      </div>
    </header>

    {(groups.data?.length ?? 0) > 0 && <div role="group" aria-label={t("Phòng thiền")} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
      <Chip pressed={groupId === null} onClick={() => navigate("/meditate")}>🪷 {t("Phòng chung")}</Chip>
      {(groups.data ?? []).map(group => <Chip key={group.id} pressed={groupId === group.id} onClick={() => navigate(`/meditate/room/${group.id}`)}>{group.name}</Chip>)}
    </div>}

    {/* The light of the room, and the way into a sit under it. */}
    <section aria-label={t("Hào quang của phòng")} className="sit-screen relative overflow-hidden rounded-[var(--r-xl)] px-5 pb-6 pt-4 shadow-e3">
      <div className="mx-auto flex max-w-sm flex-col items-center text-center">
        <Halo glow={halo.glow} label={t("Hào quang · {0} người đang thiền", halo.sitting)} className="h-56 w-56 sm:h-64 sm:w-64" />
        <p className="-mt-1 text-sm text-amber-100/85">{halo.seconds >= 60 ? t("Cả phòng đã thiền {0}", duration(halo.seconds)) : t("Mỗi phút thiền làm hào quang sáng thêm")}</p>
        {going ? <>
          <p className="mt-4 text-sm text-pink-100/80">{view.phase === "sitting" ? t("Bạn đang thiền") : t("Phiên thiền đang tạm dừng")}</p>
          <p className="mt-1 text-4xl font-black tabular-nums">{clock(sit.elapsed(now))}</p>
          <Link to="/meditate/session" className="pressable mt-4 inline-flex min-h-12 items-center gap-2 rounded-full bg-pink-100 px-6 font-bold text-[#3b1230]"><Play size={18} /> {t("Quay lại phiên thiền")}</Link>
        </> : <>
          <div role="group" aria-label={t("Thời lượng")} className="mt-4 flex flex-wrap justify-center gap-2">
            {quickLengths.map(minutes => <button key={minutes} type="button" aria-pressed={choices.minutes === minutes} onClick={() => choose({ minutes })}
              className={`pressable min-h-11 min-w-16 rounded-full px-4 text-sm font-bold ${choices.minutes === minutes ? "bg-pink-100 text-[#3b1230]" : "bg-white/10 text-pink-50"}`}>{t("{0} phút", minutes)}</button>)}
            <select aria-label={t("Thời lượng khác")} value={quickLengths.includes(choices.minutes as never) ? "" : choices.minutes} onChange={event => event.target.value && choose({ minutes: Number(event.target.value) })}
              className="min-h-11 rounded-full bg-white/10 px-3 text-sm font-bold text-pink-50">
              <option value="">{t("Khác…")}</option>
              {allLengths.filter(minutes => !quickLengths.includes(minutes as never)).map(minutes => <option key={minutes} value={minutes} className="text-black">{duration(minutes * 60)}</option>)}
            </select>
          </div>
          <button type="button" onClick={() => void begin()} disabled={view.phase === "starting"}
            className="pressable mt-5 inline-flex min-h-14 items-center gap-2 rounded-full bg-gradient-to-r from-amber-200 to-pink-300 px-8 text-lg font-black text-[#3b1230] shadow-[0_12px_40px_-12px_#fbbf24] disabled:opacity-60">
            <Play size={20} /> {t("Vào thiền")}
          </button>
          <p className="mt-3 max-w-xs text-xs leading-5 text-pink-100/70">{t("Giữ app mở và để yên máy. Rời app quá 10 giây là tạm dừng; chỉ thời gian máy bạn xác nhận mới được tính.")}</p>
        </>}
        {problem && <p role="alert" className="mt-3 text-sm text-rose-200">{problem}</p>}
      </div>
    </section>

    {!going && <details className="rounded-[var(--r-lg)] border border-[var(--border)] bg-[var(--surface)] px-4">
      <summary className="flex min-h-12 cursor-pointer items-center text-sm font-semibold">{t("Nhịp thở và âm thanh")}</summary>
      <div className="grid gap-3 pb-4 sm:grid-cols-2">
        <label className="grid gap-1.5 text-xs font-bold text-[var(--muted)]">{t("Nhịp thở")}
          <select className="field text-sm text-[var(--ink)]" value={choices.breath} onChange={event => choose({ breath: event.target.value })}>
            {breathPatterns.map(pattern => <option key={pattern.id} value={pattern.id}>{pattern.label}</option>)}
          </select>
        </label>
        <label className="grid gap-1.5 text-xs font-bold text-[var(--muted)]">{t("Âm thanh nền")}
          <select className="field text-sm text-[var(--ink)]" value={choices.sound} onChange={event => choose({ sound: event.target.value as SitChoices["sound"] })}>
            <option value="none">{t("Im lặng")}</option><option value="rain">{t("Mưa nhẹ")}</option><option value="brown">{t("Tiếng ồn nâu")}</option>
          </select>
        </label>
      </div>
    </details>}

    {room.isError && <p role="alert" className="text-sm text-[var(--danger)]">{errorMessage(room.error, t("Không tải được phòng."))}</p>}
    <Residents members={members} now={now} skew={skew} online={groupId === null ? online : null} />

    {/* Where you are on the path. */}
    <section aria-label={t("Của bạn")} className="space-y-3">
      <div className="grid grid-cols-3 gap-2">
        <Stat label={t("Hôm nay")} value={duration(me?.todaySeconds ?? 0)} />
        <Stat label={t("Chuỗi ngày")} value={<span className="inline-flex items-center gap-1"><Flame size={16} className="text-orange-500" />{me?.streak ?? 0}</span>} />
        <Stat label={t("Hạng hôm nay")} value={me?.rankToday ? `#${me.rankToday}` : "—"} />
      </div>
      {me && <div className="rounded-[var(--r-lg)] border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <b>{meditationName({ name: t("Bạn"), level: me.level, dharmaName: me.dharmaName })}</b>
          <LevelChip level={me.level} />
          <span className="text-[var(--muted)]">{t("Tổng {0}", duration(me.totalSeconds))}</span>
        </p>
        {next ? <>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--soft)]" role="progressbar" aria-label={t("Đến {0}", next.step.title)}
            aria-valuemin={levels[next.step.level - 1].from} aria-valuemax={next.step.from} aria-valuenow={me.totalSeconds}>
            <div className="h-full rounded-full bg-gradient-to-r from-amber-300 to-amber-500 transition-[width] duration-700"
              style={{ width: `${Math.min(100, Math.max(2, ((me.totalSeconds - levels[next.step.level - 1].from) / (next.step.from - levels[next.step.level - 1].from)) * 100))}%` }} />
          </div>
          <p className="mt-2 text-xs text-[var(--muted)]">{t("Còn {0} nữa để {1}", duration(next.left), next.step.goal)}{next.step.level === 2 ? ` · ${t("nhận pháp danh \"Thích …\"")}` : ""}</p>
        </> : <p className="mt-2 text-xs text-[var(--muted)]">{t("Bạn đã đi tới bậc cao nhất.")}</p>}
        {me.level >= 2 && !me.dharmaName && <button type="button" onClick={() => setNaming(true)}
          className="pressable mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-amber-500/15 font-bold text-amber-700 dark:text-amber-300">
          <Sparkles size={17} /> {t("Chọn pháp danh")}
        </button>}
      </div>}
    </section>

    {evening && !going && <button type="button" onClick={() => void begin(5)} className="pressable flex w-full items-center gap-3 rounded-[var(--r-lg)] border border-[var(--border)] bg-[var(--surface)] p-4 text-left">
      <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-indigo-500/15 text-indigo-500"><Moon size={20} /></span>
      <span><b className="block">{t("Thư giãn 5 phút trước khi ngủ")}</b><small className="text-[var(--muted)]">{t("Một phiên ngắn, nhịp thở chậm, rồi đi ngủ.")}</small></span>
    </button>}

    {naming && <DharmaNameSheet onClose={() => setNaming(false)} />}
  </div>;
}

/** Friends whose app is open now and who are not sitting in this room. Only for the shared room. */
function useOnlineNotSitting(on: boolean, members: readonly { userId: string }[]): OnlinePerson[] {
  const presence = useFriendPresence();
  const friends = useAcceptedFriends();
  return useMemo(() => {
    if (!on) return [];
    const sitting = new Set(members.map(member => member.userId));
    return friends.filter(friend => presence.get(friend.userId)?.state === "active" && !sitting.has(friend.userId))
      .map(friend => ({ userId: friend.userId, name: friend.displayName || friend.username || "", avatarUrl: friend.avatarUrl }));
  }, [on, members, presence, friends]);
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return <div className="rounded-[var(--r-md)] border border-[var(--border)] bg-[var(--surface)] p-3 text-center">
    <p className="text-[11px] font-bold uppercase tracking-wide text-[var(--muted)]">{label}</p>
    <p className="mt-1 text-lg font-black tabular-nums">{value}</p>
  </div>;
}
