import { ArrowLeft, Bell, BookOpen, Share2, Trophy, Volume2, VolumeX } from "lucide-react";
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import { Link, useNavigate } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";
import { onRealtimeEvent } from "../../../kernel/realtime";
import { useModule } from "../../../kernel/session";
import { shareCard } from "../../../kernel/shareCard";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { useMinuteClock } from "../../../kernel/useMinuteClock";
import type { SitController } from "../application/SitController";
import { malaProgress, sutraById, sutras, tempoIntervalMs, type ChantTempo, type SanctuarySeat, type SutraId } from "../domain/Chanting";
import { badges, breathAt, breathPatterns, breathWords, clock, duration, haloGlow, levels, studyBreakMinutes, type BreathPattern } from "../domain/Meditation";
import { meditationModule } from "../meditation.module";
import { buzz, canHoldScreen } from "./device";
import { DharmaNameSheet } from "./DharmaNameSheet";
import { Halo } from "./Halo";
import { Lotus } from "./Lotus";
import "./meditation.css";
import { SanctuaryHallScene } from "./SanctuaryHallScene";
import { MokugyoMark } from "./SanctuarySeating";
import {
  loadChantChoices, loadChoices, saveChantChoices, saveChoices,
  useMeditationProfile, useRoom, useSanctuarySeats, useSit, useSkew,
} from "./useMeditation";

const tempoCycle: readonly { id: ChantTempo; label: string }[] = [
  { id: "manual", label: t("Tự gõ") },
  { id: "slow", label: t("Chậm") },
  { id: "medium", label: t("Vừa") },
];

/**
 * Inside the Practice Sanctuary (/meditate/session):
 * Renders the illustrated 2.5D Temple Sanctuary (SanctuaryHallScene) with seated monks/practitioners
 * across the 3 rank tiers chanting & meditating together, paired with either the focused Chanting &
 * Buddha Recitation ritual (live sutra switcher + wooden fish + 108-bead mala + Elder bell) or silent breath meditation.
 */
export function SessionPage() {
  const { repository } = useModule(meditationModule);
  const { sit, sound, view } = useSit();
  const navigate = useNavigate();
  const halo = useRef<SVGSVGElement>(null);
  const [naming, setNaming] = useState(false);
  const [pickingSutra, setPickingSutra] = useState(false);
  const [choices, setChoices] = useState(loadChoices);
  const [chantChoices, setChantChoices] = useState(loadChantChoices);
  const [activeSutraId, setActiveSutraId] = useState<SutraId>(() => view.sutra ?? loadChantChoices().sutra);
  const [calm, setCalm] = useState(false);
  const [holding, setHolding] = useState(false);
  const [struck, setStruck] = useState(false);
  const [strikeCount, setStrikeCount] = useState(0);
  const [bellNotice, setBellNotice] = useState<{ key: number; name: string } | null>(null);
  const [bellBusy, setBellBusy] = useState(false);
  const [bellError, setBellError] = useState("");
  const holdTimer = useRef<number | undefined>(undefined);
  const bellTimer = useRef<number | undefined>(undefined);
  const strikeTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => {
    window.clearTimeout(holdTimer.current);
    window.clearTimeout(bellTimer.current);
    window.clearTimeout(strikeTimer.current);
  }, []);

  useEffect(() => {
    if (view.sutra) setActiveSutraId(view.sutra);
  }, [view.sutra]);

  const room = useRoom(view.groupId);
  const sanctuary = useSanctuarySeats(view.groupId);
  const profile = useMeditationProfile();
  const minuteNow = useMinuteClock();
  const pattern = breathPatterns.find(item => item.id === choices.breath) ?? breathPatterns[0];
  const skew = useSkew(sanctuary.data?.length ? sanctuary.data : room.data);
  const isChant = view.kind === "chant";
  const isStudy = view.kind === "study";
  // After a focus session: a rest of five minutes on this device, then one tap into the next session.
  const [restUntil, setRestUntil] = useState<number | null>(null);
  const [restLeft, setRestLeft] = useState(0);
  const sutra = sutraById(activeSutraId);
  const canRingBell = (profile.data?.level ?? 0) >= 7;
  const light = useMemo(() => haloGlow(room.data ?? [], minuteNow, skew), [room.data, minuteNow, skew]);

  // Merge sanctuary seats (practicing + online) and guarantee the signed-in practitioner appears seated inside the hall.
  const hallSeats = useMemo<SanctuarySeat[]>(() => {
    const base: SanctuarySeat[] = sanctuary.data && sanctuary.data.length > 0
      ? sanctuary.data
      : (room.data ?? []).map(member => ({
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
    const hasMe = base.some(seat => seat.isMe);
    if (hasMe || (view.phase !== "sitting" && view.phase !== "paused" && view.phase !== "away")) {
      return base.map(seat => seat.isMe ? {
        ...seat,
        activity: view.phase === "sitting" ? (isChant ? "chant" : "sit") : "paused",
        sutra: isChant ? activeSutraId : null,
        beads: view.beads,
      } : seat);
    }
    const me = profile.data;
    return [
      ...base,
      {
        userId: "me-live",
        name: t("Bạn"),
        avatarUrl: null,
        level: me?.level ?? 0,
        dharmaName: me?.dharmaName ?? null,
        activity: view.phase === "sitting" ? (isChant ? "chant" : "sit") : "paused",
        sutra: isChant ? activeSutraId : null,
        beads: view.beads,
        startedAt: new Date(view.syncedAt || Date.now()).toISOString(),
        liveSince: new Date(view.syncedAt || Date.now()).toISOString(),
        creditedSeconds: view.creditedSeconds,
        plannedSeconds: view.plannedSeconds,
        isMe: true,
        serverNow: new Date().toISOString(),
      },
    ];
  }, [sanctuary.data, room.data, profile.data, view.phase, view.beads, view.syncedAt, view.creditedSeconds, view.plannedSeconds, isChant, activeSutraId]);

  const others = hallSeats.filter(seat => !seat.isMe && (seat.activity === "chant" || seat.activity === "sit")).length;

  // This is the screen whose being in front keeps the sit counting.
  useEffect(() => { sit.setOnScreen(true); void sit.recover(); return () => sit.setOnScreen(false); }, [sit]);

  // Listen for Elder sanctuary bell broadcasts ('meditation-bell') for this room.
  useEffect(() => onRealtimeEvent("meditation-bell", payload => {
    const targetGroup = (payload?.group_id as string | null | undefined) ?? null;
    if (targetGroup !== view.groupId) return;
    const byName = String(payload?.by_name ?? "");
    sound.bell(0.36);
    buzz([18, 45, 18]);
    setBellNotice({ key: Date.now(), name: byName });
    window.clearTimeout(bellTimer.current);
    bellTimer.current = window.setTimeout(() => setBellNotice(null), 4200);
  }), [sound, view.groupId]);

  // Sound follows the session: bowl + ambience for sitting; bowl on start/end for chanting.
  const phase = view.phase;
  useEffect(() => {
    if (phase === "sitting") {
      if (choices.bell) sound.bell(0.3);
      if (!isChant) sound.ambience(choices.sound);
      else sound.quiet();
    } else {
      sound.quiet();
    }
    if (phase === "done") {
      if (choices.bell) sound.bell(0.4);
      buzz([30, 60, 30]);
    }
  }, [phase, isChant, choices.sound, choices.bell, sound]);

  // The rest after a focus session counts down on this device and ends with the bowl.
  useEffect(() => {
    if (restUntil === null) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((restUntil - Date.now()) / 1000));
      setRestLeft(left);
      if (left === 0) { window.clearInterval(timer); sound.bell(0.35); buzz([20, 50, 20]); }
    };
    const timer = window.setInterval(tick, 1000);
    tick();
    return () => window.clearInterval(timer);
  }, [restUntil, sound]);

  // A picture of today's practice for a Story; saved where the browser cannot share files.
  async function shareToday(seconds: number, todaySeconds: number, streak: number) {
    try {
      await shareCard({
        eyebrow: isStudy ? t("Hôm nay tôi đã tập trung") : isChant ? t("Hôm nay tôi đã tụng kinh") : t("Hôm nay tôi đã thiền"),
        title: duration(seconds),
        stats: [[t("cả ngày"), duration(todaySeconds)], [t("ngày liên tiếp"), String(streak)]],
        hue: isStudy ? "#0ea5e9" : "#f59e0b",
      }, "thien-hom-nay");
    } catch { /* nothing to share then */ }
  }

  async function nextStudy() {
    const planned = view.plannedSeconds, group = view.groupId;
    setRestUntil(null);
    sound.unlock();
    sit.dismiss();
    try { await sit.start(planned, group, { kind: "study" }); }
    catch { navigate("/meditate"); }
  }

  const strikeWood = useCallback(() => {
    if (sit.snapshot().phase !== "sitting") return;
    sound.unlock();
    const nextBeads = sit.tapBead(1);
    setStrikeCount(count => count + 1);
    setStruck(true);
    window.clearTimeout(strikeTimer.current);
    strikeTimer.current = window.setTimeout(() => setStruck(false), 140);
    if (chantChoices.woodSound) {
      sound.woodenFish(0.44);
      const progress = malaProgress(nextBeads, sutra.targetBeads);
      if (progress.completedRound) sound.chime(0.28);
    }
    buzz(9);
  }, [sit, sound, chantChoices.woodSound, sutra.targetBeads]);

  // Keyboard Spacebar strikes the wooden fish in chanting mode.
  useEffect(() => {
    if (!isChant || view.phase !== "sitting") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== "Space" || event.repeat) return;
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === "BUTTON" || tag === "A" || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      event.preventDefault();
      strikeWood();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isChant, view.phase, strikeWood]);

  // Optional auto-tempo wooden-fish rhythm in chanting mode.
  useEffect(() => {
    if (!isChant || view.phase !== "sitting") return;
    const intervalMs = tempoIntervalMs(chantChoices.tempo, sutra);
    if (!intervalMs) return;
    let timer: number | null = null;
    const start = () => {
      if (timer === null && !document.hidden) {
        timer = window.setInterval(() => {
          if (!document.hidden) strikeWood();
        }, intervalMs);
      }
    };
    const stop = () => { if (timer !== null) { window.clearInterval(timer); timer = null; } };
    const onVis = () => { if (document.hidden) stop(); else start(); };
    start();
    document.addEventListener("visibilitychange", onVis);
    return () => { stop(); document.removeEventListener("visibilitychange", onVis); };
  }, [isChant, view.phase, chantChoices.tempo, sutra, strikeWood]);

  // Controls gently fade during silent meditation; remain reachable in chanting mode.
  useEffect(() => {
    if (isChant || view.phase !== "sitting") { setCalm(false); return; }
    const timer = window.setTimeout(() => setCalm(true), 4000);
    return () => window.clearTimeout(timer);
  }, [isChant, view.phase, calm]);

  const startHold = () => { setHolding(true); holdTimer.current = window.setTimeout(() => { setHolding(false); buzz(20); void sit.stop(); }, 1200); };
  const cancelHold = () => { setHolding(false); window.clearTimeout(holdTimer.current); };
  const toggleSound = () => {
    if (isChant) {
      const next = { ...chantChoices, woodSound: !chantChoices.woodSound };
      setChantChoices(next);
      saveChantChoices(next);
      sound.unlock();
      return;
    }
    const next = { ...choices, sound: choices.sound === "none" ? "rain" as const : "none" as const };
    setChoices(next);
    saveChoices(next);
    sound.unlock();
  };
  const setTempo = (tempo: ChantTempo) => {
    const next = { ...chantChoices, tempo };
    setChantChoices(next);
    saveChantChoices(next);
    sound.unlock();
  };
  const switchSutra = (id: SutraId) => {
    setActiveSutraId(id);
    const next = { ...chantChoices, sutra: id };
    setChantChoices(next);
    saveChantChoices(next);
    setPickingSutra(false);
  };

  async function ringSanctuaryBell() {
    setBellError("");
    setBellBusy(true);
    sound.unlock();
    try {
      const res = await repository.ringBell(view.groupId);
      sound.bell(0.38);
      buzz([18, 45, 18]);
      setBellNotice({ key: Date.now(), name: res.byName });
      window.clearTimeout(bellTimer.current);
      bellTimer.current = window.setTimeout(() => setBellNotice(null), 4200);
    } catch (error) {
      const msg = errorMessage(error, t("Chưa thỉnh được chuông."));
      setBellError(/bell cooldown/.test(msg) ? t("Đợi 20 giây giữa hai hồi chuông.") : msg);
    } finally {
      setBellBusy(false);
    }
  }

  if (view.phase === "idle" || view.phase === "starting") {
    return <main className="sit-screen grid min-h-dvh place-items-center p-6 text-center">
      <div className="aurora" aria-hidden><i /><i /><i /></div>
      <div className="relative">
        <Lotus open={0.3} className="mx-auto h-40 w-40" />
        <p className="mt-4 text-lg">{view.phase === "starting" ? t("Đang bắt đầu…") : t("Chưa có phiên thiền nào đang diễn ra.")}</p>
        {view.problem && <p role="alert" className="mt-2 text-sm text-rose-200">{view.problem}</p>}
        {view.phase === "idle" && <Link to="/meditate" className="pressable mt-5 inline-flex min-h-12 items-center rounded-full bg-pink-100 px-6 font-bold text-[#3b1230]">{t("Về Thiền")}</Link>}
      </div>
    </main>;
  }

  if (view.phase === "done" && view.summary && isStudy) {
    const summary = view.summary;
    const minutes = Math.round(view.plannedSeconds / 60);
    const resting = restUntil !== null && restLeft > 0;
    return <main className="sit-screen grid min-h-dvh place-items-center p-6 text-center">
      <div className="aurora" aria-hidden><i /><i /><i /></div>
      <section aria-label={t("Kết quả phiên tập trung")} className="relative w-full max-w-sm">
        <Lotus open={1} bloom={1} className="animate-pop mx-auto h-40 w-40" />
        <h1 className="mt-2 text-xl font-bold">{summary.completed ? t("Một phiên tập trung trọn vẹn.") : t("Tập trung được chừng nào hay chừng ấy.")}</h1>
        <p className="mt-3 text-5xl font-black tabular-nums">{duration(summary.creditedSeconds)}</p>
        <p className="mt-1 text-sm text-pink-100/85">{t("Hôm nay {0} · chuỗi {1} ngày", duration(summary.todaySeconds), summary.streak)}</p>
        {resting
          ? <p role="timer" aria-live="off" className="mt-6 rounded-2xl bg-white/10 p-4"><span className="block text-xs font-bold uppercase tracking-wider text-sky-100">{t("Đang nghỉ")}</span><b className="text-3xl tabular-nums">{clock(restLeft)}</b></p>
          : restUntil !== null && <p role="status" className="mt-6 rounded-2xl bg-sky-200/20 p-3 font-bold text-sky-50">{t("Hết giờ nghỉ. Sẵn sàng cho phiên tiếp.")}</p>}
        <div className="mt-6 grid gap-2">
          {restUntil === null && <button type="button" onClick={() => { setRestUntil(Date.now() + studyBreakMinutes * 60_000); setRestLeft(studyBreakMinutes * 60); }}
            className="pressable min-h-12 rounded-full bg-white/10 font-bold">{t("Nghỉ {0} phút", studyBreakMinutes)}</button>}
          <button type="button" onClick={() => void nextStudy()} className="pressable min-h-12 rounded-full bg-sky-200 font-black text-[#1f1524]">{t("Vào phiên tiếp · {0} phút", minutes)}</button>
          <button type="button" onClick={() => void shareToday(summary.creditedSeconds, summary.todaySeconds, summary.streak)} className="pressable inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-white/10 font-bold"><Share2 size={17} aria-hidden="true" /> {t("Chia sẻ lên Story")}</button>
          <button type="button" onClick={() => { sit.dismiss(); navigate("/meditate"); }} className="pressable min-h-12 rounded-full font-bold text-pink-100">{t("Xong")}</button>
        </div>
      </section>
    </main>;
  }

  if (view.phase === "done" && view.summary) {
    const summary = view.summary;
    const climbed = summary.rankBefore && summary.rankAfter && summary.rankAfter < summary.rankBefore ? summary.rankBefore - summary.rankAfter : 0;
    const earnedTreeTicket = summary.levelAfter > summary.levelBefore || summary.newBadges.some(b => b.startsWith("streak_"));
    return <main className="sit-screen grid min-h-dvh place-items-center p-6 text-center">
      <div className="aurora" aria-hidden><i /><i /><i /></div>
      <section aria-label={t("Kết quả phiên thiền")} className="relative w-full max-w-sm">
        {summary.levelAfter > summary.levelBefore
          ? <Halo glow={1} label={t("Hào quang")} className="animate-pop mx-auto h-48 w-48" />
          : <Lotus open={1} bloom={1} className="animate-pop mx-auto h-44 w-44" />}
        <h1 className="mt-2 text-xl font-bold">
          {isChant
            ? (summary.completed ? t("Khóa kinh viên mãn. Nguyện hồi hướng công đức lành.") : t("Tâm thành một nén hương, cảm ơn bạn đã hành trì."))
            : (summary.completed ? t("Trọn vẹn. Cảm ơn bạn đã dành thời gian cho mình.") : t("Một khoảng lặng vẫn là một khoảng lặng."))}
        </h1>
        <p className="mt-3 text-5xl font-black tabular-nums">{duration(summary.creditedSeconds)}</p>
        {isChant && view.beads > 0 && <p className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-amber-300/15 px-3 py-1 text-xs font-bold text-amber-200">
          <MokugyoMark className="size-3.5" /> {sutra.title} · {t("{0} biến", view.beads)}
        </p>}
        <div className="mt-5 grid grid-cols-3 gap-2 text-sm">
          <p className="rounded-2xl bg-white/10 p-3"><span className="block text-xs text-pink-100/80">{t("Hôm nay")}</span><b>{duration(summary.todaySeconds)}</b></p>
          <p className="rounded-2xl bg-white/10 p-3"><span className="block text-xs text-pink-100/80">{t("Chuỗi ngày")}</span><b>{summary.streak}</b></p>
          <p className="rounded-2xl bg-white/10 p-3"><span className="block text-xs text-pink-100/80">{t("Hạng hôm nay")}</span><b>{summary.rankAfter ? `#${summary.rankAfter}` : "—"}{climbed ? <span className="ml-1 text-emerald-300">↑{climbed}</span> : null}</b></p>
        </div>
        {summary.levelAfter > summary.levelBefore && <section aria-label={t("Lên bậc")} className="animate-pop mt-4 rounded-2xl bg-amber-300/15 p-4">
          <p className="text-xs font-bold uppercase tracking-wider text-amber-200">{levels[summary.levelAfter].rite}</p>
          <p className="mt-1 text-lg font-black text-amber-50">{levels[summary.levelAfter].line}</p>
        </section>}
        {earnedTreeTicket && <Link to="/meditate/tree" onClick={() => sit.dismiss()}
          className="pressable mt-3 inline-flex min-h-12 w-full items-center justify-center rounded-full bg-emerald-400/20 px-4 text-sm font-bold text-emerald-100 ring-1 ring-emerald-300/40">
          {t("Ghé Cây Cổ Thụ treo điều ước mới")}
        </Link>}
        {summary.needsName && <button type="button" onClick={() => setNaming(true)}
          className="pressable mt-3 inline-flex min-h-12 w-full items-center justify-center rounded-full bg-amber-300 font-black text-[#3b1230]">{t("Chọn pháp danh")}</button>}
        {summary.newBadges.length > 0 && <ul aria-label={t("Huy hiệu mới")} className="mt-4 flex flex-wrap justify-center gap-2">
          {summary.newBadges.map(badge => <li key={badge} className="animate-pop rounded-full bg-amber-300/20 px-3 py-1.5 text-sm font-bold text-amber-100">{badges[badge]?.emoji} {badges[badge]?.label ?? badge}</li>)}
        </ul>}
        <button type="button" onClick={() => void shareToday(summary.creditedSeconds, summary.todaySeconds, summary.streak)}
          className="pressable mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-white/10 font-bold"><Share2 size={17} aria-hidden="true" /> {t("Chia sẻ lên Story")}</button>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Link to="/meditate/board" onClick={() => sit.dismiss()} className="pressable inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-white/10 font-bold"><Trophy size={17} /> {t("Xếp hạng")}</Link>
          <button type="button" onClick={() => { sit.dismiss(); navigate("/meditate"); }} className="pressable min-h-12 rounded-full bg-pink-100 font-bold text-[#3b1230]">{t("Xong")}</button>
        </div>
      </section>
      {naming && <DharmaNameSheet onClose={() => setNaming(false)} />}
    </main>;
  }

  const lineIndex = sutra.lines.length ? view.beads % sutra.lines.length : 0;
  const prevLine = view.beads > 0 ? sutra.lines[(lineIndex - 1 + sutra.lines.length) % sutra.lines.length] : "";
  const currLine = sutra.lines[lineIndex] ?? "";
  const nextLine = sutra.lines[(lineIndex + 1) % sutra.lines.length] ?? "";
  const mala = malaProgress(view.beads, sutra.targetBeads);
  const soundOn = isChant ? chantChoices.woodSound : choices.sound !== "none";

  return <main className="sit-screen relative grid min-h-dvh select-none grid-rows-[auto_1fr_auto] overflow-x-hidden px-3.5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] sm:px-6"
    onPointerDown={() => setCalm(false)}
    onFocusCapture={() => setCalm(false)}>
    <div className="aurora" aria-hidden><i /><i /><i /></div>
    {bellNotice && <div key={bellNotice.key} className="bell-wave-ring" aria-hidden />}

    <header className={`sit-fade relative z-[2] mx-auto flex w-full max-w-2xl items-center justify-between gap-2 ${calm ? "sit-hidden" : ""}`}>
      <Link to="/meditate" aria-label={t("Về Thiền (tạm dừng)")} className="pressable grid size-11 shrink-0 place-items-center rounded-full bg-white/10"><ArrowLeft size={20} /></Link>

      {isChant ? (
        <button type="button" onClick={() => setPickingSutra(true)}
          aria-label={t("Đổi khóa kinh hoặc niệm Phật")}
          className="pressable inline-flex min-h-11 min-w-0 max-w-full items-center gap-1.5 rounded-full bg-white/10 px-3.5 text-xs font-bold text-amber-50 sm:text-sm">
          <BookOpen size={15} className="shrink-0 text-amber-200" aria-hidden />
          <span className="truncate">{sutra.title}</span>
          <span className="shrink-0 text-xs text-amber-200/90">· {t("Đổi bài")}</span>
        </button>
      ) : (
        <span className="inline-flex min-h-11 min-w-0 max-w-full items-center gap-1.5 rounded-full bg-white/10 px-3.5 text-xs font-semibold sm:text-sm">
          <span className="truncate">{view.groupId ? t("Chánh điện nhóm") : t("Chánh điện chung")}</span>
          {others > 0 && <span className="shrink-0 text-pink-100/85">· {t("{0} người cùng thiền", others)}</span>}
        </span>
      )}

      <div className="flex shrink-0 items-center gap-1.5">
        {canRingBell && view.phase === "sitting" && <button type="button" disabled={bellBusy} onClick={() => void ringSanctuaryBell()}
          aria-label={t("Thỉnh chuông Chánh điện")}
          className="pressable inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-amber-300/20 px-3 text-xs font-bold text-amber-100 ring-1 ring-amber-300/45 disabled:opacity-50">
          <Bell size={16} aria-hidden /> <span className="hidden sm:inline">{t("Thỉnh chuông")}</span>
        </button>}
        <button type="button" onClick={toggleSound}
          aria-label={isChant ? (soundOn ? t("Tắt tiếng mõ") : t("Bật tiếng mõ")) : (soundOn ? t("Tắt âm thanh nền") : t("Bật âm thanh nền"))}
          className="pressable grid size-11 shrink-0 place-items-center rounded-full bg-white/10">
          {soundOn ? <Volume2 size={19} /> : <VolumeX size={19} />}
        </button>
      </div>
    </header>

    {/* Centerpiece: Illustrated 2.5D Temple Sanctuary + Active Ritual Controls */}
    <div className="relative z-[1] mx-auto my-2 flex w-full max-w-2xl flex-col items-center justify-center gap-3">
      {bellNotice && <p role="status" className="animate-pop inline-flex items-center gap-1.5 rounded-full bg-amber-300/20 px-3.5 py-1 text-xs font-bold text-amber-100 ring-1 ring-amber-200/40">
        <Bell size={14} aria-hidden /> {bellNotice.name ? t("{0} vừa thỉnh chuông Chánh điện", bellNotice.name) : t("Tiếng chuông Chánh điện vừa ngân vang")}
      </p>}
      {bellError && <p role="status" className="text-xs text-rose-200">{bellError}</p>}

      {/* Illustrated 2.5D Sanctuary Hall with Seated Monks by Rank */}
      <div className="w-full">
        <SanctuaryHallScene
          seats={hallSeats}
          glow={light.glow}
          sittingCount={light.sitting}
          now={minuteNow}
          skew={skew}
          haloRef={!isChant ? halo : undefined}
          liveHalo={!isChant}
          compact={isChant}
          regionLabel={t("Cùng thiền")}
        />
      </div>

      {isChant ? (
        <section aria-label={t("Phiên tụng kinh")} className="flex w-full max-w-lg flex-col items-center gap-3 text-center">
          {/* Timer + 108-bead mala status strip */}
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs">
            <SessionTimer sit={sit} plannedSeconds={view.plannedSeconds} active={view.phase === "sitting"} mode="chant" />
            <span className="font-bold tabular-nums text-amber-200">
              {t("Tràng hạt {0}/{1}", mala.completedRound ? mala.cycle : mala.inRound, mala.cycle)}
              {mala.rounds > 0 ? ` · ${t("Vòng {0}", mala.rounds)}` : ""}
            </span>
          </div>

          {/* Focused 3-line scripture reader */}
          <div aria-live="polite" className="w-full rounded-[var(--r-xl)] border-2 border-amber-200/30 bg-white/[0.06] px-4 py-3.5 sm:px-5 sm:py-4">
            <p className="min-h-4 text-xs text-pink-100/75">{prevLine}</p>
            <p className="my-1.5 text-lg font-bold leading-8 text-amber-50 sm:text-xl">{currLine}</p>
            <p className="min-h-4 text-xs text-pink-100/80">{nextLine}</p>
          </div>

          {/* Interactive Wooden Fish + Tempo toggles */}
          <div className="flex flex-wrap items-center justify-center gap-4">
            <button type="button" onClick={strikeWood}
              data-struck={struck ? "true" : undefined}
              aria-label={t("Gõ mõ chuyển câu kinh")}
              className="mokugyo-btn">
              {strikeCount > 0 && <span key={strikeCount} className="mokugyo-ripple" aria-hidden />}
              <WoodenFishArt />
            </button>
            <div className="flex flex-col items-start gap-2">
              <div role="group" aria-label={t("Nhịp gõ mõ")} className="flex gap-1.5">
                {tempoCycle.map(item => <button key={item.id} type="button" aria-pressed={chantChoices.tempo === item.id}
                  onClick={() => setTempo(item.id)}
                  className={`pressable min-h-11 rounded-full px-3.5 text-xs font-bold ${chantChoices.tempo === item.id ? "bg-amber-200 text-[#1f1524]" : "bg-white/10 text-pink-100/85"}`}>
                  {item.label}
                </button>)}
              </div>
              <p className="text-xs text-amber-100/80">{t("Chạm mõ · Space")}</p>
            </div>
          </div>
          {view.problem && <p role="status" className="text-xs text-rose-200">{t("Đang thử kết nối lại…")}</p>}
        </section>
      ) : (
        <section aria-label={isStudy ? t("Phiên tập trung") : t("Phiên thiền")} className="text-center">
          {isStudy
            ? <p className="mb-3 text-sm font-semibold text-sky-100">{t("Úp điện thoại xuống. Ứng dụng giữ giờ cho bạn.")}</p>
            : <BreathCue sit={sit} pattern={pattern} haloRef={halo} active={view.phase === "sitting"} />}
          <SessionTimer sit={sit} plannedSeconds={view.plannedSeconds} active={view.phase === "sitting"} mode="sit" />
          {view.problem && <p role="status" className="mt-2 text-xs text-rose-200">{t("Đang thử kết nối lại…")}</p>}
        </section>
      )}
    </div>

    <footer className={`sit-fade relative z-[2] grid justify-items-center gap-2 ${calm ? "sit-hidden" : ""}`}>
      {!canHoldScreen() && <p className="max-w-xs text-center text-xs text-pink-100/80">{t("Máy này không tự giữ màn hình sáng. Hãy đặt Tự động khóa thành Không bao giờ trong lúc thiền, nếu không phiên sẽ tạm dừng khi màn hình tắt.")}</p>}
      <button type="button" onPointerDown={startHold} onPointerUp={cancelHold} onPointerLeave={cancelHold} onPointerCancel={cancelHold}
        onContextMenu={event => event.preventDefault()}
        onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); void sit.stop(); } }}
        className={`relative grid size-20 place-items-center rounded-full bg-white/10 text-xs font-bold ${holding ? "holding" : ""}`} aria-label={t("Giữ để kết thúc")}>
        <svg viewBox="0 0 80 80" className="absolute inset-0 -rotate-90" aria-hidden><circle cx="40" cy="40" r="37" fill="none" stroke="rgb(255 255 255 / .9)" strokeWidth="3" pathLength={1} className="hold-ring" /></svg>
        {t("Giữ để kết thúc")}
      </button>
    </footer>

    {/* In-session quick scripture / Buddha recitation switcher */}
    {pickingSutra && <DialogPanel open onOpenChange={open => { if (!open) setPickingSutra(false); }} size="sm"
      title={t("Đổi bài kinh")}
      description={t("Đổi bài không ngắt phiên.")}>
      <div className="space-y-2">
        {sutras.map(item => {
          const active = item.id === activeSutraId;
          return <button key={item.id} type="button" aria-pressed={active} onClick={() => switchSutra(item.id)}
            className={`pressable flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl border-2 px-4 py-3 text-left ${active ? "border-amber-500 bg-[var(--warn-bg)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
            <span className="min-w-0">
              <b className="block text-sm font-extrabold text-[var(--ink)]">{item.title}</b>
              <small className="block text-xs text-[var(--muted)]">{item.subtitle}</small>
            </span>
            {active && <span className="shrink-0 rounded-full bg-amber-400 px-2.5 py-0.5 text-xs font-bold text-[#1f1524]">{t("Đang đọc")}</span>}
          </button>;
        })}
      </div>
    </DialogPanel>}

    {(view.phase === "away" || view.phase === "paused") && <div role="dialog" aria-modal="true" aria-label={t("Phiên thiền đang tạm dừng")} className="absolute inset-0 z-10 grid place-items-center bg-black/60 p-6">
      <div className="w-full max-w-sm rounded-[var(--r-xl)] border border-[var(--border)] bg-[var(--surface)] p-6 text-center text-[var(--ink)] shadow-[var(--e3)]">
        <h2 className="text-xl font-bold">{t("Bạn đã rời khỏi phiên thiền")}</h2>
        <p className="mt-2 text-sm text-[var(--muted)]">{t("Thời gian vẫn được tính đến hết phiên bạn đã chọn. Tiếp tục khi bạn sẵn sàng.")}</p>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => void sit.stop()} className="pressable min-h-12 rounded-full border border-[var(--border)] bg-[var(--soft)] font-bold">{t("Kết thúc")}</button>
          <button type="button" onClick={() => { if (choices.sound !== "none" || choices.bell || isChant) sound.unlock(); void sit.resume(); }} className="pressable min-h-12 rounded-full bg-[var(--ink)] font-bold text-[var(--paper)]">{t("Tiếp tục")}</button>
        </div>
      </div>
    </div>}
  </main>;
}

/** Isolated 1-second session clock so SessionPage and the SVG Sanctuary scene never re-render every 1000ms. */
function SessionTimer({ sit, plannedSeconds, active, mode }: {
  sit: SitController;
  plannedSeconds: number;
  active: boolean;
  mode: "chant" | "sit";
}) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    let timer: number | null = null;
    const start = () => {
      if (timer === null && !document.hidden) {
        timer = window.setInterval(() => setTick(value => value + 1), 1000);
      }
    };
    const stop = () => {
      if (timer !== null) { window.clearInterval(timer); timer = null; }
    };
    const onVisibility = () => {
      if (document.hidden) stop();
      else { setTick(value => value + 1); start(); }
    };
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => { stop(); document.removeEventListener("visibilitychange", onVisibility); };
  }, [active]);

  const elapsed = sit.elapsed();
  const left = Math.max(0, plannedSeconds - elapsed);

  if (mode === "chant") {
    return <span className="text-xl font-black tabular-nums text-amber-50" aria-label={t("Còn lại {0}", clock(left))}>{clock(left)}</span>;
  }
  return <>
    <p className="mt-1 text-5xl font-black tabular-nums tracking-tight sm:text-6xl" aria-label={t("Còn lại {0}", clock(left))}>{clock(left)}</p>
    <p className="mt-1 text-sm text-pink-100/80">{t("Đã thiền {0}", clock(elapsed))}</p>
  </>;
}

/** Isolated breath cue & halo rAF driver: skips rAF completely under reduced-motion or lite performance mode. */
function BreathCue({ sit, pattern, haloRef, active }: {
  sit: SitController;
  pattern: BreathPattern;
  haloRef: RefObject<SVGSVGElement | null>;
  active: boolean;
}) {
  const [breathWord, setBreathWord] = useState("");

  useEffect(() => {
    if (!active) {
      haloRef.current?.style.setProperty("--breath", "0");
      setBreathWord("");
      return;
    }
    const staticMode = typeof window !== "undefined" && (
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      document.documentElement.dataset.perf === "lite"
    );
    let frame = 0;
    let pollTimer: number | null = null;
    let lastWord = "";

    const updateCue = (animateHalo: boolean) => {
      const breath = breathAt(pattern, sit.elapsed());
      if (animateHalo) haloRef.current?.style.setProperty("--breath", String(breath.open));
      const word = breath.step ? breathWords[breath.step] : "";
      if (word !== lastWord) {
        lastWord = word;
        setBreathWord(word);
        if (word) buzz(8);
      }
    };

    if (staticMode) {
      haloRef.current?.style.setProperty("--breath", "0.35");
      const startStatic = () => {
        if (document.hidden) return;
        updateCue(false);
        if (pollTimer === null) pollTimer = window.setInterval(() => { if (!document.hidden) updateCue(false); }, 500);
      };
      const stopStatic = () => {
        if (pollTimer !== null) { window.clearInterval(pollTimer); pollTimer = null; }
      };
      const onVisibility = () => { if (document.hidden) stopStatic(); else startStatic(); };
      startStatic();
      document.addEventListener("visibilitychange", onVisibility);
      return () => { stopStatic(); document.removeEventListener("visibilitychange", onVisibility); };
    }

    const run = () => {
      if (document.hidden) return;
      updateCue(true);
      frame = requestAnimationFrame(run);
    };
    const startRaf = () => {
      if (!document.hidden && !frame) frame = requestAnimationFrame(run);
    };
    const stopRaf = () => {
      if (frame) { cancelAnimationFrame(frame); frame = 0; }
    };
    const onVisibility = () => {
      if (document.hidden) stopRaf();
      else { updateCue(true); startRaf(); }
    };
    startRaf();
    document.addEventListener("visibilitychange", onVisibility);
    return () => { stopRaf(); document.removeEventListener("visibilitychange", onVisibility); };
  }, [active, pattern, sit, haloRef]);

  return <p aria-live="polite" className="h-7 text-lg font-medium text-pink-100/90">{breathWord}</p>;
}

const WoodenFishArt = memo(function WoodenFishArt() {
  const uid = useId();
  const bodyId = `${uid}-wood-body`;
  return <svg viewBox="0 0 72 72" className="size-14" aria-hidden>
    <defs>
      <radialGradient id={bodyId} cx="38%" cy="32%" r="65%">
        <stop offset="0%" stopColor="#d97706" />
        <stop offset="60%" stopColor="#92400e" />
        <stop offset="100%" stopColor="#451a03" />
      </radialGradient>
    </defs>
    <path d="M13 40 C13 24 23 15 37 15 C51 15 60 24 60 37 C60 50 50 58 36 58 C22 58 13 51 13 40 Z"
      fill={`url(#${bodyId})`} stroke="#fcd34d" strokeOpacity="0.65" strokeWidth="1.6" />
    <path d="M27 38 H58" stroke="#270e02" strokeWidth="4.2" strokeLinecap="round" />
    <circle cx="25" cy="38" r="4.2" fill="#270e02" />
    <path d="M22 25 C28 21 38 20 46 23" fill="none" stroke="#fef3c7" strokeOpacity="0.4" strokeWidth="1.6" strokeLinecap="round" />
  </svg>;
});
