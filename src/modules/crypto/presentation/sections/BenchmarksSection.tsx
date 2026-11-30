import { useQuery } from "@tanstack/react-query";
import { Badge, Card, Cell, InlineSkeleton, Json, Loading, Metric, Mono, QueryError, Row, Table, key, number, short, time } from "../ui";
import type { CryptoConsoleApi } from "../../domain/CryptoGateway";

export default function BenchmarksSection({ api }: { api: CryptoConsoleApi }) {
  const benchmarks = useQuery({ queryKey: key("benchmarks"), queryFn: () => api.benchmarks() });
  const siemBenchmarks = useQuery({ queryKey: key("siem", "benchmarks", "24h"), queryFn: () => api.siemBenchmarks({ limit: 50 }) });
  if (benchmarks.isPending) return <Loading />;
  if (benchmarks.error) return <QueryError error={benchmarks.error} retry={() => void benchmarks.refetch()} />;
  if (!benchmarks.data) return <Loading />;
  const data = benchmarks.data;

  return <div className="space-y-5">
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Metric label="Samples" value={data.rows.length} />
      <Metric label="Experiments" value={new Set(data.summary.map(row => row.experiment)).size} />
      <Metric label="Algorithms" value={new Set(data.summary.map(row => row.algorithm)).size} />
      <Metric label="Runs" value={data.runs.length} />
    </div>
    <Card title="Summary">
      <Table columns={["Experiment", "Algorithm", "Operation", "Samples", "p50", "p95", "p99", "Ops/s"]} empty={!data.summary.length} scroll>
        {data.summary.map(row => <Row key={`${row.experiment}-${row.algorithm}-${row.operation}`}>
          <Cell><b>{row.experiment}</b></Cell>
          <Cell><Mono>{row.algorithm}</Mono></Cell>
          <Cell>{row.operation}</Cell>
          <Cell>{row.samples}</Cell>
          <Cell>{number(row.p50_ms, 3)} ms</Cell>
          <Cell>{number(row.p95_ms, 3)} ms</Cell>
          <Cell>{number(row.p99_ms, 3)} ms</Cell>
          <Cell>{number(row.ops_per_sec, 0)}</Cell>
        </Row>)}
      </Table>
    </Card>
    <Card title="Topic 09 gateway profiles" action={<Badge tone={siemBenchmarks.data ? "violet" : siemBenchmarks.error ? "amber" : "slate"}>{siemBenchmarks.data ? `${siemBenchmarks.data.total} SIEM records` : siemBenchmarks.error ? "SIEM unavailable" : "loading"}</Badge>}>
      <p className="mb-3 text-xs leading-5 text-[var(--muted)]">Local mTLS baseline compared with Envoy, OPA authorization, and workload mTLS. CPU time is process-level; hardware cycles remain empty unless collected separately with host performance counters.</p>
      {siemBenchmarks.isPending ? <InlineSkeleton lines={3} label="Loading local profile results…" /> : siemBenchmarks.error ? <p role="status" className="text-sm text-[var(--muted)]">The lab SIEM is unavailable or has not been configured. Existing CryptoTrust benchmarks remain available below.</p> : siemBenchmarks.data ? <Table columns={["Run", "Profile", "Mode", "Operation", "Samples", "p50", "p95", "p99", "Ops/s", "Cycles"]} empty={!siemBenchmarks.data.items.length} scroll>
        {siemBenchmarks.data.items.map(item => <Row key={item.benchmark_id}>
          <Cell><Mono>{short(item.run_id, 18)}</Mono><div className="mt-1 text-[var(--muted)]">{time(item.created_at)}</div></Cell>
          <Cell><Badge tone="violet">{item.profile}</Badge></Cell>
          <Cell><b>{item.mode}</b><div className="mt-1 max-w-56 text-[var(--muted)]">{item.algorithm}</div></Cell>
          <Cell>{item.operation}</Cell><Cell>{item.sample_count}</Cell>
          <Cell>{number(item.p50_ms, 3)} ms</Cell><Cell>{number(item.p95_ms, 3)} ms</Cell><Cell>{number(item.p99_ms, 3)} ms</Cell>
          <Cell>{number(item.ops_per_sec, 0)}</Cell><Cell>{item.hardware_cycles == null ? "—" : number(item.hardware_cycles, 0)}</Cell>
        </Row>)}
      </Table> : null}
    </Card>
    <Card title="Raw samples" action={<span className="text-xs text-[var(--muted)]">Reproduce with `node scripts/bench-crypto.mjs`.</span>}>
      <Table columns={["Experiment", "Algorithm", "Operation", "Iterations", "p50", "p95", "p99", "Ops/s", "Environment", "Commit"]} empty={!data.rows.length} scroll>
        {data.rows.map(row => <Row key={row.id}>
          <Cell><b>{row.experiment}</b></Cell>
          <Cell><Mono>{row.algorithm}</Mono></Cell>
          <Cell>{row.operation}</Cell>
          <Cell>{row.iterations ?? "—"}</Cell>
          <Cell>{number(row.p50_ms, 3)}</Cell>
          <Cell>{number(row.p95_ms, 3)}</Cell>
          <Cell>{number(row.p99_ms, 3)}</Cell>
          <Cell>{number(row.ops_per_sec, 0)}</Cell>
          <Cell><details><summary className="list-item min-h-11 cursor-pointer py-3 text-xs text-[var(--muted)]">view</summary><Json value={row.environment} /></details></Cell>
          <Cell><Mono>{row.commit_sha ?? "—"}</Mono></Cell>
        </Row>)}
      </Table>
    </Card>
  </div>;
}
