import { useState, Suspense } from "react";
import { useRegistry } from "../../../kernel/session";
import { t } from "../../../kernel/i18n";

const periods = [7, 30];

/** What the user did lately, in numbers. Each module counts its own part; this screen lines the cards up and picks the period. */
export function StatsPage() {
  const { stats } = useRegistry();
  const [days, setDays] = useState(periods[0]);
  return <div className="space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-sm font-semibold text-[var(--muted)]">{t("Đếm từ dữ liệu của riêng bạn, chỉ mình bạn thấy")}</p>
        <h1 className="mt-1 text-4xl font-black tracking-[-.045em]">{t("Thống kê")}</h1>
      </div>
      <div role="group" aria-label={t("Khoảng thời gian")} className="flex gap-1 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-1">
        {periods.map(count => <button key={count} type="button" aria-pressed={days === count} onClick={() => setDays(count)}
          className={`pressable min-h-11 whitespace-nowrap rounded-xl border-2 px-3.5 text-sm font-semibold transition-[background-color,color,border-color] duration-200 ${days === count ? "border-[var(--edge)] bg-[var(--surface)] text-[var(--ink)]" : "border-transparent text-[var(--muted)]"}`}>{t("{0} ngày qua", count)}</button>)}
      </div>
    </header>
    {/* Two columns on a wide screen via CSS Grid so loading skeletons never trigger multi-column reflow. */}
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-2 xl:items-start">
      {stats.map(({ card: StatsCard }, index) => <Suspense key={index} fallback={<div role="status" aria-label={t("Đang tải…")} className="skeleton h-32 rounded-[var(--r-lg)] border border-[var(--border)]" />}><StatsCard days={days} /></Suspense>)}
    </div>
  </div>;
}
