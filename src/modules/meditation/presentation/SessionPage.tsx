import { ArrowLeft, Flame, Sparkles, Trophy, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { badges, breathAt, breathPatterns, breathWords, clock, duration, haloGlow, levels, meditationName, memberSeconds, sharedRoom } from "../domain/Meditation";
import { meditationModule } from "../meditation.module";
import { buzz, canHoldScreen } from "./device";
import { DharmaNameSheet } from "./DharmaNameSheet";
import { Halo } from "./Halo";
import { Lotus } from "./Lotus";
import { RankAvatar } from "./rank";
import { loadChoices, saveChoices, useRoom, useSit, useSkew } from "./useMeditation";

/**
 * The sit itself, full screen and dark: the Buddha's light of the room breathes with the chosen breath and is as
 * bright as the time everyone in the room has sat; the others sitting are a row below. The controls fade after a
 * few seconds and come back with a tap. Leaving this screen or the app pauses the sit.
 */
export function SessionPage() {
  const { sound } = useModule(meditationModule);
  const { sit, view } = useSit();
  const navigate = useNavigate();
  const halo = useRef<SVGSVGElement>(null);
  const [naming, setNaming] = useState(false);
  const [choices, setChoices] = useState(loadChoices);
  const [calm, setCalm] = useState(false);
  const [breathWord, setBreathWord] = useState("");
  const [, setTick] = useState(0);
  const [holding, setHolding] = useState(false);
  const holdTimer = useRef<number | undefined>(undefined);
  const room = useRoom(view.groupId);
  const pattern = breathPatterns.find(item => item.id === choices.breath) ?? breathPatterns[0];
  const skew = useSkew(room.data);
  const together = (room.data ?? []).filter(member => !member.isMe).sort((a, b) => Number(b.state === "focus") - Number(a.state === "focus"));
  const others = together.filter(member => member.state === "focus").length;
  const light = haloGlow(room.data ?? [], Date.now(), skew);

  // This is the screen whose being in front keeps the sit counting.
  useEffect(() => { sit.setOnScreen(true); void sit.recover(); return () => sit.setOnScreen(false); }, [sit]);

  // Sound follows the sit: a bowl and the ambience while sitting, quiet otherwise, a bowl at the end.
  const phase = view.phase;
  useEffect(() => {
    if (phase === "sitting") { if (choices.bell) sound.bell(0.3); sound.ambience(choices.sound); }
    else sound.quiet();
    if (phase === "done") { if (choices.bell) sound.bell(0.4); buzz([30, 60, 30]); }
  }, [phase, choices.sound, choices.bell, sound]);

  // The breath drives the light every frame through a CSS variable; React draws the words once a step.
  useEffect(() => {
    let frame = 0, lastWord = "";
    const run = () => {
      const seconds = sit.elapsed();
      const breath = breathAt(pattern, seconds);
      halo.current?.style.setProperty("--breath", String(view.phase === "sitting" ? breath.open : 0));
      const word = view.phase === "sitting" && breath.step ? breathWords[breath.step] : "";
      if (word !== lastWord) { lastWord = word; setBreathWord(word); if (word) buzz(8); }
      frame = requestAnimationFrame(run);
    };
    frame = requestAnimationFrame(run);
    const clockTimer = window.setInterval(() => setTick(value => value + 1), 1000);
    return () => { cancelAnimationFrame(frame); window.clearInterval(clockTimer); };
  }, [sit, pattern, view.phase, view.plannedSeconds]);

  // The controls step back after four quiet seconds; a tap brings them back.
  useEffect(() => {
    if (view.phase !== "sitting") { setCalm(false); return; }
    const timer = window.setTimeout(() => setCalm(true), 4000);
    return () => window.clearTimeout(timer);
  }, [view.phase, calm]);

  const startHold = () => { setHolding(true); holdTimer.current = window.setTimeout(() => { setHolding(false); buzz(20); void sit.stop(); }, 1200); };
  const cancelHold = () => { setHolding(false); window.clearTimeout(holdTimer.current); };
  const toggleSound = () => { const next = { ...choices, sound: choices.sound === "none" ? "rain" as const : "none" as const }; setChoices(next); saveChoices(next); sound.unlock(); };

  const left = Math.max(0, view.plannedSeconds - sit.elapsed());
  const roomPath = `/meditate/room/${view.groupId ?? sharedRoom}`;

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

  if (view.phase === "done" && view.summary) {
    const summary = view.summary;
    const climbed = summary.rankBefore && summary.rankAfter && summary.rankAfter < summary.rankBefore ? summary.rankBefore - summary.rankAfter : 0;
    return <main className="sit-screen grid min-h-dvh place-items-center p-6 text-center">
      <div className="aurora" aria-hidden><i /><i /><i /></div>
      <section aria-label={t("Kết quả phiên thiền")} className="relative w-full max-w-sm">
        {summary.levelAfter > summary.levelBefore
          ? <Halo glow={1} label={t("Hào quang")} className="animate-pop mx-auto h-48 w-48" />
          : <Lotus open={1} bloom={1} className="animate-pop mx-auto h-44 w-44" />}
        <h1 className="mt-2 text-xl font-bold">{summary.completed ? t("Trọn vẹn. Cảm ơn bạn đã dành thời gian cho mình.") : t("Một khoảng lặng vẫn là một khoảng lặng.")}</h1>
        <p className="mt-3 text-5xl font-black tabular-nums">{duration(summary.creditedSeconds)}</p>
        <div className="mt-5 grid grid-cols-3 gap-2 text-sm">
          <p className="rounded-2xl bg-white/10 p-3"><span className="block text-xs text-pink-100/70">{t("Hôm nay")}</span><b>{duration(summary.todaySeconds)}</b></p>
          <p className="rounded-2xl bg-white/10 p-3"><span className="block text-xs text-pink-100/70">{t("Chuỗi ngày")}</span><b className="inline-flex items-center gap-1"><Flame size={14} className="text-orange-400" />{summary.streak}</b></p>
          <p className="rounded-2xl bg-white/10 p-3"><span className="block text-xs text-pink-100/70">{t("Hạng hôm nay")}</span><b>{summary.rankAfter ? `#${summary.rankAfter}` : "—"}{climbed ? <span className="ml-1 text-emerald-300">↑{climbed}</span> : null}</b></p>
        </div>
        {summary.levelAfter > summary.levelBefore && <section aria-label={t("Lên bậc")} className="animate-pop mt-4 rounded-2xl bg-amber-300/15 p-4">
          <p className="text-xs font-bold uppercase tracking-wider text-amber-200">{levels[summary.levelAfter].rite}</p>
          <p className="mt-1 text-lg font-black text-amber-50">{summary.levelAfter === 1 ? t("Bạn đã quy y, trở thành Phật tử.") : summary.levelAfter === 2 ? t("Đủ 10 giờ thiền: bạn được vào tu.") : t("Đủ 100 giờ thiền: bạn lên Đại đức.")}</p>
        </section>}
        {summary.needsName && <button type="button" onClick={() => setNaming(true)}
          className="pressable mt-3 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-amber-300 font-black text-[#3b1230]"><Sparkles size={18} /> {t("Chọn pháp danh")}</button>}
        {summary.newBadges.length > 0 && <ul aria-label={t("Huy hiệu mới")} className="mt-4 flex flex-wrap justify-center gap-2">
          {summary.newBadges.map(badge => <li key={badge} className="animate-pop rounded-full bg-amber-300/20 px-3 py-1.5 text-sm font-bold text-amber-100">{badges[badge]?.emoji} {badges[badge]?.label ?? badge}</li>)}
        </ul>}
        <div className="mt-6 grid grid-cols-2 gap-2">
          <Link to="/meditate/board" onClick={() => sit.dismiss()} className="pressable inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-white/10 font-bold"><Trophy size={17} /> {t("Xếp hạng")}</Link>
          <button type="button" onClick={() => { sit.dismiss(); navigate("/meditate"); }} className="pressable min-h-12 rounded-full bg-pink-100 font-bold text-[#3b1230]">{t("Xong")}</button>
        </div>
      </section>
      {naming && <DharmaNameSheet onClose={() => setNaming(false)} />}
    </main>;
  }

  return <main className="sit-screen relative grid min-h-dvh select-none grid-rows-[auto_1fr_auto_auto] p-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]"
    onPointerDown={() => setCalm(false)}>
    <div className="aurora" aria-hidden><i /><i /><i /></div>
    <header className={`sit-fade relative flex items-center justify-between gap-3 ${calm ? "sit-hidden" : ""}`}>
      <Link to="/meditate" aria-label={t("Về Thiền (tạm dừng)")} className="pressable grid size-11 place-items-center rounded-full bg-white/10"><ArrowLeft size={20} /></Link>
      <Link to={roomPath} className="rounded-full bg-white/10 px-3 py-1.5 text-sm">{view.groupId ? t("Phòng nhóm") : t("Phòng chung")}{others ? ` · ${t("{0} người cùng thiền", others)}` : ""}</Link>
      <button type="button" onClick={toggleSound} aria-label={choices.sound === "none" ? t("Bật âm thanh nền") : t("Tắt âm thanh nền")} className="pressable grid size-11 place-items-center rounded-full bg-white/10">
        {choices.sound === "none" ? <VolumeX size={19} /> : <Volume2 size={19} />}
      </button>
    </header>

    <section aria-label={t("Phiên thiền")} className="relative grid place-items-center text-center">
      <div>
        <Halo ref={halo} live glow={light.glow} label={t("Hào quang · {0} người đang thiền", light.sitting)} className="mx-auto h-[min(62vmin,20rem)] w-[min(62vmin,20rem)]" />
        <p aria-live="polite" className="h-7 text-lg font-medium text-pink-100/90">{breathWord}</p>
        <p className="mt-2 text-6xl font-black tabular-nums tracking-tight" aria-label={t("Còn lại {0}", clock(left))}>{clock(left)}</p>
        <p className="mt-1 text-sm text-pink-100/60">{t("Đã thiền {0}", clock(sit.elapsed()))}</p>
        {view.problem && <p role="status" className="mt-2 text-xs text-rose-200">{t("Đang thử kết nối lại…")}</p>}
      </div>
    </section>

    {together.length > 0 && <section aria-label={t("Cùng thiền")} className="relative mx-auto mb-3 w-full max-w-sm opacity-80">
      <ul className="flex justify-center gap-3 overflow-hidden">
        {together.slice(0, 8).map(member => <li key={member.userId} className={`flex w-14 shrink-0 flex-col items-center gap-1 text-center ${member.state === "focus" ? "" : "opacity-50"}`}>
          <RankAvatar name={member.name} src={member.avatarUrl} level={member.level} className="size-9" />
          <span className="w-full truncate text-[10px]">{meditationName(member)}</span>
          <span className="text-[10px] tabular-nums text-pink-100/70">{member.state === "focus" ? clock(memberSeconds(member, Date.now(), skew)) : t("tạm dừng")}</span>
        </li>)}
        {together.length > 8 && <li className="grid size-9 place-items-center rounded-full bg-white/10 text-xs font-bold">+{together.length - 8}</li>}
      </ul>
    </section>}

    <footer className={`sit-fade relative grid justify-items-center gap-3 ${calm ? "sit-hidden" : ""}`}>
      {!canHoldScreen() && <p className="max-w-xs text-center text-xs text-pink-100/60">{t("Máy này không tự giữ màn hình sáng. Hãy đặt Tự động khóa thành Không bao giờ trong lúc thiền, nếu không phiên sẽ tạm dừng khi màn hình tắt.")}</p>}
      <button type="button" onPointerDown={startHold} onPointerUp={cancelHold} onPointerLeave={cancelHold} onPointerCancel={cancelHold}
        onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); void sit.stop(); } }}
        className={`relative grid size-20 place-items-center rounded-full bg-white/10 text-xs font-bold ${holding ? "holding" : ""}`} aria-label={t("Giữ để kết thúc")}>
        <svg viewBox="0 0 80 80" className="absolute inset-0 -rotate-90" aria-hidden><circle cx="40" cy="40" r="37" fill="none" stroke="rgb(255 255 255 / .9)" strokeWidth="3" pathLength={1} className="hold-ring" /></svg>
        {t("Giữ để kết thúc")}
      </button>
    </footer>

    {(view.phase === "away" || view.phase === "paused") && <div role="dialog" aria-modal="true" aria-label={t("Phiên thiền đang tạm dừng")} className="absolute inset-0 z-10 grid place-items-center bg-black/60 p-6">
      <div className="glass-sheet w-full max-w-sm rounded-[var(--r-xl)] p-6 text-center text-[var(--ink)]">
        <h2 className="text-xl font-bold">{t("Bạn đã rời khỏi phiên thiền")}</h2>
        <p className="mt-2 text-sm text-[var(--muted)]">{t("Thời gian rời app không được tính. Tiếp tục khi bạn sẵn sàng.")}</p>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => void sit.stop()} className="pressable min-h-12 rounded-full bg-[var(--soft)] font-bold">{t("Kết thúc")}</button>
          <button type="button" onClick={() => { if (choices.sound !== "none" || choices.bell) sound.unlock(); void sit.resume(); }} className="pressable min-h-12 rounded-full bg-[var(--ink)] font-bold text-[var(--paper)]">{t("Tiếp tục")}</button>
        </div>
      </div>
    </div>}
  </main>;
}
