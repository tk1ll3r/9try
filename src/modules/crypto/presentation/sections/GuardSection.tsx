import { useQuery } from "@tanstack/react-query";
import type { Limit } from "../../domain/Exchange";
import { GuardPanel } from "../GuardPanel";
import { Card, Cell, InlineSkeleton, key, Row, Table } from "../ui";
import type { SectionProps } from ".";

/** What each limit of the guard counts, in the order a request meets them. */
const limitNotes: Record<string, { name: string; counts: string; step: string }> = {
  ip: { name: "Per address · API", counts: "Every request from one address, before any token is read", step: "guard" },
  sandboxIp: { name: "Per address · sandbox", counts: "Every sandbox request from one address", step: "guard" },
  strike: { name: "Failed checks", counts: "Refused tokens and proofs from one address; above it the address is blocked", step: "guard" },
  token: { name: "Token requests", counts: "Requests for a gateway token by one account", step: "quota" },
  api: { name: "Admin API", counts: "Accepted admin requests by one account", step: "quota" },
  sandbox: { name: "Sandbox", counts: "Accepted sandbox requests by one account", step: "quota" },
};

const describe = (limit: Limit) => `${limit.limit} per ${limit.windowSeconds} s`;

export default function GuardSection({ api }: SectionProps) {
  const guard = useQuery({ queryKey: key("guard"), queryFn: () => api.guard() });
  const limits = guard.data?.limits ?? {};
  return <div className="space-y-5">
    <GuardPanel api={api} />
    <Card title="Limits in force">
      {guard.isPending ? <InlineSkeleton lines={4} label="Loading guard limits…" /> : <Table columns={["Limit", "What it counts", "Step", "Budget", "Block"]} empty={!Object.keys(limits).length}>
        {Object.keys(limitNotes).filter(name => limits[name]).map(name => <Row key={name}>
          <Cell><b>{limitNotes[name].name}</b></Cell>
          <Cell className="text-[var(--muted)]">{limitNotes[name].counts}</Cell>
          <Cell>{limitNotes[name].step}</Cell>
          <Cell>{describe(limits[name])}</Cell>
          <Cell>{limits[name].baseSeconds ? `${limits[name].baseSeconds} s, doubling to ${limits[name].maxSeconds} s` : "—"}</Cell>
        </Row>)}
      </Table>}
      <p className="mt-3 text-xs leading-5 text-[var(--muted)]">The guard answers from a counter, so a refused request costs no signature check. A caller is known by a hash of its address; the address itself is not stored. Lifting a block is recorded in the hash-chained log before it takes effect.</p>
    </Card>
  </div>;
}
