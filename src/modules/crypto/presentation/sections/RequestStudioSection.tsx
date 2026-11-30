import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Download, FilePlus2, ListChecks, Send, ShieldOff, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "../../../../kernel/ui/Button";
import { markDemo } from "../../application/demoProgress";
import { formatEvidenceCitation, sha256Hex } from "../../application/evidence";
import { runSuite, sendVariant, type VariantResult } from "../../application/sandbox";
import { variantById, variantGroups, variants, type Variant } from "../../application/variants";
import { defaultTarget, outcomeOf, PERSONAS, POLICY_MODES, sandboxPath, type Persona, type PolicyMode, type Profile, type SandboxTarget } from "../../domain/Exchange";
import type { RunDraft } from "../../domain/Run";
import { PepPipelineSchematic, SectionGlyph } from "../CryptoGlyphs";
import { CopyButton, download, Field, inputClass, Reason, refusedAt, RunActions, Segmented, TraceStrip } from "../parts";
import { Badge, Cell, errorText, InlineSkeleton, Json, key, LabModule, Mono, number, Row, Table, Tabs } from "../ui";
import type { SectionProps } from ".";

const expectedOf = (variant: Variant) => `${variant.expect.status}${variant.expect.code ? ` ${variant.expect.code}` : ""}`;

const QUICK_SCENARIOS: readonly { id: string; label: string; hint: string }[] = [
  { id: "valid", label: "Valid DPoP", hint: "200 OK · key-bound proof" },
  { id: "proof.replay", label: "Replay proof", hint: "401 dpop_replayed" },
  { id: "proof.wrong_key", label: "Wrong key", hint: "401 dpop_key_mismatch" },
  { id: "policy.bola_rebac", label: "BOLA cross-user", hint: "403 policy_denied" },
];

type GroupFilter = "all" | Variant["group"];

/** Marks the demonstration steps a result completes. */
function markSteps(result: VariantResult) {
  if (!result.ok) return;
  if (result.variant.id === "valid") markDemo("valid");
  else if ((result.variant.group === "proof" || result.variant.group === "token") && result.exchange.status !== 200) markDemo("misuse");
  else if (result.variant.group === "policy") markDemo("bola");
}

function Verdict({ result }: { result: VariantResult }) {
  if (!result.ok) return <Badge tone="red">unexpected answer</Badge>;
  if (result.variant.weakness) return <Badge tone="amber">accepted — the weakness this profile has</Badge>;
  return <Badge tone="green">{result.exchange.status === 200 ? "accepted, as it must be" : "refused, as it must be"}</Badge>;
}

function TargetForm({ target, fixed, onChange }: { target: SandboxTarget; fixed: Partial<SandboxTarget>; onChange: (target: SandboxTarget) => void }) {
  const set = <Name extends keyof SandboxTarget>(name: Name, value: SandboxTarget[Name]) => onChange({ ...target, [name]: value });
  const shown = { ...target, ...fixed };
  const note = (name: keyof SandboxTarget) => (name in fixed ? "Set by the chosen variant." : undefined);
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      <Field label="Method" hint={note("method") ?? "GET reads, POST changes."}>
        <Segmented label="Method" value={shown.method} onChange={value => set("method", value)} options={[{ value: "GET", label: "GET" }, { value: "POST", label: "POST" }]} />
      </Field>
      <Field label="Item" hint={note("item") ?? "Odd: Alice's. Even: Bob's. 5, 15, 25… are shared with Mallory."}>
        <input className={inputClass} type="number" min={1} max={1000} inputMode="numeric" value={shown.item} onChange={event => set("item", Math.min(1000, Math.max(1, Number(event.target.value) || 1)))} />
      </Field>
      <Field label="Token profile" hint={note("profile") ?? "p0: bearer token. p1: token bound to a DPoP key."}>
        <Segmented<Profile> label="Token profile" value={shown.profile} onChange={value => set("profile", value)} options={[{ value: "p0", label: "P0 bearer" }, { value: "p1", label: "P1 DPoP" }]} />
      </Field>
      <Field label="Acting as" hint={note("persona") ?? PERSONAS[shown.persona]}>
        <select className={inputClass} value={shown.persona} onChange={event => set("persona", event.target.value as Persona)}>
          {(Object.keys(PERSONAS) as Persona[]).map(name => <option key={name} value={name}>{name}</option>)}
        </select>
      </Field>
      <Field label="Gateway policy" hint={note("mode") ?? "How much of the model the gateway evaluates. The backend always checks ownership."}>
        <select className={inputClass} value={shown.mode} onChange={event => set("mode", event.target.value as PolicyMode)}>
          {(Object.keys(POLICY_MODES) as PolicyMode[]).map(mode => <option key={mode} value={mode}>{POLICY_MODES[mode]}</option>)}
        </select>
      </Field>
    </div>
  );
}

function VariantPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [groupFilter, setGroupFilter] = useState<GroupFilter>("all");
  const groups = Object.keys(variantGroups) as Variant["group"][];
  const visibleGroups = groupFilter === "all" ? groups : groups.filter(g => g === groupFilter);

  const tabs: readonly { id: GroupFilter; label: string; count: number }[] = [
    { id: "all", label: "All categories", count: variants.length },
    ...groups.map(group => ({
      id: group,
      label: variantGroups[group],
      count: variants.filter(item => item.group === group).length,
    })),
  ];

  return (
    <div className="space-y-3.5">
      <Tabs label="Variant categories" value={groupFilter} onChange={setGroupFilter} tabs={tabs} />
      <div className="space-y-3">
        {visibleGroups.map(group => (
          <div key={group} className="rounded-xl border-2 border-[var(--border)] bg-[var(--soft)]/30 p-3">
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{variantGroups[group]}</h3>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={variantGroups[group]}>
              {variants
                .filter(item => item.group === group)
                .map(item => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={value === item.id}
                    onClick={() => onChange(item.id)}
                    className={`min-h-11 rounded-xl border-2 px-3 text-left text-xs font-bold transition-[transform,box-shadow,background-color,border-color,color] shadow-[2px_2px_0_var(--edge)] hover:shadow-[3px_3px_0_var(--edge)] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0 active:translate-y-0 active:shadow-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] ${
                      value === item.id
                        ? "border-[var(--edge)] bg-[var(--brand)] text-[var(--on-brand)] -translate-x-0.5 -translate-y-0.5"
                        : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--muted)]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Result({ result, api }: { result: VariantResult; api: SectionProps["api"] }) {
  const client = useQueryClient();
  const { exchange } = result;
  const logged = useMutation({ mutationFn: () => api.edgeEvents({ requestId: exchange.requestId ?? "", limit: 5 }) });
  const blocked = exchange.code === "blocked";

  const payload = useMemo(() => ({
    variant_id: result.variant.id,
    variant_label: result.variant.label,
    requirement: result.variant.requirement,
    threat: result.variant.threat,
    expected: expectedOf(result.variant),
    observed: outcomeOf(exchange),
    ok: result.ok,
    method: exchange.method,
    path: exchange.path,
    status: exchange.status,
    code: exchange.code,
    request_id: exchange.requestId,
    ms: exchange.ms,
    trace: exchange.trace,
    captured_at: new Date().toISOString(),
  }), [result, exchange]);

  const payloadJson = useMemo(() => JSON.stringify(payload, null, 2), [payload]);
  const [checksum, setChecksum] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void sha256Hex(payloadJson).then(hash => {
      if (active) setChecksum(hash);
    });
    return () => { active = false; };
  }, [payloadJson]);

  const evidenceTitle = `Request Studio · ${result.variant.label} (${outcomeOf(exchange)})`;
  const evidencePath = `exchange:${result.variant.id}:${exchange.requestId ?? "local"}`;
  const evidenceMeta = useMemo(() => ({
    requirement: result.variant.requirement,
    requirements: [result.variant.requirement],
    threat: result.variant.threat,
    status: exchange.status,
    code: exchange.code,
    request_id: exchange.requestId,
    ok: result.ok,
  }), [result, exchange]);

  const recordExchange = useMutation({
    mutationFn: async () => {
      const hash = checksum ?? await sha256Hex(payloadJson);
      return api.recordEvidence({
        kind: "export",
        title: evidenceTitle.slice(0, 200),
        path: evidencePath.slice(0, 300),
        checksum: hash,
        metadata: evidenceMeta,
      });
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: key("evidence") });
      void client.invalidateQueries({ queryKey: key("audit") });
      void client.invalidateQueries({ queryKey: key("overview") });
    },
  });

  const citation = formatEvidenceCitation({
    kind: "export",
    title: evidenceTitle,
    path: evidencePath,
    checksum,
    created_at: payload.captured_at,
    metadata: recordExchange.data ? { ...evidenceMeta, event_id: recordExchange.data.event_id } : evidenceMeta,
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Verdict result={result} />
        <Badge tone={exchange.status === 200 ? "green" : exchange.status === 429 ? "violet" : "red"}>{outcomeOf(exchange)}</Badge>
        <span className="text-xs text-[var(--muted)]">{number(exchange.ms, 1)} ms round trip{refusedAt(exchange) ? ` · refused at the ${refusedAt(exchange)} step` : ""}</span>
      </div>
      <TraceStrip trace={exchange.trace} />
      {exchange.code && (
        <div className={`rounded-xl border-2 p-3 shadow-[2px_2px_0_var(--edge)] ${exchange.status === 429 ? "border-sky-400/50 bg-sky-400/15" : "border-red-500/50 bg-red-500/15"}`}>
          <Reason code={exchange.code} />
        </div>
      )}
      {blocked && (
        <p role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border-2 border-sky-400/50 bg-sky-400/15 p-3 text-xs shadow-[2px_2px_0_var(--edge)]">
          <ShieldOff size={15} aria-hidden /> This browser's address is blocked on the sandbox for {exchange.retryAfter ?? "a few"} s after repeated failed checks.
          <Link to="/crypto/guard" className="inline-flex min-h-11 items-center font-bold underline">Open Guard to lift the block</Link>
        </p>
      )}
      <dl className="grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
        <div><dt className="text-[var(--muted)]">Request</dt><dd><Mono>{exchange.method} {exchange.path}</Mono></dd></div>
        <div><dt className="text-[var(--muted)]">Expected answer</dt><dd><Mono>{expectedOf(result.variant)}</Mono></dd></div>
        <div>
          <dt className="text-[var(--muted)]">Request id</dt>
          <dd className="flex flex-wrap items-center gap-1">
            <Mono>{exchange.requestId ?? "—"}</Mono>
            {exchange.requestId && (
              <>
                <CopyButton value={exchange.requestId} />
                <Link to={`/crypto/telemetry?request=${encodeURIComponent(exchange.requestId)}`} className="inline-flex min-h-11 items-center rounded-lg px-2 text-xs font-semibold text-violet-700 hover:bg-[var(--soft)] dark:text-violet-300">
                  Open in Telemetry →
                </Link>
              </>
            )}
          </dd>
        </div>
        <div><dt className="text-[var(--muted)]">Evidence for</dt><dd>{result.variant.requirement} · threat {result.variant.threat}</dd></div>
      </dl>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border-2 border-[var(--border)] bg-[var(--soft)]/40 p-3">
        <Button
          variant="secondary"
          onClick={() => recordExchange.mutate()}
          disabled={recordExchange.isPending || recordExchange.isSuccess}
        >
          {recordExchange.isSuccess ? <CheckCircle2 size={15} /> : <FilePlus2 size={15} />}
          {recordExchange.isSuccess
            ? `Logged in chain (#${recordExchange.data.event_id})`
            : recordExchange.isPending
              ? "Logging evidence…"
              : "Log exchange as evidence"}
        </Button>
        <Button
          variant="ghost"
          className="border-2 border-[var(--border)]"
          onClick={() => download(`exchange-${result.variant.id}-${(exchange.requestId ?? "capture").slice(0, 8)}.json`, payloadJson, "application/json")}
        >
          <Download size={15} /> Download JSON
        </Button>
        <CopyButton value={citation} label="Copy citation" />
        {recordExchange.error && <span role="alert" className="text-xs text-rose-300">{errorText(recordExchange.error)}</span>}
      </div>

      <details className="rounded-xl border-2 border-[var(--border)] p-3 text-xs shadow-[2px_2px_0_var(--edge)]">
        <summary className="list-item min-h-11 cursor-pointer py-3 font-bold">Answer body</summary>
        <div className="mt-2"><Json value={exchange.body} /></div>
      </details>
      <div>
        <Button variant="ghost" className="border-2 border-[var(--border)]" onClick={() => logged.mutate()} disabled={!exchange.requestId || logged.isPending}>
          {logged.isPending ? "Reading the log…" : "Show the recorded security event"}
        </Button>
        {logged.error && <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-300">{errorText(logged.error)}</p>}
        {logged.data && (logged.data.items.length
          ? <div className="mt-2"><Json value={logged.data.items[0]} /></div>
          : <p className="mt-2 text-xs text-[var(--muted)]">No event with this id. A refusal during a flood is logged once when it starts, not per request.</p>)}
      </div>
    </div>
  );
}

export default function RequestStudioSection({ api }: SectionProps) {
  const [target, setTarget] = useState<SandboxTarget>(defaultTarget);
  const [variantId, setVariantId] = useState("valid");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const stranger = useMemo(() => api.newSigner(), [api]);
  const variant = variantById(variantId);
  const effective = { ...target, ...variant.target };

  const send = useMutation({
    mutationFn: (chosen?: Variant) => sendVariant(api, chosen ?? variant, target, stranger),
    onSuccess: markSteps,
  });
  const suite = useMutation<{ results: VariantResult[]; run: RunDraft }>({
    mutationFn: () => runSuite(api, target, (_result, done, total) => setProgress({ done, total })),
    onSuccess: ({ results }) => results.forEach(markSteps),
    onSettled: () => setProgress(null),
  });
  const busy = send.isPending || suite.isPending;
  const decided = useRef<HTMLDivElement>(null);
  const suiteCard = useRef<HTMLDivElement>(null);
  const reveal = (element: HTMLElement | null) => element?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  useEffect(() => { if (send.data || send.error) reveal(decided.current); }, [send.data, send.error]);
  useEffect(() => { if (suite.data || suite.error) reveal(suiteCard.current); }, [suite.data, suite.error]);
  const passed = suite.data?.results.filter(item => item.ok).length ?? 0;

  return (
    <div className="space-y-5">
      {/* 6-Stage Cost-Ordered PEP Blueprint Schematic */}
      <PepPipelineSchematic
        activeStep={send.data ? (refusedAt(send.data.exchange) ?? "backend") : null}
        failedStep={send.data ? refusedAt(send.data.exchange) : null}
      />

      {/* MOD-PEP-1: Scenario & Variant Selector */}
      <LabModule
        code="MOD-PEP-1"
        title="1 · Scenario & Variant Selector"
        subtitle="Fire a 1-tap scenario preset or pick any of the 24 positive & cryptographic misuse variants."
        icon={<SectionGlyph id="requests" size={20} />}
        badge={<Badge tone="blue">{variant.requirement}</Badge>}
        defaultOpen={true}
      >
        <div className="mb-4 rounded-xl border-2 border-[var(--border)] bg-[var(--soft)]/50 p-3">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
            <Sparkles size={13} aria-hidden /> Quick scenarios (1-tap preset)
          </div>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4" role="group" aria-label="Quick scenarios">
            {QUICK_SCENARIOS.map(preset => {
              const active = variantId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={active}
                  disabled={busy}
                  onClick={() => {
                    setVariantId(preset.id);
                    send.mutate(variantById(preset.id));
                  }}
                  className={`flex min-h-11 flex-col justify-center rounded-xl border-2 px-3 py-2 text-left text-xs transition-[transform,box-shadow,background-color,border-color,color] shadow-[2px_2px_0_var(--edge)] hover:shadow-[3px_3px_0_var(--edge)] hover:-translate-y-0.5 active:translate-y-0 active:shadow-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] ${
                    active
                      ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]"
                      : "border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] hover:border-[var(--muted)]"
                  }`}
                >
                  <span className="font-bold">{preset.label}</span>
                  <span className={`font-mono text-xs ${active ? "text-[var(--paper)]/80" : "text-[var(--muted)]"}`}>{preset.hint}</span>
                </button>
              );
            })}
          </div>
        </div>

        <VariantPicker value={variantId} onChange={id => { setVariantId(id); send.reset(); }} />
        <div className="mt-4 rounded-xl border-2 border-[var(--border)] bg-[var(--soft)] p-3 text-xs leading-5">
          <p><b>{variant.label}.</b> {variant.does}</p>
          <p className="mt-1 text-[var(--muted)]">The gateway must answer <Mono>{expectedOf(variant)}</Mono></p>
        </div>
      </LabModule>

      {/* MOD-PEP-2: Target Persona & Policy Mode */}
      <LabModule
        code="MOD-PEP-2"
        title="2 · Target Persona & Policy Mode"
        subtitle="Configure HTTP method, resource item ID, token profile (P0 Bearer vs P1 DPoP), persona, and policy depth."
        icon={<SectionGlyph id="accounts" size={20} />}
        defaultOpen={true}
      >
        <TargetForm target={target} fixed={variant.target ?? {}} onChange={setTarget} />
        <p className="mt-3 break-all font-mono text-xs text-[var(--muted)]">{effective.method} {sandboxPath(effective)}</p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button onClick={() => send.mutate(variant)} disabled={busy}><Send size={16} /> {send.isPending ? "Sending…" : "Send request"}</Button>
          <Button variant="secondary" onClick={() => suite.mutate()} disabled={busy}><ListChecks size={16} /> {suite.isPending ? `Running ${progress?.done ?? 0}/${progress?.total ?? variants.length}…` : `Run all ${variants.length} variants`}</Button>
          <span className="text-xs text-[var(--muted)]">The sandbox holds invented items only; nothing real is read or changed.</span>
        </div>
      </LabModule>

      {/* MOD-PEP-3: Gateway Decision & Forensic Trace */}
      <div ref={decided} className="scroll-mt-4">
        <LabModule
          code="MOD-PEP-3"
          title="3 · Gateway Decision & Forensic Trace"
          subtitle="Live 6-step PEP execution trace, refusal explanation, and 1-click SHA-256 evidence anchoring."
          icon={<SectionGlyph id="evidence" size={20} />}
          defaultOpen={true}
        >
          {send.error ? (
            <p role="alert" className="text-sm text-red-600 dark:text-red-300">{errorText(send.error)}</p>
          ) : send.data ? (
            <Result key={`${send.data.variant.id}-${send.data.exchange.requestId ?? send.submittedAt}`} result={send.data} api={api} />
          ) : (
            <div className="space-y-3">
              <TraceStrip trace={null} pending={send.isPending} />
              <p className="text-sm text-[var(--muted)]">{send.isPending ? "Waiting for the gateway…" : "Send a request to see which step lets it through and which one refuses it."}</p>
            </div>
          )}
        </LabModule>
      </div>

      {/* MOD-PEP-4: 24-Variant Security Test Suite */}
      {(suite.data || suite.error || suite.isPending) && (
        <div ref={suiteCard} className="scroll-mt-4">
          <LabModule
            code="MOD-PEP-4"
            title="Security test suite"
            subtitle="Automated verification across all 24 positive and misuse variants."
            icon={<SectionGlyph id="experiments" size={20} />}
            badge={suite.data && <Badge tone={passed === suite.data.results.length ? "green" : "red"}>{passed}/{suite.data.results.length} as expected</Badge>}
            defaultOpen={true}
          >
            {suite.error ? (
              <p role="alert" className="text-sm text-rose-300">{errorText(suite.error)}</p>
            ) : suite.isPending ? (
              <div className="space-y-2">
                <p role="status" className="text-sm text-[var(--muted)]">Sending variant {progress?.done ?? 0} of {progress?.total ?? variants.length}…</p>
                <InlineSkeleton lines={3} label={`Sending variant ${progress?.done ?? 0} of ${progress?.total ?? variants.length}…`} />
              </div>
            ) : suite.data ? (
              <>
                <Table columns={["Variant", "Threat", "Expected", "Observed", "Refused at", "ms", ""]} scroll>
                  {suite.data.results.map(item => (
                    <Row key={item.variant.id}>
                      <Cell><b>{item.variant.label}</b><div className="text-[var(--muted)]">{variantGroups[item.variant.group]}</div></Cell>
                      <Cell>{item.variant.threat}</Cell>
                      <Cell><Mono>{expectedOf(item.variant)}</Mono></Cell>
                      <Cell><Mono>{outcomeOf(item.exchange)}</Mono></Cell>
                      <Cell>{refusedAt(item.exchange) ?? "—"}</Cell>
                      <Cell>{number(item.exchange.ms, 1)}</Cell>
                      <Cell><Badge tone={item.ok ? (item.variant.weakness ? "amber" : "green") : "red"}>{item.ok ? (item.variant.weakness ? "weakness shown" : "ok") : "unexpected"}</Badge></Cell>
                    </Row>
                  ))}
                </Table>
                <div className="mt-4"><RunActions api={api} run={suite.data.run} /></div>
              </>
            ) : null}
          </LabModule>
        </div>
      )}
    </div>
  );
}
