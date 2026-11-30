import { useState } from "react";
import { locale, t } from "../../kernel/i18n";

/** The hour of the day in Vietnam, where the counts are kept, whatever the visitor's own clock says. */
export function vietnamHour(now = new Date()): number {
  return Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Asia/Ho_Chi_Minh" }).format(now)) % 24;
}

/** The busiest hour, the earliest one on a tie; null when nothing was counted. */
export function peakHour(hours: number[]): number | null {
  const top = Math.max(...hours);
  return top > 0 ? hours.indexOf(top) : null;
}

const ticks = [0, 4, 8, 12, 16, 20];

/**
 * When the community is busy: actions per hour of the day over the last 50 days, one bar per hour. One series,
 * so no legend: the title names it. The busiest hour carries its number, the hour it is now in Vietnam is
 * ringed, and every bar tells its own number on hover or tap. A table under it says the same in words.
 */
export function ActivityHoursChart({ hours }: { hours: number[] | null }) {
  const [active, setActive] = useState<number | null>(null);
  const number = new Intl.NumberFormat(locale);
  const now = vietnamHour();
  const peak = hours ? peakHour(hours) : null;
  const top = hours ? Math.max(1, ...hours) : 1;
  const slot = (hour: number) => t("{0}h–{1}h", hour, (hour + 1) % 24);
  const shown = active ?? peak;

  return <figure className="hours-chart" aria-labelledby="hours-title">
    <figcaption>
      <p id="hours-title" className="text-sm font-semibold text-[var(--muted)]">{t("Mọi người hoạt động lúc nào")}</p>
      <p aria-live="polite" className="mt-1 text-lg font-black tracking-tight">
        {!hours ? "—" : peak === null ? t("Chưa có hoạt động nào")
          : shown === peak && active === null ? t("Đông nhất lúc {0}", slot(peak))
          : t("{0}: {1} hành động", slot(shown!), number.format(hours[shown!]!))}
      </p>
    </figcaption>

    {hours ? <>
      <div className="hours-plot" aria-hidden="true" onPointerLeave={() => setActive(null)}>
        {hours.map((count, hour) => <div key={hour} className="hours-col" data-active={active === hour || undefined}
          onPointerEnter={() => setActive(hour)} onPointerDown={() => setActive(hour)}>
          {hour === peak && active === null && <span className="hours-peak">{number.format(count)}</span>}
          <span className="hours-bar" data-now={hour === now || undefined} style={{ height: count ? `max(3px, ${(count / top) * 100}%)` : "0" }} />
        </div>)}
      </div>
      <div className="hours-axis" aria-hidden="true">
        {ticks.map(hour => <span key={hour} style={{ left: `${(hour + 0.5) / 24 * 100}%` }}>{hour}h</span>)}
      </div>
      <p className="mt-2 flex items-center gap-2 text-xs text-[var(--muted)]">
        <i aria-hidden="true" className="hours-now-key" />{t("Bây giờ ở Việt Nam: {0}", slot(now))}
      </p>
      <table className="sr-only">
        <caption>{t("Số hành động theo giờ trong ngày, giờ Việt Nam, 50 ngày gần nhất")}</caption>
        <thead><tr><th scope="col">{t("Giờ")}</th><th scope="col">{t("Hành động")}</th></tr></thead>
        <tbody>{hours.map((count, hour) => <tr key={hour}><th scope="row">{slot(hour)}</th><td>{number.format(count)}</td></tr>)}</tbody>
      </table>
    </> : <div className="skeleton mt-3 h-32 !rounded-[var(--r-md)]" />}
  </figure>;
}
