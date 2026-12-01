import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, RotateCcw } from "lucide-react";
import { useState } from "react";
import { locale, t } from "../../../../kernel/i18n";
import { Button } from "../../../../kernel/ui/Button";
import { Chip } from "../../../../kernel/ui/Chip";
import { bytes, type ErrorState } from "../../domain/Admin";
import { adminKey, dayLabel, Empty, Failed, Loading, number, Stat, useAct, useAdmin, when } from "../parts";
import { BarChart } from "../ui/charts";
import { Panel } from "../ui/kit";

const errorStates: [ErrorState, string][] = [["open", t("Đang mở")], ["resolved", t("Đã xử lý")], ["all", t("Tất cả")]];

/** The server's side: the jobs that run on a clock, the largest tables, new files a day, and errors on devices. */
export default function System() {
  const admin = useAdmin();
  const system = useQuery({ queryKey: [...adminKey, "system"], queryFn: () => admin.system() });
  const [state, setState] = useState<ErrorState>("open");
  const errors = useQuery({ queryKey: [...adminKey, "errors", state], queryFn: () => admin.errors(state) });
  const { run, busy } = useAct();
  const data = system.data;
  const today = data?.mediaDaily.at(-1);

  return <div className="admin-grid">
    <Panel title={t("Lỗi trên thiết bị")}>
      <div role="group" aria-label={t("Trạng thái lỗi")} className="mb-3 flex flex-wrap gap-2">
        {errorStates.map(([value, label]) => <Chip key={value} pressed={state === value} onClick={() => setState(value)}>{label}</Chip>)}
      </div>
      {errors.isError ? <Failed error={errors.error} /> : errors.isPending ? <Loading /> : !errors.data?.length
        ? <Empty>{state === "open" ? t("Không có lỗi nào đang mở.") : t("Chưa có lỗi nào được báo về.")}</Empty>
        : <ul className="grid gap-2">{errors.data.map(item => <li key={item.fingerprint}>
          <details className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] px-3">
            <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-2 py-2 text-sm">
              <b className="tabular-nums">×{item.count}</b><span className="admin-badge">{item.kind}</span>
              {item.resolvedAt && <span className="admin-badge" data-tone="ok">{t("Đã xử lý")}</span>}
              <span className="min-w-0 flex-1 break-words font-semibold">{item.message}</span>
              <span className="text-xs text-[var(--a-muted)]">{when(item.lastSeen)}</span>
            </summary>
            <p className="pb-2 text-xs text-[var(--a-muted)]">{[t("lần đầu {0}", when(item.firstSeen)), item.path, item.agent, item.release].filter(Boolean).join(" · ")}</p>
            {item.stack && <pre className="mb-3 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-[var(--surface)] p-2 text-xs">{item.stack}</pre>}
            <div className="pb-3">
              {item.resolvedAt
                ? <Button variant="ghost" disabled={busy} onClick={() => run(async () => { await admin.resolveError(item.fingerprint, false); return t("Đã mở lại lỗi."); })}><RotateCcw size={16} aria-hidden="true" />{t("Mở lại")}</Button>
                : <Button variant="secondary" disabled={busy} onClick={() => run(async () => { await admin.resolveError(item.fingerprint, true); return t("Đã đánh dấu đã xử lý. Nếu lỗi xuất hiện lại, nó tự mở lại."); })}><CheckCircle2 size={16} aria-hidden="true" />{t("Đã xử lý")}</Button>}
            </div>
          </details>
        </li>)}</ul>}
    </Panel>

    {system.isError && <Failed error={system.error} />}
    <Panel title={t("Việc chạy theo giờ")}>
      {!data ? <Loading className="h-40" /> : data.jobs.length === 0 ? <Empty>{t("Không đọc được danh sách việc chạy theo giờ.")}</Empty> :
        <div className="admin-scroll"><table className="admin-plain">
          <thead><tr><th scope="col">{t("Việc")}</th><th scope="col">{t("Lịch")}</th><th scope="col" className="num">{t("Lần chạy 24 giờ")}</th><th scope="col" className="num">{t("Lỗi")}</th><th scope="col" className="num">{t("Trung bình")}</th><th scope="col">{t("Lần cuối")}</th></tr></thead>
          <tbody>{data.jobs.map(job => <tr key={job.name}>
            <th scope="row" className="!text-[var(--ink)]">{job.name}{job.lastError && <span className="block max-w-xs whitespace-normal break-words text-xs font-normal text-[var(--danger)]">{job.lastError}</span>}</th>
            <td className="whitespace-nowrap font-mono text-xs">{job.schedule}</td>
            <td className="num">{number(job.runs)}</td>
            <td className={`num ${job.failed > 0 ? "font-bold text-[var(--danger)]" : ""}`}>{number(job.failed)}</td>
            <td className="num">{job.avgMs === null ? "—" : t("{0} ms", number(job.avgMs))}</td>
            <td className="whitespace-nowrap">{job.lastRun ? when(job.lastRun) : "—"}</td>
          </tr>)}</tbody>
        </table></div>}
    </Panel>

      <Panel className="span-6" title={t("Dung lượng")}>
        {!data ? <Loading className="h-40" /> : <div className="space-y-3">
          <Stat label={t("Cơ sở dữ liệu")} value={bytes(data.databaseBytes, locale)} />
          <div className="admin-scroll"><table className="admin-plain">
            <thead><tr><th scope="col">{t("Bảng")}</th><th scope="col" className="num">{t("Dung lượng")}</th><th scope="col" className="num">{t("Số dòng")}</th></tr></thead>
            <tbody>{data.tables.map(table => <tr key={table.name}><th scope="row" className="!text-[var(--ink)]">{table.name}</th><td className="num">{bytes(table.bytes, locale)}</td><td className="num">{number(table.rows)}</td></tr>)}</tbody>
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
