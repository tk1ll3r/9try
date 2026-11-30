import { useMemo } from "react";
import { Link } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { Card } from "../../../kernel/ui/Card";
import { BarChart, dayBars, StatTile } from "../../../kernel/ui/Stat";
import { taskStats } from "../domain/taskStats";
import { useAllTasks } from "./useTasks";
import { t } from "../../../kernel/i18n";

/** The statistics card of tasks: how many were finished in the days counted, day by day, and what is still open. */
export function TaskStatsCard({ days }: { days: number }) {
  const list = useAllTasks();
  const { stats, perDay, bars } = useMemo(() => {
    const computed = taskStats(list.data ?? [], days);
    const map = new Map(computed.perDay.map(item => [item.day, item.done]));
    return {
      stats: computed,
      perDay: map,
      bars: dayBars(
        computed.perDay.map(item => item.day),
        day => [{ value: map.get(day) ?? 0, color: "var(--lime-strong)" }],
        day => t("{0} việc xong", map.get(day) ?? 0),
      ),
    };
  }, [list.data, days]);
  void perDay;
  return <Card title={t("Việc")} action={<Link to="/me/organizer" className="card-link">{t("Mở việc")}</Link>}>
    {list.isPending ? <div role="status" aria-label={t("Đang tải việc…")} className="space-y-4">
      <div className="grid grid-cols-3 gap-2">
        <span aria-hidden className="skeleton block h-20 rounded-2xl" />
        <span aria-hidden className="skeleton block h-20 rounded-2xl" />
        <span aria-hidden className="skeleton block h-20 rounded-2xl" />
      </div>
      <span aria-hidden className="skeleton block h-32 rounded-2xl" />
    </div> : list.isError ? <p role="alert" className="rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{errorMessage(list.error, t("Chưa tải được công việc."))}</p> : <>
      <div className="grid grid-cols-3 gap-2">
        <StatTile value={stats.done} label={t("việc đã xong")} />
        <StatTile value={stats.open} label={t("việc còn lại")} />
        <StatTile value={stats.overdue} label={t("việc quá hạn")} />
      </div>
      <p className="mb-2 mt-4 text-xs font-bold text-[var(--muted)]">{t("Việc xong mỗi ngày")}</p>
      <BarChart label={t("Việc xong mỗi ngày")} bars={bars} />
    </>}
  </Card>;
}
