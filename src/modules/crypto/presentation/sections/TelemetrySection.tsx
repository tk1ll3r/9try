import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Download, FilePlus2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Button } from "../../../../kernel/ui/Button";
import { formatEvidenceCitation, sha256Hex } from "../../application/evidence";
import type { SecurityEvent } from "../../domain/CryptoGateway";
import { explain } from "../../domain/reasons";
import { toCsv } from "../../domain/Run";
import { ActivityChart, BarList, EventTable } from "../charts";
import { CopyButton, download, inputClass, Reason } from "../parts";
import { Badge, Card, Cell, InlineSkeleton, Loading, Metric, Mono, QueryError, Range, Row, Table, Tabs, When, days, errorText, key, number, percent, short, toneFor } from "../ui";
import type { SectionProps } from ".";

type Tab = "gateway" | "chain" | "lab";

function useBounds(range: Range) {
  return useMemo(() => {
    const to = new Date();
    const from = new Date(to.getTime() - days[range] * 86_400_000);
    return { from: from.toISOString(), to: to.toISOString(), fromMs: from.getTime(), toMs: to.getTime() };
  }, [range]);
}

function eventsToCsv(items: readonly SecurityEvent[]): string {
  return toCsv(
    items.map(item => ({
      id: item.id,
      event_time: item.event_time,
      plane: item.plane ?? item.source ?? "",
      event_type: item.event_type,
      method: item.method ?? "",
      route: item.route ?? "",
      status: item.status ?? "",
      decision: item.decision,
      stage: item.stage ?? "",
      reason: item.reason ?? "",
      request_id: item.request_id ?? "",
      latency_ms: item.latency_ms ?? "",
      prev_hash: item.prev_hash ?? "",
      event_hash: item.event_hash ?? "",
    })),
  );
}

/** The gateway's own log (Durable Object at the edge): every decision, refusals explained. */
function GatewayTab({ api, range, requestId, setRequestId }: SectionProps & { range: Range; requestId: string; setRequestId: (value: string) => void }) {
  const client = useQueryClient();
  const bounds = useBounds(range);
  const [plane, setPlane] = useState("");
  const [decision, setDecision] = useState("");
  const [live, setLive] = useState(true);
  const [draft, setDraft] = useState(requestId);
  const stats = useQuery({ queryKey: key("edge-telemetry", range), queryFn: () => api.edgeTelemetry(bounds.fromMs, bounds.toMs), refetchInterval: live ? 10_000 : false, refetchIntervalInBackground: false, staleTime: 8000 });
  const events = useQuery({
    queryKey: key("edge-events", plane, decision, requestId),
    queryFn: () => api.edgeEvents({ plane: plane || undefined, decision: decision || undefined, requestId: requestId || undefined, limit: 200 }),
    refetchInterval: live && !requestId ? 5000 : false,
    refetchIntervalInBackground: false,
    staleTime: 3000,
  });

  const rows = events.data?.items ?? [];

  const logSnapshot = useMutation({
    mutationFn: async () => {
      const csv = eventsToCsv(rows);
      const checksum = await sha256Hex(csv);
      const recordedAt = new Date().toISOString();
      const title = `Gateway decisions snapshot (${rows.length} events · ${range})`;
      const path = `telemetry:gateway:${range}:${recordedAt.replace(/[-:]/g, "").slice(0, 15)}.csv`;
      const metadata: Record<string, unknown> = {
        source: "edge-telemetry",
        range,
        plane: plane || "all",
        decision: decision || "all",
        request_id: requestId || null,
        rows: rows.length,
        requirements: ["T9-SR-09", "T9-SR-10"],
      };
      const res = await api.recordEvidence({
        kind: "export",
        title: title.slice(0, 200),
        path: path.slice(0, 300),
        checksum,
        metadata,
      });
      return {
        eventId: res.event_id,
        item: {
          kind: "export",
          title,
          path,
          checksum,
          created_at: recordedAt,
          metadata: { ...metadata, event_id: res.event_id },
        },
      };
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: key("evidence") });
      void client.invalidateQueries({ queryKey: key("audit") });
      void client.invalidateQueries({ queryKey: key("overview") });
    },
  });

  return <div className="space-y-5">
    {stats.isPending ? <Loading /> : stats.error ? <QueryError error={stats.error} retry={() => void stats.refetch()} /> : <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Metric label="Requests" value={number(stats.data.summary.total, 0)} hint={`last ${range}`} />
        <Metric label="Allowed" value={number(stats.data.summary.allow, 0)} />
        <Metric label="Refused" value={number(stats.data.summary.deny, 0)} hint="a flood counts once, when it starts" />
        <Metric label="p50 at the edge" value={`${number(stats.data.summary.p50_ms, 1)} ms`} />
        <Metric label="p95 at the edge" value={`${number(stats.data.summary.p95_ms, 1)} ms`} hint={`p99 ${number(stats.data.summary.p99_ms, 1)} ms`} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Why requests were refused">
          {!stats.data.by_reason?.length ? <p className="text-sm text-[var(--muted)]">No refusal in this range.</p> : <ul className="space-y-2">
            {stats.data.by_reason.map(item => {
              const meaning = explain(item.reason);
              const share = stats.data.summary.deny ? item.total / stats.data.summary.deny : 0;
              return <li key={item.reason} className="text-xs">
                <div className="flex items-baseline justify-between gap-3"><Mono>{item.reason}</Mono><b className="tabular-nums">{item.total}</b></div>
                <div className="mt-1 h-2 overflow-hidden rounded-[2px] border border-[var(--border)] bg-[var(--soft)]">
                  <div className="h-full w-full origin-left rounded-[2px] bg-rose-400 transition-transform duration-300 motion-reduce:transition-none" style={{ transform: `scaleX(${Math.max(0.02, Math.min(1, share))})` }} />
                </div>
                {meaning && <p className="mt-1 leading-4 text-[var(--muted)]">{meaning.text} <span>· {meaning.step}{meaning.basis ? ` · ${meaning.basis}` : ""}</span></p>}
              </li>;
            })}
          </ul>}
        </Card>
        <Card title="By route"><BarList label="Requests" items={stats.data.by_route.map(route => ({ label: route.route, value: route.total }))} /></Card>
      </div>
    </>}

    <Card
      title={requestId ? "One request" : "Decisions"}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            disabled={!rows.length}
            onClick={() => download(`gateway-decisions-${range}.csv`, eventsToCsv(rows), "text/csv;charset=utf-8")}
          >
            <Download size={14} /> Export CSV
          </Button>
          <Button
            variant="secondary"
            disabled={!rows.length || logSnapshot.isPending}
            onClick={() => logSnapshot.mutate()}
          >
            <FilePlus2 size={14} /> {logSnapshot.isPending ? "Logging…" : "Log snapshot"}
          </Button>
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 px-2 text-sm font-semibold">
            <input type="checkbox" className="size-4 accent-emerald-600" checked={live} onChange={event => setLive(event.target.checked)} /> Live
          </label>
        </div>
      }
    >
      {logSnapshot.error && (
        <p role="alert" className="mb-3 text-xs font-bold text-rose-400">
          {errorText(logSnapshot.error)}
        </p>
      )}
      {logSnapshot.data && (
        <div
          role="status"
          className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-emerald-400/80 bg-emerald-500/10 p-3 text-xs"
        >
          <span className="flex flex-wrap items-center gap-1.5 font-semibold text-emerald-200">
            <CheckCircle2 size={15} aria-hidden /> Snapshot recorded as chained event #{logSnapshot.data.eventId} · SHA-256 <Mono>{short(logSnapshot.data.item.checksum, 18)}</Mono>
          </span>
          <CopyButton value={formatEvidenceCitation(logSnapshot.data.item)} label="Copy citation" />
        </div>
      )}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="grid min-w-0 flex-1 gap-1 text-xs font-semibold text-[var(--muted)] sm:flex-initial">Plane
          <select className={`${inputClass} sm:min-w-32`} value={plane} onChange={event => setPlane(event.target.value)}>
            <option value="">All planes</option><option value="admin">admin</option><option value="sandbox">sandbox</option><option value="mint">mint</option><option value="public">public</option><option value="unknown">unknown route</option>
          </select>
        </label>
        <label className="grid min-w-0 flex-1 gap-1 text-xs font-semibold text-[var(--muted)] sm:flex-initial">Decision
          <select className={`${inputClass} sm:min-w-32`} value={decision} onChange={event => setDecision(event.target.value)}>
            <option value="">All</option><option value="allow">allow</option><option value="deny">deny</option>
          </select>
        </label>
        <form className="flex w-full min-w-0 flex-wrap items-end gap-2 sm:w-auto" onSubmit={event => { event.preventDefault(); setRequestId(draft.trim()); }}>
          <label className="grid min-w-0 flex-1 gap-1 text-xs font-semibold text-[var(--muted)] sm:flex-initial">Request id
            <input className={`${inputClass} sm:min-w-56`} value={draft} onChange={event => setDraft(event.target.value)} maxLength={128} placeholder="From Request Studio or a detection" />
          </label>
          <Button type="submit" variant="secondary">Find</Button>
          {requestId && <Button variant="ghost" onClick={() => { setDraft(""); setRequestId(""); }}>Clear</Button>}
        </form>
      </div>
      {events.isPending ? <InlineSkeleton lines={4} label="Reading the edge log…" /> : events.error ? <p role="alert" className="text-sm text-rose-300">{errorText(events.error)}</p> : <Table columns={["When", "Decision", "Request", "Step", "Reason", "Request id", "ms"]} empty={!events.data.items.length} emptyText={requestId ? "No event with this request id. A refusal inside a flood is logged once, when the flood starts." : "No event matches."} scroll>
        {events.data.items.map(item => <Row key={`${item.id}-${item.request_id}`}>
          <Cell><When value={item.event_time} /></Cell>
          <Cell><Badge tone={item.status === 429 ? "violet" : toneFor(item.decision)}>{item.status ?? "—"} {item.decision}</Badge></Cell>
          <Cell><Mono>{item.method} {item.route ?? "—"}</Mono><div className="text-[var(--muted)]">{item.plane} · {item.event_type.replace(/_/g, " ")}</div></Cell>
          <Cell>{item.stage ?? (item.decision === "allow" ? "backend" : "—")}</Cell>
          <Cell className="max-w-[22rem]">{item.decision === "deny" ? <Reason code={item.reason} compact /> : <span className="text-[var(--muted)]">—</span>}</Cell>
          <Cell>{item.request_id ? <span className="inline-flex items-center"><Mono>{short(item.request_id, 12)}</Mono><CopyButton value={item.request_id} label="Copy" /></span> : "—"}</Cell>
          <Cell>{item.latency_ms == null ? "—" : number(item.latency_ms, 0)}</Cell>
        </Row>)}
      </Table>}
      <p className="mt-3 text-xs leading-4 text-[var(--muted)]">Identifiers and decisions only: no token, proof, body or raw address is stored (T9-SR-10). Kept 7 days, at most 5000 rows.</p>
    </Card>
  </div>;
}

/** The database's chained security events: the evidence, not an operational counter. */
function ChainTab({ api, range }: SectionProps & { range: Range }) {
  const bounds = useBounds(range);
  const db = useQuery({ queryKey: key("telemetry", range), queryFn: () => api.telemetry(bounds.from, bounds.to) });
  if (db.isPending) return <Loading />;
  if (db.error) return <QueryError error={db.error} retry={() => void db.refetch()} />;
  const data = db.data;
  return <div className="space-y-5">
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
      <Metric label="Chained events" value={number(data.summary.total, 0)} hint={`last ${range}`} />
      <Metric label="Allow" value={data.summary.allow} />
      <Metric label="Deny" value={data.summary.deny} />
      <Metric label="Info" value={data.summary.info} hint="admin actions and records" />
      <Metric label="Errors" value={percent(data.summary.error_rate)} />
    </div>
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Allow and deny per day"><ActivityChart items={data.by_day} /></Card>
      <Card title="By route"><BarList label="Events" items={data.by_route.map(route => ({ label: route.route, value: route.total }))} /></Card>
    </div>
    <Card
      title="Recent chained events"
      action={
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-[var(--muted)]">{data.recent.length} shown</span>
          <Button
            variant="secondary"
            disabled={!data.recent.length}
            onClick={() => download(`chained-events-${range}.csv`, eventsToCsv(data.recent), "text/csv;charset=utf-8")}
          >
            <Download size={14} /> Export CSV
          </Button>
        </div>
      }
    >
      <EventTable events={data.recent} empty={!data.recent.length} />
    </Card>
  </div>;
}

/** The lab's OpenSearch, through the gateway; separate from the product's logs. */
function LabTab({ api, range }: SectionProps & { range: Range }) {
  const bounds = useBounds(range);
  const [source, setSource] = useState("");
  const [decision, setDecision] = useState("");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const summary = useQuery({ queryKey: key("siem", "summary", range), queryFn: () => api.siemSummary(bounds.from, bounds.to), retry: false });
  const events = useQuery({
    queryKey: key("siem", "events", range, source, decision, cursors.at(-1) ?? "first"),
    queryFn: () => api.siemEvents({ from: bounds.from, to: bounds.to, source: source || undefined, decision: decision || undefined, after: cursors.at(-1), limit: 50 }),
    enabled: summary.isSuccess,
  });
  if (summary.isPending) return <Loading />;
  if (summary.error) return <Card><p className="text-sm text-[var(--muted)]">The lab SIEM is not running here. It runs on the lab machine only (<Mono>labs/topic09</Mono>); no zero is inferred from its absence.</p></Card>;
  return <div className="space-y-5">
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
      <Metric label="Lab events" value={number(summary.data.total, 0)} />
      <Metric label="Allow" value={summary.data.allow} />
      <Metric label="Deny" value={summary.data.deny} />
      <Metric label="p95" value={summary.data.p95_ms === null ? "—" : `${number(summary.data.p95_ms, 1)} ms`} />
      <Metric label="p99" value={summary.data.p99_ms === null ? "—" : `${number(summary.data.p99_ms, 1)} ms`} />
    </div>
    <Card title="Lab events" action={<span className="text-xs text-[var(--muted)]">{summary.data.by_source.map(item => `${item.source} ${item.total}`).join(" · ")}</span>}>
      <div className="mb-4 flex flex-wrap gap-3">
        <label className="grid min-w-0 flex-1 gap-1 text-xs font-semibold text-[var(--muted)] sm:flex-initial">Source
          <select className={`${inputClass} sm:min-w-36`} value={source} onChange={event => { setSource(event.target.value); setCursors([undefined]); }}>
            <option value="">All sources</option>{summary.data.by_source.map(item => <option key={item.source} value={item.source}>{item.source}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 flex-1 gap-1 text-xs font-semibold text-[var(--muted)] sm:flex-initial">Decision
          <select className={`${inputClass} sm:min-w-36`} value={decision} onChange={event => { setDecision(event.target.value); setCursors([undefined]); }}>
            <option value="">All</option><option value="allow">allow</option><option value="deny">deny</option><option value="info">info</option>
          </select>
        </label>
      </div>
      {events.isPending ? <InlineSkeleton lines={4} label="Loading lab events…" /> : events.error ? <p role="alert" className="text-sm text-rose-300">{errorText(events.error)}</p> : events.data ? <>
        <Table columns={["When", "Source", "Event", "Request", "Decision", "Route", "Latency"]} empty={!events.data.items.length} scroll>
          {events.data.items.map(event => <Row key={event.event_id}>
            <Cell><When value={event.event_time} /></Cell><Cell><Badge tone="violet">{event.source}</Badge></Cell><Cell><b>{event.event_type}</b><div className="text-[var(--muted)]">{event.policy_id ?? event.authn_method ?? "—"}</div></Cell>
            <Cell><Mono>{short(event.request_id, 14)}</Mono></Cell><Cell><Badge tone={toneFor(event.decision ?? "info")}>{event.decision ?? "info"}</Badge></Cell>
            <Cell><Mono>{event.route_template ?? "—"}</Mono></Cell><Cell>{event.latency_ms == null ? "—" : `${number(event.latency_ms, 1)} ms`}</Cell>
          </Row>)}
        </Table>
        <div className="mt-3 flex items-center justify-between gap-3 text-xs text-[var(--muted)]">
          <span>{events.data.total} matching · page {cursors.length}</span>
          <div className="flex gap-2">
            <Button variant="ghost" disabled={cursors.length <= 1} onClick={() => setCursors(current => current.slice(0, -1))}>Previous</Button>
            <Button variant="secondary" disabled={!events.data.next_cursor} onClick={() => events.data?.next_cursor && setCursors(current => [...current, events.data!.next_cursor!])}>Next</Button>
          </div>
        </div>
      </> : null}
    </Card>
  </div>;
}

export default function TelemetrySection({ api }: SectionProps) {
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>("gateway");
  const [range, setRange] = useState<Range>("7d");
  const requestId = params.get("request") ?? "";
  const setRequestId = (value: string) => setParams(value ? { request: value } : {}, { replace: true });

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Tabs label="Telemetry source" value={tab} onChange={setTab} tabs={[
        { id: "gateway", label: "Gateway decisions" },
        { id: "chain", label: "Evidence chain" },
        { id: "lab", label: "Lab SIEM" },
      ]} />
      <Tabs label="Time range" value={range} onChange={setRange} tabs={[{ id: "24h", label: "24 h" }, { id: "7d", label: "7 days" }, { id: "30d", label: "30 days" }]} />
    </div>
    {tab === "gateway" && <GatewayTab api={api} range={range} requestId={requestId} setRequestId={setRequestId} />}
    {tab === "chain" && <ChainTab api={api} range={range} />}
    {tab === "lab" && <LabTab api={api} range={range} />}
  </div>;
}
