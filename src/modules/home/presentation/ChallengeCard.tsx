import { Camera, Check, Flower2, Trophy } from "lucide-react";
import { Link } from "react-router-dom";
import { locale, t } from "../../../kernel/i18n";
import { Avatar } from "../../../kernel/ui/Avatar";
import type { ChallengeStatus } from "../domain/Week";

const shortDay = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString(locale, { day: "numeric", month: "numeric" });

/**
 * The 7-day challenge on Mode while a season is on: a dot for each day (photo and practice), today's two things
 * with a way to each, and the friends who are in it. Loaded only when a season is on or about to start.
 */
export default function ChallengeCard({ status }: { status: ChallengeStatus }) {
  if (status.upcoming) return <section aria-labelledby="challenge-title" className="mode-setup-banner p-4">
    <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Sắp bắt đầu · {0}", shortDay(status.startsOn))}</p>
    <h2 id="challenge-title" className="font-display text-lg font-extrabold">{status.title}</h2>
    <p className="mt-1 text-sm text-[var(--muted)]">{t("Mỗi ngày một khoảnh khắc và 10 phút thiền hay tập trung, {0} ngày liền. Rủ bạn bè cùng vào nhé.", status.days)}</p>
  </section>;

  const today = status.mine.find(day => day.day === status.today);
  const over = !today;
  return <section aria-labelledby="challenge-title" className="mode-setup-banner p-4">
    <div className="flex items-start gap-3">
      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-2xl bg-[var(--lime)] text-[#2b1422]"><Trophy size={19} /></span>
      <div className="min-w-0 flex-1">
        <h2 id="challenge-title" className="font-display text-lg font-extrabold leading-snug">{status.title}</h2>
        <p className="text-sm text-[var(--muted)]">{status.badge ? t("Bạn đã hoàn thành và nhận huy hiệu!") : t("{0}/{1} ngày", status.done, status.days)}</p>
      </div>
    </div>
    <ol aria-label={t("Các ngày của thử thách")} className="mt-3 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${status.mine.length}, minmax(0, 1fr))` }}>
      {status.mine.map(day => {
        const full = day.moment && day.practice;
        return <li key={day.day} aria-label={t("{0}: {1}", shortDay(day.day), full ? t("đã xong") : day.moment || day.practice ? t("xong một nửa") : day.day > status.today ? t("chưa tới") : t("chưa xong"))}
          className={`grid h-9 place-items-center rounded-xl border text-xs font-bold ${full ? "border-transparent bg-[var(--ok)] text-white" : day.day === status.today ? "border-[var(--ink)] bg-[var(--surface)]" : "border-[var(--border)] bg-[var(--surface)] text-[var(--muted)]"}`}>
          {full ? <Check size={15} aria-hidden="true" /> : <span aria-hidden="true">{Number(day.moment) + Number(day.practice)}/2</span>}
        </li>;
      })}
    </ol>
    {!over && !status.badge && <div className="mt-3 flex flex-wrap gap-2">
      <Link to="/moments" className={`pressable inline-flex min-h-11 items-center gap-2 rounded-2xl px-3 text-sm font-semibold ${today!.moment ? "bg-[var(--ok-bg)] text-[var(--ok)]" : "bg-[var(--surface)] border border-[var(--border)]"}`}>
        {today!.moment ? <Check size={16} aria-hidden="true" /> : <Camera size={16} aria-hidden="true" />} {t("Một khoảnh khắc hôm nay")}
      </Link>
      <Link to="/meditate" className={`pressable inline-flex min-h-11 items-center gap-2 rounded-2xl px-3 text-sm font-semibold ${today!.practice ? "bg-[var(--ok-bg)] text-[var(--ok)]" : "bg-[var(--surface)] border border-[var(--border)]"}`}>
        {today!.practice ? <Check size={16} aria-hidden="true" /> : <Flower2 size={16} aria-hidden="true" />} {t("10 phút thiền hay tập trung")}
      </Link>
    </div>}
    {status.friends.length > 0 && <ul aria-label={t("Bạn bè cùng thử thách")} className="mt-3 flex flex-wrap gap-2">
      {status.friends.slice(0, 8).map(friend => <li key={friend.userId} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface)] py-1 pl-1 pr-2.5 text-xs font-semibold">
        <Avatar name={friend.name} src={friend.avatarUrl} className="size-6 bg-[var(--ink)] text-[10px] font-black text-[var(--paper)]" /> {friend.name} · {friend.done}/{status.days}
      </li>)}
    </ul>}
  </section>;
}
