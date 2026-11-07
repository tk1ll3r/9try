import { Crown, Flame, Moon, Play, Trophy, Users } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";
import { useModule, useRegistry } from "../../../kernel/session";
import { warmHandlers } from "../../../kernel/module";
import { Avatar } from "../../../kernel/ui/Avatar";
import { useMyGroups } from "../../groups";
import { allLengths, breathPatterns, clock, duration, quickLengths, sharedRoom } from "../domain/Meditation";
import { meditationModule } from "../meditation.module";
import { buzz } from "./device";
import { Lotus } from "./Lotus";
import { loadChoices, saveChoices, useMeditationProfile, useRoom, useSit, type SitChoices } from "./useMeditation";

/** Thiền: start a sit in one tap, see who sits now, and where you stand. */
export function MeditatePage() {
  const { sound } = useModule(meditationModule);
  const { sit, view } = useSit();
  const { routes } = useRegistry();
  const navigate = useNavigate();
  const [choices, setChoices] = useState<SitChoices>(loadChoices);
  const [room, setRoom] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const shared = useRoom(null);
  const groups = useMyGroups();
  const profile = useMeditationProfile();
  const sitting = shared.data?.filter(member => member.state === "focus") ?? [];
  const going = view.phase === "sitting" || view.phase === "paused" || view.phase === "away";
  const evening = new Date().getHours() >= 21 || new Date().getHours() < 4;

  useEffect(() => { void sit.recover(); }, [sit]);
  const choose = (next: Partial<SitChoices>) => { const merged = { ...choices, ...next }; setChoices(merged); saveChoices(merged); };

  async function begin(minutes = choices.minutes) {
    setProblem("");
    // Sound is allowed only from inside a tap, so it is unlocked here, before anything waits.
    if (choices.sound !== "none" || choices.bell) sound.unlock();
    buzz(18);
    try {
      await sit.start(minutes * 60, room);
      navigate("/meditate/session");
    } catch (error) { setProblem(errorMessage(error, t("Chưa bắt đầu được. Hãy thử lại."))); }
  }

  return <div className="space-y-5">
    <header className="flex items-end justify-between gap-3">
      <div>
        <p className="text-sm font-semibold text-[var(--muted)]">{sitting.length ? t("{0} người đang thiền", sitting.length) : t("Để yên máy, tâm sẽ yên")}</p>
        <h1 className="mt-1 text-3xl font-black tracking-[-.04em] sm:text-4xl">{t("Thiền")}</h1>
      </div>
      <div className="flex gap-2">
        <Link to="/meditate/board" {...warmHandlers(routes, "/meditate/board")} className="pressable glass-pill grid size-11 place-items-center rounded-full" aria-label={t("Bảng xếp hạng")}><Trophy size={19} /></Link>
        <Link to="/meditate/hall" {...warmHandlers(routes, "/meditate/hall")} className="pressable glass-pill grid size-11 place-items-center rounded-full" aria-label={t("Bảng vinh danh")}><Crown size={19} /></Link>
      </div>
    </header>

    {/* The one big action: a lotus that breathes, and the start. */}
    <section aria-label={t("Bắt đầu thiền")} className="sit-screen relative overflow-hidden rounded-[var(--r-xl)] px-5 pb-6 pt-4 shadow-e3">
      <div className="mx-auto flex max-w-sm flex-col items-center text-center">
        <Lotus open={0.55} bloom={going ? 0.6 : 0.2} className="animate-float h-44 w-44 sm:h-52 sm:w-52" />
        {going ? <>
          <p className="text-sm text-pink-100/80">{view.phase === "sitting" ? t("Bạn đang thiền") : t("Phiên thiền đang tạm dừng")}</p>
          <p className="mt-1 text-4xl font-black tabular-nums">{clock(sit.elapsed())}</p>
          <Link to="/meditate/session" className="pressable mt-4 inline-flex min-h-12 items-center gap-2 rounded-full bg-pink-100 px-6 font-bold text-[#3b1230]"><Play size={18} /> {t("Quay lại phiên thiền")}</Link>
        </> : <>
          <div role="group" aria-label={t("Thời lượng")} className="mt-1 flex flex-wrap justify-center gap-2">
            {quickLengths.map(minutes => <button key={minutes} type="button" aria-pressed={choices.minutes === minutes} onClick={() => choose({ minutes })}
              className={`pressable min-h-11 min-w-16 rounded-full px-4 text-sm font-bold ${choices.minutes === minutes ? "bg-pink-100 text-[#3b1230]" : "bg-white/10 text-pink-50"}`}>{t("{0} phút", minutes)}</button>)}
            <select aria-label={t("Thời lượng khác")} value={quickLengths.includes(choices.minutes as never) ? "" : choices.minutes} onChange={event => event.target.value && choose({ minutes: Number(event.target.value) })}
              className="min-h-11 rounded-full bg-white/10 px-3 text-sm font-bold text-pink-50">
              <option value="">{t("Khác…")}</option>
              {allLengths.filter(minutes => !quickLengths.includes(minutes as never)).map(minutes => <option key={minutes} value={minutes} className="text-black">{duration(minutes * 60)}</option>)}
            </select>
          </div>
          <button type="button" onClick={() => void begin()} disabled={view.phase === "starting"}
            className="pressable mt-5 inline-flex min-h-14 items-center gap-2 rounded-full bg-gradient-to-r from-pink-300 to-rose-300 px-8 text-lg font-black text-[#3b1230] shadow-[0_12px_40px_-12px_#f472b6] disabled:opacity-60">
            <Play size={20} /> {t("Bắt đầu thiền")}
          </button>
          <p className="mt-3 max-w-xs text-xs leading-5 text-pink-100/70">{t("Giữ app mở và để yên máy. Rời app quá 10 giây là tạm dừng; chỉ thời gian máy bạn xác nhận mới được tính.")}</p>
        </>}
        {problem && <p role="alert" className="mt-3 text-sm text-rose-200">{problem}</p>}
      </div>
    </section>

    {!going && <section aria-label={t("Tùy chọn")} className="grid gap-3 sm:grid-cols-3">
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
      <label className="grid gap-1.5 text-xs font-bold text-[var(--muted)]">{t("Phòng")}
        <select className="field text-sm text-[var(--ink)]" value={room ?? sharedRoom} onChange={event => setRoom(event.target.value === sharedRoom ? null : event.target.value)}>
          <option value={sharedRoom}>{t("Phòng chung")}</option>
          {(groups.data ?? []).map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
        </select>
      </label>
    </section>}

    {evening && !going && <button type="button" onClick={() => void begin(5)} className="pressable flex w-full items-center gap-3 rounded-[var(--r-lg)] border border-[var(--border)] bg-[var(--surface)] p-4 text-left">
      <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-indigo-500/15 text-indigo-500"><Moon size={20} /></span>
      <span><b className="block">{t("Thư giãn 5 phút trước khi ngủ")}</b><small className="text-[var(--muted)]">{t("Một phiên ngắn, nhịp thở chậm, rồi đi ngủ.")}</small></span>
    </button>}

    {/* Where you stand. */}
    <section aria-label={t("Của bạn")} className="grid grid-cols-3 gap-2">
      <Stat label={t("Hôm nay")} value={duration(profile.data?.todaySeconds ?? 0)} />
      <Stat label={t("Chuỗi ngày")} value={<span className="inline-flex items-center gap-1"><Flame size={16} className="text-orange-500" />{profile.data?.streak ?? 0}</span>} />
      <Stat label={t("Hạng hôm nay")} value={profile.data?.rankToday ? `#${profile.data.rankToday}` : "—"} />
    </section>

    {/* Who sits now, in the shared room and in your groups. */}
    <section aria-label={t("Đang thiền")} className="space-y-3">
      <div className="flex items-center justify-between"><h2 className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Phòng thiền")}</h2></div>
      <Link to={`/meditate/room/${sharedRoom}`} className="pressable flex items-center gap-3 rounded-[var(--r-lg)] border border-[var(--border)] bg-[var(--surface)] p-4">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-pink-500/15 text-xl">🪷</span>
        <span className="min-w-0 flex-1"><b className="block">{t("Phòng chung")}</b><small className="text-[var(--muted)]">{sitting.length ? t("{0} người đang thiền", sitting.length) : t("Chưa ai ngồi. Bạn mở đầu nhé.")}</small></span>
        <span className="flex -space-x-2">{sitting.slice(0, 4).map(member => <Avatar key={member.userId} name={member.name} src={member.avatarUrl} className="size-8 border-2 border-[var(--surface)] bg-[var(--ink)] text-xs font-bold text-[var(--paper)]" />)}</span>
      </Link>
      {(groups.data ?? []).map(group => <Link key={group.id} to={`/meditate/room/${group.id}`} className="pressable flex items-center gap-3 rounded-[var(--r-lg)] border border-[var(--border)] bg-[var(--surface)] p-4">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-[var(--soft)]"><Users size={19} /></span>
        <span className="min-w-0 flex-1"><b className="block truncate">{group.name}</b><small className="text-[var(--muted)]">{t("{0} thành viên", group.memberCount)}</small></span>
      </Link>)}
    </section>
  </div>;
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return <div className="rounded-[var(--r-md)] border border-[var(--border)] bg-[var(--surface)] p-3 text-center">
    <p className="text-[11px] font-bold uppercase tracking-wide text-[var(--muted)]">{label}</p>
    <p className="mt-1 text-lg font-black tabular-nums">{value}</p>
  </div>;
}
