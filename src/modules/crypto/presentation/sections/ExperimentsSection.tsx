import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Download, FlaskConical, Image, Play } from "lucide-react";
import { useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { markDemo } from "../../application/demoProgress";
import { checklist, checklistState, formatEvidenceCitation, publishBundle } from "../../application/evidence";
import { experiments, type Experiment } from "../../application/experiments";
import { sleep } from "../../application/experiments/types";
import { benchmarkTitle, formatChecklistReason, formatControlId } from "../../domain/architecture";
import type { RunBenchmark, RunDraft, RunSummary } from "../../domain/Run";
import { GroupedBars, PERCENTILE_MEASURES } from "../charts";
import { SectionGlyph } from "../CryptoGlyphs";
import { CopyButton, download, downloadRun, RunActions } from "../parts";
import { Badge, Button, Cell, errorText, InlineSkeleton, key, LabModule, Mono, number, Row, Table, time, toneFor, type Tone } from "../ui";
import type { SectionProps } from ".";

/** What a run shows on screen, whether it just finished or was read back from the evidence store. */
interface Shown {
  title: string;
  notes?: string | null;
  benchmarks: RunBenchmark[];
  checks: { test_id: string; status: string; expected?: string; observed?: string }[];
  sampleCount: number;
}

const shownOf = (run: RunDraft): Shown => ({
  title: run.title,
  notes: run.notes,
  benchmarks: run.benchmarks,
  checks: run.checks,
  sampleCount: run.samples.length,
});

const exportLightStyle = {
  "--ops-panel": "#ffffff",
  "--ops-soft": "#f1f5f9",
  "--ops-ink": "#0f172a",
  "--ops-muted": "#475569",
  "--ops-line": "#cbd5e1",
  background: "#ffffff",
  color: "#0f172a",
} as CSSProperties;

function RunView({ shown }: { shown: Shown }) {
  const [lightCanvas, setLightCanvas] = useState(false);
  const unit = shown.benchmarks.every(row => (row.p99_ms ?? 0) < 1) ? { name: "µs", factor: 1000 } : { name: "ms", factor: 1 };
  const scaled = (value: number | null) => (value === null ? null : value * unit.factor);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[var(--ops-muted)]">
          {t("{0} mẫu đo thô", shown.sampleCount)}
          {shown.checks.length
            ? ` · ${t("{0}/{1} kiểm tra đạt", shown.checks.filter(check => check.status === "pass").length, shown.checks.filter(check => check.status !== "skip").length)}`
            : ""}
        </p>
        {shown.benchmarks.length > 0 && (
          <button
            type="button"
            aria-pressed={lightCanvas}
            onClick={() => setLightCanvas(value => !value)}
            className="ops-icon-button !text-xs"
          >
            <Image size={13} aria-hidden="true" />
            <span>{lightCanvas ? t("Quay lại màu mặc định") : t("Nền trắng (chụp biểu đồ)")}</span>
          </button>
        )}
      </div>
      {shown.benchmarks.length > 0 && (
        <div
          className={lightCanvas ? "rounded-[8px] border border-slate-300 p-5 text-[15px]" : ""}
          style={lightCanvas ? exportLightStyle : undefined}
        >
          {lightCanvas && <p className="mb-3 text-base font-bold text-slate-900">{shown.title}</p>}
          <GroupedBars
            unit={unit.name}
            measures={PERCENTILE_MEASURES}
            rows={shown.benchmarks.map(row => ({
              label: `${row.algorithm} · ${row.operation}`,
              values: { p50: scaled(row.p50_ms), p95: scaled(row.p95_ms), p99: scaled(row.p99_ms) },
            }))}
          />
          {lightCanvas && (
            <p className="mt-3 font-mono text-xs" style={{ color: "#475569" }}>
              n = {shown.benchmarks.map(row => row.iterations).join(" / ")} · nearest-rank percentiles
            </p>
          )}
        </div>
      )}
      {shown.checks.length > 0 && (
        <ul className="space-y-1.5 text-xs">
          {shown.checks.map(check => (
            <li key={check.test_id} className="flex flex-wrap items-baseline gap-2">
              <Badge tone={toneFor(check.status)}>{check.status}</Badge>
              <span className="min-w-0">
                <Mono>{check.test_id}</Mono>
                {check.expected ? (
                  <> — {check.expected}: <span className="text-[var(--ops-muted)]">{check.observed}</span></>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {shown.notes && (
        <p className="rounded-[7px] border border-[var(--ops-line)] bg-[var(--ops-soft)] p-3 text-xs leading-5 text-[var(--ops-muted)]">
          <b>{t("Giới hạn phép đo:")}</b> {shown.notes}
        </p>
      )}
    </div>
  );
}

function LastRun({ run }: { run?: RunSummary }) {
  if (!run) return <span className="text-[var(--ops-muted)]">{t("chưa chạy")}</span>;
  return (
    <>
      <Badge tone={run.failed ? "red" : "green"}>
        {run.total ? t("{0}/{1} đạt", run.passed, run.total) : t("{0} mẫu", run.sample_count)}
      </Badge>
      <div className="mt-1 font-mono text-xs text-[var(--ops-muted)]">{time(run.started_at)}</div>
    </>
  );
}

export default function ExperimentsSection({ api }: SectionProps) {
  const client = useQueryClient();
  const runs = useQuery({ queryKey: key("runs"), queryFn: () => api.runs() });
  const traceability = useQuery({ queryKey: key("traceability"), queryFn: () => api.traceability() });
  const [progress, setProgress] = useState("");
  const [finished, setFinished] = useState<{ experiment: Experiment; run: RunDraft } | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [bundle, setBundle] = useState<Awaited<ReturnType<typeof publishBundle>> | null>(null);

  const refresh = () => {
    for (const name of ["runs", "traceability", "evidence", "audit", "overview"]) {
      void client.invalidateQueries({ queryKey: key(name) });
    }
  };

  const single = useMutation({
    mutationFn: async (experiment: Experiment) => ({
      experiment,
      run: await experiment.run!(api, text => setProgress(`${experiment.id}: ${text}`)),
    }),
    onSuccess: setFinished,
    onSettled: () => setProgress(""),
  });

  const collect = useMutation({
    mutationFn: async () => {
      const guard = await api.guard();
      if (guard.items.some(item => item.key.startsWith("sandbox:"))) {
        throw new Error(t("Một nguồn sandbox đang bị chặn ở Edge Guard. Hãy gỡ chặn ở mục Phát hiện & Chặn nguồn trước khi đo."));
      }
      const collectable = experiments.filter(item => item.collect && item.run);
      for (const [index, experiment] of collectable.entries()) {
        if (index) {
          setProgress(`${experiment.id}: ${t("chờ hồi hạn mức sandbox")}`);
          await sleep(10_500);
        }
        const run = await experiment.run!(api, text => setProgress(`${experiment.id} (${index + 1}/${collectable.length}): ${text}`));
        setProgress(`${experiment.id}: ${t("đang lưu kết quả")}`);
        await api.recordRun(run);
      }
      const built = await publishBundle(api, setProgress);
      download(built.name, built.bytes, "application/zip");
      return built;
    },
    onSuccess: built => { markDemo("bundle"); setBundle(built); },
    onSettled: () => { setProgress(""); refresh(); },
  });

  const onlyBundle = useMutation({
    mutationFn: async () => {
      const built = await publishBundle(api, setProgress);
      download(built.name, built.bytes, "application/zip");
      return built;
    },
    onSuccess: built => { markDemo("bundle"); setBundle(built); },
    onSettled: () => { setProgress(""); refresh(); },
  });

  const detail = useQuery({ queryKey: key("run", viewing ?? ""), queryFn: () => api.run(viewing!), enabled: Boolean(viewing) });
  const exportRun = useMutation({ mutationFn: async (id: string) => downloadRun(await api.run(id) as unknown as RunDraft & { id: string }) });

  const busy = single.isPending || collect.isPending || onlyBundle.isPending;
  const items = runs.data?.items ?? [];
  const newest = (id: string) => items.find(run => run.experiment === id);
  const collectable = experiments.filter(item => item.collect && item.run);
  const states = traceability.data ? checklist.map(item => ({ item, ...checklistState(item, traceability.data.items, items) })) : [];
  const stateTone: Record<string, Tone> = { supported: "green", "partly supported": "amber", "no evidence yet": "slate", document: "blue" };
  const stateLabel: Record<string, string> = {
    supported: t("đã chứng minh"),
    "partly supported": t("một phần"),
    "no evidence yet": t("chưa có dữ liệu"),
    document: t("tài liệu"),
  };
  const failure = collect.error ?? onlyBundle.error ?? single.error ?? exportRun.error;

  return (
    <div className="space-y-4">
      <LabModule
        code="BENCH-01"
        title={t("Chạy bộ đo & Xuất gói bằng chứng ZIP")}
        subtitle={t("Chạy trực tiếp các bài đo mật mã ngay trên trình duyệt, đóng gói CSV, cấu hình JSON, ma trận kiểm soát và neo mã băm SHA-256 vào chuỗi Audit.")}
        icon={<SectionGlyph id="experiments" size={20} />}
        defaultOpen={true}
      >
        <p className="text-sm leading-6 text-[var(--ops-muted)]">
          {t("Tuần tự chạy các bài đo trực tuyến ({0}), lưu kết quả về Gateway rồi tải về 1 tệp ZIP duy nhất kèm chữ ký kiểm toán Merkle và mã băm SHA-256 để đối chiếu độc lập.", collectable.map(item => item.id).join(", "))}
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button onClick={() => collect.mutate()} disabled={busy}>
            <FlaskConical size={15} aria-hidden="true" />
            {collect.isPending ? t("Đang chạy & đóng gói…") : t("Chạy toàn bộ & Tải gói ZIP")}
          </Button>
          <Button variant="secondary" onClick={() => onlyBundle.mutate()} disabled={busy}>
            <Archive size={15} aria-hidden="true" />
            {t("Đóng gói các lần đo đã lưu")}
          </Button>
        </div>
        {progress && <p role="status" className="mt-3 font-mono text-xs text-[var(--ops-muted)]">{progress}</p>}
        {failure ? <p role="alert" className="mt-3 text-sm font-semibold text-[var(--ops-danger)]">{errorText(failure)}</p> : null}
        {bundle && !busy && (
          <details className="mt-3 rounded-[8px] border border-[color-mix(in_srgb,var(--ops-ok)_45%,transparent)] bg-[var(--ops-ok-bg)] p-3 text-xs">
            <summary className="list-item min-h-11 cursor-pointer py-3 font-semibold text-[var(--ops-ok)]">
              {t("Đã tải xuống {0} · {1} tệp · {2} kB", bundle.name, bundle.files.length, number(bundle.bytes.length / 1024, 0))}
            </summary>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="font-semibold text-[var(--ops-muted)]">SHA-256</span>
              <Mono>{bundle.checksum}</Mono>
              <CopyButton value={bundle.checksum} />
              <CopyButton
                value={formatEvidenceCitation({
                  kind: "bundle",
                  title: "Evidence bundle",
                  path: `bundle:${bundle.name}`,
                  checksum: bundle.checksum,
                  metadata: {
                    files: bundle.files.length,
                    bytes: bundle.bytes.length,
                    ...(bundle.eventId ? { event_id: bundle.eventId } : {}),
                  },
                })}
                label={t("Sao chép trích dẫn")}
              />
              {bundle.eventId ? (
                <span className="text-[var(--ops-muted)]">{t("đã neo vào chuỗi Audit sự kiện #{0}", bundle.eventId)}</span>
              ) : (
                <span className="text-[var(--ops-warn)]">{t("chưa ghi vào chuỗi Audit")}</span>
              )}
              <Link to="/crypto/verify?tab=files" className="inline-flex min-h-11 items-center px-2 text-xs font-bold text-[var(--ops-accent)] hover:underline">
                {t("Xem Sổ cái Bằng chứng")} →
              </Link>
            </div>
            <ul className="mt-2 space-y-0.5 font-mono text-xs text-[var(--ops-muted)]">
              {bundle.files.map(name => <li key={name}>{name}</li>)}
            </ul>
          </details>
        )}
      </LabModule>

      {finished && (
        <LabModule
          code="BENCH-LATEST"
          title={finished.run.title}
          icon={<SectionGlyph id="results" size={20} />}
          badge={<Badge tone="blue">{t("vừa hoàn tất")}</Badge>}
          defaultOpen={true}
        >
          <RunView shown={shownOf(finished.run)} />
          <div className="mt-4">
            <RunActions key={finished.run.started_at} api={api} run={finished.run} />
          </div>
        </LabModule>
      )}

      <LabModule
        code="BENCH-02"
        title={t("Danh mục bài đo mật mã & kiểm thử tự động")}
        subtitle={t("Bộ kiểm chứng thực nghiệm chạy trên trình duyệt Web Crypto, Edge Worker PEP và môi trường Lab cách ly.")}
        icon={<SectionGlyph id="experiments" size={20} />}
        badge={<Badge>{t("{0} bài kiểm chứng", experiments.length)}</Badge>}
        defaultOpen={true}
      >
        <Table columns={[t("Mã"), t("Bài kiểm chứng"), t("Môi trường"), t("Kiểm soát SR"), t("Lần chạy mới nhất"), t("Thao tác")]}>
          {experiments.map(experiment => (
            <Row key={experiment.id}>
              <Cell className="whitespace-nowrap"><Mono>{experiment.id}</Mono></Cell>
              <Cell className="max-w-[26rem]">
                <b>{benchmarkTitle(experiment.id, experiment.title)}</b>
                <p className="mt-0.5 leading-5 text-[var(--ops-muted)]">{experiment.goal}</p>
              </Cell>
              <Cell>
                <Badge tone={experiment.where === "console" ? "violet" : "slate"}>
                  {experiment.where === "console" ? t("trực tiếp tại đây") : t("Lab cách ly")}
                </Badge>
              </Cell>
              <Cell className="whitespace-nowrap font-mono text-xs">
                {experiment.requirements.map(formatControlId).join(", ")}
              </Cell>
              <Cell><LastRun run={newest(experiment.id)} /></Cell>
              <Cell>
                {experiment.run && (
                  <Button variant="secondary" disabled={busy} onClick={() => single.mutate(experiment)}>
                    <Play size={14} aria-hidden="true" />
                    {single.isPending && single.variables?.id === experiment.id ? t("Đang chạy…") : t("Chạy đo")}
                  </Button>
                )}
                {!experiment.run && experiment.section && (
                  <Link to={experiment.section.to} className="ops-icon-button !text-xs">
                    {t("Mở {0}", experiment.section.label)}
                  </Link>
                )}
                {!experiment.run && !experiment.section && (
                  <span className="font-mono text-xs text-[var(--ops-muted)]">{t("Chạy từ Docker Lab")}</span>
                )}
              </Cell>
            </Row>
          ))}
        </Table>
      </LabModule>

      <LabModule
        code="BENCH-03"
        title={t("Các lần chạy đã lưu")}
        subtitle={t("Lịch sử đo đạc kèm biểu đồ phân vị p50/p95/p99 và xuất CSV/JSON.")}
        icon={<SectionGlyph id="results" size={20} />}
        badge={<Badge>{t("{0} lần chạy", items.length)}</Badge>}
        defaultOpen={false}
      >
        {runs.error ? (
          <p role="alert" className="text-sm font-semibold text-[var(--ops-danger)]">{errorText(runs.error)}</p>
        ) : (
          <Table columns={[t("Mã"), t("Phiên đo"), t("Môi trường"), t("Mẫu đo"), t("Kiểm tra"), t("Thao tác")]} empty={!items.length} emptyText={t("Chưa có phiên đo nào được lưu.")} scroll>
            {items.map(run => (
              <Row key={run.id}>
                <Cell className="whitespace-nowrap"><Mono>{run.experiment}</Mono></Cell>
                <Cell className="max-w-[24rem]">
                  <b>{run.title}</b>
                  <div className="font-mono text-xs text-[var(--ops-muted)]">{time(run.started_at)} · {run.id.slice(0, 8)}</div>
                </Cell>
                <Cell>{run.environment}</Cell>
                <Cell>{run.sample_count}</Cell>
                <Cell>{run.total ? <Badge tone={run.failed ? "red" : "green"}>{run.passed}/{run.total}</Badge> : "—"}</Cell>
                <Cell className="whitespace-nowrap">
                  <button
                    type="button"
                    className="mr-1 min-h-11 rounded-[6px] px-2 text-xs font-bold text-[var(--ops-accent)] hover:underline"
                    aria-expanded={viewing === run.id}
                    onClick={() => setViewing(viewing === run.id ? null : run.id)}
                  >
                    {viewing === run.id ? t("Ẩn") : t("Xem")}
                  </button>
                  <button
                    type="button"
                    className="inline-flex min-h-11 items-center gap-1 rounded-[6px] px-2 text-xs font-semibold text-[var(--ops-ink)] hover:bg-[var(--ops-hover)]"
                    disabled={exportRun.isPending}
                    onClick={() => exportRun.mutate(run.id)}
                  >
                    <Download size={13} aria-hidden="true" /> CSV + JSON
                  </button>
                </Cell>
              </Row>
            ))}
          </Table>
        )}
        {viewing && (
          <div className="mt-4 rounded-[8px] border border-[var(--ops-line)] bg-[var(--ops-soft)] p-4">
            {detail.isPending ? (
              <InlineSkeleton lines={3} label={t("Đang đọc dữ liệu phiên đo…")} />
            ) : detail.error ? (
              <p role="alert" className="text-sm font-semibold text-[var(--ops-danger)]">{errorText(detail.error)}</p>
            ) : detail.data ? (
              <RunView
                shown={{
                  title: detail.data.title,
                  notes: detail.data.notes,
                  benchmarks: detail.data.benchmarks,
                  sampleCount: detail.data.samples.length,
                  checks: detail.data.checks.map(check => ({
                    test_id: check.test_id,
                    status: check.status,
                    expected: check.evidence.expected as string | undefined,
                    observed: check.evidence.observed as string | undefined,
                  })),
                }}
              />
            ) : null}
          </div>
        )}
      </LabModule>

      <LabModule
        code="BENCH-04"
        title={t("Danh sách kiểm chứng kiến trúc Zero-Trust")}
        subtitle={t("Đối chiếu tự động từng tiêu chí kiến trúc bảo mật với kết quả đo đạc thực tế.")}
        icon={<SectionGlyph id="evidence" size={20} />}
        defaultOpen={false}
      >
        {traceability.isPending ? (
          <InlineSkeleton lines={4} label={t("Đang đọc danh sách tiêu chuẩn…")} />
        ) : (
          <ul className="space-y-2 text-xs">
            {states.map(({ item, state, because }) => (
              <li key={item.text} className="flex flex-wrap items-baseline gap-2 border-b border-[var(--ops-line)] pb-2 last:border-b-0 last:pb-0">
                <Badge tone={stateTone[state]}>{stateLabel[state] ?? state}</Badge>
                <span className="min-w-0 flex-1 basis-48">
                  <b className="text-[var(--ops-ink)]">{item.text}</b>
                  <span className="mt-0.5 block font-mono text-xs text-[var(--ops-muted)]">{formatChecklistReason(because)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </LabModule>
    </div>
  );
}
