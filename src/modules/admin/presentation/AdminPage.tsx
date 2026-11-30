import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Flag, Inbox, RefreshCw, ShieldCheck, Trophy } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { localDateKey } from "../../../kernel/dates";
import { errorMessage } from "../../../kernel/errors";
import { useFeatures } from "../../../kernel/features";
import { locale, t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { Card } from "../../../kernel/ui/Card";
import { bytes, share, type Health, type Report } from "../domain/Admin";
import { adminModule } from "../admin.module";

const adminKey = ["admin"] as const;
const kindNames: Record<Report["kind"], string> = { message: t("Tin nhắn ở Kênh chung"), wish: t("Điều ước"), feed_post: t("Bài viết") };
const reasonNames: Record<string, string> = { spam: t("Spam hoặc quảng cáo"), harassment: t("Quấy rối hoặc bắt nạt"), inappropriate: t("Nội dung không phù hợp"), other: t("Lý do khác") };
const when = (instant: string) => new Date(instant).toLocaleString(locale, { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return <div className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3">
    <p className="text-xs font-semibold text-[var(--muted)]">{label}</p>
    <p className="mt-0.5 text-2xl font-black tabular-nums">{value}</p>
    {note && <p className="text-xs text-[var(--muted)]">{note}</p>}
  </div>;
}

/** People who opened the app each of the last 14 days: one series, so no legend; the table says it in words. */
function DailyChart({ daily }: { daily: Health["daily"] }) {
  const [active, setActive] = useState<number | null>(null);
  const top = Math.max(1, ...daily.map(item => item.active));
  const shown = active === null ? daily.length - 1 : active;
  const label = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString(locale, { day: "numeric", month: "numeric" });
  return <figure className="hours-chart" aria-labelledby="daily-title">
    <figcaption>
      <p id="daily-title" className="text-sm font-semibold text-[var(--muted)]">{t("Người mở ứng dụng mỗi ngày, 14 ngày qua")}</p>
      {daily[shown] && <p aria-live="polite" className="mt-1 font-bold">{t("{0}: {1} người", label(daily[shown]!.day), daily[shown]!.active)}</p>}
    </figcaption>
    <div className="hours-plot !h-28" style={{ gridTemplateColumns: `repeat(${daily.length}, minmax(0, 1fr))` }} aria-hidden="true" onPointerLeave={() => setActive(null)}>
      {daily.map((item, index) => <div key={item.day} className="hours-col" data-active={active === index || undefined} onPointerEnter={() => setActive(index)} onPointerDown={() => setActive(index)}>
        <span className="hours-bar" style={{ height: item.active ? `max(3px, ${(item.active / top) * 100}%)` : "0" }} />
      </div>)}
    </div>
    <table className="sr-only">
      <caption>{t("Người mở ứng dụng mỗi ngày, 14 ngày qua")}</caption>
      <tbody>{daily.map(item => <tr key={item.day}><th scope="row">{label(item.day)}</th><td>{item.active}</td></tr>)}</tbody>
    </table>
  </figure>;
}

/**
 * The app admin's page (/admin). What it shows is read again on every visit; the server refuses every part of it
 * to anyone but an app admin, so the Menu entry only saves others a tap.
 */
export function AdminPage() {
  const admin = useModule(adminModule);
  const features = useFeatures();
  const queries = useQueryClient();
  const allowed = features.has("app_admin");
  const health = useQuery({ queryKey: [...adminKey, "health"], queryFn: () => admin.health(), enabled: allowed });
  const reports = useQuery({ queryKey: [...adminKey, "reports"], queryFn: () => admin.reports(), enabled: allowed });
  const errors = useQuery({ queryKey: [...adminKey, "errors"], queryFn: () => admin.errors(), enabled: allowed });
  const [notice, setNotice] = useState("");
  const [startsOn, setStartsOn] = useState(() => localDateKey(new Date()));
  const [title, setTitle] = useState(t("Thử thách 7 ngày"));
  const [muteWriter, setMuteWriter] = useState<Record<string, boolean>>({});
  const act = useMutation({
    mutationFn: (job: () => Promise<string>) => job(),
    onSuccess: text => setNotice(text),
    onError: cause => setNotice(errorMessage(cause, t("Chưa làm được. Hãy thử lại."))),
    onSettled: () => queries.invalidateQueries({ queryKey: adminKey }),
  });

  if (features.ready && !allowed) return <Card title={t("Quản trị")}><p className="text-sm text-[var(--muted)]">{t("Trang này chỉ dành cho quản trị viên.")}</p></Card>;
  const data = health.data;
  const startChallenge = (event: FormEvent) => {
    event.preventDefault();
    act.mutate(async () => { await admin.startChallenge(startsOn, title.trim()); return t("Đã mở mùa thử thách. Mọi người được báo lúc 8 giờ ngày bắt đầu."); });
  };

  return <div className="mx-auto max-w-5xl space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-sm font-semibold text-[var(--muted)]">{t("Chỉ quản trị viên thấy trang này")}</p>
        <h1 className="mt-1 flex items-center gap-2 text-4xl font-black tracking-[-.045em]"><ShieldCheck size={30} aria-hidden="true" /> {t("Quản trị")}</h1>
      </div>
      <Button variant="ghost" disabled={health.isFetching} onClick={() => void queries.invalidateQueries({ queryKey: adminKey })}><RefreshCw size={16} aria-hidden="true" /> {t("Tải lại")}</Button>
    </header>
    {notice && <p role="status" className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3 text-sm font-semibold">{notice}</p>}
    {health.isError && <p role="alert" className="rounded-2xl bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{errorMessage(health.error, t("Chưa tải được số liệu."))}</p>}

    <Card title={t("Sức khỏe")}>
      {!data ? <div role="status" aria-label={t("Đang tải…")} className="skeleton h-40 !rounded-2xl" /> : <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label={t("Thành viên")} value={String(data.users)} note={t("+{0} trong 7 ngày", data.new7d)} />
          <Stat label={t("Hôm nay")} value={String(data.dau)} note={t("người mở ứng dụng")} />
          <Stat label={t("7 ngày")} value={String(data.wau)} note={t("30 ngày: {0}", data.mau)} />
          <Stat label={t("Độ gắn bó")} value={share(data.dau, data.mau)} note={t("hôm nay / 30 ngày")} />
        </div>
        <DailyChart daily={data.daily} />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label={t("Có thông báo đẩy")} value={share(data.pushUsers, data.users)} note={t("{0} người", data.pushUsers)} />
          <Stat label={t("Có @username")} value={share(data.withUsername, data.users)} />
          <Stat label={t("Có ảnh đại diện")} value={share(data.withAvatar, data.users)} />
          <Stat label={t("Có tên hiển thị")} value={share(data.withName, data.users)} />
        </div>
        {data.pushServices.length > 0 && <p className="text-sm text-[var(--muted)]">{t("Thiết bị nhận thông báo: {0}", data.pushServices.map(([name, count]) => `${name} ${count}`).join(" · "))}</p>}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label={t("Báo cáo đang chờ")} value={String(data.openReports)} />
          <Stat label={t("Góp ý chưa đọc")} value={String(data.unreadFeedback)} />
          <Stat label={t("Lỗi 24 giờ")} value={String(data.errors24h)} note={t("{0} loại", data.errorKinds24h)} />
          <Stat label={t("Cơ sở dữ liệu")} value={bytes(data.databaseBytes, locale)} note={t("{0} ảnh · {1} hôm nay", data.mediaFiles, data.mediaToday)} />
        </div>
        <Link to="/feedback" className="pressable inline-flex min-h-11 items-center gap-2 rounded-2xl border border-[var(--border)] px-3 text-sm font-semibold"><Inbox size={16} aria-hidden="true" /> {t("Mở hộp thư góp ý")}</Link>
      </div>}
    </Card>

    <Card title={t("Báo cáo vi phạm · {0}", reports.data?.length ?? 0)} action={<Flag size={18} className="text-[var(--muted)]" />}>
      {reports.isPending ? <div className="skeleton h-20 !rounded-2xl" /> : reports.data?.length ? <ul className="grid gap-3">{reports.data.map(item => {
        const key = `${item.kind}:${item.id}`;
        return <li key={key} className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{kindNames[item.kind]} · {t("{0} báo cáo", item.reports)} · {when(item.lastAt)}</p>
          <p className="mt-1 break-words font-semibold">“{item.excerpt || t("(không có chữ)")}”</p>
          <p className="mt-1 text-sm text-[var(--muted)]">{t("Người viết: {0}", item.ownerName || "—")} · {item.reasons.map(reason => reasonNames[reason] ?? reason).join(", ")}{item.note ? ` · “${item.note}”` : ""}</p>
          {item.mutedUntil && <p className="mt-1 text-xs font-semibold text-[var(--danger)]">{t("Đang bị tắt tiếng tới {0}", when(item.mutedUntil))}</p>}
          <label className="mt-2 flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={!!muteWriter[key]} onChange={event => setMuteWriter({ ...muteWriter, [key]: event.target.checked })} /> {t("Tắt tiếng người viết ở Kênh chung 24 giờ")}</label>
          <div className="mt-1 flex flex-wrap gap-2">
            <Button variant="danger" disabled={act.isPending} onClick={() => act.mutate(async () => { await admin.resolve(item.kind, item.id, "remove", muteWriter[key] ? 1440 : 0); return t("Đã gỡ nội dung."); })}>{t("Gỡ nội dung")}</Button>
            <Button variant="ghost" disabled={act.isPending} onClick={() => act.mutate(async () => { await admin.resolve(item.kind, item.id, "dismiss", muteWriter[key] ? 1440 : 0); return t("Đã bỏ qua báo cáo."); })}>{t("Bỏ qua")}</Button>
          </div>
        </li>;
      })}</ul> : <p className="text-sm text-[var(--muted)]">{t("Không có báo cáo nào đang chờ.")}</p>}
    </Card>

    <Card title={t("Lỗi trên thiết bị")}>
      {errors.isPending ? <div className="skeleton h-20 !rounded-2xl" /> : errors.data?.length ? <ul className="grid gap-2">{errors.data.map(item => <li key={`${item.kind}${item.message}${item.lastSeen}`}>
        <details className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] px-3">
          <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-2 py-2 text-sm">
            <b className="tabular-nums">×{item.count}</b><span className="rounded-full bg-[var(--surface)] px-2 text-xs font-bold">{item.kind}</span>
            <span className="min-w-0 flex-1 break-words font-semibold">{item.message}</span>
            <span className="text-xs text-[var(--muted)]">{when(item.lastSeen)}</span>
          </summary>
          <p className="pb-2 text-xs text-[var(--muted)]">{[item.path, item.agent, item.release].filter(Boolean).join(" · ")}</p>
          {item.stack && <pre className="mb-3 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-[var(--surface)] p-2 text-xs">{item.stack}</pre>}
        </details>
      </li>)}</ul> : <p className="text-sm text-[var(--muted)]">{t("Chưa có lỗi nào được báo về.")}</p>}
    </Card>

    <Card title={t("Thử thách 7 ngày")} action={<Trophy size={18} className="text-[var(--muted)]" />}>
      <form onSubmit={startChallenge} className="grid gap-3 sm:grid-cols-[1fr_12rem_auto] sm:items-end">
        <label className="grid gap-1 text-sm font-semibold">{t("Tên mùa")}<input className="field" required minLength={2} maxLength={80} value={title} onChange={event => setTitle(event.target.value)} /></label>
        <label className="grid gap-1 text-sm font-semibold">{t("Ngày bắt đầu")}<input className="field" type="date" required value={startsOn} onChange={event => setStartsOn(event.target.value)} /></label>
        <Button type="submit" disabled={act.isPending}>{t("Mở mùa thử thách")}</Button>
      </form>
      <p className="mt-2 text-xs leading-5 text-[var(--muted)]">{t("Mỗi ngày đủ một khoảnh khắc và 10 phút thiền, tụng hay tập trung (từ 4 giờ sáng tới 4 giờ sáng hôm sau). Đủ 7 ngày được huy hiệu.")}</p>
    </Card>
  </div>;
}
