import { CalendarPlus, ChevronRight, Shuffle, X } from "lucide-react";
import { memo, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { DiscussionButton } from "../../chat";
import { remainingShare, type ActiveMode, type ActivityMode } from "../domain/ActivityMode";
import { choiceOf, durationLabel, modeOnColor, timeLeft, type ModeChoice } from "./modes";
import { t } from "../../../kernel/i18n";

const ring = 2 * Math.PI * 34;
const chip = "pressable inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border-[1.5px] px-3 text-sm font-semibold disabled:opacity-60";

/**
 * The person's own mode, as the foot of the tin: it stands under the photo frame, in the colour of the mode.
 * With a mode on: the icon inside a ring that empties as the time runs out, what to do with it, and other
 * modes one tap away. Without one: the activities to turn on with one tap.
 */
export const MyModeHero = memo(function MyModeHero({ mine, now, minutes, quick, pending, onSet, onPick }: {
  /** The user's own mode, when one is on. */
  mine?: ActiveMode; now: number; minutes: number; quick: ModeChoice[]; pending: boolean; onSet(mode: ActivityMode | null): void; onPick(): void;
}) {
  const choice = choiceOf(mine?.mode, mine);
  const others = quick.filter(item => item.id !== mine?.mode).slice(0, 4);
  return <section aria-label={t("Mode của bạn")} style={{ "--mode": choice?.color ?? "var(--brand)" } as CSSProperties} className="mode-foot">
    {mine && choice ? <>
      <div className="flex flex-wrap items-center gap-3">
        <span key={choice.id} className="animate-pop relative grid size-14 shrink-0 place-items-center min-[380px]:size-[4.25rem]">
          {/* The ring empties as the mode's time runs out. */}
          <svg viewBox="0 0 76 76" aria-hidden className="absolute inset-0 -rotate-90">
            <circle cx="38" cy="38" r="34" fill="none" stroke="var(--surface)" strokeWidth="6" />
            <circle cx="38" cy="38" r="34" fill="none" stroke={choice.color} strokeWidth="6" strokeLinecap="round" strokeDasharray={ring}
              strokeDashoffset={ring * (1 - remainingShare(mine, now))} style={{ transition: "stroke-dashoffset 1s var(--ease-out)" }} />
          </svg>
          <span className="grid size-10 place-items-center rounded-full border-[1.5px] border-[var(--pop-ink)] min-[380px]:size-12" style={{ background: choice.color, color: modeOnColor(choice.color) }}><choice.Icon size={22} strokeWidth={2.2} aria-hidden="true" /></span>
        </span>
        <div className="min-w-[8rem] flex-1 leading-tight">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Bạn đang")}</p>
          <p role="status" className="font-display truncate text-xl font-black tracking-tight min-[380px]:text-2xl">{choice.label}</p>
          <p className="truncate text-sm text-[var(--muted)]">{t("{0} · bạn bè đang thấy", timeLeft(mine.expiresAt, now))}</p>
        </div>
        <button type="button" disabled={pending} onClick={onPick} className="mode-foot-change pressable"><Shuffle size={16} aria-hidden /> {t("Đổi mode")}</button>
      </div>
      <div className="-mx-4 mt-3 flex gap-2 overflow-x-auto whitespace-nowrap px-4 pb-0.5 [&>*]:shrink-0">
        <button type="button" disabled={pending} aria-label={t("Tắt mode")} onClick={() => onSet(null)} className={`${chip} border-[var(--pop-ink)] bg-[var(--surface)]`}><X size={16} aria-hidden="true" /> {t("Tắt")}</button>
        {/* A chat with the friends who see this mode. It closes when the mode ends. */}
        <DiscussionButton key={mine.startedAt} source={{ kind: "mode", id: mine.userId }} canOpen />
        {/* What a person is doing now, as a plan on the calendar: the new event opens with the activity's name. */}
        <Link to={`/calendar?new=${encodeURIComponent(choice.label)}`} aria-label={t("Lên lịch: {0}", choice.label)} className={`${chip} border-transparent bg-[var(--surface)]`}><CalendarPlus size={16} aria-hidden="true" /> {t("Lên lịch")}</Link>
        {others.length > 0 && <span aria-hidden className="my-2 w-0.5 shrink-0 rounded-full bg-[var(--border)]" />}
        {others.length > 0 && <div role="group" aria-label={t("Đổi mode nhanh")} className="flex shrink-0 gap-2">
          {others.map(item => <button key={item.id} type="button" disabled={pending} onClick={() => onSet(item.id)} className={`${chip} border-[var(--border)] bg-[var(--surface)]`}>
            <item.Icon size={15} aria-hidden="true" style={{ color: item.color }} />{item.label}
          </button>)}
        </div>}
      </div>
    </> : <>
      <p role="status" className="sr-only">{t("Chưa bật mode")}</p>
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="font-display text-xl font-black tracking-tight">{t("Bạn đang làm gì?")}</p>
          <p className="text-sm text-[var(--muted)]">{t("Chạm một hoạt động để bạn bè biết. Tự tắt sau {0}.", durationLabel(minutes))}</p>
        </div>
      </div>
      <div className="-mx-4 mt-3 flex gap-2 overflow-x-auto whitespace-nowrap px-4 pb-0.5 [&>*]:shrink-0">
        {quick.map(item => <button key={item.id} type="button" disabled={pending} onClick={() => onSet(item.id)}
          className={`${chip} gap-2 border-[var(--border)] bg-[var(--surface)] py-1 pl-1 pr-3.5`}>
          <span className="grid size-9 place-items-center rounded-full" style={{ background: item.color, color: modeOnColor(item.color) }}><item.Icon size={18} strokeWidth={2.2} aria-hidden="true" /></span>{item.label}
        </button>)}
        <button type="button" onClick={onPick} className={`${chip} gap-1 border-dashed border-[var(--field-line)] text-[var(--muted)]`}>{t("Mọi hoạt động")} <ChevronRight size={15} aria-hidden="true" /></button>
      </div>
    </>}
  </section>;
});
