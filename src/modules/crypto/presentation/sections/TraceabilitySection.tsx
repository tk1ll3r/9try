import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { Card } from "../../../../kernel/ui/Card";
import { Badge, Cell, Loading, Metric, Mono, QueryError, Row, Table, key, toneFor } from "../ui";
import type { CryptoConsoleApi } from "../../domain/CryptoGateway";

export default function TraceabilitySection({ api }: { api: CryptoConsoleApi }) {
  const [params] = useSearchParams();
  const selectedId = params.get("requirement");
  const traceability = useQuery({ queryKey: key("traceability"), queryFn: () => api.traceability() });
  if (traceability.isPending) return <Loading />;
  if (traceability.error) return <QueryError error={traceability.error} retry={() => void traceability.refetch()} />;
  if (!traceability.data) return <Loading />;
  const data = traceability.data;
  const coverage = data.coverage.total ? data.coverage.pass / data.coverage.total : 0;
  const items = selectedId ? data.items.filter(item => item.id === selectedId) : data.items;

  return <div className="space-y-5">
    {selectedId ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 shadow-[2px_2px_0_var(--edge)]">
      <p className="min-w-0 text-sm">Requirement <Mono>{selectedId}</Mono></p>
      <Link to="/crypto/evidence" className="inline-flex min-h-11 items-center text-sm font-semibold text-[var(--info)] hover:underline">Show all requirements</Link>
    </div> : <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
      <Metric label="Requirements" value={data.coverage.total} />
      <Metric label="Pass" value={data.coverage.pass} />
      <Metric label="Fail" value={data.coverage.fail} />
      <Metric label="Pending" value={data.coverage.pending} />
      <Metric label="With test" value={data.coverage.with_test} />
      <Metric label="Coverage" value={`${Math.round(coverage * 100)}%`} />
    </div>}
    <Card title="Threat and control matrix">
      <Table columns={["ID", "Requirement", "Threat", "Control and test", "Status", "Latest result"]} scroll empty={!items.length}
        emptyText={selectedId ? "This gateway has no record for this requirement." : "No requirements recorded yet."}>
        {items.map(item => <Row key={item.id}>
          <Cell className="whitespace-nowrap"><Mono>{item.id}</Mono></Cell>
          <Cell className="max-w-[22rem]"><b>{item.title}</b><details className="mt-1"><summary className="list-item min-h-11 cursor-pointer py-3 text-xs text-[var(--muted)]">more</summary><p className="mt-1 leading-5">{item.security_requirement}</p></details></Cell>
          <Cell className="max-w-[20rem]">{item.threat}</Cell>
          <Cell className="max-w-[24rem]">{item.control}<details className="mt-1"><summary className="list-item min-h-11 cursor-pointer py-3 text-xs text-[var(--muted)]">test method</summary><p className="mt-1 leading-5">{item.test_method}</p></details></Cell>
          <Cell><Badge tone={toneFor(item.status)}>{item.status}</Badge></Cell>
          <Cell>{item.latest_test ? <><Badge tone={toneFor(item.latest_test.status)}>{item.latest_test.status}</Badge><div className="mt-1 text-[var(--muted)]">{item.latest_test.test_id}</div></> : <span className="text-[var(--muted)]">no test</span>}</Cell>
        </Row>)}
      </Table>
    </Card>
  </div>;
}
