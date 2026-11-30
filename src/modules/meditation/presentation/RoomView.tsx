import { Moon, Volume2, VolumeX } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";
import { warmHandlers } from "../../../kernel/module";
import { useRegistry } from "../../../kernel/session";
import { Chip } from "../../../kernel/ui/Chip";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { useMinuteClock } from "../../../kernel/useMinuteClock";
import { useAcceptedFriends } from "../../friends";
import { useMyGroups } from "../../groups";
import { useFriendPresence } from "../../presence";
import { sutraById, sutras, type ChantTempo, type PracticeKind, type SanctuarySeat, type Sutra } from "../domain/Chanting";
import { allLengths, breathPatterns, clock, duration, haloGlow, meditationName, quickLengths, studyLengths } from "../domain/Meditation";
import { buzz } from "./device";
import { DharmaNameSheet } from "./DharmaNameSheet";
import { Halo } from "./Halo";
import "./meditation.css";
import { RankAvatar } from "./rank";
import { RankPathCard } from "./RankPathCard";
import type { OnlinePerson } from "./Residents";
import { SanctuaryHallScene } from "./SanctuaryHallScene";
import {
  loadChantChoices, loadChoices, saveChantChoices, saveChoices,
  useBodhiTree, useMeditationProfile, useNow, useRoom, useSanctuarySeats, useSit, useSkew,
  type ChantChoices, type SitChoices,
} from "./useMeditation";

const tempos: readonly { id: ChantTempo; label: string }[] = [
  { id: "manual", label: t("Tự gõ") },
  { id: "slow", label: t("Chậm") },
  { id: "medium", label: t("Vừa") },
];

/**
 * Unified Meditation & Chanting outside control hub (/meditate):
 * - Clean control card switching between "Ngồi thiền" and "Tụng kinh · Niệm Phật"
 * - Compact live sanctuary summary + "Xem Chánh điện" 2.5D preview modal
 * - Prominent 9-rank progression showcase (RankPathCard) + calm shortcut to the Bodhi Tree
 */
export function RoomView({ groupId }: { groupId: string | null }) {
  const { sit, sound, view } = useSit();
  const { routes } = useRegistry();
  const navigate = useNavigate();
  const location = useLocation();
  const asked = (location.state as { practice?: PracticeKind } | null)?.practice;
  const initialPractice: PracticeKind = asked === "chant" || asked === "study" ? asked : "sit";

  const [practice, setPractice] = useState<PracticeKind>(initialPractice);
  const [choices, setChoices] = useState<SitChoices>(loadChoices);
  const [chantChoices, setChantChoices] = useState<ChantChoices>(loadChantChoices);
  const [problem, setProblem] = useState("");
  const [studyMinutes, setStudyMinutes] = useState<number>(studyLengths[0]);
  const [naming, setNaming] = useState(false);
  const [previewSutra, setPreviewSutra] = useState<Sutra | null>(null);
  const [previewHall, setPreviewHall] = useState(false);

  useEffect(() => {
    const requested = (location.state as { practice?: PracticeKind } | null)?.practice;
    if (requested === "chant" || requested === "sit" || requested === "study") setPractice(requested);
  }, [location.state]);

  const room = useRoom(groupId);
  const sanctuary = useSanctuarySeats(groupId);
  const tree = useBodhiTree(12);
  const groups = useMyGroups();
  const profile = useMeditationProfile();
  const members = useMemo(() => room.data ?? [], [room.data]);
  const onlineFallback = useOnlineNotSitting(groupId === null, members);

  const seats = useMemo<SanctuarySeat[]>(() => {
    if (sanctuary.data && sanctuary.data.length > 0) return sanctuary.data;
    const fromMembers: SanctuarySeat[] = members.map(member => ({
      userId: member.userId,
      name: member.name,
      avatarUrl: member.avatarUrl,
      level: member.level,
      dharmaName: member.dharmaName,
      activity: member.state === "paused" ? "paused" : member.kind === "chant" ? "chant" : "sit",
      sutra: member.sutra ?? null,
      beads: member.beads ?? 0,
      startedAt: member.startedAt,
      liveSince: member.liveSince,
      creditedSeconds: member.creditedSeconds,
      plannedSeconds: member.plannedSeconds,
      isMe: member.isMe,
      serverNow: member.serverNow,
    }));
    const sittingIds = new Set(fromMembers.map(item => item.userId));
    const fromOnline: SanctuarySeat[] = onlineFallback
      .filter(person => !sittingIds.has(person.userId))
      .map(person => ({
        userId: person.userId,
        name: person.name,
        avatarUrl: person.avatarUrl,
        level: 0,
        dharmaName: null,
        activity: "online",
        sutra: null,
        beads: 0,
        startedAt: null,
        liveSince: null,
        creditedSeconds: 0,
        plannedSeconds: 0,
        isMe: false,
        serverNow: members[0]?.serverNow ?? new Date().toISOString(),
      }));
    return [...fromMembers, ...fromOnline];
  }, [sanctuary.data, members, onlineFallback]);

  const practicingSeats = useMemo(() => seats.filter(seat => seat.activity !== "online"), [seats]);
  const onlineSeats = useMemo(() => seats.filter(seat => seat.activity === "online" && !seat.isMe), [seats]);
  const going = view.phase === "sitting" || view.phase === "paused" || view.phase === "away";
  const needLiveClock = going || previewHall;
  const liveNow = useNow(needLiveClock);
  const minuteNow = useMinuteClock();
  const now = needLiveClock ? liveNow : minuteNow;
  const skew = useSkew(sanctuary.data?.length ? sanctuary.data : room.data);
  const halo = useMemo(() => haloGlow(members, now, skew), [members, now, skew]);
  const evening = new Date().getHours() >= 21 || new Date().getHours() < 4;
  const name = groupId ? groups.data?.find(group => group.id === groupId)?.name ?? t("Phòng nhóm") : t("Phòng chung");
  const me = profile.data;
  const ticketsReady = tree.data?.myQuota.availableCount ?? 0;
  const selectedSutra = sutraById(chantChoices.sutra);

  const chooseSit = (patch: Partial<SitChoices>) => { const merged = { ...choices, ...patch }; setChoices(merged); saveChoices(merged); };
  const chooseChant = (patch: Partial<ChantChoices>) => { const merged = { ...chantChoices, ...patch }; setChantChoices(merged); saveChantChoices(merged); };

  async function beginSit(minutes = choices.minutes) {
    setProblem("");
    if (choices.sound !== "none" || choices.bell) sound.unlock();
    buzz(18);
    try {
      await sit.start(minutes * 60, groupId);
      navigate("/meditate/session");
    } catch (error) { setProblem(errorMessage(error, t("Chưa bắt đầu được. Hãy thử lại."))); }
  }

  async function beginChant() {
    setProblem("");
    sound.unlock();
    if (chantChoices.woodSound) sound.woodenFish(0.4);
    buzz(16);
    try {
      await sit.start(chantChoices.minutes * 60, groupId, { kind: "chant", sutra: chantChoices.sutra });
      navigate("/meditate/session");
    } catch (error) { setProblem(errorMessage(error, t("Chưa bắt đầu được khóa tụng kinh. Hãy thử lại."))); }
  }

  async function beginStudy() {
    setProblem("");
    if (choices.sound !== "none" || choices.bell) sound.unlock();
    buzz(14);
    try {
      await sit.start(studyMinutes * 60, groupId, { kind: "study" });
      navigate("/meditate/session");
    } catch (error) { setProblem(errorMessage(error, t("Chưa bắt đầu được. Hãy thử lại."))); }
  }

  const testWood = () => { sound.unlock(); sound.woodenFish(0.45); buzz(10); };

  return <div className="space-y-4">
    <header className="min-w-0">
      <p className="truncate text-sm font-semibold text-[var(--muted)]">{name} · {halo.sitting ? t("{0} người đang thiền", halo.sitting) : t("Yên lặng")}</p>
      <h1 className="mt-1 text-3xl font-black tracking-[-.04em] sm:text-4xl">{t("Thiền")}</h1>
    </header>

    {(groups.data?.length ?? 0) > 0 && <div role="group" aria-label={t("Phòng thiền")} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
      <Chip pressed={groupId === null} onClick={() => navigate("/meditate")}>{t("Phòng chung")}</Chip>
      {(groups.data ?? []).map(group => <Chip key={group.id} pressed={groupId === group.id} onClick={() => navigate(`/meditate/room/${group.id}`)}>{group.name}</Chip>)}
    </div>}

    {/* Unified outside control card: Ngồi thiền | Tụng kinh · Niệm Phật */}
    <section aria-label={t("Hào quang của phòng")} className="sit-screen relative overflow-hidden rounded-[var(--r-xl)] border border-[var(--border)] px-5 pb-6 pt-4 shadow-e3">
      <div className="mx-auto flex max-w-md flex-col items-center text-center">
        {!going && <div role="group" aria-label={t("Chọn hình thức tu tập")}
          className="mb-2 inline-flex flex-wrap items-center justify-center gap-0.5 rounded-[1.5rem] border-2 border-white/20 bg-white/10 p-1">
          <button type="button" aria-pressed={practice === "sit"} onClick={() => setPractice("sit")}
            className={`pressable min-h-11 whitespace-nowrap rounded-full px-4 text-xs font-extrabold transition-colors sm:text-sm ${practice === "sit" ? "bg-pink-100 text-[#1f1524]" : "text-pink-100/85"}`}>
            {t("Ngồi thiền")}
          </button>
          <button type="button" aria-pressed={practice === "chant"} onClick={() => setPractice("chant")}
            className={`pressable min-h-11 whitespace-nowrap rounded-full px-4 text-xs font-extrabold transition-colors sm:text-sm ${practice === "chant" ? "bg-amber-200 text-[#1f1524]" : "text-pink-100/85"}`}>
            {t("Tụng kinh · Niệm Phật")}
          </button>
          <button type="button" aria-pressed={practice === "study"} onClick={() => setPractice("study")}
            className={`pressable min-h-11 whitespace-nowrap rounded-full px-4 text-xs font-extrabold transition-colors sm:text-sm ${practice === "study" ? "bg-sky-200 text-[#1f1524]" : "text-pink-100/85"}`}>
            {t("Tập trung")}
          </button>
        </div>}

        <Halo glow={halo.glow} label={t("Hào quang · {0} người đang thiền", halo.sitting)} className="h-44 w-44 sm:h-52 sm:w-52" />
        <p className="-mt-1 text-sm text-amber-100/85">
          {halo.seconds >= 60 ? t("Cả phòng đã thiền {0}", duration(halo.seconds)) : t("Cùng giữ một khoảng lặng")}
        </p>

        {going ? <>
          <p className="mt-4 text-sm text-pink-100/85">
            {view.phase === "sitting" ? (view.kind === "chant" ? t("Đang tụng kinh") : view.kind === "study" ? t("Đang tập trung") : t("Đang thiền")) : t("Đang tạm dừng")}
          </p>
          <p className="mt-1 text-4xl font-black tabular-nums">{clock(sit.elapsed(now))}</p>
          <Link to="/meditate/session" className="pressable mt-4 inline-flex min-h-12 items-center rounded-full bg-amber-200 px-6 font-bold text-[#1f1524]">
            {view.kind === "chant" ? t("Quay lại Chánh điện") : view.kind === "study" ? t("Quay lại phiên tập trung") : t("Quay lại phiên thiền")}
          </Link>
        </> : practice === "study" ? <>
          <p className="mt-4 max-w-xs text-sm leading-6 text-pink-100/85">{t("Úp điện thoại xuống, cùng bạn bè học hay làm việc. Hết giờ có 5 phút nghỉ, rồi một chạm là vào phiên tiếp.")}</p>
          <div role="group" aria-label={t("Thời lượng")} className="mt-3 flex flex-wrap justify-center gap-2">
            {studyLengths.map(minutes => <button key={minutes} type="button" aria-pressed={studyMinutes === minutes} onClick={() => setStudyMinutes(minutes)}
              className={`pressable min-h-11 min-w-16 rounded-full px-4 text-sm font-bold ${studyMinutes === minutes ? "bg-sky-200 text-[#1f1524]" : "bg-white/10 text-pink-50"}`}>{t("{0} phút", minutes)}</button>)}
          </div>
          <button type="button" onClick={() => void beginStudy()} disabled={view.phase === "starting"}
            className="pressable mt-5 inline-flex min-h-14 items-center rounded-full border-2 border-sky-100 bg-sky-200 px-9 text-base font-black text-[#1f1524] disabled:opacity-60">
            {t("Bắt đầu tập trung")}
          </button>
          <p className="mt-3 text-xs text-pink-100/80">{t("Thời gian tập trung được tính như thời gian thiền.")}</p>
        </> : practice === "sit" ? <>
          <div role="group" aria-label={t("Thời lượng")} className="mt-4 flex flex-wrap justify-center gap-2">
            {quickLengths.map(minutes => <button key={minutes} type="button" aria-pressed={choices.minutes === minutes} onClick={() => chooseSit({ minutes })}
              className={`pressable min-h-11 min-w-16 rounded-full px-4 text-sm font-bold ${choices.minutes === minutes ? "bg-pink-100 text-[#1f1524]" : "bg-white/10 text-pink-50"}`}>{t("{0} phút", minutes)}</button>)}
            <select aria-label={t("Thời lượng khác")} value={quickLengths.includes(choices.minutes as never) ? "" : choices.minutes} onChange={event => event.target.value && chooseSit({ minutes: Number(event.target.value) })}
              className="min-h-11 rounded-full bg-white/10 px-3 text-sm font-bold text-pink-50">
              <option value="">{t("Khác…")}</option>
              {allLengths.filter(minutes => !quickLengths.includes(minutes as never)).map(minutes => <option key={minutes} value={minutes} className="text-black">{duration(minutes * 60)}</option>)}
            </select>
          </div>
          <button type="button" onClick={() => void beginSit()} disabled={view.phase === "starting"}
            className="pressable mt-5 inline-flex min-h-14 items-center rounded-full border-2 border-amber-100 bg-amber-200 px-9 text-base font-black text-[#1f1524] disabled:opacity-60">
            {t("Vào thiền")}
          </button>
          <p className="mt-3 text-xs text-pink-100/80">{t("Giữ app mở · rời quá 10 giây sẽ tạm dừng.")}</p>
        </> : <>
          {/* Merged Chanting & Buddha Recitation controls */}
          <div role="group" aria-label={t("Chọn khóa kinh")} className="mt-3 grid w-full grid-cols-2 gap-1.5 text-left">
            {sutras.map(item => {
              const active = chantChoices.sutra === item.id;
              return <button key={item.id} type="button" aria-pressed={active}
                onClick={() => chooseChant({ sutra: item.id, minutes: item.recommendedMinutes })}
                className={`pressable min-h-11 rounded-2xl border-2 px-3 py-2 text-left transition-colors ${active ? "border-amber-300 bg-amber-300/20 text-amber-50" : "border-white/15 bg-white/[0.06] text-pink-100/85"}`}>
                <b className="block truncate text-xs font-extrabold">{item.title}</b>
                <small className="block truncate text-xs text-pink-100/80">{t("{0} phút", item.recommendedMinutes)}</small>
              </button>;
            })}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
            {quickLengths.map(minutes => <button key={minutes} type="button" aria-pressed={chantChoices.minutes === minutes} onClick={() => chooseChant({ minutes })}
              className={`pressable min-h-11 min-w-14 rounded-full px-3.5 text-xs font-bold ${chantChoices.minutes === minutes ? "bg-amber-200 text-[#1f1524]" : "bg-white/10 text-pink-50"}`}>{t("{0} phút", minutes)}</button>)}
            {tempos.map(item => <button key={item.id} type="button" aria-pressed={chantChoices.tempo === item.id} onClick={() => chooseChant({ tempo: item.id })}
              className={`pressable min-h-11 rounded-full px-3 text-xs font-bold ${chantChoices.tempo === item.id ? "bg-white/25 text-white ring-1 ring-amber-200/70" : "bg-white/10 text-pink-100/85"}`}>{item.label}</button>)}
          </div>

          <button type="button" onClick={() => void beginChant()} disabled={view.phase === "starting"}
            className="pressable mt-4 inline-flex min-h-14 items-center rounded-full border-2 border-amber-100 bg-amber-300 px-8 text-base font-black text-[#1f1524] disabled:opacity-60">
            {t("Vào Chánh điện")}
          </button>

          <div className="mt-2.5 flex items-center justify-center gap-2">
            <button type="button" onClick={() => setPreviewSutra(selectedSutra)}
              className="pressable inline-flex min-h-11 items-center rounded-full bg-white/10 px-4 text-xs font-bold text-amber-100">
              {t("Xem kinh")}
            </button>
            <button type="button" onClick={testWood}
              className="pressable inline-flex min-h-11 items-center rounded-full bg-white/10 px-4 text-xs font-bold text-amber-100"
              aria-label={t("Thử tiếng mõ gỗ")}>
              {t("Thử mõ")}
            </button>
            <button type="button" onClick={() => chooseChant({ woodSound: !chantChoices.woodSound })}
              className="pressable grid size-11 place-items-center rounded-full bg-white/10 text-amber-100"
              aria-label={chantChoices.woodSound ? t("Tắt tiếng mõ") : t("Bật tiếng mõ")}
              aria-pressed={chantChoices.woodSound}>
              {chantChoices.woodSound ? <Volume2 size={16} /> : <VolumeX size={16} />}
            </button>
          </div>
        </>}
        {problem && <p role="alert" className="mt-3 text-sm text-rose-200">{problem}</p>}
      </div>
    </section>

    {/* Compact live sanctuary strip */}
    {room.isError && <p role="alert" className="text-sm text-[var(--danger)]">{errorMessage(room.error, t("Không tải được phòng."))}</p>}
    <section aria-label={t("Hiện diện trong Chánh điện")} className="space-y-3 rounded-[var(--r-xl)] border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
          {halo.sitting > 0 && <span className="live-dot" aria-hidden />}
          {t("Chánh điện · {0} hành trì · {1} online", practicingSeats.length, onlineSeats.length)}
        </p>
        <button type="button" onClick={() => setPreviewHall(true)}
          className="pressable inline-flex min-h-11 shrink-0 items-center rounded-full border border-[var(--border)] bg-[var(--soft)] px-4 text-xs font-bold text-[var(--ink)]">
          {t("Xem Chánh điện")}
        </button>
      </div>

      {practicingSeats.length > 0 && <ul aria-label={t("Đang thiền")} className="flex flex-wrap gap-1.5">
        {practicingSeats.map(seat => <li key={seat.userId}
          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--soft)] py-1 pl-1.5 pr-3 text-xs">
          <RankAvatar name={seat.name} src={seat.avatarUrl} level={seat.level} className="size-6" />
          <b className="font-bold text-[var(--ink)]">{meditationName(seat)}</b>
          {seat.dharmaName && <span className="text-[var(--muted)]">({seat.name})</span>}
          {seat.activity === "chant" && <span className="size-1.5 rounded-full bg-amber-500" aria-hidden />}
        </li>)}
      </ul>}

      {groupId === null && (onlineSeats.length > 0 ? <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border)] pt-2.5">
        <span className="text-xs font-bold text-[var(--muted)]">{t("Online:")}</span>
        <ul aria-label={t("Đang online")} className="flex flex-wrap gap-1.5">
          {onlineSeats.map(seat => <li key={seat.userId}
            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--soft)] py-0.5 pl-1 pr-2.5 text-xs">
            <span className="relative">
              <RankAvatar name={seat.name} src={seat.avatarUrl} level={seat.level} className="size-5" />
              <span className="absolute -bottom-0.5 -right-0.5 size-2 rounded-full border border-[var(--surface)] bg-emerald-400" aria-hidden />
            </span>
            <span className="font-semibold text-[var(--ink)]">{seat.name}</span>
          </li>)}
        </ul>
      </div> : <p className="border-t border-[var(--border)] pt-2 text-xs text-[var(--muted)]">
        {t("Bạn bè online sẽ hiện ở đây.")}{" "}
        <Link to="/me/privacy" className="inline-flex min-h-11 items-center font-semibold text-[var(--ink)] underline">{t("Chia sẻ của tôi")}</Link>
      </p>)}
    </section>

    {/* Calm shortcut to Ancient Bodhi Wishing Tree */}
    <Link to="/meditate/tree" {...warmHandlers(routes, "/meditate/tree")}
      className="pressable flex min-h-14 items-center justify-between gap-3 rounded-[var(--r-xl)] border border-[color-mix(in_srgb,var(--ok)_35%,transparent)] bg-[var(--surface)] px-4 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <span className={`size-2.5 shrink-0 rounded-full ${ticketsReady > 0 ? "bg-amber-400" : "bg-emerald-500"}`} aria-hidden />
        <span className="min-w-0">
          <b className="block truncate text-sm font-extrabold text-[var(--ink)]">{t("Cây Cổ Thụ")}</b>
          <small className="block truncate text-xs text-[var(--muted)]">
            {ticketsReady > 0 ? t("{0} lượt treo ước sẵn sàng", ticketsReady) : t("{0} điều ước của cộng đồng", tree.data?.totalWishes ?? 0)}
          </small>
        </span>
      </div>
      <span className="shrink-0 rounded-full border border-[color-mix(in_srgb,var(--ok)_35%,transparent)] bg-[var(--ok-bg)] px-3 py-1 text-xs font-bold text-[var(--ok)]">{t("Mở")}</span>
    </Link>

    {/* Rank Progression & Stats */}
    <section aria-label={t("Của bạn")} className="space-y-3">
      <div className="grid grid-cols-3 gap-2">
        <Stat label={t("Hôm nay")} value={duration(me?.todaySeconds ?? 0)} />
        <Stat label={t("Chuỗi ngày")} value={t("{0} ngày", me?.streak ?? 0)} />
        <Stat label={t("Hạng hôm nay")} value={me?.rankToday ? `#${me.rankToday}` : "—"} />
      </div>
      {me && <RankPathCard profile={me} onPickName={() => setNaming(true)} />}
    </section>

    {!going && practice === "sit" && <details className="rounded-[var(--r-lg)] border border-[var(--border)] bg-[var(--surface)] px-4">
      <summary className="flex min-h-12 cursor-pointer items-center text-sm font-semibold">{t("Nhịp thở và âm thanh")}</summary>
      <div className="grid gap-3 pb-4 sm:grid-cols-2">
        <label className="grid gap-1.5 text-xs font-bold text-[var(--muted)]">{t("Nhịp thở")}
          <select className="field text-sm text-[var(--ink)]" value={choices.breath} onChange={event => chooseSit({ breath: event.target.value })}>
            {breathPatterns.map(pattern => <option key={pattern.id} value={pattern.id}>{pattern.label}</option>)}
          </select>
        </label>
        <label className="grid gap-1.5 text-xs font-bold text-[var(--muted)]">{t("Âm thanh nền")}
          <select className="field text-sm text-[var(--ink)]" value={choices.sound} onChange={event => chooseSit({ sound: event.target.value as SitChoices["sound"] })}>
            <option value="none">{t("Im lặng")}</option><option value="rain">{t("Mưa nhẹ")}</option><option value="brown">{t("Tiếng ồn nâu")}</option>
          </select>
        </label>
      </div>
    </details>}

    {evening && !going && <button type="button" onClick={() => void beginSit(5)} className="pressable flex w-full items-center gap-3 rounded-[var(--r-lg)] border border-[var(--border)] bg-[var(--surface)] p-4 text-left">
      <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-[var(--info-bg)] text-[var(--info)]"><Moon size={18} /></span>
      <span><b className="block text-sm">{t("Thư giãn 5 phút trước khi ngủ")}</b><small className="text-xs text-[var(--muted)]">{t("Phiên ngắn, nhịp thở chậm.")}</small></span>
    </button>}

    {/* Preview Sutra Dialog */}
    {previewSutra && <DialogPanel open onOpenChange={open => { if (!open) setPreviewSutra(null); }} size="lg"
      title={previewSutra.title} description={previewSutra.subtitle}>
      <ol className="max-h-[55vh] space-y-2 overflow-y-auto pr-1 text-sm leading-6 text-[var(--ink)]">
        {previewSutra.lines.map((line, index) => <li key={index} className="flex gap-2.5 rounded-xl bg-[var(--soft)] px-3 py-2">
          <span className="w-5 shrink-0 text-xs font-bold tabular-nums text-[var(--muted)]">{index + 1}.</span>
          <span>{line}</span>
        </li>)}
      </ol>
    </DialogPanel>}

    {/* Preview Illustrated 2.5D Sanctuary Dialog */}
    {previewHall && <DialogPanel open onOpenChange={open => { if (!open) setPreviewHall(false); }} size="lg"
      title={t("Chánh điện")}
      description={t("Sắp xếp theo 3 tầng chức vụ.")}>
      <SanctuaryHallScene seats={seats} glow={halo.glow} sittingCount={halo.sitting} now={now} skew={skew} />
    </DialogPanel>}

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
    <p className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">{label}</p>
    <p className="mt-1 text-lg font-black tabular-nums">{value}</p>
  </div>;
}
