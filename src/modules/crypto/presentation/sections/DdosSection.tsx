import { useQueryClient } from "@tanstack/react-query";
import { Play, ScanSearch, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { Button } from "../../../../kernel/ui/Button";
import { markDemo } from "../../application/demoProgress";
import { sleep } from "../../application/experiments/types";
import { clampPlan, defaultPlan, LOAD_BOUNDS, OUTCOMES, runLoad, scenarios, type LoadPlan, type LoadProgress, type Outcome, type ScenarioId } from "../../application/load";
import type { Detection } from "../../domain/CryptoGateway";
import { defaultTarget } from "../../domain/Exchange";
import type { RunDraft } from "../../domain/Run";
import { GroupedBars, PERCENTILE_MEASURES, StackedColumns } from "../charts";
import { PepPipelineSchematic, SectionGlyph } from "../CryptoGlyphs";
import { GuardPanel } from "../GuardPanel";
import { refreshAfterSweep } from "../live";
import { Field, inputClass, RunActions } from "../parts";
import { Badge, errorText, key, LabModule, Metric, Mono, number, severityTone } from "../ui";
import type { SectionProps } from ".";

const outcomeIds = Object.keys(OUTCOMES) as Outcome[];
const series = outcomeIds.map(id => ({ id, ...OUTCOMES[id] }));

function NumberField({ label, hint, value, max, min = 1, onChange, disabled }: { label: string; hint: string; value: number; max: number; min?: number; onChange: (value: number) => void; disabled: boolean }) {
  return (
    <Field label={label} hint={hint}>
      <input className={inputClass} type="number" inputMode="numeric" min={min} max={max} value={value} disabled={disabled} onChange={event => onChange(Number(event.target.value))} />
    </Field>
  );
}

function Summary({ progress }: { progress: LoadProgress }) {
  const { totals, sent } = progress;
  const stopped = totals.rate_limited + totals.blocked;
  const share = (count: number) => (sent ? `${Math.round((count / sent) * 100)}% / ${sent}` : "—");
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Metric label={t("Chặn bởi Edge Guard")} value={stopped} hint={`${share(stopped)} · ${t("{0} khi đang khóa", totals.blocked)}`} />
      <Metric label={t("Mã 429 đầu tiên sau")} value={progress.firstRefusalMs === null ? "—" : `${number(progress.firstRefusalMs / 1000, 2)} s`} hint={progress.firstBlockMs === null ? t("Chưa kích hoạt khóa cứng") : t("Khóa nguồn sau {0} s", number(progress.firstBlockMs / 1000, 2))} />
      <Metric label={t("Cho phép (200)")} value={totals.accepted} hint={`${share(totals.accepted)} · ${t("{0} sai chữ ký/proof", totals.refused)}`} />
      <Metric label={t("Tốc độ thực tế")} value={progress.elapsedMs ? `${number((sent * 1000) / progress.elapsedMs, 0)} req/s` : "—"} hint={progress.retryAfter === null ? t("Chưa có Retry-After") : `Retry-After: ${progress.retryAfter}s`} />
    </div>
  );
}

export default function DdosSection({ api }: SectionProps) {
  const client = useQueryClient();
  const [plan, setPlan] = useState<LoadPlan>(defaultPlan);
  const [progress, setProgress] = useState<LoadProgress | null>(null);
  const [run, setRun] = useState<RunDraft | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [running, setRunning] = useState(false);
  const [raised, setRaised] = useState<{ status: "sweeping" | "done" | "failed"; items: Detection[]; message?: string } | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const set = <Name extends keyof LoadPlan>(name: Name, value: LoadPlan[Name]) => setPlan(current => ({ ...current, [name]: value }));
  const bounded = clampPlan(plan);

  async function start() {
    const controller = new AbortController();
    abort.current = controller;
    setPlan(bounded);
    setRunning(true);
    setError(null);
    setRun(null);
    setProgress(null);
    setRaised(null);
    let refusals = 0;
    try {
      const result = await runLoad(api, bounded, defaultTarget, setProgress, controller.signal);
      setProgress(result.progress);
      setRun(result.run);
      refusals = result.progress.totals.rate_limited + result.progress.totals.blocked + result.progress.totals.refused;
      if (refusals) markDemo("flood");
    } catch (cause) {
      setError(cause);
    } finally {
      setRunning(false);
      void client.invalidateQueries({ queryKey: key("guard") });
    }
    if (!refusals) return;
    setRaised({ status: "sweeping", items: [] });
    try {
      await sleep(1500);
      const swept = await api.sweepDetections({ seal: false });
      client.setQueryData(key("sweep"), swept);
      refreshAfterSweep(client, swept);
      const open = swept.ids.length ? await api.detections("open") : null;
      setRaised({ status: "done", items: open ? open.items.filter(item => swept.ids.includes(item.id)) : [] });
    } catch (cause) {
      setRaised({ status: "failed", items: [], message: errorText(cause) });
    }
  }

  const latencyRows = run ? ([
    [t("Tất cả yêu cầu"), "latency_all"],
    [t("Được cho phép"), "latency_accepted"],
    [t("Chặn bởi Edge Guard"), "latency_refused_by_guard"],
    [t("Chặn do sai chữ ký/proof"), "latency_refused_credential"],
  ] as const).map(([label, field]) => {
    const value = run.metadata[field] as { count: number; p50: number | null; p95: number | null; p99: number | null };
    return { label: `${label} (${value.count})`, count: value.count, values: { p50: value.p50, p95: value.p95, p99: value.p99 } };
  }).filter(row => row.count > 0) : [];

  return (
    <div className="space-y-4">
      <PepPipelineSchematic
        activeStep="guard"
        failedStep={progress && (progress.totals.rate_limited + progress.totals.blocked > 0) ? "guard" : null}
      />

      <LabModule
        code="GUARD · FLOOD"
        title={t("1 · Chọn kịch bản tràn lưu lượng có kiểm soát")}
        subtitle={t("Kiểm chứng Edge Guard giới hạn tốc độ và tự động khóa nguồn (0 µs chi phí mật mã) trước bước xác minh chữ ký.")}
        icon={<SectionGlyph id="shield" size={20} />}
        defaultOpen={true}
      >
        <div className="grid gap-2 lg:grid-cols-3" role="group" aria-label={t("Kịch bản tràn")}>
          {(Object.keys(scenarios) as ScenarioId[]).map(id => (
            <button
              key={id}
              type="button"
              aria-pressed={plan.scenario === id}
              disabled={running}
              onClick={() => set("scenario", id)}
              className={`min-h-11 cursor-pointer rounded-[8px] border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ops-accent)] disabled:opacity-60 ${
                plan.scenario === id
                  ? "border-[var(--ops-accent)] bg-[var(--ops-accent)] text-[var(--ops-on-accent)]"
                  : "border-[var(--ops-line)] bg-[var(--ops-soft)] text-[var(--ops-ink)] hover:border-[var(--ops-line-strong)] hover:bg-[var(--ops-hover)]"
              }`}
            >
              <span className="flex items-center justify-between gap-2">
                <b className="text-sm font-extrabold">{scenarios[id].label}</b>
                <Badge>{scenarios[id].scenario}</Badge>
              </span>
              <span className={`mt-1 block text-xs leading-5 ${plan.scenario === id ? "opacity-90" : "text-[var(--ops-muted)]"}`}>{scenarios[id].does}</span>
            </button>
          ))}
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <NumberField label={t("Số yêu cầu")} hint={t("Tối đa {0} mỗi lượt.", LOAD_BOUNDS.total)} value={plan.total} max={LOAD_BOUNDS.total} onChange={value => set("total", value)} disabled={running} />
          <NumberField label={t("Kết nối song song")} hint={t("Tối đa {0}.", LOAD_BOUNDS.concurrency)} value={plan.concurrency} max={LOAD_BOUNDS.concurrency} onChange={value => set("concurrency", value)} disabled={running} />
          <NumberField label={t("Yêu cầu / giây")} hint={t("Tối đa {0}; đặt 0 = tối đa tốc độ.", LOAD_BOUNDS.ratePerSecond)} value={plan.ratePerSecond} min={0} max={LOAD_BOUNDS.ratePerSecond} onChange={value => set("ratePerSecond", value)} disabled={running} />
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {running ? (
            <Button variant="danger" onClick={() => abort.current?.abort()}><Square size={15} aria-hidden="true" /> {t("Dừng ngay")}</Button>
          ) : (
            <Button variant="primary" onClick={() => void start()}><Play size={15} aria-hidden="true" /> {t("Bắt đầu gửi {0} yêu cầu", bounded.total)}</Button>
          )}
          <span className="text-xs leading-4 text-[var(--ops-muted)]">{t("Chỉ gửi vào vùng thử nghiệm nội bộ và tự dừng sau tối đa {0} giây.", LOAD_BOUNDS.seconds)}</span>
        </div>
        {error ? <p role="alert" className="mt-3 text-sm text-[var(--ops-danger)]">{errorText(error)}</p> : null}
      </LabModule>

      <LabModule
        code="GUARD · LIVE"
        title={t("2 · Phản ứng của Edge Guard theo từng giây")}
        subtitle={t("Phân bổ số yêu cầu cho qua, sai chữ ký, quá hạn mức 429 và bị khóa cứng Durable Object.")}
        icon={<SectionGlyph id="guard" size={20} />}
        badge={progress && <Badge tone={running ? "blue" : progress.stopped ? "amber" : "green"}>{running ? `${progress.sent}/${progress.plan.total}` : progress.stopped ? t("đã dừng") : t("hoàn tất")}</Badge>}
        defaultOpen={true}
      >
        {progress ? (
          <div className="space-y-4">
            <Summary progress={progress} />
            <StackedColumns
              xLabel={t("giây chạy")}
              yLabel={t("Yêu cầu")}
              series={series}
              columns={progress.ticks.map(tick => ({ label: String(tick.second + 1), values: tick.counts }))}
            />
          </div>
        ) : (
          <p className="text-sm text-[var(--ops-muted)]">{running ? t("Đang gửi…") : t("Bấm bắt đầu để xem biểu đồ phân bổ theo từng giây giữa yêu cầu hợp lệ, 401 sai chữ ký và 429 bị Guard chặn.")}</p>
        )}
      </LabModule>

      {run && (
        <LabModule
          code="GUARD · LATENCY"
          title={t("3 · So sánh độ trễ (p50 / p95 / p99)")}
          subtitle={t("Chứng minh yêu cầu bị Guard chặn ở tầng 1 trả về cực nhanh vì không tốn phép toán mật mã.")}
          icon={<SectionGlyph id="results" size={20} />}
          defaultOpen={true}
        >
          <GroupedBars rows={latencyRows} measures={PERCENTILE_MEASURES} unit="ms" />
          <div className="mt-4"><RunActions api={api} run={run} /></div>
        </LabModule>
      )}

      {raised && (
        <LabModule
          code="GUARD · H12"
          title={t("4 · Cảnh báo tự động sinh ra (H2 / H12 / H13)")}
          subtitle={t("Tự động quét tương quan nhật ký sau đợt tràn lưu lượng.")}
          icon={<SectionGlyph id="detections" size={20} />}
          action={<Link to="/crypto/detections" className="inline-flex min-h-11 items-center text-xs font-bold text-[var(--ops-accent)] hover:underline">{t("Mở hàng đợi cảnh báo →")}</Link>}
          defaultOpen={true}
        >
          {raised.status === "sweeping" ? (
            <p role="status" className="flex items-center gap-2 text-sm text-[var(--ops-muted)]"><ScanSearch size={16} className="animate-pulse motion-reduce:animate-none" aria-hidden="true" /> {t("Đang quét tương quan H1–H13…")}</p>
          ) : raised.status === "failed" ? (
            <p role="alert" className="text-sm text-[var(--ops-danger)]">{raised.message}</p>
          ) : !raised.items.length ? (
            <p className="text-sm text-[var(--ops-muted)]">{t("Không phát sinh cảnh báo mới (đợt tràn đã được ghi nhận từ lần quét trước hoặc quy tắc đang tắt).")}</p>
          ) : (
            <ul className="space-y-2">
              {raised.items.map(item => (
                <li key={item.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge tone={severityTone(item.severity)}>{item.severity}</Badge>
                  <Mono>{item.rule_id}</Mono>
                  <b>{item.title}</b>
                </li>
              ))}
            </ul>
          )}
        </LabModule>
      )}

      <GuardPanel api={api} live={running} />
    </div>
  );
}
