import { useQuery } from "@tanstack/react-query";
import { Badge, Card, Cell, Json, Loading, Metric, Mono, QueryError, Row, Table, key, time, toneFor } from "../ui";
import type { CryptoConsoleApi } from "../../domain/CryptoGateway";

export default function LabSection({ api }: { api: CryptoConsoleApi }) {
  const lab = useQuery({ queryKey: key("lab"), queryFn: () => api.lab() });
  if (lab.isPending) return <Loading />;
  if (lab.error) return <QueryError error={lab.error} retry={() => void lab.refetch()} />;
  if (!lab.data) return <Loading />;
  const data = lab.data;
  const latestLab = data.runs.find(run => run.suite === "lab");

  return <div className="space-y-5">
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
      <Metric label="Runs" value={data.summary.runs} />
      <Metric label="Scenarios (all)" value={data.summary.scenarios} />
      <Metric label="Passed (all)" value={data.summary.passed} />
      <Metric label="Failed (all)" value={data.summary.failed} />
      <Metric label="Latest lab run" value={latestLab ? `${latestLab.passed}/${latestLab.total}` : "—"} />
    </div>
    <p className="text-xs leading-5 text-[var(--muted)]">These totals include superseded local runs kept as an audit trail. The newest lab run is the current result; requirement coverage uses the latest test result per requirement.</p>
    <Card title="Runs">
      <Table columns={["Suite", "Environment", "Commit", "Started", "Passed", "Failed", "Total", "Notes"]} empty={!data.runs.length} scroll>
        {data.runs.map(run => <Row key={run.id}>
          <Cell><b>{run.suite}</b></Cell>
          <Cell>{run.environment}</Cell>
          <Cell><Mono>{run.commit_sha ?? "—"}</Mono></Cell>
          <Cell>{time(run.started_at)}</Cell>
          <Cell><Badge tone="green">{run.passed}</Badge></Cell>
          <Cell><Badge tone={run.failed ? "red" : "slate"}>{run.failed}</Badge></Cell>
          <Cell>{run.total}</Cell>
          <Cell className="max-w-[18rem]">{run.notes ?? "—"}</Cell>
        </Row>)}
      </Table>
    </Card>
    <Card title="Scenarios">
      <Table columns={["Test", "Expected", "Observed", "Result", "Created"]} empty={!data.scenarios.length} scroll>
        {data.scenarios.map(scenario => <Row key={scenario.id}>
          <Cell><b>{scenario.scenario}</b><details className="mt-1"><summary className="list-item min-h-11 cursor-pointer py-3 text-xs text-[var(--muted)]">evidence</summary><Json value={scenario.evidence} /></details></Cell>
          <Cell className="max-w-[18rem]">{scenario.expected}</Cell>
          <Cell className="max-w-[18rem]">{scenario.observed}</Cell>
          <Cell><Badge tone={scenario.passed ? "green" : "red"}>{scenario.passed ? "pass" : "fail"}</Badge></Cell>
          <Cell>{time(scenario.created_at)}</Cell>
        </Row>)}
      </Table>
    </Card>
    <Card title="Requirement results">
      <Table columns={["Requirement", "Test", "Status", "Evidence", "Created"]} empty={!data.results.length} scroll>
        {data.results.map(result => <Row key={result.id}>
          <Cell className="whitespace-nowrap"><Mono>{result.requirement_id ?? "—"}</Mono></Cell>
          <Cell>{result.test_id}</Cell>
          <Cell><Badge tone={toneFor(result.status)}>{result.status}</Badge></Cell>
          <Cell><details><summary className="list-item min-h-11 cursor-pointer py-3 text-xs text-[var(--muted)]">view</summary><Json value={result.evidence} /></details></Cell>
          <Cell>{time(result.created_at)}</Cell>
        </Row>)}
      </Table>
    </Card>
  </div>;
}
