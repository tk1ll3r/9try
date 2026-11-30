import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Inbox } from "lucide-react";
import { Link } from "react-router-dom";
import { locale, t } from "../../../../kernel/i18n";
import { Card } from "../../../../kernel/ui/Card";
import { bytes, share, type TrendDay } from "../../domain/Admin";
import { adminKey, Failed, Loading, MiniBars, number, serviceName, Stat, useAdmin } from "../parts";

const trendCharts: [key: keyof Omit<TrendDay, "day">, title: string][] = [
  ["signups", t("Thành viên mới mỗi ngày")],
  ["moments", t("Khoảnh khắc mỗi ngày")],
  ["messages", t("Tin nhắn mỗi ngày")],
  ["posts", t("Bài viết mỗi ngày")],
  ["practiceMinutes", t("Phút thiền và tập trung mỗi ngày")],
  ["wishes", t("Điều ước mỗi ngày")],
];

/** How the app is doing: who comes, who comes back, what they make, and what waits for the admin. */
export default function Overview() {
  const admin = useAdmin();
  const health = useQuery({ queryKey: [...adminKey, "health"], queryFn: () => admin.health() });
  const trends = useQuery({ queryKey: [...adminKey, "trends"], queryFn: () => admin.trends() });
  const data = health.data;
  const retention = trends.data?.retention;

  return <div className="space-y-4">
    {health.isError && <Failed error={health.error} />}
    <Card title={t("Người dùng")}>
      {!data ? <Loading className="h-40" /> : <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label={t("Thành viên")} value={number(data.users)} note={t("+{0} trong 7 ngày", data.new7d)} />
          <Stat label={t("Hôm nay")} value={number(data.dau)} note={t("người mở ứng dụng")} />
          <Stat label={t("7 ngày")} value={number(data.wau)} note={t("30 ngày: {0}", data.mau)} />
          <Stat label={t("Độ gắn bó")} value={share(data.dau, data.mau)} note={t("hôm nay / 30 ngày")} />
        </div>
        <MiniBars title={t("Người mở ứng dụng mỗi ngày, 14 ngày qua")} days={data.daily.map(item => ({ day: item.day, value: item.active }))} />
        {retention && <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label={t("Quay lại ngày hôm sau")} value={share(retention.d1, retention.cohort)} note={t("{0} trên {1} người mới", retention.d1, retention.cohort)} />
          <Stat label={t("Quay lại trong 7 ngày")} value={share(retention.d7, retention.cohort)} note={t("người tham gia 8–30 ngày trước")} />
          <Stat label={t("Có thông báo đẩy")} value={share(data.pushUsers, data.users)} note={t("{0} người", data.pushUsers)} />
          <Stat label={t("Có @username")} value={share(data.withUsername, data.users)} note={t("ảnh đại diện: {0}", share(data.withAvatar, data.users))} />
        </div>}
      </div>}
    </Card>

    <Card title={t("Hoạt động 14 ngày qua")}>
      {trends.isError ? <Failed error={trends.error} /> : !trends.data ? <Loading className="h-48" /> :
        <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
          {trendCharts.map(([key, title]) => <MiniBars key={key} title={title} days={trends.data.daily.map(item => ({ day: item.day, value: item[key] }))} />)}
        </div>}
      <p className="mt-3 text-xs text-[var(--muted)]">{t("Không tính tài khoản thử và tài khoản crowd.")}</p>
    </Card>

    <Card title={t("Việc đang chờ")}>
      {!data ? <Loading /> : <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Waiting to="/admin/content" label={t("Báo cáo đang chờ")} value={number(data.openReports)} danger={data.openReports > 0} />
        <Waiting to="/feedback" label={t("Góp ý chưa đọc")} value={number(data.unreadFeedback)} icon />
        <Waiting to="/admin/system" label={t("Lỗi 24 giờ")} value={number(data.errors24h)} note={t("{0} loại", data.errorKinds24h)} danger={data.errorKinds24h > 0} />
        <Waiting to="/admin/system" label={t("Cơ sở dữ liệu")} value={bytes(data.databaseBytes, locale)} note={t("{0} ảnh · {1} hôm nay", data.mediaFiles, data.mediaToday)} />
      </div>}
      {data && data.pushServices.length > 0 && <p className="mt-3 text-sm text-[var(--muted)]">{t("Thiết bị nhận thông báo: {0}", data.pushServices.map(([name, count]) => `${serviceName(name)} ${count}`).join(" · "))}</p>}
    </Card>
  </div>;
}

function Waiting({ to, label, value, note, danger, icon }: { to: string; label: string; value: string; note?: string; danger?: boolean; icon?: boolean }) {
  return <Link to={to} className="pressable flex min-h-11 items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3 hover:bg-[var(--surface)]">
    <span className="min-w-0 flex-1">
      <span className="block text-xs font-semibold text-[var(--muted)]">{label}</span>
      <span className={`block text-2xl font-black tabular-nums ${danger ? "text-[var(--danger)]" : ""}`}>{value}</span>
      {note && <span className="block text-xs text-[var(--muted)]">{note}</span>}
    </span>
    {icon ? <Inbox size={18} aria-hidden="true" className="text-[var(--muted)]" /> : <ArrowRight size={18} aria-hidden="true" className="text-[var(--muted)]" />}
  </Link>;
}
