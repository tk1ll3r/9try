import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Lock, RefreshCw, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "../../../../kernel/ui/Button";
import { Card } from "../../../../kernel/ui/Card";
import { markDemo } from "../../application/demoProgress";
import { formatEvidenceCitation } from "../../application/evidence";
import type { AuditBatch, BatchCheck } from "../../domain/CryptoGateway";
import { MerkleChainSchematic, SectionGlyph } from "../CryptoGlyphs";
import { CopyButton, download } from "../parts";
import { Badge, Cell, ChainResult, Json, LabModule, Loading, Metric, Mono, QueryError, Row, Table, When, errorText, key, number, short, toneFor } from "../ui";
import type { SectionProps } from ".";

const CHECKS: { id: keyof BatchCheck["checks"]; label: string; what: string }[] = [
  { id: "signature", label: "Signature", what: "signed by the audit key in the gateway's key store" },
  { id: "range", label: "Range", what: "the same events, none added or removed" },
  { id: "root", label: "Merkle root", what: "recomputed from the hashes stored now" },
  { id: "head", label: "Head", what: "the last event is the one that was sealed" },
];

function CheckList({ result, batch }: { result: BatchCheck; batch?: AuditBatch }) {
  const verifiedAt = new Date().toISOString();
  const proof = {
    batch_id: result.batch_id,
    from_event_id: result.from_event_id,
    to_event_id: result.to_event_id,
    count: result.count,
    root_hash: batch?.root_hash ?? null,
    kid: result.kid ?? batch?.kid ?? null,
    signature: batch?.signature ?? null,
    ok: result.ok,
    checks: result.checks,
    problem: result.problem,
    detection_id: result.detection_id,
    verified_at: verifiedAt,
  };
  const citation = formatEvidenceCitation({
    kind: "report",
    title: `Audit batch #${result.from_event_id}–#${result.to_event_id} (${result.ok ? "verified" : "failed"})`,
    path: `audit:batch:${result.batch_id}`,
    checksum: batch?.root_hash ?? null,
    created_at: verifiedAt,
    metadata: {
      requirements: ["T9-SR-09", "T9-SR-14"],
      notes: `Events #${result.from_event_id}–#${result.to_event_id} (${result.count} events) · kid ${result.kid ?? "—"} · checks: signature=${result.checks.signature}, range=${result.checks.range}, root=${result.checks.root}, head=${result.checks.head}`,
    },
  });

  return (
    <div role={result.ok ? "status" : "alert"} className={`rounded-xl border-2 p-3 text-xs shadow-[2px_2px_0_var(--edge)] ${result.ok ? "border-emerald-500/50 bg-emerald-500/15" : "border-red-500/50 bg-red-500/15"}`}>
      <p className="font-bold">{result.ok ? `Batch #${result.from_event_id}–#${result.to_event_id} verifies` : `Batch #${result.from_event_id}–#${result.to_event_id} no longer matches the log`}</p>
      <ul className="mt-2 grid gap-1 sm:grid-cols-2">
        {CHECKS.map(check => (
          <li key={check.id} className="flex items-baseline gap-2">
            <Badge tone={result.checks[check.id] ? "green" : "red"}>{result.checks[check.id] ? "pass" : "fail"}</Badge>
            <span><b>{check.label}</b> <span className="text-[var(--muted)]">— {check.what}</span></span>
          </li>
        ))}
      </ul>
      {!result.ok && (
        <p className="mt-2">
          {result.problem ? <Mono>{result.problem}</Mono> : null}{" "}
          {result.detection_id ? <Link to="/crypto/detections" className="inline-flex min-h-11 items-center font-semibold underline">H6 detection #{result.detection_id} raised</Link> : null}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          className="min-h-11 px-3 text-xs"
          onClick={() => download(`audit-proof-${result.from_event_id}-${result.to_event_id}.json`, JSON.stringify(proof, null, 2), "application/json")}
        >
          <Download size={14} /> Download proof (.json)
        </Button>
        <CopyButton value={citation} label="Copy citation" />
      </div>
    </div>
  );
}

const isSealed = (batch: AuditBatch) => batch.metadata.format === "crypto-audit-batch-v1";

export default function AuditSection({ api }: SectionProps) {
  const client = useQueryClient();
  const audit = useQuery({ queryKey: key("audit"), queryFn: () => api.audit() });
  const verifyChain = useMutation({ mutationFn: () => api.verifyChain() });
  const refresh = () => { void client.invalidateQueries({ queryKey: key("audit") }); void client.invalidateQueries({ queryKey: key("overview") }); };
  const seal = useMutation({ mutationFn: () => api.sealAudit(), onSettled: refresh });
  const verify = useMutation({
    mutationFn: (id: string) => api.verifyBatch(id),
    onSuccess: result => { if (result.ok) markDemo("seal"); void client.invalidateQueries({ queryKey: key("detections") }); },
    onSettled: refresh,
  });

  if (audit.isPending) return <Loading />;
  if (audit.error) return <QueryError error={audit.error} retry={() => void audit.refetch()} />;
  const data = audit.data;
  const sealedBatches = data.batches.filter(isSealed);
  const otherBatches = data.batches.filter(batch => !isSealed(batch));
  const pending = data.pending;
  const chainOk = !data.batches.some(b => (b.metadata.last_check as { ok?: boolean } | undefined)?.ok === false);

  return (
    <div className="space-y-5">
      {/* RFC 6962 Merkle Tree & Hash-Chain Schematic */}
      <MerkleChainSchematic
        headEventId={data.chain?.head_event_id}
        pendingEvents={pending?.events}
        sealedBatches={sealedBatches.length}
        chainOk={chainOk}
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Chained events" value={number(data.counts.events, 0)} hint={`head #${data.chain?.head_event_id ?? "—"}`} />
        <Metric label="Sealed batches" value={sealedBatches.length} hint={sealedBatches[0] ? <>last <When value={sealedBatches[0].created_at} /></> : "never sealed"} />
        <Metric label="Waiting to be sealed" value={pending?.events ?? "—"} hint={pending?.oldest_at ? <>oldest <When value={pending.oldest_at} /></> : "nothing waits"} />
        <Metric label="Registered keys" value={data.counts.keys} hint="public halves only" />
      </div>

      {/* LabModule 1: Seal & Verify Hash Chain */}
      <LabModule
        code="MOD-AUDIT-1"
        title="Seal & Verify Hash-Chained Ledger"
        subtitle="Commit pending security events under an RFC 6962 Merkle root signed by the external gateway audit key."
        icon={<SectionGlyph id="audit" size={20} />}
        badge={<Badge tone={pending?.events ? "amber" : "green"}>{pending?.events ?? 0} pending</Badge>}
        defaultOpen={true}
      >
        <div className="grid gap-4 xl:grid-cols-2">
          <Card title="1 · Seal" action={<Button onClick={() => seal.mutate()} disabled={seal.isPending || !pending?.events}><Lock size={15} /> {seal.isPending ? "Sealing…" : "Seal now"}</Button>}>
            <p className="text-sm leading-6 text-[var(--muted)]">The hash chain shows an edit only to someone who trusts its stored head; whoever can write the database can recompute every hash (experiment E7). Sealing takes the hashes of the events not yet sealed, computes their Merkle root (RFC 6962) and signs it with the audit key, which the database never holds.</p>
            {seal.error ? <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-300">{errorText(seal.error)}</p> : null}
            {seal.data && <p role="status" className="mt-3 text-xs font-semibold text-emerald-700 dark:text-emerald-300">{seal.data.sealed ? seal.data.batches.map(batch => `Sealed #${batch.from_event_id}–#${batch.to_event_id} (${batch.count} events)`).join(" · ") : "Nothing was waiting."}</p>}
            <p className="mt-3 text-xs text-[var(--muted)]">The detection sweep seals by itself once 200 events wait, or the oldest has waited an hour.</p>
          </Card>
          <Card title="2 · Verify the whole chain" action={<Button variant="secondary" onClick={() => verifyChain.mutate()} disabled={verifyChain.isPending}><RefreshCw size={15} /> Verify</Button>}>
            <p className="text-sm leading-6 text-[var(--muted)]">Recomputes every event hash from the previous hash and the event, and reports the first event that no longer matches. Then check the signed batches below: they catch a chain that was rewritten end to end.</p>
            <div className="mt-3"><ChainResult result={verifyChain.data} error={verifyChain.error} pending={verifyChain.isPending} /></div>
          </Card>
        </div>
      </LabModule>

      {/* LabModule 2: Signed Merkle Batches */}
      <LabModule
        code="MOD-AUDIT-2"
        title="Signed batches"
        subtitle="Verify any sealed batch against the published audit key, Merkle root, event range, and head hash."
        icon={<SectionGlyph id="evidence" size={20} />}
        badge={<Badge tone={sealedBatches.length ? "violet" : "slate"}>{sealedBatches.length} batches</Badge>}
        defaultOpen={true}
      >
        {verify.data && <div className="mb-4"><CheckList result={verify.data} batch={sealedBatches.find(item => item.id === verify.data.batch_id)} /></div>}
        {verify.error ? <p role="alert" className="mb-3 text-sm text-red-600 dark:text-red-300">{errorText(verify.error)}</p> : null}
        <Table columns={["Events", "Merkle root", "Audit key", "Sealed", "Last check", ""]} empty={!sealedBatches.length} emptyText="No batch yet. Seal now, then verify it.">
          {sealedBatches.map(batch => {
            const last = batch.metadata.last_check as { ok?: boolean; at?: string } | undefined;
            return (
              <Row key={batch.id}>
                <Cell className="whitespace-nowrap"><b>#{batch.from_event_id}–#{batch.to_event_id}</b><div className="text-[var(--muted)]">{String(batch.metadata.count ?? "")} events</div></Cell>
                <Cell><span className="inline-flex items-center gap-1"><Mono>{short(batch.root_hash, 16)}</Mono><CopyButton value={batch.root_hash} /></span></Cell>
                <Cell><Mono>{batch.kid ?? "—"}</Mono><div className="text-[var(--muted)]">{String(batch.metadata.alg ?? "")}</div></Cell>
                <Cell><When value={batch.created_at} /></Cell>
                <Cell>{last ? <><Badge tone={last.ok ? "green" : "red"}>{last.ok ? "verified" : "failed"}</Badge><div className="mt-1 text-[var(--muted)]"><When value={last.at} /></div></> : <span className="text-[var(--muted)]">not checked</span>}</Cell>
                <Cell><Button variant="secondary" className="min-h-11 px-3 text-xs" disabled={verify.isPending} onClick={() => verify.mutate(batch.id)}><ShieldCheck size={14} /> {verify.isPending && verify.variables === batch.id ? "Checking…" : "Verify"}</Button></Cell>
              </Row>
            );
          })}
        </Table>
        {otherBatches.length > 0 && <p className="mt-3 text-xs text-[var(--muted)]">{otherBatches.length} older batch row{otherBatches.length === 1 ? "" : "s"} written by a seeding script are not shown; they were never signed by the gateway.</p>}
      </LabModule>

      {/* LabModule 3 (Collapsible): Registered Public Keys */}
      <LabModule
        code="MOD-AUDIT-KEYS"
        title="Registered keys"
        subtitle="Public JWKs mirrored from the gateway key store after each rotation, retirement, or batch seal."
        icon={<SectionGlyph id="keys" size={20} />}
        badge={<Badge>{data.keys.length} keys</Badge>}
        defaultOpen={false}
      >
        <Table columns={["Key id", "Algorithm", "Purpose", "State", "Since", "Public JWK"]} empty={!data.keys.length} emptyText="No key registered yet: a rotation, a retirement or the first seal registers them.">
          {data.keys.map(item => (
            <Row key={item.kid}>
              <Cell><Mono>{item.kid}</Mono></Cell>
              <Cell>{item.algorithm}</Cell>
              <Cell>{item.purpose}</Cell>
              <Cell><Badge tone={toneFor(String(item.metadata.state ?? item.status))}>{String(item.metadata.state ?? item.status)}</Badge></Cell>
              <Cell><When value={item.retired_at ?? item.activated_at ?? item.created_at} /></Cell>
              <Cell><details><summary className="list-item min-h-11 cursor-pointer py-3 text-xs text-[var(--muted)]">view</summary><Json value={item.public_jwk} /></details></Cell>
            </Row>
          ))}
        </Table>
      </LabModule>

      {/* LabModule 4 (Collapsible): Raw Chained Security Events */}
      <LabModule
        code="MOD-AUDIT-EVENTS"
        title="Security events"
        subtitle={`Latest ${data.events.length} append-only events with SHA-256 prev_hash → event_hash links.`}
        icon={<SectionGlyph id="telemetry" size={20} />}
        badge={<Badge>{data.events.length} shown</Badge>}
        defaultOpen={false}
      >
        <Table columns={["#", "When", "Event", "Request", "Decision", "Prev → hash", ""]} scroll>
          {data.events.map(event => (
            <Row key={event.id}>
              <Cell className="whitespace-nowrap">#{event.id}{pending && event.id > pending.sealed_until ? <div className="text-xs text-amber-700 dark:text-amber-300">not sealed</div> : <div className="text-xs text-emerald-700 dark:text-emerald-300">sealed</div>}</Cell>
              <Cell><When value={event.event_time} /></Cell>
              <Cell><b>{event.event_type}</b><div className="text-[var(--muted)]">{event.source}{event.reason ? ` · ${event.reason}` : ""}</div></Cell>
              <Cell>{event.request_id ? <Link to={`/crypto/telemetry?request=${encodeURIComponent(event.request_id)}`} className="inline-flex min-h-11 items-center font-mono text-xs hover:underline">{short(event.request_id, 12)}</Link> : <span className="text-[var(--muted)]">—</span>}</Cell>
              <Cell><Badge tone={toneFor(event.decision)}>{event.decision}</Badge></Cell>
              <Cell><Mono>{short(event.prev_hash, 8)} → {short(event.event_hash, 8)}</Mono></Cell>
              <Cell><details><summary className="list-item min-h-11 cursor-pointer py-3 text-xs text-[var(--muted)]">metadata</summary><Json value={event.metadata} /></details></Cell>
            </Row>
          ))}
        </Table>
      </LabModule>
    </div>
  );
}
