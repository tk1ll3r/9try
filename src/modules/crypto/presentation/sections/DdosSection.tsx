import { useQueryClient } from "@tanstack/react-query";
import { Play, ScanSearch, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { markDemo } from "../../application/demoProgress";
import { sleep } from "../../application/experiments/types";
import type { Detection } from "../../domain/CryptoGateway";
import { Button } from "../../../../kernel/ui/Button";
import { clampPlan, defaultPlan, LOAD_BOUNDS, OUTCOMES, runLoad, scenarios, type LoadPlan, type LoadProgress, type Outcome, type ScenarioId } from "../../application/load";
import { defaultTarget } from "../../domain/Exchange";
import type { RunDraft } from "../../domain/Run";
import { GroupedBars, PERCENTILE_MEASURES, StackedColumns } from "../charts";
import { PepPipelineSchematic, SectionGlyph } from "../CryptoGlyphs";
import { GuardPanel } from "../GuardPanel";
import { Field, inputClass, RunActions } from "../parts";
import { refreshAfterSweep } from "../live";
import { Badge, errorText, key, LabModule, Metric, number, severityTone } from "../ui";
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
  const share = (count: number) => (sent ? `${Math.round((count / sent) * 100)}% of ${sent}` : "—");
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Metric label="Refused by the guard" value={stopped} hint={`${share(stopped)} · ${totals.blocked} while blocked`} />
      <Metric label="First 429 after" value={progress.firstRefusalMs === null ? "—" : `${number(progress.firstRefusalMs / 1000, 2)} s`} hint={progress.firstBlockMs === null ? "The caller was not blocked" : `Caller blocked after ${number(progress.firstBlockMs / 1000, 2)} s`} />
      <Metric label="Accepted" value={totals.accepted} hint={`${share(totals.accepted)} · ${totals.refused} refused credentials`} />
      <Metric label="Rate achieved" value={progress.elapsedMs ? `${number((sent * 1000) / progress.elapsedMs, 0)}/s` : "—"} hint={progress.retryAfter === null ? "No Retry-After received" : `Gateway said: retry after ${progress.retryAfter} s`} />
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
    ["All requests", "latency_all"],
    ["Accepted", "latency_accepted"],
    ["Refused by guard", "latency_refused_by_guard"],
    ["Refused credential", "latency_refused_credential"],
  ] as const).map(([label, field]) => {
    const value = run.metadata[field] as { count: number; p50: number | null; p95: number | null; p99: number | null };
    return { label: `${label} (${value.count})`, count: value.count, values: { p50: value.p50, p95: value.p95, p99: value.p99 } };
  }).filter(row => row.count > 0) : [];

  return (
    <div className="space-y-5">
      {/* 6-Stage PEP Blueprint Schematic highlighting Stage 1 (Guard) */}
      <PepPipelineSchematic
        activeStep="guard"
        failedStep={progress && (progress.totals.rate_limited + progress.totals.blocked > 0) ? "guard" : null}
      />

      <LabModule
        code="MOD-DDOS-1"
        title="1 · Choose the flood"
        subtitle="Select a bounded volumetric scenario to test admission rate-limiting and strike-memory auto-blocking before signature checks."
        icon={<SectionGlyph id="shield" size={20} />}
        defaultOpen={true}
      >
        <div className="grid gap-2 lg:grid-cols-3" role="group" aria-label="Scenario">
          {(Object.keys(scenarios) as ScenarioId[]).map(id => (
            <button
              key={id}
              type="button"
              aria-pressed={plan.scenario === id}
              disabled={running}
              onClick={() => set("scenario", id)}
              className={`min-h-11 rounded-xl border-2 p-3 text-left transition-[transform,box-shadow,background-color,border-color,color] shadow-[2px_2px_0_var(--edge)] hover:shadow-[3px_3px_0_var(--edge)] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0 active:translate-y-0 active:shadow-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] disabled:opacity-60 ${
                plan.scenario === id
                  ? "border-[var(--edge)] bg-[var(--brand)] text-[var(--on-brand)] -translate-x-0.5 -translate-y-0.5"
                  : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--muted)]"
              }`}
            >
              <span className="flex items-center justify-between gap-2">
                <b className="text-sm font-bold">{scenarios[id].label}</b>
                <Badge>{scenarios[id].scenario}</Badge>
              </span>
              <span className={`mt-1 block text-xs leading-5 ${plan.scenario === id ? "text-[var(--on-brand)]" : "text-[var(--muted)]"}`}>{scenarios[id].does}</span>
            </button>
          ))}
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <NumberField label="Requests" hint={`At most ${LOAD_BOUNDS.total} per run.`} value={plan.total} max={LOAD_BOUNDS.total} onChange={value => set("total", value)} disabled={running} />
          <NumberField label="Connections at once" hint={`At most ${LOAD_BOUNDS.concurrency}.`} value={plan.concurrency} max={LOAD_BOUNDS.concurrency} onChange={value => set("concurrency", value)} disabled={running} />
          <NumberField label="Requests per second" hint={`At most ${LOAD_BOUNDS.ratePerSecond}; 0 = as fast as the connections allow.`} value={plan.ratePerSecond} min={0} max={LOAD_BOUNDS.ratePerSecond} onChange={value => set("ratePerSecond", value)} disabled={running} />
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {running ? (
            <Button variant="danger" onClick={() => abort.current?.abort()}><Square size={15} /> Stop</Button>
          ) : (
            <Button onClick={() => void start()}><Play size={16} /> Start {bounded.total} requests</Button>
          )}
          <span className="text-xs leading-4 text-[var(--muted)]">Aims only at this site's own sandbox, from this browser, and stops after {LOAD_BOUNDS.seconds} s at the latest.</span>
        </div>
        {error ? <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-300">{errorText(error)}</p> : null}
      </LabModule>

      <LabModule
        code="MOD-DDOS-2"
        title="2 · What the guard did"
        subtitle="Per-second breakdown of accepted requests, credential refusals, rate-limit 429s, and Durable Object strike blocks."
        icon={<SectionGlyph id="guard" size={20} />}
        badge={progress && <Badge tone={running ? "blue" : progress.stopped ? "amber" : "green"}>{running ? `${progress.sent}/${progress.plan.total} sent` : progress.stopped ? "stopped" : "finished"}</Badge>}
        defaultOpen={true}
      >
        {progress ? (
          <div className="space-y-5">
            <Summary progress={progress} />
            <StackedColumns
              xLabel="second of the run"
              yLabel="Requests"
              series={series}
              columns={progress.ticks.map(tick => ({ label: String(tick.second + 1), values: tick.counts }))}
            />
          </div>
        ) : (
          <p className="text-sm text-[var(--muted)]">{running ? "Sending…" : "Start a run. Each second becomes one column: accepted, refused for a bad credential, over budget, or blocked."}</p>
        )}
      </LabModule>

      {run && (
        <LabModule
          code="MOD-DDOS-3"
          title="3 · Round-trip time and the data"
          subtitle="Percentile latency distribution proving 0 µs cryptographic cost for guard-rejected traffic."
          icon={<SectionGlyph id="results" size={20} />}
          defaultOpen={true}
        >
          <GroupedBars rows={latencyRows} measures={PERCENTILE_MEASURES} unit="ms" />
          <p className="mt-3 text-xs leading-5 text-[var(--muted)]">Measured in this browser, network included. A request the guard refuses returns without any signature check, which is why it is the cheapest answer the gateway gives.</p>
          <div className="mt-4"><RunActions api={api} run={run} /></div>
        </LabModule>
      )}

      {raised && (
        <LabModule
          code="MOD-DDOS-4"
          title="4 · What the detection rules made of it"
          subtitle="Automated SIEM correlation over the flood telemetry (rules H2, H12, H13)."
          icon={<SectionGlyph id="detections" size={20} />}
          action={<Link to="/crypto/detections" className="inline-flex min-h-11 items-center text-sm font-semibold text-[var(--info)] hover:underline">Open detections →</Link>}
          defaultOpen={true}
        >
          {raised.status === "sweeping" ? (
            <p role="status" className="flex items-center gap-2 text-sm text-[var(--muted)]"><ScanSearch size={16} className="animate-pulse motion-reduce:animate-none" aria-hidden /> Sweeping the gateway log…</p>
          ) : raised.status === "failed" ? (
            <p role="alert" className="text-sm text-red-600 dark:text-red-300">{raised.message}</p>
          ) : !raised.items.length ? (
            <p className="text-sm text-[var(--muted)]">No new detection: this burst was already recorded by an earlier sweep, or its rules are off.</p>
          ) : (
            <ul className="space-y-2">
              {raised.items.map(item => (
                <li key={item.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge tone={severityTone(item.severity)}>{item.severity}</Badge>
                  <span className="font-mono text-xs">{item.rule_id}</span>
                  <b>{item.title}</b>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs leading-4 text-[var(--muted)]">H12 fires when the guard blocks the caller, H13 when forged tokens arrive, H2 for bad proofs. From a detection you can block the caller or close it with a note.</p>
        </LabModule>
      )}

      <LabModule
        code="MOD-DDOS-GUARD"
        title="Admission Guard & Blocked Callers"
        subtitle="Inspect or lift active Durable Object strike blocks and adjust admission limits."
        icon={<SectionGlyph id="guard" size={20} />}
        defaultOpen={true}
      >
        <GuardPanel api={api} live={running} />
      </LabModule>
    </div>
  );
}
