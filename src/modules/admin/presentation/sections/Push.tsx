import { useQuery } from "@tanstack/react-query";
import { Megaphone, Send, Sparkles } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { locale, t } from "../../../../kernel/i18n";
import { Button } from "../../../../kernel/ui/Button";
import { Chip } from "../../../../kernel/ui/Chip";
import { DialogPanel } from "../../../../kernel/ui/DialogPanel";
import { share, type Audience } from "../../domain/Admin";
import { adminKey, Empty, Failed, Loading, number, serviceName, Stat, useAct, useAdmin, when } from "../parts";
import { DonutChart, QuotaBullet, type ChartTone } from "../ui/charts";
import { Badge, Panel } from "../ui/kit";

const audiences: [Audience, string][] = [
  ["active30", t("Ai mở app trong 30 ngày")],
  ["active14", t("Ai mở app trong 14 ngày")],
  ["all", t("Mọi thành viên")],
  ["no_username", t("Chưa đặt @username")],
  ["no_push", t("Chưa bật thông báo đẩy")],
  ["no_friends", t("Chưa có bạn bè")],
];
const audienceName = (audience: Audience) => audiences.find(([value]) => value === audience)?.[1] ?? audience;
const seconds = (value: number | null) => value === null ? "—" : t("{0} giây", new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value));

const serviceTone = (service: string): ChartTone =>
  service === "google" ? 2 : service === "apple" ? 1 : service === "mozilla" ? 4 : service === "microsoft" ? 5 : 3;

interface Template {
  id: string;
  label: string;
  title: string;
  body: string;
  path: string;
  audience: Audience;
}

const templates: Template[] = [
  {
    id: "profile",
    label: t("Nhắc đặt @username"),
    title: t("Hoàn thiện hồ sơ Gnouht của bạn"),
    body: t("Đặt @username để bạn bè tìm thấy bạn dễ hơn và mở khóa đầy đủ tính năng cộng đồng nhé."),
    path: "/me",
    audience: "no_username",
  },
  {
    id: "push",
    label: t("Mời bật thông báo"),
    title: t("Đừng bỏ lỡ tin nhắn từ bạn bè"),
    body: t("Bật thông báo trên thiết bị để nhận tin mới, khoảnh khắc và lời mời từ bạn bè ngay lập tức."),
    path: "/me",
    audience: "no_push",
  },
  {
    id: "connect",
    label: t("Gợi ý Kênh chung"),
    title: t("Ghé Kênh chung làm quen nhé"),
    body: t("Gửi một lời chào hoặc kết nối với bạn bè mới đang hoạt động cùng bạn hôm nay."),
    path: "/chat",
    audience: "no_friends",
  },
];

type PreviewPlatform = "ios" | "android" | "inbox";

/** Push Operations: delivery health, Donut device breakdown, QuotaBullet gauges, templated segmented broadcast composer. */
export default function Push() {
  const admin = useAdmin();
  const stats = useQuery({ queryKey: [...adminKey, "push"], queryFn: () => admin.push() });
  const sent = useQuery({ queryKey: [...adminKey, "broadcasts"], queryFn: () => admin.broadcasts() });
  const { run, busy } = useAct();
  const data = stats.data;

  const dayTotal = data ? data.day.delivered + data.day.failed : 0;
  const deliveryRate = dayTotal > 0 ? Math.round((data!.day.delivered / dayTotal) * 100) : 100;
  const reachPct = data && data.members > 0 ? Math.round((data.people / data.members) * 100) : 0;

  return <div className="admin-grid">
    <Panel title={t("Thông báo đẩy")} hint={t("Hiệu suất gửi 24 giờ, phân bổ thiết bị và tỷ lệ tiếp cận.")}>
      {stats.isError ? <Failed error={stats.error} /> : !data ? <Loading className="h-40" /> : <div className="admin-grid">
        <div className="span-12 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <Stat label={t("Đã gửi, 24 giờ")} value={number(data.day.delivered)} note={t("7 ngày: {0}", number(data.week.delivered))} />
          <Stat label={t("Lỗi, 24 giờ")} value={number(data.day.failed)} note={t("7 ngày: {0}", number(data.week.failed))} tone={data.day.failed > 0 ? "danger" : undefined} />
          <Stat label={t("Đang chờ quá hạn")} value={number(data.late)} note={t("quá 2 phút")} tone={data.late > 0 ? "danger" : undefined} />
          <Stat label={t("Độ trễ")} value={seconds(data.delay.p50)} note={t("9/10 dưới {0}", seconds(data.delay.p90))} />
        </div>

        <div className="span-6 grid content-start gap-3">
          <QuotaBullet
            label={t("Tỷ lệ gửi thành công (24h)")}
            value={deliveryRate}
            max={100}
            displayValue={`${deliveryRate}%`}
            targetPct={95}
            tone={deliveryRate >= 95 ? "ok" : deliveryRate >= 85 ? "warn" : "danger"}
            note={dayTotal > 0 ? t("{0} thành công · {1} lỗi · {2} hủy · {3} đang chờ", number(data.day.delivered), number(data.day.failed), number(data.day.canceled), number(data.day.waiting)) : t("Chưa có lượt gửi trong 24 giờ qua.")}
          />
          <QuotaBullet
            label={t("Độ phủ thiết bị nhận thông báo")}
            value={data.people}
            max={Math.max(1, data.members)}
            displayValue={`${number(data.people)} / ${number(data.members)} (${reachPct}%)`}
            targetPct={60}
            tone={reachPct >= 60 ? "ok" : reachPct >= 35 ? "brand" : "warn"}
            note={t("{0} thiết bị đang đăng ký (+{1} trong 7 ngày)", number(data.devices), number(data.newDevices7d))}
          />
        </div>

        <div className="span-6">
          {data.services.length > 0 ? (
            <DonutChart
              label={t("Thiết bị theo dịch vụ thông báo")}
              centerLabel={t("Thiết bị")}
              items={data.services.map(([service, devices]) => ({
                key: service,
                label: serviceName(service),
                value: devices,
                tone: serviceTone(service),
              }))}
            />
          ) : (
            <Empty>{t("Chưa có thiết bị nào đăng ký nhận thông báo đẩy.")}</Empty>
          )}
        </div>

        {data.errors.length > 0 && <details className="span-12 rounded-2xl border border-[var(--a-line)] bg-[var(--a-soft)] px-3.5">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">{t("Lỗi gửi hay gặp, 7 ngày")}</summary>
          <ul className="grid gap-1.5 pb-3 text-sm">{data.errors.map(item => <li key={item.error} className="flex justify-between gap-3"><span className="min-w-0 break-words font-mono text-xs">{item.error}</span><b className="font-mono">×{item.count}</b></li>)}</ul>
        </details>}
      </div>}
    </Panel>

    <Composer onSend={(title, body, path, audience) => run(async () => {
      const told = await admin.broadcast(title, body, path, audience);
      return t("Đã gửi tới {0} người.", told);
    })} busy={busy} />

    <Panel title={t("Đã gửi")}>
      {sent.isError ? <Failed error={sent.error} /> : sent.isPending ? <Loading /> : !sent.data?.length ? <Empty>{t("Chưa gửi thông báo nào cho mọi người.")}</Empty> :
        <ul className="grid gap-2">{sent.data.map(item => <li key={item.id} className="admin-row">
          <Megaphone size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-[var(--a-muted)]" />
          <div className="min-w-0 flex-1 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-bold">{item.title}</p>
              <Badge tone="info">{audienceName(item.audience)}</Badge>
              <Badge tone="ok">{share(item.opened, item.recipients)}</Badge>
            </div>
            {item.body && <p className="mt-0.5 break-words">{item.body}</p>}
            <p className="mt-1 text-xs text-[var(--a-muted)]">{[when(item.createdAt), t("{0} người nhận · {1} đã đọc", item.recipients, item.opened), item.path, item.sentBy].filter(Boolean).join(" · ")}</p>
          </div>
        </li>)}</ul>}
    </Panel>
  </div>;
}

function Composer({ onSend, busy }: { onSend(title: string, body: string, path: string, audience: Audience): void; busy: boolean }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [path, setPath] = useState("/");
  const [audience, setAudience] = useState<Audience>("active30");
  const [platform, setPlatform] = useState<PreviewPlatform>("ios");
  const [asking, setAsking] = useState(false);
  const titleId = useId();
  const bodyId = useId();
  const pathId = useId();
  // The rule a push follows a link by (safeUrl in notificationTexts.ts): a plain path inside the app.
  const validPath = /^\/[A-Za-z0-9_\-/]*$/.test(path) && !path.includes("//");
  const ready = title.trim().length >= 2 && validPath;
  const ask = (event: FormEvent) => { event.preventDefault(); if (ready) setAsking(true); };

  const applyTemplate = (tpl: Template) => {
    setTitle(tpl.title);
    setBody(tpl.body);
    setPath(tpl.path);
    setAudience(tpl.audience);
  };

  return <Panel title={t("Gửi thông báo cho mọi người")} hint={t("Hỗ trợ mẫu nhanh và phân khúc kích hoạt (chưa đặt @username, chưa bật thông báo, chưa có bạn).")}>
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <span className="inline-flex items-center gap-1 text-xs font-bold text-[var(--a-muted)]">
        <Sparkles size={13} aria-hidden="true" />{t("Mẫu nhanh:")}
      </span>
      {templates.map(tpl => (
        <button key={tpl.id} type="button" onClick={() => applyTemplate(tpl)}
          className="inline-flex min-h-11 items-center rounded-xl border border-[var(--a-line)] bg-[var(--a-soft)] px-3 text-xs font-bold text-[var(--a-ink)] transition hover:border-[var(--chart-1)]">
          {tpl.label}
        </button>
      ))}
    </div>

    <form onSubmit={ask} className="grid gap-4 lg:grid-cols-[1fr_20rem]">
      <div className="grid gap-3">
        <label htmlFor={titleId} className="grid gap-1 text-sm font-semibold">{t("Tiêu đề")}
          <input id={titleId} className="field" required minLength={2} maxLength={80} value={title} onChange={event => setTitle(event.target.value)} />
        </label>
        <label htmlFor={bodyId} className="grid gap-1 text-sm font-semibold">{t("Nội dung")}
          <textarea id={bodyId} className="field min-h-24" maxLength={200} value={body} onChange={event => setBody(event.target.value)} />
          <span className="text-xs font-normal text-[var(--a-muted)]">{t("{0}/200 ký tự", body.length)}</span>
        </label>
        <label htmlFor={pathId} className="grid gap-1 text-sm font-semibold">{t("Chạm vào thì mở")}
          <input id={pathId} className="field font-mono text-sm" value={path} onChange={event => setPath(event.target.value.trim())} aria-invalid={!validPath} />
          {!validPath && <span className="text-xs font-semibold text-[var(--danger)]">{t("Một trang trong app, bắt đầu bằng /, ví dụ /meditate.")}</span>}
        </label>
        <fieldset className="grid gap-1.5 sm:grid-cols-2">
          <legend className="mb-1 text-sm font-semibold">{t("Gửi tới")}</legend>
          {audiences.map(([value, label]) => <label key={value} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 text-sm transition ${audience === value ? "border-[var(--chart-1)] bg-[var(--a-brand-soft)] font-semibold" : "border-[var(--a-line)] bg-[var(--a-soft)]"}`}>
            <input type="radio" name="broadcast-audience" className="size-4" checked={audience === value} onChange={() => setAudience(value)} />{label}
          </label>)}
        </fieldset>
      </div>
      <div className="grid content-start gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold text-[var(--a-muted)]">{t("Mọi người sẽ thấy")}</p>
          <div role="group" aria-label={t("Nền tảng xem trước")} className="flex gap-1">
            <Chip pressed={platform === "ios"} onClick={() => setPlatform("ios")}>iOS</Chip>
            <Chip pressed={platform === "android"} onClick={() => setPlatform("android")}>Android</Chip>
            <Chip pressed={platform === "inbox"} onClick={() => setPlatform("inbox")}>{t("Hộp thư")}</Chip>
          </div>
        </div>
        <div className={`admin-notice-preview ${platform === "ios" ? "!rounded-[1.25rem]" : platform === "android" ? "!rounded-2xl" : "!rounded-xl !border-l-4 !border-l-[var(--chart-1)]"}`} aria-label={t("Xem trước thông báo")} role="group">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--a-muted)]">
            <span className="flex items-center gap-2"><img src="/icon.svg" alt="" width={18} height={18} className="size-[18px] rounded-md" />Gnouht Together</span>
            <span>{platform === "ios" ? t("bây giờ") : platform === "android" ? "· " + t("vừa xong") : t("Thông báo")}</span>
          </div>
          <p className="mt-1.5 break-words font-bold">{title.trim() || t("Tiêu đề")}</p>
          {body.trim() && <p className="mt-0.5 break-words text-sm text-[var(--a-muted)]">{body.trim()}</p>}
          {platform === "inbox" && validPath && <p className="mt-1.5 font-mono text-xs text-[var(--chart-1)]">{path}</p>}
        </div>
        <Button type="submit" disabled={busy || !ready}><Send size={16} aria-hidden="true" />{t("Gửi")}</Button>
        <p className="text-xs text-[var(--a-muted)]">{t("Tối đa 3 lần mỗi ngày. Ai tắt loại “Thông báo từ Gnouht” vẫn thấy trong hộp thư nhưng không nhận thông báo đẩy.")}</p>
      </div>
    </form>
    <DialogPanel open={asking} onOpenChange={setAsking} size="sm" title={t("Gửi thông báo này?")}
      description={t("“{0}” tới: {1}. Không thu hồi được sau khi gửi.", title.trim(), audienceName(audience))}>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={() => setAsking(false)}>{t("Thôi")}</Button>
        <Button onClick={() => { setAsking(false); onSend(title.trim(), body.trim(), path, audience); }}><Send size={16} aria-hidden="true" />{t("Gửi")}</Button>
      </div>
    </DialogPanel>
  </Panel>;
}
