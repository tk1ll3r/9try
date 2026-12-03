import { useQuery } from "@tanstack/react-query";
import { Check, CheckCircle2, Copy, RotateCcw } from "lucide-react";
import { useState } from "react";
import { locale, t } from "../../../../kernel/i18n";
import { Button } from "../../../../kernel/ui/Button";
import { Chip } from "../../../../kernel/ui/Chip";
import { bytes, type ErrorState } from "../../domain/Admin";
import { adminKey, dayLabel, Empty, Failed, Loading, number, useAct, useAdmin, when } from "../parts";
import { BarChart, QuotaBullet } from "../ui/charts";
import { Badge, Panel } from "../ui/kit";

const errorStates: [ErrorState, string][] = [["open", t("Đang mở")], ["resolved", t("Đã xử lý")], ["all", t("Tất cả")]];
const DB_FREE_LIMIT_BYTES = 500 * 1000 * 1000; // 500 MB Supabase Free limit

/** System Operations: client error stacktraces (1-click copy), cron health status badges, DB quota bullet, daily media chart. */
export default function System() {
  const admin = useAdmin();
  const system = useQuery({ queryKey: [...adminKey, "system"], queryFn: () => admin.system() });
  const [state, setState] = useState<ErrorState>("open");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const errors = useQuery({ queryKey: [...adminKey, "errors", state], queryFn: () => admin.errors(state) });
  const { run, busy } = useAct();
  const data = system.data;
  const today = data?.mediaDaily.at(-1);

  const dbPct = data ? Math.round((data.databaseBytes / DB_FREE_LIMIT_BYTES) * 100) : 0;
  const dbTone = dbPct >= 80 ? "danger" : dbPct >= 60 ? "warn" : "ok";

  const copyStack = (fingerprint: string, message: string, stack: string | null, path: string | null) => {
    const payload = [message, path ? `Path: ${path}` : "", stack ?? ""].filter(Boolean).join("\n");
    void navigator.clipboard?.writeText(payload).then(() => {
      setCopiedKey(fingerprint);
      window.setTimeout(() => setCopiedKey(prev => prev === fingerprint ? null : prev), 2000);
    });
  };

  return <div className="admin-grid">
    <Panel title={t("Lỗi trên thiết bị")}>
      <div role="group" aria-label={t("Trạng thái lỗi")} className="mb-3 flex flex-wrap gap-2">
        {errorStates.map(([value, label]) => <Chip key={value} pressed={state === value} onClick={() => setState(value)}>{label}</Chip>)}
      </div>
      {errors.isError ? <Failed error={errors.error} /> : errors.isPending ? <Loading /> : !errors.data?.length
        ? <Empty>{state === "open" ? t("Không có lỗi nào đang mở.") : t("Chưa có lỗi nào được báo về.")}</Empty>
        : <ul className="grid gap-2">{errors.data.map(item => <li key={item.fingerprint}>
          <details className="rounded-2xl border border-[var(--a-line)] bg-[var(--a-soft)] px-3.5">
            <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-2 py-2 text-sm">
              <b className="font-mono">×{item.count}</b><Badge>{item.kind}</Badge>
              {item.resolvedAt && <Badge tone="ok">{t("Đã xử lý")}</Badge>}
              <span className="min-w-0 flex-1 break-words font-semibold">{item.message}</span>
              <span className="text-xs text-[var(--a-muted)]">{when(item.lastSeen)}</span>
            </summary>
            <p className="pb-2 text-xs text-[var(--a-muted)]">{[t("lần đầu {0}", when(item.firstSeen)), item.path, item.agent, item.release].filter(Boolean).join(" · ")}</p>
            {item.stack && <pre className="mb-3 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-[var(--a-line)] bg-[var(--a-panel)] p-2.5 font-mono text-xs">{item.stack}</pre>}
            <div className="flex flex-wrap gap-2 pb-3">
              {item.resolvedAt
                ? <Button variant="ghost" disabled={busy} onClick={() => run(async () => { await admin.resolveError(item.fingerprint, false); return t("Đã mở lại lỗi."); })}><RotateCcw size={16} aria-hidden="true" />{t("Mở lại")}</Button>
                : <Button variant="secondary" disabled={busy} onClick={() => run(async () => { await admin.resolveError(item.fingerprint, true); return t("Đã đánh dấu đã xử lý. Nếu lỗi xuất hiện lại, nó tự mở lại."); })}><CheckCircle2 size={16} aria-hidden="true" />{t("Đã xử lý")}</Button>}
              <Button variant="ghost" onClick={() => copyStack(item.fingerprint, item.message, item.stack, item.path)}>
                {copiedKey === item.fingerprint ? <><Check size={15} aria-hidden="true" />{t("Đã chép")}</> : <><Copy size={15} aria-hidden="true" />{t("Chép lỗi")}</>}
              </Button>
            </div>
          </details>
        </li>)}</ul>}
    </Panel>

    {system.isError && <Failed error={system.error} />}
    <Panel title={t("Việc chạy theo giờ")}>
      {!data ? <Loading className="h-40" /> : data.jobs.length === 0 ? <Empty>{t("Không đọc được danh sách việc chạy theo giờ.")}</Empty> :
        <div className="admin-scroll"><table className="admin-plain">
          <thead><tr>
            <th scope="col">{t("Việc")}</th>
            <th scope="col">{t("Trạng thái")}</th>
            <th scope="col">{t("Lịch")}</th>
            <th scope="col" className="num">{t("Lần chạy 24 giờ")}</th>
            <th scope="col" className="num">{t("Lỗi")}</th>
            <th scope="col" className="num">{t("Trung bình")}</th>
            <th scope="col">{t("Lần cuối")}</th>
          </tr></thead>
          <tbody>{data.jobs.map(job => {
            const healthy = job.failed === 0 && job.runs > 0;
            const idle = job.runs === 0 && job.failed === 0;
            return <tr key={job.name}>
              <th scope="row" className="!text-[var(--a-ink)]">{job.name}{job.lastError && <span className="block max-w-xs whitespace-normal break-words text-xs font-normal text-[var(--danger)]">{job.lastError}</span>}</th>
              <td>
                {job.failed > 0 ? <Badge tone="danger">{t("Có lỗi")}</Badge>
                  : healthy ? <Badge tone="ok">{t("Hoạt động")}</Badge>
                  : idle ? <Badge>{t("Chưa chạy")}</Badge> : <Badge tone="info">{job.lastStatus ?? "—"}</Badge>}
              </td>
              <td className="whitespace-nowrap font-mono text-xs">{job.schedule}</td>
              <td className="num">{number(job.runs)}</td>
              <td className={`num ${job.failed > 0 ? "font-bold text-[var(--danger)]" : ""}`}>{number(job.failed)}</td>
              <td className="num">{job.avgMs === null ? "—" : t("{0} ms", number(job.avgMs))}</td>
              <td className="whitespace-nowrap">{job.lastRun ? when(job.lastRun) : "—"}</td>
            </tr>;
          })}</tbody>
        </table></div>}
    </Panel>

    <Panel className="span-6" title={t("Dung lượng")}>
      {!data ? <Loading className="h-40" /> : <div className="space-y-4">
        <QuotaBullet
          label={t("Cơ sở dữ liệu (giới hạn gói Free 500 MB)")}
          value={data.databaseBytes}
          max={DB_FREE_LIMIT_BYTES}
          displayValue={`${bytes(data.databaseBytes, locale)} / 500 MB (${dbPct}%)`}
          targetPct={80}
          tone={dbTone}
          note={dbPct >= 80 ? t("Đang tiệm cận giới hạn 500 MB — nên dọn bảng lớn hoặc nâng cấp gói.") : t("Dung lượng đang ở mức an toàn.")}
        />
        <div className="admin-scroll"><table className="admin-plain">
          <thead><tr><th scope="col">{t("Bảng")}</th><th scope="col" className="num">{t("Dung lượng")}</th><th scope="col" className="num">{t("Số dòng")}</th></tr></thead>
          <tbody>{data.tables.map(table => <tr key={table.name}><th scope="row" className="!text-[var(--a-ink)] font-mono text-xs">{table.name}</th><td className="num">{bytes(table.bytes, locale)}</td><td className="num">{number(table.rows)}</td></tr>)}</tbody>
        </table></div>
      </div>}
    </Panel>
    <Panel className="span-6" title={t("Ảnh mới")}>
      {!data ? <Loading className="h-40" /> : <div className="space-y-3">
        <BarChart label={t("Ảnh mới mỗi ngày, 14 ngày qua")} days={data.mediaDaily.map(item => item.day)} values={data.mediaDaily.map(item => item.moments + item.chat + item.feed + item.avatars)} height={160} average />
        {today && <p className="text-sm text-[var(--a-muted)]">{t("{0}: khoảnh khắc {1} · trò chuyện {2} · bảng tin {3} · ảnh đại diện {4}", dayLabel(today.day), today.moments, today.chat, today.feed, today.avatars)}</p>}
        <p className="text-xs text-[var(--a-muted)]">{t("Mỗi người tối đa 30 ảnh mới một ngày.")}</p>
      </div>}
    </Panel>
  </div>;
}
