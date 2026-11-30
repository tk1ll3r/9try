import { useQuery } from "@tanstack/react-query";
import { Megaphone, Send } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { locale, t } from "../../../../kernel/i18n";
import { Button } from "../../../../kernel/ui/Button";
import { Card } from "../../../../kernel/ui/Card";
import { DialogPanel } from "../../../../kernel/ui/DialogPanel";
import { share, type Audience } from "../../domain/Admin";
import { adminKey, Empty, Failed, Loading, number, serviceName, Stat, useAct, useAdmin, when } from "../parts";

const audiences: [Audience, string][] = [["active30", t("Ai mở app trong 30 ngày")], ["active14", t("Ai mở app trong 14 ngày")], ["all", t("Mọi thành viên")]];
const audienceName = (audience: Audience) => audiences.find(([value]) => value === audience)?.[1] ?? audience;
const seconds = (value: number | null) => value === null ? "—" : t("{0} giây", new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value));

/** Push: what was sent, what failed or waits, which devices; and a notification from the app to everyone. */
export default function Push() {
  const admin = useAdmin();
  const stats = useQuery({ queryKey: [...adminKey, "push"], queryFn: () => admin.push() });
  const sent = useQuery({ queryKey: [...adminKey, "broadcasts"], queryFn: () => admin.broadcasts() });
  const { run, busy, notice } = useAct();
  const data = stats.data;

  return <div className="space-y-4">
    {notice}
    <Card title={t("Thông báo đẩy")}>
      {stats.isError ? <Failed error={stats.error} /> : !data ? <Loading className="h-40" /> : <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label={t("Đã gửi, 24 giờ")} value={number(data.day.delivered)} note={t("7 ngày: {0}", number(data.week.delivered))} />
          <Stat label={t("Lỗi, 24 giờ")} value={number(data.day.failed)} note={t("7 ngày: {0}", number(data.week.failed))} tone={data.day.failed > 0 ? "danger" : undefined} />
          <Stat label={t("Đang chờ quá hạn")} value={number(data.late)} note={t("quá 2 phút")} tone={data.late > 0 ? "danger" : undefined} />
          <Stat label={t("Độ trễ")} value={seconds(data.delay.p50)} note={t("9/10 dưới {0}", seconds(data.delay.p90))} />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label={t("Người có thiết bị")} value={number(data.people)} note={t("{0} thành viên", share(data.people, data.members))} />
          <Stat label={t("Thiết bị")} value={number(data.devices)} note={t("+{0} trong 7 ngày", data.newDevices7d)} />
          <Stat label={t("Đã hủy, 24 giờ")} value={number(data.day.canceled)} note={t("đã đọc trước khi gửi")} />
          <Stat label={t("Đang chờ")} value={number(data.day.waiting)} />
        </div>
        {data.services.length > 0 && <ul className="grid gap-1 text-sm sm:grid-cols-2">{data.services.map(([service, devices]) =>
          <li key={service} className="flex justify-between gap-3 rounded-xl bg-[var(--soft)] px-3 py-2"><span>{serviceName(service)}</span><b className="tabular-nums">{number(devices)}</b></li>)}</ul>}
        {data.errors.length > 0 && <details className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] px-3">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">{t("Lỗi gửi hay gặp, 7 ngày")}</summary>
          <ul className="grid gap-1 pb-3 text-sm">{data.errors.map(item => <li key={item.error} className="flex justify-between gap-3"><span className="min-w-0 break-words">{item.error}</span><b className="tabular-nums">×{item.count}</b></li>)}</ul>
        </details>}
      </div>}
    </Card>

    <Composer onSend={(title, body, path, audience) => run(async () => {
      const told = await admin.broadcast(title, body, path, audience);
      return t("Đã gửi tới {0} người.", told);
    })} busy={busy} />

    <Card title={t("Đã gửi")}>
      {sent.isError ? <Failed error={sent.error} /> : sent.isPending ? <Loading /> : !sent.data?.length ? <Empty>{t("Chưa gửi thông báo nào cho mọi người.")}</Empty> :
        <ul className="grid gap-2">{sent.data.map(item => <li key={item.id} className="admin-row">
          <Megaphone size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-[var(--muted)]" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-bold">{item.title}</p>
            {item.body && <p className="break-words">{item.body}</p>}
            <p className="mt-1 text-[var(--muted)]">{[when(item.createdAt), audienceName(item.audience), t("{0} người nhận · {1} đã đọc", item.recipients, item.opened), item.path, item.sentBy].filter(Boolean).join(" · ")}</p>
          </div>
        </li>)}</ul>}
    </Card>
  </div>;
}

function Composer({ onSend, busy }: { onSend(title: string, body: string, path: string, audience: Audience): void; busy: boolean }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [path, setPath] = useState("/");
  const [audience, setAudience] = useState<Audience>("active30");
  const [asking, setAsking] = useState(false);
  const titleId = useId();
  const bodyId = useId();
  const pathId = useId();
  // The rule a push follows a link by (safeUrl in notificationTexts.ts): a plain path inside the app.
  const validPath = /^\/[A-Za-z0-9_\-/]*$/.test(path) && !path.includes("//");
  const ready = title.trim().length >= 2 && validPath;
  const ask = (event: FormEvent) => { event.preventDefault(); if (ready) setAsking(true); };

  return <Card title={t("Gửi thông báo cho mọi người")}>
    <form onSubmit={ask} className="grid gap-4 lg:grid-cols-[1fr_18rem]">
      <div className="grid gap-3">
        <label htmlFor={titleId} className="grid gap-1 text-sm font-semibold">{t("Tiêu đề")}
          <input id={titleId} className="field" required minLength={2} maxLength={80} value={title} onChange={event => setTitle(event.target.value)} />
        </label>
        <label htmlFor={bodyId} className="grid gap-1 text-sm font-semibold">{t("Nội dung")}
          <textarea id={bodyId} className="field min-h-24" maxLength={200} value={body} onChange={event => setBody(event.target.value)} />
          <span className="text-xs font-normal text-[var(--muted)]">{t("{0}/200 ký tự", body.length)}</span>
        </label>
        <label htmlFor={pathId} className="grid gap-1 text-sm font-semibold">{t("Chạm vào thì mở")}
          <input id={pathId} className="field" value={path} onChange={event => setPath(event.target.value.trim())} aria-invalid={!validPath} />
          {!validPath && <span className="text-xs font-semibold text-[var(--danger)]">{t("Một trang trong app, bắt đầu bằng /, ví dụ /meditate.")}</span>}
        </label>
        <fieldset className="grid gap-1">
          <legend className="mb-1 text-sm font-semibold">{t("Gửi tới")}</legend>
          {audiences.map(([value, label]) => <label key={value} className="flex min-h-11 items-center gap-2 text-sm">
            <input type="radio" name="broadcast-audience" className="size-4" checked={audience === value} onChange={() => setAudience(value)} />{label}
          </label>)}
        </fieldset>
      </div>
      <div className="grid content-start gap-3">
        <p className="text-sm font-semibold text-[var(--muted)]">{t("Mọi người sẽ thấy")}</p>
        <div className="admin-notice-preview" aria-label={t("Xem trước thông báo")} role="group">
          <p className="flex items-center gap-2 text-xs font-semibold text-[var(--muted)]"><img src="/icon.svg" alt="" width={18} height={18} className="size-[18px] rounded-md" />Gnouht Together</p>
          <p className="mt-1 break-words font-bold">{title.trim() || t("Tiêu đề")}</p>
          {body.trim() && <p className="break-words text-sm">{body.trim()}</p>}
        </div>
        <Button type="submit" disabled={busy || !ready}><Send size={16} aria-hidden="true" />{t("Gửi")}</Button>
        <p className="text-xs text-[var(--muted)]">{t("Tối đa 3 lần mỗi ngày. Ai tắt loại “Thông báo từ Gnouht” vẫn thấy trong hộp thư nhưng không nhận thông báo đẩy.")}</p>
      </div>
    </form>
    <DialogPanel open={asking} onOpenChange={setAsking} size="sm" title={t("Gửi thông báo này?")}
      description={t("“{0}” tới: {1}. Không thu hồi được sau khi gửi.", title.trim(), audienceName(audience))}>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={() => setAsking(false)}>{t("Thôi")}</Button>
        <Button onClick={() => { setAsking(false); onSend(title.trim(), body.trim(), path, audience); }}><Send size={16} aria-hidden="true" />{t("Gửi")}</Button>
      </div>
    </DialogPanel>
  </Card>;
}
