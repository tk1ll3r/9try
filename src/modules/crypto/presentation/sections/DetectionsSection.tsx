import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Check, ScanSearch, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "../../../../kernel/ui/Button";
import { Card } from "../../../../kernel/ui/Card";
import { markDemo } from "../../application/demoProgress";
import type { Detection, DetectionEvidence, DetectionRule } from "../../domain/CryptoGateway";
import { SectionGlyph } from "../CryptoGlyphs";
import { refreshAfterSweep, useSweep } from "../live";
import { inputClass, Reason } from "../parts";
import { Badge, Cell, Json, LabModule, Loading, Mono, QueryError, Row, Table, Tabs, When, errorText, key, number, severityTone, short, toneFor } from "../ui";
import type { SectionProps } from ".";

const SEVERITIES = ["critical", "high", "medium", "low"] as const;
const RESOLUTIONS = ["Raised by my own test run", "Handled: the caller is blocked", "False positive: expected traffic"];
type Filter = "open" | "acknowledged" | "closed" | "all";

const evidenceOf = (item: Detection) => item.evidence as DetectionEvidence;

function CloseForm({ count, busy, onClose, onCancel }: { count: number; busy: boolean; onClose: (resolution: string) => void; onCancel: () => void }) {
  const [text, setText] = useState("");
  const ok = text.trim().length >= 3 && text.trim().length <= 300;
  return (
    <form className="mt-3 space-y-2 rounded-xl border-2 border-[var(--border)] bg-[var(--soft)] p-3 shadow-[2px_2px_0_var(--edge)]" onSubmit={event => { event.preventDefault(); if (ok) onClose(text.trim()); }}>
      <label className="block text-xs font-semibold">Why {count === 1 ? "is it" : `are these ${count}`} closed? <span className="font-normal text-[var(--muted)]">Kept with the detection and in the chained log.</span>
        <input className={`${inputClass} mt-1`} value={text} onChange={event => setText(event.target.value)} maxLength={300} placeholder="e.g. Raised by my own test run" autoFocus />
      </label>
      <div className="flex flex-wrap gap-1.5">
        {RESOLUTIONS.map(item => (
          <button key={item} type="button" onClick={() => setText(item)} className="min-h-11 rounded-lg border-2 border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-bold shadow-[1px_1px_0_var(--edge)] transition-colors hover:bg-[var(--paper)] active:shadow-none">
            {item}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <Button type="submit" className="min-h-11 px-3 text-xs" disabled={!ok || busy}><Check size={14} /> Close {count === 1 ? "it" : count}</Button>
        <Button variant="ghost" className="min-h-11 px-3 text-xs" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function DetectionCard({ item, rule, blocked, own, selected, onSelect, actions }: {
  item: Detection;
  rule?: DetectionRule;
  blocked: boolean;
  /** The caller is this console's own address on the admin plane: blocking it would lock the admin out. */
  own: boolean;
  selected: boolean;
  onSelect: (on: boolean) => void;
  actions: { ack: () => void; block: () => void; close: (resolution: string) => void; busy: boolean };
}) {
  const [closing, setClosing] = useState(false);
  const evidence = evidenceOf(item);
  const done = item.status === "closed";
  return (
    <li className={`rounded-2xl border-2 p-3 sm:p-4 shadow-[3px_3px_0_var(--edge)] ${item.status === "open" && item.severity === "critical" ? "border-red-500/60" : "border-[var(--border)]"} bg-[var(--surface)]`}>
      <div className="flex flex-wrap items-start gap-3">
        {!done && <label className="-m-2 grid size-11 shrink-0 cursor-pointer place-items-center"><input type="checkbox" className="size-5 accent-sky-400" checked={selected} onChange={event => onSelect(event.target.checked)} aria-label={`Select detection ${item.id}`} /></label>}
        <div className="min-w-0 flex-1 basis-52 space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={severityTone(item.severity)}>{item.severity}</Badge>
            <Mono>{item.rule_id}</Mono>
            <b className="text-sm">{item.title}</b>
            <Badge tone={toneFor(item.status)}>{item.status}</Badge>
          </div>
          <p className="text-xs leading-5 text-[var(--muted)]">{rule?.description ?? item.rule_title}</p>
          {evidence.reasons?.[0] && (
            <div className="rounded-lg bg-[var(--soft)] p-2">
              <Reason code={evidence.reasons[0]} compact />
              {evidence.reasons.length > 1 && <span className="mt-1 block text-xs text-[var(--muted)]">and {evidence.reasons.slice(1).join(", ")}</span>}
            </div>
          )}
          <dl className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
            {evidence.count !== undefined && <div><dt className="inline text-[var(--muted)]">Seen </dt><dd className="inline font-semibold">{evidence.count}×{evidence.threshold ? ` (threshold ${evidence.threshold} per ${Math.round((evidence.window_seconds ?? 0) / 60)} min)` : ""}</dd></div>}
            <div><dt className="inline text-[var(--muted)]">First </dt><dd className="inline font-semibold"><When value={evidence.first_seen ?? item.created_at} /></dd></div>
            {evidence.last_seen && <div><dt className="inline text-[var(--muted)]">Last </dt><dd className="inline font-semibold"><When value={evidence.last_seen} /></dd></div>}
            {evidence.group && <div><dt className="inline text-[var(--muted)]">From </dt><dd className="inline font-mono">{short(evidence.group, 26)}</dd></div>}
            {(evidence.technique || evidence.owasp) && <div><dt className="inline text-[var(--muted)]">Maps to </dt><dd className="inline font-semibold">{[evidence.technique && `ATT&CK ${evidence.technique}`, evidence.owasp && `OWASP ${evidence.owasp}`].filter(Boolean).join(" · ")}</dd></div>}
          </dl>
          {evidence.request_ids?.length ? (
            <p className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-[var(--muted)]">Requests</span>
              {evidence.request_ids.slice(0, 3).map(id => (
                <Link key={id} to={`/crypto/telemetry?request=${encodeURIComponent(id)}`} className="inline-flex min-h-11 items-center rounded-md bg-[var(--soft)] px-2 font-mono hover:underline">
                  {short(id, 12)}
                </Link>
              ))}
            </p>
          ) : null}
          {item.resolution && <p className="text-xs"><span className="text-[var(--muted)]">Closed <When value={item.closed_at} />: </span>{item.resolution}</p>}
          <details className="text-xs"><summary className="list-item min-h-11 cursor-pointer py-3 text-[var(--muted)]">All evidence</summary><Json value={item.evidence} /></details>
        </div>
        {!done && (
          <div className="flex w-full flex-wrap gap-1.5 sm:w-auto sm:shrink-0 sm:flex-col">
            {item.status === "open" && <Button variant="secondary" className="min-h-11 px-3 text-xs" disabled={actions.busy} onClick={actions.ack}><Check size={14} /> Acknowledge</Button>}
            {evidence.guard_key && (own
              ? <span className="max-w-[11rem] text-xs leading-4 text-[var(--muted)]">From this console's own address: not blockable here.</span>
              : <Button variant="ghost" className="min-h-11 border-2 border-[var(--border)] px-3 text-xs" disabled={actions.busy || blocked} onClick={actions.block}><Ban size={14} /> {blocked ? "Caller blocked" : "Block caller"}</Button>)}
            <Button variant="ghost" className="min-h-11 border-2 border-[var(--border)] px-3 text-xs" disabled={actions.busy} onClick={() => setClosing(value => !value)}><X size={14} /> Close…</Button>
          </div>
        )}
      </div>
      {closing && <CloseForm count={1} busy={actions.busy} onCancel={() => setClosing(false)} onClose={resolution => { actions.close(resolution); setClosing(false); }} />}
    </li>
  );
}

export default function DetectionsSection({ api }: SectionProps) {
  const client = useQueryClient();
  const [filter, setFilter] = useState<Filter>("open");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulk, setBulk] = useState(false);
  const detections = useQuery({ queryKey: key("detections", filter), queryFn: () => api.detections(filter === "all" ? undefined : filter) });
  const guard = useQuery({ queryKey: key("guard"), queryFn: () => api.guard() });
  const me = useQuery({ queryKey: key("me"), queryFn: () => api.me() });
  const sweep = useSweep(api);
  const hunts = useQuery({ queryKey: key("siem", "detections", "24h"), queryFn: () => api.siemDetections({ limit: 50 }), retry: false });

  const refresh = () => {
    void client.invalidateQueries({ queryKey: key("detections") });
    void client.invalidateQueries({ queryKey: key("overview") });
  };
  const runNow = useMutation({ mutationFn: () => api.sweepDetections(), onSuccess: result => { client.setQueryData(key("sweep"), result); refreshAfterSweep(client, result); } });
  const ack = useMutation({ mutationFn: (id: number) => api.ackDetection(id), onSuccess: () => { markDemo("detect"); refresh(); } });
  const close = useMutation({
    mutationFn: ({ ids, resolution }: { ids: number[]; resolution: string }) => api.closeDetections(ids, resolution),
    onSuccess: () => { markDemo("detect"); setSelected(new Set()); setBulk(false); refresh(); },
  });
  const block = useMutation({
    mutationFn: (item: Detection) => api.block(evidenceOf(item).guard_key!, 900, `detection ${item.rule_id} #${item.id}`.slice(0, 80)),
    onSuccess: () => { markDemo("detect"); void client.invalidateQueries({ queryKey: key("guard") }); },
  });
  const rule = useMutation({ mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => api.setRule(id, enabled), onSuccess: refresh });

  if (detections.isPending) return <Loading />;
  if (detections.error) return <QueryError error={detections.error} retry={() => void detections.refetch()} />;
  const data = detections.data;
  const rules = new Map(data.rules.map(item => [item.id, item]));
  const blockedKeys = new Set((guard.data?.items ?? []).map(item => item.key));
  const busy = ack.isPending || close.isPending || block.isPending;
  const failure = ack.error ?? close.error ?? block.error ?? rule.error ?? runNow.error;
  const last = runNow.data ?? sweep.data;
  const toggle = (id: number, on: boolean) => setSelected(current => { const next = new Set(current); if (on) next.add(id); else next.delete(id); return next; });

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs leading-5">
            <p className="text-sm font-bold">{last ? <>Last sweep <When value={last.swept_at} />: {last.inserted} new{last.updated ? ` · ${last.updated} updated` : ""}</> : sweep.isError ? "The sweep could not run" : "Sweeping…"}</p>
            <p className="text-[var(--muted)]">{last ? `${last.edge_available ? `${number(last.scanned.edge_events, 0)} gateway events` : "edge log unavailable"} and ${last.scanned.chain_events} chained events of the last 24 h · chain ${last.chain.ok ? "intact" : `broken at #${last.chain.first_bad_event_id}`}` : "Rules H1–H13 run over the gateway's log every minute while the console is open."}</p>
          </div>
          <Button variant="secondary" disabled={runNow.isPending} onClick={() => runNow.mutate()}><ScanSearch size={16} className={runNow.isPending ? "animate-pulse" : ""} /> {runNow.isPending ? "Sweeping…" : "Run detection now"}</Button>
        </div>
        {sweep.error && !last ? <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-300">{errorText(sweep.error)}</p> : null}
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs label="Detections" value={filter} onChange={value => { setFilter(value); setSelected(new Set()); }} tabs={[
          { id: "open", label: "Open", count: data.counts.open },
          { id: "acknowledged", label: "Acknowledged", count: data.counts.acknowledged },
          { id: "closed", label: "Closed", count: data.counts.closed },
          { id: "all", label: "All", count: data.counts.total },
        ]} />
        <div className="flex flex-wrap gap-2">
          {data.items.some(item => item.status !== "closed") && <Button variant="ghost" className="border-2 border-[var(--border)]" onClick={() => setSelected(current => current.size ? new Set() : new Set(data.items.filter(item => item.status !== "closed").map(item => item.id)))}>{selected.size ? "Select none" : "Select all shown"}</Button>}
          {selected.size > 0 && <Button variant="ghost" className="border-2 border-[var(--border)]" onClick={() => setBulk(value => !value)}><X size={15} /> Close {selected.size} selected…</Button>}
        </div>
      </div>
      {bulk && selected.size > 0 && <CloseForm count={selected.size} busy={close.isPending} onCancel={() => setBulk(false)} onClose={resolution => close.mutate({ ids: [...selected], resolution })} />}
      {failure ? <p role="alert" className="text-sm text-red-600 dark:text-red-300">{errorText(failure)}</p> : null}

      {!data.items.length ? (
        <Card><p className="text-sm text-[var(--muted)]">{filter === "open" ? "No open detection. Misuse a request in Request Studio or flood the sandbox, then run the sweep." : "Nothing in this list."}</p></Card>
      ) : (
        SEVERITIES.filter(severity => data.items.some(item => item.severity === severity)).map(severity => (
          <section key={severity} aria-label={`${severity} detections`} className="space-y-2">
            <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--muted)]"><Badge tone={severityTone(severity)}>{severity}</Badge>{data.items.filter(item => item.severity === severity).length}</h2>
            <ul className="space-y-2">
              {data.items.filter(item => item.severity === severity).map(item => (
                <DetectionCard
                  key={item.id}
                  item={item}
                  rule={rules.get(item.rule_id)}
                  blocked={Boolean(evidenceOf(item).guard_key && blockedKeys.has(evidenceOf(item).guard_key!))}
                  own={Boolean(me.data?.guard_key && evidenceOf(item).guard_key === me.data.guard_key)}
                  selected={selected.has(item.id)}
                  onSelect={on => toggle(item.id, on)}
                  actions={{ busy, ack: () => ack.mutate(item.id), block: () => block.mutate(item), close: resolution => close.mutate({ ids: [item.id], resolution }) }}
                />
              ))}
            </ul>
          </section>
        ))
      )}

      {/* Collapsible LabModule: Detection Rules (H1–H13) */}
      <LabModule
        code="SIEM-RULES"
        title="Detection Rules (H1–H13)"
        subtitle="Runtime correlation rules mapped to MITRE ATT&CK and OWASP API Security Top 10 (2023)."
        icon={<SectionGlyph id="detections" size={20} />}
        badge={<Badge tone="green">{data.rules.filter(item => item.enabled).length} of {data.rules.length} on</Badge>}
        defaultOpen={false}
      >
        <Table columns={["Rule", "Severity", "Watches", "Threshold", "Maps to", "On"]} empty={!data.rules.length}>
          {data.rules.map(item => {
            const config = item.config as { signal?: string; threshold?: number; window_seconds?: number; technique?: string; owasp?: string; source?: string };
            return (
              <Row key={item.id}>
                <Cell className="max-w-[16rem]"><Mono>{item.id}</Mono><div className="mt-0.5 font-bold">{item.title}</div></Cell>
                <Cell><Badge tone={severityTone(item.severity)}>{item.severity}</Badge></Cell>
                <Cell className="max-w-[20rem]"><span className="text-[var(--muted)]">{config.source ?? ""}</span>{config.signal ? <div className="font-mono text-xs leading-4">{config.signal}</div> : null}</Cell>
                <Cell className="whitespace-nowrap">{config.threshold ? `${config.threshold} / ${Math.round((config.window_seconds ?? 0) / 60) || "—"} min` : "—"}</Cell>
                <Cell className="whitespace-nowrap">{[config.technique, config.owasp].filter(Boolean).join(" · ") || "—"}</Cell>
                <Cell><label className="inline-flex min-h-11 cursor-pointer items-center gap-2"><input type="checkbox" role="switch" className="size-5 accent-emerald-500" checked={item.enabled} disabled={rule.isPending} onChange={event => rule.mutate({ id: item.id, enabled: event.target.checked })} aria-label={`Rule ${item.id} ${item.enabled ? "on" : "off"}`} /><span className="text-xs">{item.enabled ? "on" : "off"}</span></label></Cell>
              </Row>
            );
          })}
        </Table>
        <p className="mt-3 text-xs leading-5 text-[var(--muted)]">Switching a rule off is recorded in the chained log. Mappings are claimed only where the logged fields carry the evidence; check the ATT&amp;CK ids against the current release.</p>
      </LabModule>

      {/* Collapsible LabModule: Lab Hunts (LAB-H01–H10) */}
      <LabModule
        code="SIEM-HUNTS"
        title="Lab Hunts (LAB-H01–H10)"
        subtitle="OpenSearch SIEM evaluation over the isolated CTGAN research attack corpus (Experiment E12)."
        icon={<SectionGlyph id="datasets" size={20} />}
        badge={<Badge>{hunts.data ? `${hunts.data.total} results` : hunts.isPending ? "checking…" : "lab SIEM offline"}</Badge>}
        defaultOpen={false}
      >
        <p className="text-xs leading-5 text-[var(--muted)]">Evaluated on the isolated research corpus in OpenSearch, apart from the runtime rules above. Precision and recall are in experiment E12.</p>
        {hunts.data && (
          <div className="mt-3">
            <Table columns={["Severity", "Rule", "Hunt", "Events", "Attack", "Created"]} empty={!hunts.data.items.length} scroll>
              {hunts.data.items.map(item => (
                <Row key={item.detection_id}>
                  <Cell><Badge tone={severityTone(item.severity)}>{item.severity}</Badge></Cell>
                  <Cell><Mono>{item.rule_id}</Mono></Cell>
                  <Cell><b>{item.title}</b><div className="mt-1 text-[var(--muted)]">{item.evidence_summary ?? ""}</div></Cell>
                  <Cell>{item.event_count ?? "—"}</Cell>
                  <Cell><Mono>{item.attack_id ?? "—"}</Mono></Cell>
                  <Cell><When value={item.created_at} /></Cell>
                </Row>
              ))}
            </Table>
          </div>
        )}
      </LabModule>
    </div>
  );
}
