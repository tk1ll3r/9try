import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Bug, Flag, Inbox, Smartphone } from "lucide-react";
import { Link } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { movingAverage, percent, type Dashboard, type DashboardDay, type Figures, type Period } from "../../domain/Admin";
import { adminKey, dayLabel, Failed, Loading, useAdmin } from "../parts";
import { BarChart, formatNumber, LineChart } from "../ui/charts";
import { count, CsvButton, KpiCard, Panel } from "../ui/kit";

const rate = (part: number, whole: number) => percent(part, whole);
const shown = (value: number | null) => value === null ? "—" : `${formatNumber(Math.round(value))}%`;

const content: [key: keyof DashboardDay, title: string][] = [
  ["moments", t("Khoảnh khắc")], ["chat", t("Tin nhắn riêng và nhóm")], ["channel", t("Tin ở Kênh chung")],
  ["posts", t("Bài viết")], ["comments", t("Bình luận")], ["reactions", t("Cảm xúc")],
  ["minutes", t("Phút thiền và tập trung")], ["wishes", t("Điều ước")], ["events", t("Sự kiện lịch")],
];

/** The numbers of a period that say how the app is doing, each against the period before. */
function figures(data: Dashboard) {
  const of = (figure: Figures) => ({
    stickiness: figure.dau !== null && figure.mau ? (figure.dau / figure.mau) * 100 : null,
    activation: rate(figure.activated, figure.newMembers),
    d1: rate(figure.d1, figure.d1Base),
    d7: rate(figure.d7, figure.d7Base),
    perPerson: figure.active ? figure.actions / figure.active : null,
  });
  return { now: of(data.current), before: of(data.previous) };
}

/** The first tab: how the app is doing over a period, and what waits for the admin. */
export default function Overview({ days }: { days: Period }) {
  const admin = useAdmin();
  const board = useQuery({ queryKey: [...adminKey, "dashboard", days], queryFn: () => admin.dashboard(days), placeholderData: previous => previous });
  if (board.isError) return <div className="mt-4"><Failed error={board.error} /></div>;
  if (!board.data) return <Loading className="mt-4 h-96" />;
  const data = board.data;
  const { now, before } = figures(data);
  const series = data.series;
  const dayList = series.map(day => day.day);
  const dau = series.map(day => day.dau);
  const since = data.known ? t("Đếm người mở app từ {0}", dayLabel(data.known)) : undefined;

  return <div className="admin-grid">
    <section aria-label={t("Chỉ số chính")} className="admin-kpis">
      <KpiCard label={t("Người dùng mỗi ngày")} value={count(data.current.dau)} current={data.current.dau} previous={data.previous.dau} spark={dau}
        note={t("trung bình {0} ngày", days)} />
      <KpiCard label={t("Người dùng trong kỳ")} value={count(data.current.active)} current={data.current.active} previous={data.previous.active}
        spark={series.map(day => day.wau)} note={t("mở app ít nhất một lần")} />
      <KpiCard label={t("Thành viên mới")} value={count(data.current.newMembers)} current={data.current.newMembers} previous={data.previous.newMembers}
        spark={series.map(day => day.signups)} note={t("tổng {0} thành viên", formatNumber(series.at(-1)?.members ?? 0))} />
      <KpiCard label={t("Kích hoạt")} value={shown(now.activation)} current={now.activation} previous={before.activation} points
        note={t("người mới có bạn và đã đăng hoặc nhắn")} />
      <KpiCard label={t("Quay lại ngày hôm sau")} value={shown(now.d1)} current={now.d1} previous={before.d1} points
        note={t("{0} trên {1} người mới", data.current.d1, data.current.d1Base)} />
      <KpiCard label={t("Quay lại trong 7 ngày")} value={shown(now.d7)} current={now.d7} previous={before.d7} points
        note={t("{0} trên {1} người mới", data.current.d7, data.current.d7Base)} />
      <KpiCard label={t("Độ gắn bó")} value={shown(now.stickiness)} current={now.stickiness} previous={before.stickiness} points
        note={t("người mỗi ngày / người trong 30 ngày")} />
      <KpiCard label={t("Hành động mỗi người")} value={now.perPerson === null ? "—" : formatNumber(Math.round(now.perPerson * 10) / 10)}
        current={now.perPerson} previous={before.perPerson} note={t("ảnh, tin, bài, cảm xúc… trong kỳ")} />
    </section>

    <Panel className="span-8" title={t("Người dùng hoạt động")} hint={since}
      actions={<CsvButton name={`nguoi-dung-${days}-ngay`} what={t("Người dùng hoạt động")}
        rows={() => [[t("Ngày"), t("Mỗi ngày"), t("7 ngày"), t("30 ngày")], ...series.map(day => [day.day, day.dau, day.wau, day.mau])]} />}>
      <LineChart label={t("Người mở app mỗi ngày và trung bình 7 ngày")} days={dayList}
        series={[{ name: t("Mỗi ngày"), values: dau, tone: 2 }, { name: t("TB 7 ngày"), values: movingAverage(dau), tone: 1, bold: true }]} />
    </Panel>

    <Panel className="span-4" title={t("Việc đang chờ")}>
      <div className="admin-list">
        <Waiting to="/admin/moderation" Icon={Flag} label={t("Báo cáo đang chờ")} value={data.openReports} urgent={data.openReports > 0} />
        <Waiting to="/feedback" Icon={Inbox} label={t("Góp ý chưa đọc")} value={data.unreadFeedback} />
        <Waiting to="/admin/system" Icon={Bug} label={t("Lỗi trên thiết bị trong kỳ")} value={data.errors} urgent={data.errors > 0} />
        <Waiting to="/admin/push" Icon={Smartphone} label={t("Người dùng có thông báo đẩy")}
          value={data.current.active ? `${Math.round((data.pushReach / data.current.active) * 100)}%` : "—"} note={t("{0} trên {1} người", data.pushReach, data.current.active)} />
      </div>
    </Panel>

    <Panel className="span-6" title={t("Thành viên mới mỗi ngày")} hint={t("{0} trong kỳ, tổng {1}", data.current.newMembers, formatNumber(series.at(-1)?.members ?? 0))}
      actions={<CsvButton name={`thanh-vien-moi-${days}-ngay`} what={t("Thành viên mới mỗi ngày")}
        rows={() => [[t("Ngày"), t("Thành viên mới"), t("Tổng")], ...series.map(day => [day.day, day.signups, day.members])]} />}>
      <BarChart label={t("Thành viên mới mỗi ngày")} days={dayList} values={series.map(day => day.signups)} average />
    </Panel>

    <Panel className="span-6" title={t("Lượt ghé trang giới thiệu")}
      hint={data.viewsFrom ? t("Đếm theo ngày từ {0} · {1} người đăng ký trên {2} lượt ghé", dayLabel(data.viewsFrom), data.current.newMembers, count(data.current.views))
        : t("Bắt đầu đếm theo ngày từ hôm nay.")}>
      <BarChart label={t("Lượt ghé trang giới thiệu mỗi ngày")} days={dayList} values={series.map(day => day.views)} average />
    </Panel>

    <Panel title={t("Nội dung mỗi ngày")} hint={t("Không tính tài khoản thử và crowd.")}
      actions={<CsvButton name={`noi-dung-${days}-ngay`} what={t("Nội dung mỗi ngày")}
        rows={() => [[t("Ngày"), ...content.map(([, title]) => title)], ...series.map(day => [day.day, ...content.map(([key]) => day[key] as number)])]} />}>
      <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2 xl:grid-cols-3">
        {content.map(([key, title]) => <div key={key}>
          <p className="mb-1 flex items-baseline justify-between gap-2 text-sm font-bold">{title}
            <span className="text-xs font-semibold text-[var(--a-muted)]">{t("{0} trong kỳ", formatNumber(series.reduce((sum, day) => sum + (day[key] as number), 0)))}</span>
          </p>
          <BarChart label={title} days={dayList} values={series.map(day => day[key] as number)} height={120} compact />
        </div>)}
      </div>
    </Panel>
  </div>;
}

function Waiting({ to, Icon, label, value, note, urgent }: { to: string; Icon: typeof Flag; label: string; value: number | string; note?: string; urgent?: boolean }) {
  return <Link to={to} className="admin-waiting">
    <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl bg-[var(--a-panel)]"><Icon size={17} /></span>
    <span className="min-w-0 flex-1">
      <span className="block text-sm font-semibold">{label}</span>
      {note && <span className="block text-xs text-[var(--a-muted)]">{note}</span>}
    </span>
    <b className={`text-lg tabular-nums ${urgent ? "text-[var(--danger)]" : ""}`}>{typeof value === "number" ? formatNumber(value) : value}</b>
    <ArrowRight size={16} aria-hidden="true" className="text-[var(--a-muted)]" />
  </Link>;
}
