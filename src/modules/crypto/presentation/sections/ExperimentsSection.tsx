import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Download, FlaskConical, Image, Play } from "lucide-react";
import { useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { Button } from "../../../../kernel/ui/Button";
import { markDemo } from "../../application/demoProgress";
import { checklist, checklistState, formatEvidenceCitation, publishBundle } from "../../application/evidence";
import { experiments, type Experiment } from "../../application/experiments";
import { sleep } from "../../application/experiments/types";
import type { RunBenchmark, RunDraft, RunSummary } from "../../domain/Run";
import { GroupedBars, PERCENTILE_MEASURES } from "../charts";
import { SectionGlyph } from "../CryptoGlyphs";
import { CopyButton, download, downloadRun, RunActions } from "../parts";
import { Badge, Cell, errorText, InlineSkeleton, key, LabModule, Mono, number, Row, Table, time, toneFor, type Tone } from "../ui";
import type { SectionProps } from ".";

/** What a run shows on screen, whether it just finished or was read back from the evidence store. */
interface Shown {
  title: string;
  notes?: string | null;
  benchmarks: RunBenchmark[];
  checks: { test_id: string; status: string; expected?: string; observed?: string }[];
  sampleCount: number;
}

const shownOf = (run: RunDraft): Shown => ({ title: run.title, notes: run.notes, benchmarks: run.benchmarks, checks: run.checks, sampleCount: run.samples.length });

const figureStyle = { "--surface": "#ffffff", "--soft": "#f1f5f9", "--ink": "#0f172a", "--muted": "#475569", "--border": "#cbd5e1", background: "#ffffff", color: "#0f172a" } as CSSProperties;

function RunView({ shown }: { shown: Shown }) {
  const [figure, setFigure] = useState(false);
  const unit = shown.benchmarks.every(row => (row.p99_ms ?? 0) < 1) ? { name: "µs", factor: 1000 } : { name: "ms", factor: 1 };
  const scaled = (value: number | null) => (value === null ? null : value * unit.factor);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[var(--muted)]">{shown.sampleCount} raw samples{shown.checks.length ? ` · ${shown.checks.filter(check => check.status === "pass").length}/${shown.checks.filter(check => check.status !== "skip").length} checks passed` : ""}</p>
        {shown.benchmarks.length > 0 && (
          <button type="button" aria-pressed={figure} onClick={() => setFigure(value => !value)} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border-2 border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-bold shadow-[2px_2px_0_var(--edge)] transition-[transform,box-shadow,border-color] hover:border-[var(--muted)] hover:shadow-[3px_3px_0_var(--edge)] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0 active:translate-y-0 active:shadow-none">
            <Image size={13} aria-hidden /> {figure ? "Back to app colours" : "Figure for the report"}
          </button>
        )}
      </div>
      {shown.benchmarks.length > 0 && (
        <div className={figure ? "rounded-xl border-2 border-[var(--border)] p-5 text-[15px] shadow-[3px_3px_0_var(--edge)]" : ""} style={figure ? figureStyle : undefined}>
          {figure && <p className="mb-3 text-base font-bold">{shown.title}</p>}
          <GroupedBars
            unit={unit.name}
            measures={PERCENTILE_MEASURES}
            rows={shown.benchmarks.map(row => ({ label: `${row.algorithm} · ${row.operation}`, values: { p50: scaled(row.p50_ms), p95: scaled(row.p95_ms), p99: scaled(row.p99_ms) } }))}
          />
          {figure && <p className="mt-3 text-xs" style={{ color: "#475569" }}>n = {shown.benchmarks.map(row => row.iterations).join(" / ")} samples per row · nearest-rank percentiles</p>}
        </div>
      )}
      {shown.checks.length > 0 && (
        <ul className="space-y-1.5 text-xs">
          {shown.checks.map(check => (
            <li key={check.test_id} className="flex flex-wrap items-baseline gap-2">
              <Badge tone={toneFor(check.status)}>{check.status}</Badge>
              <span className="min-w-0"><Mono>{check.test_id}</Mono>{check.expected ? <> — {check.expected}: <span className="text-[var(--muted)]">{check.observed}</span></> : null}</span>
            </li>
          ))}
        </ul>
      )}
      {shown.notes && <p className="rounded-xl bg-[var(--soft)] p-3 text-xs leading-5 text-[var(--muted)]"><b>What this does not show.</b> {shown.notes}</p>}
    </div>
  );
}

function LastRun({ run }: { run?: RunSummary }) {
  if (!run) return <span className="text-[var(--muted)]">no run recorded</span>;
  return (
    <>
      <Badge tone={run.failed ? "red" : "green"}>{run.total ? `${run.passed}/${run.total} checks` : `${run.sample_count} samples`}</Badge>
      <div className="mt-1 text-[var(--muted)]">{time(run.started_at)}</div>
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
  const refresh = () => { for (const name of ["runs", "traceability", "evidence", "audit", "overview"]) void client.invalidateQueries({ queryKey: key(name) }); };

  const single = useMutation({
    mutationFn: async (experiment: Experiment) => ({ experiment, run: await experiment.run!(api, text => setProgress(`${experiment.id}: ${text}`)) }),
    onSuccess: setFinished,
    onSettled: () => setProgress(""),
  });

  const collect = useMutation({
    mutationFn: async () => {
      const guard = await api.guard();
      if (guard.items.some(item => item.key.startsWith("sandbox:"))) throw new Error("A caller is blocked on the sandbox. Lift the block in Guard first, or the experiments would only measure refusals.");
      const collectable = experiments.filter(item => item.collect && item.run);
      for (const [index, experiment] of collectable.entries()) {
        if (index) { setProgress(`${experiment.id}: letting the sandbox budget refill`); await sleep(10_500); }
        const run = await experiment.run!(api, text => setProgress(`${experiment.id} (${index + 1}/${collectable.length}): ${text}`));
        setProgress(`${experiment.id}: saving`);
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
    mutationFn: async () => { const built = await publishBundle(api, setProgress); download(built.name, built.bytes, "application/zip"); return built; },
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
  const failure = collect.error ?? onlyBundle.error ?? single.error ?? exportRun.error;

  return (
    <div className="space-y-5">
      <LabModule
        code="MOD-EXP-1"
        title="Collect everything"
        subtitle="Execute browser-side cryptographic benchmarks and package raw CSV samples, JSON configs, and traceability into a signed ZIP archive."
        icon={<SectionGlyph id="experiments" size={20} />}
        defaultOpen={true}
      >
        <p className="text-sm leading-6 text-[var(--muted)]">Runs {collectable.map(item => item.id).join(", ")} one after another (about a minute and a half, with pauses that keep each inside the sandbox budget), saves every run, and downloads one archive: the raw samples as CSV, the settings as JSON, the traceability matrix and the checklist. Experiments that need the local lab are listed in the archive with the command that runs them.</p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button onClick={() => collect.mutate()} disabled={busy}><FlaskConical size={16} /> {collect.isPending ? "Collecting…" : "Run and download the bundle"}</Button>
          <Button variant="secondary" onClick={() => onlyBundle.mutate()} disabled={busy}><Archive size={16} /> Bundle the saved runs only</Button>
        </div>
        {progress && <p role="status" className="mt-3 font-mono text-xs text-[var(--muted)]">{progress}</p>}
        {failure ? <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-300">{errorText(failure)}</p> : null}
        {bundle && !busy && (
          <details className="mt-3 rounded-xl border-2 border-emerald-500/50 bg-emerald-500/15 p-3 text-xs shadow-[2px_2px_0_var(--edge)]">
            <summary className="list-item min-h-11 cursor-pointer py-3 font-semibold">Downloaded {bundle.name} · {bundle.files.length} files · {number(bundle.bytes.length / 1024, 0)} kB</summary>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span>SHA-256 <Mono>{bundle.checksum}</Mono></span>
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
                label="Copy citation"
              />
              {bundle.eventId ? <span className="text-[var(--muted)]">recorded as chained event #{bundle.eventId}</span> : <span className="text-amber-700 dark:text-amber-300">not recorded in the chain</span>}
              <Link to="/crypto/evidence?tab=files" className="inline-flex min-h-11 items-center rounded-lg px-2 text-xs font-bold text-[var(--info)] hover:underline">
                View in Evidence ledger →
              </Link>
            </div>
            <ul className="mt-2 space-y-0.5 font-mono text-xs text-[var(--muted)]">{bundle.files.map(name => <li key={name}>{name}</li>)}</ul>
          </details>
        )}
      </LabModule>

      {finished && (
        <LabModule
          code="MOD-EXP-LATEST"
          title={finished.run.title}
          icon={<SectionGlyph id="results" size={20} />}
          badge={<Badge tone="blue">just finished</Badge>}
          defaultOpen={true}
        >
          <RunView shown={shownOf(finished.run)} />
          <div className="mt-4"><RunActions key={finished.run.started_at} api={api} run={finished.run} /></div>
        </LabModule>
      )}

      <LabModule
        code="MOD-EXP-2"
        title="Experiments of the brief"
        subtitle="Empirical evaluation suite (E1–E12) spanning browser Web Crypto, Edge Worker PEP, and isolated Docker research lab."
        icon={<SectionGlyph id="experiments" size={20} />}
        badge={<Badge>{experiments.length} experiments</Badge>}
        defaultOpen={true}
      >
        <Table columns={["", "Experiment", "Runs in", "Evidence for", "Newest run", ""]}>
          {experiments.map(experiment => (
            <Row key={experiment.id}>
              <Cell className="whitespace-nowrap"><Mono>{experiment.id}</Mono></Cell>
              <Cell className="max-w-[26rem]"><b>{experiment.title}</b><p className="mt-0.5 leading-5 text-[var(--muted)]">{experiment.goal}</p></Cell>
              <Cell><Badge tone={experiment.where === "console" ? "violet" : "slate"}>{experiment.where === "console" ? "this console" : "local lab"}</Badge></Cell>
              <Cell className="whitespace-nowrap">{experiment.requirements.join(", ")}</Cell>
              <Cell><LastRun run={newest(experiment.id)} /></Cell>
              <Cell>
                {experiment.run && <Button variant="secondary" className="min-h-11 px-3" disabled={busy} onClick={() => single.mutate(experiment)}><Play size={14} /> {single.isPending && single.variables?.id === experiment.id ? "Running…" : "Run"}</Button>}
                {!experiment.run && experiment.section && <Link to={experiment.section.to} className="inline-flex min-h-11 items-center rounded-xl border-2 border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-bold shadow-[2px_2px_0_var(--edge)] transition-[transform,box-shadow,border-color] hover:border-[var(--muted)] hover:shadow-[3px_3px_0_var(--edge)] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0 active:translate-y-0 active:shadow-none">Open {experiment.section.label}</Link>}
                {experiment.command && <div className="flex max-w-[17rem] flex-wrap items-center gap-1"><Mono>{experiment.command}</Mono><CopyButton value={experiment.command} label="Copy command" /></div>}
              </Cell>
            </Row>
          ))}
        </Table>
      </LabModule>

      <LabModule
        code="MOD-EXP-RUNS"
        title="Saved runs"
        subtitle="Recorded benchmark runs with percentile charts and CSV/JSON artifact export."
        icon={<SectionGlyph id="results" size={20} />}
        badge={<Badge>{items.length} runs</Badge>}
        defaultOpen={false}
      >
        {runs.error ? (
          <p role="alert" className="text-sm text-red-600 dark:text-red-300">{errorText(runs.error)}</p>
        ) : (
          <Table columns={["Experiment", "Run", "Measured on", "Samples", "Checks", ""]} empty={!items.length} scroll>
            {items.map(run => (
              <Row key={run.id}>
                <Cell className="whitespace-nowrap"><Mono>{run.experiment}</Mono></Cell>
                <Cell className="max-w-[24rem]"><b>{run.title}</b><div className="text-[var(--muted)]">{time(run.started_at)} · {run.id.slice(0, 8)}</div></Cell>
                <Cell>{run.environment}</Cell>
                <Cell>{run.sample_count}</Cell>
                <Cell>{run.total ? <Badge tone={run.failed ? "red" : "green"}>{run.passed}/{run.total}</Badge> : "—"}</Cell>
                <Cell className="whitespace-nowrap">
                  <button type="button" className="mr-1 min-h-11 rounded-lg px-2 text-xs font-semibold underline-offset-2 hover:underline" aria-expanded={viewing === run.id} onClick={() => setViewing(viewing === run.id ? null : run.id)}>{viewing === run.id ? "Hide" : "View"}</button>
                  <button type="button" className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-xs font-semibold hover:bg-[var(--soft)]" disabled={exportRun.isPending} onClick={() => exportRun.mutate(run.id)}><Download size={13} aria-hidden /> CSV + JSON</button>
                </Cell>
              </Row>
            ))}
          </Table>
        )}
        {viewing && (
          <div className="mt-4 rounded-xl border-2 border-[var(--border)] bg-[var(--surface)] p-4 shadow-[3px_3px_0_var(--edge)]">
            {detail.isPending ? (
              <InlineSkeleton lines={3} label="Reading the run…" />
            ) : detail.error ? (
              <p role="alert" className="text-sm text-rose-300">{errorText(detail.error)}</p>
            ) : detail.data ? (
              <RunView shown={{
                title: detail.data.title,
                notes: detail.data.notes,
                benchmarks: detail.data.benchmarks,
                sampleCount: detail.data.samples.length,
                checks: detail.data.checks.map(check => ({ test_id: check.test_id, status: check.status, expected: check.evidence.expected as string | undefined, observed: check.evidence.observed as string | undefined })),
              }} />
            ) : null}
          </div>
        )}
      </LabModule>

      <LabModule
        code="MOD-EXP-CHECKLIST"
        title="Final checklist of the brief"
        subtitle="Cross-verification of Topic 09 acceptance requirements against empirical experiment runs."
        icon={<SectionGlyph id="evidence" size={20} />}
        defaultOpen={false}
      >
        {traceability.isPending ? (
          <InlineSkeleton lines={4} label="Reading the requirements…" />
        ) : (
          <ul className="space-y-2 text-xs">
            {states.map(({ item, state, because }) => (
              <li key={item.text} className="flex flex-wrap items-baseline gap-2">
                <Badge tone={stateTone[state]}>{state}</Badge>
                <span className="min-w-0 flex-1 basis-48"><b>{item.text}</b><span className="block text-[var(--muted)]">{because}</span></span>
              </li>
            ))}
          </ul>
        )}
      </LabModule>
    </div>
  );
}
