import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useModule } from "../../../kernel/session";
import { useAction } from "../../../kernel/useAction";
import { Button } from "../../../kernel/ui/Button";
import { Card } from "../../../kernel/ui/Card";
import { calendarModule } from "../calendar.module";
import { grantSummary } from "../domain/ScheduleSharing";
import { feedKey } from "./CalendarFeedCard";
import { calendarKey } from "./keys";
import { useScheduleSharing } from "./useScheduleSharing";
import { t } from "../../../kernel/i18n";

export function CalendarPrivacy() {
  const calendar = useModule(calendarModule);
  const shared = useQuery({ queryKey: ["calendar", "shared-count"], queryFn: async () => (await calendar.listEvents()).filter(event => event.visibility !== "only_me").length });
  // A database without the feed table simply has no feed.
  const feed = useQuery({ queryKey: feedKey, queryFn: () => calendar.feedCreatedAt().catch(() => null) });
  const { run, pending, error } = useAction(feedKey);
  const given = useScheduleSharing().grants.filter(grant => grant.direction === "given");
  const revoking = useAction(calendarKey);

  return <Card title={t("Sự kiện trong lịch")} action={<Link to="/calendar" className="card-link">{t("Mở Lịch")}</Link>}>
    {shared.isPending ? <div role="status" aria-label={t("Đang tải lịch…")} className="space-y-2">
      <span aria-hidden className="skeleton block h-4 w-4/5 rounded-lg" />
      <span aria-hidden className="skeleton block h-4 w-3/5 rounded-lg" />
    </div> : shared.isError ? <p role="alert" className="rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{t("Chưa tải được lịch của bạn.")}</p> : (
      <p className="text-sm leading-6 text-[var(--muted)]">{shared.data ? <span className="text-[var(--ink)]">{t("{0} sự kiện đang hiện cho những người bạn bạn đã chọn, kèm tên sự kiện. Mở từng sự kiện trong Lịch để đổi về “Chỉ mình tôi”.", shared.data)}</span>
        : t("Mọi sự kiện của bạn đang ở chế độ “Chỉ mình tôi”.")}</p>
    )}
    {feed.data && <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm leading-6">{t("Một liên kết lịch đang hoạt động. Ai có liên kết đó đều đọc được toàn bộ lịch của bạn.")}</p>
      <Button variant="danger" disabled={pending} onClick={() => run(() => calendar.revokeFeed())}>{t("Thu hồi liên kết")}</Button>
    </div>}
    {given.length > 0 && <div className="mt-4 border-t border-[var(--border)] pt-4">
      <p className="mb-2 text-sm leading-6">{t("Những người bạn này xem được lịch của bạn vì bạn đã đồng ý khi họ hỏi:")}</p>
      <ul className="space-y-2">{given.map(grant => <li key={grant.userId} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3">
        <span className="min-w-0"><b className="block truncate">{grant.name}</b><span className="block text-xs text-[var(--muted)]">{grantSummary(grant)}</span></span>
        <Button variant="ghost" disabled={revoking.pending} onClick={() => revoking.run(() => calendar.revokeScheduleGrant(grant.userId))}>{t("Thu hồi")}</Button>
      </li>)}</ul>
    </div>}
    <div className="mt-3"><Link to="/calendar/requests" className="pressable inline-flex min-h-11 items-center rounded-xl border border-[var(--border)] bg-[var(--soft)] px-3 text-sm font-semibold text-[var(--ink)]">{t("Mở Chia sẻ lịch")}</Link></div>
    {(error || revoking.error) && <p role="alert" className="mt-3 rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{error || revoking.error}</p>}
  </Card>;
}
