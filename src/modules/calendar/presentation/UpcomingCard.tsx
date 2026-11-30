import { useQuery } from "@tanstack/react-query";
import { CalendarClock } from "lucide-react";
import { Link } from "react-router-dom";
import { useAgenda, useModule } from "../../../kernel/session";
import { Card } from "../../../kernel/ui/Card";
import { calendarModule } from "../calendar.module";
import { upcomingEntries } from "../domain/upcoming";
import { t } from "../../../kernel/i18n";

/** Today's card: the next six things of the coming 30 days, from the calendar and from what other modules put on it. */
export function UpcomingCard() {
  const calendar = useModule(calendarModule);
  const loadAgenda = useAgenda();
  const upcoming = useQuery({
    queryKey: ["calendar", "upcoming"],
    queryFn: async () => {
      const now = new Date(), until = new Date(now.getTime() + 30 * 86_400_000);
      const [events, agenda] = await Promise.all([calendar.listOccurrences(now, until), loadAgenda(now, until)]);
      return upcomingEntries(events, agenda, now);
    },
  });
  return (
    <Card title={t("Sắp tới")} action={<Link className="card-link" to="/calendar">{t("Mở lịch")}</Link>}>
      {upcoming.isPending ? (
        <div role="status" aria-label={t("Đang tải lịch…")} className="space-y-2">
          <span aria-hidden className="skeleton block h-16 rounded-2xl" />
          <span aria-hidden className="skeleton block h-16 rounded-2xl" />
          <span aria-hidden className="skeleton block h-16 rounded-2xl" />
        </div>
      ) : upcoming.isError ? (
        <p role="alert" className="rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{t("Chưa tải được lịch.")}</p>
      ) : upcoming.data?.length ? (
        <div className="space-y-2">
          {upcoming.data.map(entry => <Link key={entry.id} to={entry.to} className="pressable block rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-4 hover:underline">
            <b className="break-words">{entry.title}</b>{entry.kind && <span className="ml-2 inline-block rounded-full bg-[var(--lime)] px-2 py-0.5 text-xs font-bold text-[#160f14]">{entry.kind}</span>}
            <p className="mt-0.5 text-sm text-[var(--muted)]">{entry.when}</p>
          </Link>)}
        </div>
      ) : (
        <div className="py-10 text-center text-[var(--muted)]"><CalendarClock className="mx-auto mb-2" />{t("Chưa có sự kiện trong 30 ngày tới")}</div>
      )}
    </Card>
  );
}
