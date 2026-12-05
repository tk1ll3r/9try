import { useQuery } from "@tanstack/react-query";
import { Activity, AlertTriangle, ArrowRight, Bug, CheckCircle2, Flag, Inbox, Lock, Megaphone, ShieldAlert, ShieldCheck, SlidersHorizontal, Smartphone, Sparkles, UserPlus, Users } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { Segmented } from "../../../../kernel/ui/Segmented";
import { movingAverage, percent, type Dashboard, type DashboardDay, type Figures, type Health, type Period } from "../../domain/Admin";
import { adminKey, dayLabel, Failed, Loading, useAdmin } from "../parts";
import { BarChart, formatNumber, LineChart, QuotaBullet, StackedContentChart, type ContentChannel } from "../ui/charts";
import { Badge, count, CsvButton, KpiCard, Panel } from "../ui/kit";

const rate = (part: number, whole: number) => percent(part, whole);
const shown = (value: number | null) => value === null ? "—" : `${formatNumber(Math.round(value))}%`;

const contentCsvCols: [key: keyof DashboardDay, title: string][] = [
  ["moments", t("Khoảnh khắc")], ["chat", t("Tin nhắn riêng và nhóm")], ["channel", t("Tin ở Kênh chung")],
  ["posts", t("Bài viết")], ["comments", t("Bình luận")], ["reactions", t("Cảm xúc")],
  ["minutes", t("Phút thiền và tập trung")], ["wishes", t("Điều ước")], ["events", t("Sự kiện lịch")],
];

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

/** Executive Overview: Smart Insights → Operational Posture → 4 Hero KPIs → 4 Retention Target Strip → Multi-series Bento Charts. */
export default function Overview({ days, health, hasCrypto }: { days: Period; health?: Health; hasCrypto?: boolean }) {
  const admin = useAdmin();
  const [chartMode, setChartMode] = useState<"trend" | "tiers">("trend");
  const board = useQuery({ queryKey: [...adminKey, "dashboard", days], queryFn: () => admin.dashboard(days), placeholderData: previous => previous });
  const myApprovals = useQuery({ queryKey: [...adminKey, "approvals", "mine"], queryFn: () => admin.myApprovals(), retry: false });
  if (board.isError) return <Failed error={board.error} />;
  if (!board.data) return <Loading className="h-96" />;

  const readyApprovals = (myApprovals.data ?? []).filter(item => item.status === "approved");
  const pendingApprovals = (myApprovals.data ?? []).filter(item => item.status === "pending");

  const data = board.data;
  const { now, before } = figures(data);
  const series = data.series;
  const dayList = series.map(day => day.day);
  const dau = series.map(day => day.dau);
  const since = data.known ? t("Đếm người mở app từ {0}", dayLabel(data.known)) : undefined;
  const pushPct = data.current.active > 0 ? Math.round((data.pushReach / data.current.active) * 100) : 0;
  const totalMembers = series.at(-1)?.members ?? 0;

  const insights: { key: string; to: string; tone: "danger" | "warn" | "ok"; icon: typeof Flag; text: string }[] = [];
  if (data.openReports > 0) insights.push({ key: "rep", to: "/admin/moderation", tone: "danger", icon: ShieldAlert, text: t("{0} báo cáo vi phạm đang chờ xử lý", data.openReports) });
  if (data.errors > 0) insights.push({ key: "err", to: "/admin/system", tone: "danger", icon: Bug, text: t("{0} lỗi thiết bị phát sinh trong kỳ", data.errors) });
  if (data.unreadFeedback > 0) insights.push({ key: "fb", to: "/admin/feedback", tone: "warn", icon: Inbox, text: t("{0} góp ý từ người dùng chưa đọc", data.unreadFeedback) });
  if (data.current.active >= 5 && pushPct < 40) insights.push({ key: "push", to: "/admin/push", tone: "warn", icon: AlertTriangle, text: t("Độ phủ Push mới đạt {0}% (mục tiêu ≥ 55%)", pushPct) });
  if (insights.length === 0) insights.push({ key: "ok", to: "/admin/system", tone: "ok", icon: CheckCircle2, text: t("Hệ thống ổn định · 0 báo cáo chờ · 0 lỗi thiết bị") });

  const channels: ContentChannel[] = [
    { key: "chat", label: t("Nhắn riêng & nhóm"), tone: 2, values: series.map(d => d.chat), total: series.reduce((s, d) => s + d.chat, 0) },
    { key: "moments", label: t("Khoảnh khắc"), tone: 1, values: series.map(d => d.moments), total: series.reduce((s, d) => s + d.moments, 0) },
    { key: "reactions", label: t("Cảm xúc & bình luận"), tone: 4, values: series.map(d => d.reactions + d.comments), total: series.reduce((s, d) => s + d.reactions + d.comments, 0) },
    { key: "channel", label: t("Kênh chung"), tone: 5, values: series.map(d => d.channel), total: series.reduce((s, d) => s + d.channel, 0) },
    { key: "meditation", label: t("Phút thiền & tập trung"), tone: 3, values: series.map(d => d.minutes), total: series.reduce((s, d) => s + d.minutes, 0) },
    { key: "feed", label: t("Bài viết & Điều ước"), tone: 1, values: series.map(d => d.posts + d.wishes), total: series.reduce((s, d) => s + d.posts + d.wishes, 0) },
  ];

  return <div className="admin-grid">
    {/* Tier 1: Smart Insights & Live Operational Posture */}
    <section aria-label={t("Cảnh báo và điểm nổi bật")} className="admin-insights">
      {readyApprovals.length > 0 && (
        <Link to={`/admin/members?user=${encodeURIComponent(readyApprovals[0].target)}`} className="admin-insight" data-tone="ok">
          <ShieldCheck size={16} aria-hidden="true" className="shrink-0" />
          <span>{t("Yêu cầu của bạn: {0} đã được duyệt — Thực hiện", readyApprovals.length)}</span>
          <ArrowRight size={14} aria-hidden="true" className="opacity-70" />
        </Link>
      )}
      {readyApprovals.length === 0 && pendingApprovals.length > 0 && (
        <Link to={hasCrypto ? "/crypto/review" : `/admin/members?user=${encodeURIComponent(pendingApprovals[0].target)}`} className="admin-insight" data-tone="warn">
          <Lock size={16} aria-hidden="true" className="shrink-0" />
          <span>{t("Yêu cầu của bạn: {0} đang chờ duyệt trên CryptoTrust", pendingApprovals.length)}</span>
          <ArrowRight size={14} aria-hidden="true" className="opacity-70" />
        </Link>
      )}
      {insights.map(item => (
        <Link key={item.key} to={item.to} className="admin-insight" data-tone={item.tone}>
          <item.icon size={16} aria-hidden="true" className="shrink-0" />
          <span>{item.text}</span>
          <ArrowRight size={14} aria-hidden="true" className="opacity-70" />
        </Link>
      ))}
    </section>

    {health?.runtime && (
      <section aria-label={t("Trạng thái vận hành trực tiếp")} className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[var(--a-line)] bg-[var(--a-panel)] px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold uppercase tracking-wider text-[var(--a-muted)]">{t("Vận hành trực tiếp")}</span>
          <Badge tone={health.runtime.publicChatMode === "locked" ? "danger" : health.runtime.publicChatMode === "username_only" ? "warn" : "ok"}>
            {health.runtime.publicChatMode === "locked" ? t("Kênh chung đang khóa") : health.runtime.publicChatMode === "username_only" ? t("Kênh chung: cần @username") : t("Kênh chung: mở")}
          </Badge>
          {health.runtime.publicChatSlowSeconds > 0 && <Badge tone="info">{t("Chế độ chậm {0}s", health.runtime.publicChatSlowSeconds)}</Badge>}
          <Badge tone={health.runtime.bannerEnabled ? "info" : undefined}>
            <Megaphone size={11} aria-hidden="true" />{health.runtime.bannerEnabled ? t("Banner đang bật") : t("Banner đang tắt")}
          </Badge>
          {health.adminsCount !== undefined && (
            <Link to="/admin/members?filter=admins" className="admin-badge hover:border-[var(--a-line-strong)]">
              <ShieldCheck size={11} aria-hidden="true" />{t("{0} quản trị viên", health.adminsCount)}
            </Link>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/admin/controls" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2.5 font-bold text-[var(--a-ink)] hover:bg-[var(--a-hover)]">
            <SlidersHorizontal size={13} aria-hidden="true" />{t("Điều khiển")}
          </Link>
          {hasCrypto && (
            <Link to="/crypto" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2.5 font-bold text-[var(--a-ink)] hover:bg-[var(--a-hover)]">
              <Lock size={13} aria-hidden="true" />CryptoTrust SOC →
            </Link>
          )}
        </div>
      </section>
    )}

    {/* Tier 2: 4 Executive Hero KPIs */}
    <section aria-label={t("Chỉ số chính")} className="admin-kpis-hero">
      <KpiCard label={t("Người dùng mỗi ngày")} value={count(data.current.dau)} current={data.current.dau} previous={data.previous.dau}
        spark={dau} icon={<Activity size={18} />} note={t("trung bình {0} ngày", days)} />
      <KpiCard label={t("Người dùng trong kỳ")} value={count(data.current.active)} current={data.current.active} previous={data.previous.active}
        spark={series.map(day => day.wau)} icon={<Users size={18} />} note={t("mở app ít nhất một lần")} />
      <KpiCard label={t("Thành viên mới")} value={count(data.current.newMembers)} current={data.current.newMembers} previous={data.previous.newMembers}
        spark={series.map(day => day.signups)} icon={<UserPlus size={18} />} note={t("tổng {0} thành viên", formatNumber(totalMembers))} />
      <KpiCard label={t("Hành động mỗi người")} value={now.perPerson === null ? "—" : formatNumber(Math.round(now.perPerson * 10) / 10)}
        current={now.perPerson} previous={before.perPerson} icon={<Sparkles size={18} />} note={t("tổng {0} hành động trong kỳ", formatNumber(data.current.actions))} />
    </section>

    {/* Tier 3: 4 Retention & Activation Compact Target Strip */}
    <section aria-label={t("Giữ chân và kích hoạt")} className="admin-kpis-strip">
      <KpiCard variant="compact" label={t("Kích hoạt")} value={shown(now.activation)} current={now.activation} previous={before.activation}
        points progressPct={now.activation} note={t("người mới có bạn & đã đăng/nhắn")} />
      <KpiCard variant="compact" label={t("Quay lại ngày hôm sau")} value={shown(now.d1)} current={now.d1} previous={before.d1}
        points progressPct={now.d1} note={t("{0} trên {1} người mới", data.current.d1, data.current.d1Base)} />
      <KpiCard variant="compact" label={t("Quay lại trong 7 ngày")} value={shown(now.d7)} current={now.d7} previous={before.d7}
        points progressPct={now.d7} note={t("{0} trên {1} người mới", data.current.d7, data.current.d7Base)} />
      <KpiCard variant="compact" label={t("Độ gắn bó")} value={shown(now.stickiness)} current={now.stickiness} previous={before.stickiness}
        points progressPct={now.stickiness} note={t("DAU / MAU (chuẩn tốt ≥ 25%)")} />
    </section>

    {/* Tier 4: Primary Activity Trend + Waiting Queue & Push Health */}
    <Panel className="span-8" title={t("Người dùng hoạt động")} hint={since}
      actions={<>
        <Segmented label={t("Chế độ biểu đồ")} value={chartMode} onChange={v => setChartMode(v as "trend" | "tiers")}
          options={[{ value: "trend", label: t("DAU & TB 7 ngày") }, { value: "tiers", label: "DAU · WAU · MAU" }]} />
        <CsvButton name={`nguoi-dung-${days}-ngay`} what={t("Người dùng hoạt động")}
          rows={() => [[t("Ngày"), t("Mỗi ngày"), t("7 ngày"), t("30 ngày")], ...series.map(day => [day.day, day.dau, day.wau, day.mau])]} />
      </>}>
      {chartMode === "trend"
        ? <LineChart label={t("Người mở app mỗi ngày và trung bình 7 ngày")} days={dayList}
            series={[
              { name: t("Mỗi ngày"), values: dau, tone: 2, dashed: true },
              { name: t("TB 7 ngày"), values: movingAverage(dau), tone: 1, bold: true, area: true },
            ]} />
        : <LineChart label={t("DAU, WAU và MAU theo ngày")} days={dayList}
            series={[
              { name: "MAU", values: series.map(d => d.mau), tone: 5, dashed: true },
              { name: "WAU", values: series.map(d => d.wau), tone: 2 },
              { name: "DAU", values: dau, tone: 1, bold: true, area: true },
            ]} />}
    </Panel>

    <Panel className="span-4" title={t("Hàng đợi & Sức khỏe")} hint={t("Xử lý nhanh các mục đang chờ")}>
      <div className="admin-list">
        <Waiting to="/admin/moderation" Icon={Flag} label={t("Báo cáo đang chờ")} value={data.openReports} urgent={data.openReports > 0} />
        <Waiting to="/admin/feedback" Icon={Inbox} label={t("Góp ý chưa đọc")} value={data.unreadFeedback} urgent={data.unreadFeedback > 0} />
        <Waiting to="/admin/system" Icon={Bug} label={t("Lỗi trên thiết bị")} value={data.errors} urgent={data.errors > 0} />
        <div className="rounded-2xl border border-[var(--a-line)] bg-[var(--a-soft)] p-3">
          <QuotaBullet
            label={t("Độ phủ Thông báo đẩy")}
            value={pushPct}
            max={100}
            displayValue={`${pushPct}%`}
            targetPct={55}
            tone={pushPct >= 55 ? "ok" : pushPct >= 30 ? "warn" : "danger"}
            note={t("{0} trên {1} người hoạt động · mục tiêu 55%", data.pushReach, data.current.active)}
          />
          <Link to="/admin/push" className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-[var(--chart-2)] hover:underline">
            <Smartphone size={13} aria-hidden="true" /> {t("Mở trung tâm Thông báo")} <ArrowRight size={12} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </Panel>

    {/* Tier 5: Signups & Landing Views */}
    <Panel className="span-6" title={t("Thành viên mới mỗi ngày")} hint={t("{0} trong kỳ · tổng {1} thành viên", data.current.newMembers, formatNumber(totalMembers))}
      actions={<CsvButton name={`thanh-vien-moi-${days}-ngay`} what={t("Thành viên mới mỗi ngày")}
        rows={() => [[t("Ngày"), t("Thành viên mới"), t("Tổng")], ...series.map(day => [day.day, day.signups, day.members])]} />}>
      <BarChart label={t("Thành viên mới mỗi ngày")} days={dayList} values={series.map(day => day.signups)} average tone={3} />
    </Panel>

    <Panel className="span-6" title={t("Lượt ghé trang giới thiệu")}
      hint={data.viewsFrom ? t("Đếm từ {0} · {1} đăng ký trên {2} lượt ghé", dayLabel(data.viewsFrom), data.current.newMembers, count(data.current.views))
        : t("Bắt đầu đếm theo ngày từ hôm nay.")}>
      <BarChart label={t("Lượt ghé trang giới thiệu mỗi ngày")} days={dayList} values={series.map(day => day.views)} average tone={2} />
    </Panel>

    {/* Tier 6: Unified Multi-Channel Stacked Content Chart */}
    <Panel title={t("Nhịp nội dung đa kênh")} hint={t("Bấm từng kênh để lọc so sánh · không tính tài khoản thử và crowd")}
      actions={<CsvButton name={`noi-dung-${days}-ngay`} what={t("Nội dung mỗi ngày")}
        rows={() => [[t("Ngày"), ...contentCsvCols.map(([, title]) => title)], ...series.map(day => [day.day, ...contentCsvCols.map(([key]) => day[key] as number)])]} />}>
      <StackedContentChart label={t("Nội dung đa kênh mỗi ngày")} days={dayList} channels={channels} />
    </Panel>
  </div>;
}

function Waiting({ to, Icon, label, value, urgent }: { to: string; Icon: typeof Flag; label: string; value: number | string; urgent?: boolean }) {
  return <Link to={to} className="admin-waiting">
    <span aria-hidden="true" className={`grid size-9 shrink-0 place-items-center rounded-xl ${urgent ? "bg-[var(--danger-bg)] text-[var(--danger)]" : "bg-[var(--a-panel)] text-[var(--a-muted)]"}`}>
      <Icon size={17} />
    </span>
    <span className="min-w-0 flex-1 text-sm font-semibold">{label}</span>
    <b className={`font-mono text-base tabular-nums ${urgent ? "text-[var(--danger)]" : ""}`}>{typeof value === "number" ? formatNumber(value) : value}</b>
    <ArrowRight size={15} aria-hidden="true" className="text-[var(--a-muted)]" />
  </Link>;
}
