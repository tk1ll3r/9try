import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { useModule, useUserId } from "../../../kernel/session";
import { Card } from "../../../kernel/ui/Card";
import { StatTile } from "../../../kernel/ui/Stat";
import { meetupStats } from "../domain/Meetup";
import { meetupsModule } from "../meetups.module";
import { meetupsKey } from "./labels";
import { t } from "../../../kernel/i18n";

/** The statistics card of meetups: how many the user went to in the days counted, how many are coming, how many wait for an answer. */
export function MeetupStatsCard({ days }: { days: number }) {
  const meetups = useModule(meetupsModule);
  const userId = useUserId();
  const list = useQuery({ queryKey: [...meetupsKey, "list"], queryFn: () => meetups.list() });
  const stats = useMemo(() => meetupStats(list.data ?? [], userId, days), [list.data, userId, days]);
  return <Card title={t("Hoạt động")} action={<Link to="/meetups" className="card-link">{t("Mở hoạt động")}</Link>}>
    {list.isPending ? <div role="status" aria-label={t("Đang tải hoạt động…")} className="grid grid-cols-3 gap-2">
      <span aria-hidden className="skeleton block h-20 rounded-2xl" />
      <span aria-hidden className="skeleton block h-20 rounded-2xl" />
      <span aria-hidden className="skeleton block h-20 rounded-2xl" />
    </div> : list.isError ? <p role="alert" className="rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{errorMessage(list.error, t("Không thể tải hoạt động."))}</p>
      : <div className="grid grid-cols-3 gap-2">
        <StatTile value={stats.went} label={t("buổi đã diễn ra")} />
        <StatTile value={stats.coming} label={t("buổi sắp tới")} />
        <StatTile value={stats.waiting} label={t("lời mời chờ bạn")} />
      </div>}
  </Card>;
}
