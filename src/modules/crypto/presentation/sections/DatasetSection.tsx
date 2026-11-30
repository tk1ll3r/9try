import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Database, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../../../kernel/ui/Button";
import { Card } from "../../../../kernel/ui/Card";
import { Badge, Cell, InlineSkeleton, Metric, Mono, Row, Table, errorText, key, number, percent, short, time, toneFor } from "../ui";
import { ClassMix, DetectionUtility, TrainingLossChart } from "../charts";
import type { CryptoConsoleApi } from "../../domain/CryptoGateway";

const attackConditions = [
  ["mixed", "Mixed: benign + all attack classes"],
  ["benign", "Benign baseline"],
  ["proof-jti-replay", "DPoP proof replay"],
  ["token-binding-mismatch", "Token binding mismatch"],
  ["invalid-signature-or-algorithm", "Invalid JWT signature / algorithm"],
  ["unapproved-role-change", "Unapproved role escalation"],
  ["object-enumeration", "Object enumeration / BOLA"],
  ["untrusted-workload-certificate", "Untrusted workload certificate"],
  ["kms-policy-denied", "KMS policy denial"],
  ["unexpected-cloud-role", "Unexpected cloud role assumption"],
  ["telemetry-integrity-gap", "SIEM integrity gap"],
  ["signature-failure-burst", "Burst of signature failures"],
] as const;

export default function DatasetSection({ api }: { api: CryptoConsoleApi }) {
  const client = useQueryClient();
  const [condition, setCondition] = useState("mixed");
  const [sampleCount, setSampleCount] = useState(500);
  const [seed, setSeed] = useState(20261023);
  const [jobId, setJobId] = useState<string | null>(null);
  const datasets = useQuery({
    queryKey: key("siem", "datasets", "30d"),
    queryFn: () => api.siemDatasets({ limit: 50 }),
    refetchInterval: query => query.state.data?.items.some(item => item.status === "running") ? 3000 : false,
  });
  const job = useQuery({
    queryKey: key("gan", "job", jobId ?? "none"),
    queryFn: () => api.datasetJob(jobId!),
    enabled: !!jobId,
    refetchInterval: query => query.state.data?.status === "running" ? 2500 : false,
  });
  const generate = useMutation({
    mutationFn: () => api.generateDataset({ sample_count: sampleCount, seed, condition }),
    onSuccess: result => setJobId(result.job_id),
  });
  useEffect(() => {
    if (job.data?.status === "completed") {
      void client.invalidateQueries({ queryKey: key("siem", "datasets") });
      void client.invalidateQueries({ queryKey: key("siem", "summary") });
      void client.invalidateQueries({ queryKey: key("siem", "events") });
      void client.invalidateQueries({ queryKey: key("siem", "detections") });
    }
  }, [client, job.data?.status]);

  const latest = datasets.data?.items[0];
  const completed = job.data?.status === "completed" ? job.data.manifest : latest;
  const generatorUnavailable = generate.error instanceof Error && /gan_not_configured|gan_unavailable|gan_credentials_not_configured/.test(generate.error.message);

  return <div className="space-y-5">
    <div className="relative overflow-hidden rounded-3xl border-2 border-[var(--border)] bg-gradient-to-br from-violet-950 via-slate-900 to-slate-950 p-5 text-white shadow-[4px_4px_0_var(--edge)] sm:p-7">
      <div aria-hidden className="absolute -right-12 -top-16 size-64 rounded-full border-[28px] border-fuchsia-400/10" />
      <div className="relative grid gap-5 lg:grid-cols-[1.2fr_.8fr] lg:items-end">
        <div><p className="text-xs font-bold uppercase tracking-wider text-violet-200">Synthetic attack telemetry · research profile P2</p>
          <h2 className="mt-2 text-2xl font-black sm:text-3xl">Conditional GAN dataset studio</h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-200">Train CTGAN on the lab's parameterized event simulator, target rare attack classes, enforce scenario invariants, then index the resulting telemetry and run independent SIEM hunts.</p>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-2xl border-2 border-white/15 bg-white/10 p-3"><b className="block text-xl">11</b><span className="text-xs text-slate-300">classes</span></div>
          <div className="rounded-2xl border-2 border-white/15 bg-white/10 p-3"><b className="block text-xl">10</b><span className="text-xs text-slate-300">hunts</span></div>
          <div className="rounded-2xl border-2 border-white/15 bg-white/10 p-3"><b className="block text-xl">CPU</b><span className="text-xs text-slate-300">Docker</span></div>
        </div>
      </div>
    </div>

    <div className="grid gap-4 xl:grid-cols-[.9fr_1.1fr]">
      <Card title="Generate a corpus" action={<Badge tone="violet">CTGAN · CPU</Badge>}>
        <form className="space-y-4" onSubmit={event => { event.preventDefault(); setJobId(null); generate.mutate(); }}>
          <label className="grid gap-1.5 text-xs font-semibold text-[var(--muted)]">Condition / attack scenario
            <select className="field" value={condition} onChange={event => setCondition(event.target.value)} disabled={generate.isPending || job.data?.status === "running"}>
              {attackConditions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1.5 text-xs font-semibold text-[var(--muted)]">Rows to synthesize
              <input className="field" type="number" min={100} max={5000} step={100} value={sampleCount} onChange={event => setSampleCount(Number(event.target.value))} />
            </label>
            <label className="grid gap-1.5 text-xs font-semibold text-[var(--muted)]">Reproducible seed
              <input className="field" type="number" min={0} max={4294967295} step={1} value={seed} onChange={event => setSeed(Number(event.target.value))} />
            </label>
          </div>
          <Button type="submit" disabled={generate.isPending || job.data?.status === "running" || !Number.isInteger(seed) || sampleCount < 100 || sampleCount > 5000}>
            <RefreshCw size={15} className={generate.isPending || job.data?.status === "running" ? "animate-spin" : ""} />
            {generate.isPending ? "Queueing…" : job.data?.status === "running" ? "Training model…" : "Train CTGAN & generate"}
          </Button>
        </form>
        {generatorUnavailable ? <p role="status" className="mt-4 rounded-xl border-2 border-amber-400/50 bg-amber-500/10 p-3 text-xs leading-5 text-amber-200">GAN generation is available in the isolated Docker lab. Start the local `gan` service and configure the local Worker proxy to run it. The hosted product has no public GAN endpoint.</p> : generate.error ? <p role="alert" className="mt-4 text-xs text-rose-300">{errorText(generate.error)}</p> : null}
        {job.data?.status === "running" && <p role="status" className="mt-4 rounded-xl border-2 border-violet-400/50 bg-violet-500/10 p-3 text-xs leading-5">Job {short(jobId, 14)} is training on the held-out-safe simulator corpus, then indexing events and evaluating hunts. CPU training may take a few minutes.</p>}
        {job.data?.status === "failed" && <p role="alert" className="mt-4 rounded-xl border-2 border-rose-400/60 bg-red-500/10 p-3 text-xs leading-5 text-rose-200">Generation failed: {job.data.error}</p>}
        <p className="mt-4 text-xs leading-4 text-[var(--muted)]">Synthetic-only. No production logs, credentials, network targets, or real user events are used. A GAN sample is telemetry simulation, not a live exploit.</p>
      </Card>

      <Card title="Class distribution" action={completed ? <Badge tone="green">{completed.sample_count} generated</Badge> : <Badge>awaiting run</Badge>}>
        {completed ? <ClassMix counts={completed.class_counts} /> : <div className="grid min-h-56 place-items-center text-center"><div><Database className="mx-auto text-[var(--muted)]" size={26} /><p className="mt-2 text-sm font-semibold">No generated corpus yet</p><p className="mt-1 max-w-sm text-xs leading-5 text-[var(--muted)]">Choose a balanced mix or condition on one attack type. The chart will show labels from the evaluation manifest.</p></div></div>}
      </Card>
    </div>

    {completed && <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Metric label="Events indexed" value={completed.indexed_events} hint={`requested ${completed.sample_count}`} />
        <Metric label="Attack rows" value={completed.attack_count} hint={`${percent(completed.sample_count ? completed.attack_count / completed.sample_count : 0)} of corpus`} />
        <Metric label="Hunt rules fired" value={`${completed.hunt_count}/10`} hint="queries exclude the ground-truth label" />
        <Metric label="Conditioned JS · macro" value={number(completed.quality.conditioned_categorical_js_distance_mean, 3)} hint="categorical drift within class" />
        <Metric label="Conditioned W₁ · macro" value={number(completed.quality.conditioned_normalized_wasserstein_mean, 3)} hint="scaled continuous drift within class" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Synthetic data quality">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Metric label="Duplicate rate" value={percent(completed.quality.duplicate_rate)} />
            <Metric label="Distinct rows" value={completed.quality.distinct_rows} />
            <Metric label="Semantic constraints" value={completed.constraints.all_rows_valid ? "pass" : "fail"} />
            <Metric label="Train / holdout" value={`${completed.train_rows} / ${completed.holdout_rows}`} />
            <Metric label="Pairwise category JSD ↓" value={number(completed.quality.conditioned_pairwise_categorical_js_distance_mean, 3)} hint="joint 2-column distributions" />
            <Metric label="Numeric correlation MAE ↓" value={number(completed.quality.conditioned_numeric_pairwise_correlation_mae_mean, 3)} hint="mean absolute Pearson error" />
          </div>
          <p className="mt-3 text-xs leading-4 text-[var(--muted)]">Class-matched marginal JS/Wasserstein distances and pairwise dependency errors compare generated rows with the held-out simulator partition. Category JSD is √JS in bits; correlation MAE is |rsynthetic − rreference|. The chosen output class mix and ground-truth label are excluded. These are not privacy guarantees or proof of attack realism.</p>
        </Card>
        <Card title="Training loss trace" action={<Badge tone="violet">CTGAN · {completed.batch_size} / PAC {completed.pac}</Badge>}>
          <TrainingLossChart items={completed.loss_curve} />
          <p className="mt-2 text-xs leading-4 text-[var(--muted)]">Losses are mean batch losses within each epoch. They are optimization diagnostics; falling loss is not a substitute for held-out distribution checks.</p>
        </Card>
      </div>
      <DetectionUtility run={completed} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Conditioned fidelity by attack class">
          <Table columns={["Class", "Generated / holdout", "JS distance", "Scaled W₁", "Joint JS", "Corr. MAE"]} empty={!Object.keys(completed.quality.conditioned_by_class).length} scroll>
            {Object.entries(completed.quality.conditioned_by_class).sort((a, b) => a[0].localeCompare(b[0])).map(([label, score]) => <Row key={label}>
              <Cell><Mono>{label}</Mono></Cell><Cell>{score.generated_rows} / {score.reference_rows}</Cell>
              <Cell>{number(score.categorical_js_distance, 3)}</Cell><Cell>{number(score.normalized_wasserstein, 3)}</Cell>
              <Cell>{number(score.pairwise_categorical_js_distance, 3)}</Cell><Cell>{number(score.numeric_pairwise_correlation_mae, 3)}</Cell>
            </Row>)}
          </Table>
        </Card>
        <Card title="Hunt coverage" action={<Badge tone={completed.hunt_count ? "violet" : "amber"}>{completed.hunt_count} triggered</Badge>}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {completed.hunts.map(hunt => <div key={hunt.rule_id} className="rounded-xl border-2 border-[var(--border)] bg-[var(--soft)] p-3 shadow-[2px_2px_0_var(--edge)]"><div className="flex items-center justify-between gap-2"><Mono>{hunt.rule_id}</Mono><Badge tone={toneFor(hunt.severity)}>{hunt.severity}</Badge></div><p className="mt-2 text-lg font-black">{hunt.event_count}</p><p className="text-xs text-[var(--muted)]">matched events</p></div>)}
          </div>
          {!completed.hunts.length && <p className="text-sm text-[var(--muted)]">No hunt matched this conditioned sample.</p>}
        </Card>
      </div>
      <Card title="Run provenance">
        <dl className="grid gap-3 text-xs sm:grid-cols-2 xl:grid-cols-4">
          <div><dt className="text-[var(--muted)]">Run ID</dt><dd className="mt-1"><Mono>{completed.run_id}</Mono></dd></div>
          <div><dt className="text-[var(--muted)]">Generator / profile</dt><dd className="mt-1">{completed.generator} {completed.generator_version} · {completed.profile}</dd></div>
          <div><dt className="text-[var(--muted)]">Seed / epochs</dt><dd className="mt-1">{completed.seed} / {completed.epochs}</dd></div>
          <div><dt className="text-[var(--muted)]">Dataset source</dt><dd className="mt-1">{completed.training_data}</dd></div>
        </dl>
      </Card>
    </>}

    <Card title="Dataset run history" action={<Badge tone={datasets.data ? "blue" : datasets.error ? "amber" : "slate"}>{datasets.data ? `${datasets.data.total} runs` : datasets.error ? "SIEM unavailable" : "loading"}</Badge>}>
      {datasets.isPending ? <InlineSkeleton lines={3} label="Loading generation history…" /> : datasets.error ? <p role="status" className="text-sm text-[var(--muted)]">The dataset index is unavailable. The local GAN service may not be running.</p> : datasets.data ? <Table columns={["Created", "Run", "Profile", "Condition", "Rows", "Attack", "Hunts", "Quality", "Seed"]} empty={!datasets.data.items.length} scroll>
        {datasets.data.items.map(run => <Row key={run.dataset_id}>
          <Cell>{time(run.created_at)}</Cell><Cell><Mono>{short(run.run_id, 18)}</Mono></Cell><Cell><Badge tone="violet">{run.profile}</Badge></Cell>
          <Cell>{run.condition}</Cell><Cell>{run.sample_count}</Cell><Cell>{run.attack_count}</Cell><Cell>{run.hunt_count}/10</Cell>
          <Cell>JS {number(run.quality.conditioned_categorical_js_distance_mean, 3)} · W₁ {number(run.quality.conditioned_normalized_wasserstein_mean, 3)} · TSTR {percent(run.utility?.synthetic_train?.macro_f1)}</Cell><Cell>{run.seed}</Cell>
        </Row>)}
      </Table> : null}
    </Card>
  </div>;
}
