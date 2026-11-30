import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, ChevronDown, CircleCheck, ExternalLink, FlaskConical, Lock, RefreshCw, RotateCcw, ScanSearch, ShieldCheck, Sparkles, UserCheck, Zap } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "../../../../kernel/ui/Button";
import { Card } from "../../../../kernel/ui/Card";
import { attention, type AttentionTone } from "../../application/attention";
import { DEMO_STEPS, nextStep, resetDemo } from "../../application/demoProgress";
import type { Overview } from "../../domain/CryptoGateway";
import { isLabService } from "../../domain/reasons";
import { ActivityChart } from "../charts";
import { SectionGlyph } from "../CryptoGlyphs";
import { refreshAfterSweep, useDemoProgress, useSweep } from "../live";
import { Reason } from "../parts";
import { Badge, ChainPanel, InlineSkeleton, LabModule, Loading, Mono, QueryError, When, errorText, key, number, toneFor, type Tone } from "../ui";
import type { SectionProps } from ".";
import { t } from "../../../../kernel/i18n";

const attentionLook: Record<AttentionTone, string> = {
  red: "border-rose-500/70 bg-rose-500/15 shadow-[2px_2px_0_rgba(244,63,94,0.25)]",
  amber: "border-amber-500/70 bg-amber-500/15 shadow-[2px_2px_0_rgba(245,158,11,0.25)]",
  blue: "border-sky-500/70 bg-sky-500/15 shadow-[2px_2px_0_rgba(56,189,248,0.25)]",
};
const attentionDot: Record<AttentionTone, string> = {
  red: "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.7)]",
  amber: "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.7)]",
  blue: "bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.7)]",
};

interface LauncherModuleSpec {
  code: string;
  id: string;
  title: string;
  subtitle: string;
  badgeText: string;
  badgeTone: Tone;
  primaryTo: string;
  primaryLabel: string;
  metrics: readonly { label: string; value: string }[];
  tools: readonly { to: string; label: string; glyph: string; hint: string }[];
}

function buildLauncherModules(data: Overview): LauncherModuleSpec[] {
  return [
    {
      code: "MOD-01",
      id: "requests",
      title: "PEP & DPoP Sandbox",
      subtitle: "6-stage cost-ordered PEP, RFC 9449 key-bound proofs & DDoS flood guard.",
      badgeText: `${data.allow_last_24h}/${data.events_last_24h} allow`,
      badgeTone: "blue",
      primaryTo: "/crypto/requests",
      primaryLabel: "Open Sandbox",
      metrics: [
        { label: "Allow (24h)", value: String(data.allow_last_24h) },
        { label: "Refused (24h)", value: String(data.deny_last_24h) },
      ],
      tools: [
        { to: "/crypto/requests", label: "Request Studio", glyph: "requests", hint: "24 positive & misuse variants" },
        { to: "/crypto/shield", label: "DDoS Shield", glyph: "shield", hint: "Bounded volumetric flood test" },
        { to: "/crypto/guard", label: "Admission Guard", glyph: "guard", hint: "Rate budgets & blocked callers" },
      ],
    },
    {
      code: "MOD-02",
      id: "detections",
      title: "SIEM & Threat Hunting",
      subtitle: "Runtime rules H1–H13, live edge decisions & synthetic CTGAN attack hunts.",
      badgeText: `${data.open_detections} alerts`,
      badgeTone: data.open_detections > 0 ? "red" : "green",
      primaryTo: "/crypto/detections",
      primaryLabel: "Open SIEM",
      metrics: [
        { label: "Critical open", value: String(data.detections?.critical_open ?? 0) },
        { label: "Chained events", value: number(data.security_events, 0) },
      ],
      tools: [
        { to: "/crypto/detections", label: "Detections Queue", glyph: "detections", hint: "Rules H1–H13 & LAB-H01–H10" },
        { to: "/crypto/telemetry", label: "Edge Telemetry", glyph: "telemetry", hint: "Correlated Worker & DB log" },
        { to: "/crypto/datasets", label: "Attack Corpus", glyph: "datasets", hint: "CTGAN synthetic attack dataset" },
      ],
    },
    {
      code: "MOD-03",
      id: "keys",
      title: "Zero-Trust Key & Session Vault",
      subtitle: "ES256/EdDSA key rotation overlap, DPoP admin sessions & DB HMAC attestation.",
      badgeText: `${data.sessions.active} sessions`,
      badgeTone: data.attestation === "enforced" ? "green" : "amber",
      primaryTo: "/crypto/keys",
      primaryLabel: "Open Vault",
      metrics: [
        { label: "DB Attestation", value: data.attestation ?? "off" },
        { label: "Total sessions", value: String(data.sessions.total) },
      ],
      tools: [
        { to: "/crypto/keys", label: "Key Lifecycle Vault", glyph: "keys", hint: "Rotate, overlap & retire keys" },
        { to: "/crypto/access", label: "Access & Attestation", glyph: "access", hint: "Live DPoP sessions & HMAC" },
        { to: "/crypto/accounts", label: "Account Control", glyph: "accounts", hint: "Roles & server feature grants" },
      ],
    },
    {
      code: "MOD-04",
      id: "audit",
      title: "Merkle Audit & Evidence Lab",
      subtitle: "RFC 6962 signed Merkle batches, SHA-256 evidence ledger & NT219 benchmarks.",
      badgeText: `${data.audit?.batches ?? 0} sealed`,
      badgeTone: (data.audit?.batches ?? 0) > 0 ? "violet" : "slate",
      primaryTo: "/crypto/evidence?tab=record",
      primaryLabel: "Log Evidence",
      metrics: [
        { label: "Pending seal", value: `${data.audit?.pending_events ?? 0} events` },
        { label: "Requirements", value: `${data.requirements.pass}/${data.requirements.total} pass` },
      ],
      tools: [
        { to: "/crypto/audit", label: "Merkle Audit Ledger", glyph: "audit", hint: "Seal & verify signed batches" },
        { to: "/crypto/evidence?tab=record", label: "Evidence Logger", glyph: "evidence", hint: "Hash & anchor files or notes" },
        { to: "/crypto/experiments", label: "Experiments (E1–E12)", glyph: "experiments", hint: "Run benchmarks & ZIP bundle" },
        { to: "/crypto/workflow", label: t("Quy trình NT219"), glyph: "workflow", hint: "10-stage academic proposal" },
      ],
    },
  ];
}

function CyberLabLauncherGrid({ data }: { data: Overview }) {
  const modules = buildLauncherModules(data);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({ "MOD-01": true });
  const toggle = (code: string) => setExpanded(current => ({ ...current, [code]: !current[code] }));

  return (
    <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4" role="region" aria-label="Cyber and Crypto Lab Modules">
      {modules.map(mod => {
        const isOpen = Boolean(expanded[mod.code]);
        return (
          <div
            key={mod.code}
            className="flex min-w-0 flex-col justify-between rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] p-4 shadow-[3px_3px_0_var(--edge)] transition-colors hover:border-[var(--muted)]"
          >
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2">
                  <span className="ops-glyph-box grid size-9 shrink-0 place-items-center rounded-xl border-2 border-[var(--border)] bg-[var(--soft)] shadow-[1px_1px_0_var(--edge)]">
                    <SectionGlyph id={mod.id} size={20} />
                  </span>
                  <span className="rounded-md border border-[var(--border)] bg-[var(--soft)] px-2 py-0.5 font-mono text-xs font-black tracking-wider text-[var(--info)]">
                    {mod.code}
                  </span>
                </span>
                <Badge tone={mod.badgeTone}>{mod.badgeText}</Badge>
              </div>

              <h3 className="mt-3 text-base font-black tracking-tight text-[var(--ink)]">
                {mod.code} · {mod.title}
              </h3>
              <p className="mt-1 text-xs leading-5 text-[var(--muted)]">{mod.subtitle}</p>
            </div>

            <div className="mt-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to={mod.primaryTo}
                  className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border-2 border-[var(--ink)] bg-[var(--brand)] px-3 text-xs font-black text-[var(--on-brand)] shadow-[2px_2px_0_var(--edge)] transition-[transform,box-shadow] hover:-translate-y-0.5 active:translate-y-0 active:shadow-none"
                >
                  {mod.primaryLabel} <ArrowRight size={13} aria-hidden />
                </Link>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => toggle(mod.code)}
                  className="inline-flex min-h-11 items-center justify-center gap-1 rounded-xl border-2 border-[var(--border)] bg-[var(--soft)] px-3 text-xs font-bold text-[var(--ink)] shadow-[2px_2px_0_var(--edge)] transition-[transform,box-shadow,background-color,border-color] hover:border-[var(--muted)] hover:bg-[var(--surface)] active:shadow-none"
                >
                  {isOpen ? t("Thu gọn") : t("Mở công cụ")}
                  <ChevronDown size={14} aria-hidden className={`transition-transform ${isOpen ? "rotate-180" : ""}`} />
                </button>
              </div>

              {isOpen && (
                <div className="space-y-2.5 rounded-xl border-2 border-[var(--border)] bg-[var(--soft)]/50 p-2.5">
                  <dl className="grid grid-cols-2 gap-2 text-xs">
                    {mod.metrics.map(metric => (
                      <div key={metric.label} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5">
                        <dt className="text-xs text-[var(--muted)]">{metric.label}</dt>
                        <dd className="font-mono text-xs font-bold tabular-nums text-[var(--ink)]">{metric.value}</dd>
                      </div>
                    ))}
                  </dl>
                  <ul className="space-y-1.5">
                    {mod.tools.map(tool => (
                      <li key={tool.to}>
                        <Link
                          to={tool.to}
                          className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs transition-colors hover:border-[var(--info)] hover:bg-[var(--soft)]"
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <SectionGlyph id={tool.glyph} size={16} className="shrink-0" />
                            <span className="min-w-0">
                              <b className="block truncate font-bold text-[var(--ink)]">{tool.label}</b>
                              <span className="block truncate text-xs text-[var(--muted)]">{tool.hint}</span>
                            </span>
                          </span>
                          <ArrowRight size={13} className="shrink-0 text-[var(--muted)]" aria-hidden />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function NeedsAttention({ api }: SectionProps) {
  const overview = useQuery({ queryKey: key("overview"), queryFn: () => api.overview() });
  const guard = useQuery({ queryKey: key("guard"), queryFn: () => api.guard() });
  const keys = useQuery({ queryKey: key("keys"), queryFn: () => api.keys() });
  const items = attention({ overview: overview.data, guard: guard.data, keys: keys.data });
  const loading = overview.isPending || guard.isPending || keys.isPending;

  return (
    <Card
      title="Needs attention"
      action={
        !loading && (
          <Badge tone={items.some(item => item.tone === "red") ? "red" : items.length ? "amber" : "green"}>
            {items.length ? `${items.length} item${items.length === 1 ? "" : "s"}` : "all clear"}
          </Badge>
        )
      }
    >
      {loading ? (
        <InlineSkeleton lines={3} label="Reading the gateway…" />
      ) : !items.length ? (
        <div className="flex items-center gap-3 rounded-xl border-2 border-emerald-500/40 bg-emerald-500/10 p-3.5 text-sm text-emerald-200 shadow-[2px_2px_0_rgba(52,211,153,0.2)]">
          <CircleCheck size={20} className="shrink-0 text-emerald-400" aria-hidden />
          <span>
            <b>All systems secure:</b> No open detections, no blocked users, audit hash log is intact, and DPoP/Ed25519 signing keys are fully operational.
          </span>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {items.map(item => (
            <li
              key={item.id}
              className={`flex flex-wrap items-center gap-3 rounded-xl border-2 p-3.5 transition-colors ${attentionLook[item.tone]}`}
            >
              <span className={`size-3 shrink-0 rounded-full ${attentionDot[item.tone]}`} aria-hidden />
              <span className="min-w-0 flex-1 basis-48">
                <b className="block text-sm font-bold text-[var(--ink)]">{item.title}</b>
                <span className="text-xs leading-5 text-[var(--muted)]">{item.detail}</span>
              </span>
              <Link
                to={item.action.to}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border-2 border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-bold text-[var(--ink)] shadow-[2px_2px_0_var(--edge)] transition-[transform,box-shadow,border-color] hover:border-[var(--muted)] hover:shadow-[3px_3px_0_var(--edge)] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0 active:translate-y-0 active:shadow-none"
              >
                {item.action.label} <ArrowRight size={13} aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {overview.error ? <p role="alert" className="mt-2 text-xs text-rose-400">{errorText(overview.error)}</p> : null}
    </Card>
  );
}

function DemoPath() {
  const progress = useDemoProgress();
  const next = nextStep(progress);
  const done = DEMO_STEPS.filter(step => progress[step.id]).length;

  return (
    <Card
      title="Demonstration path"
      action={
        <div className="flex items-center gap-2">
          <Badge tone={done === DEMO_STEPS.length ? "green" : "slate"}>
            {done}/{DEMO_STEPS.length} done
          </Badge>
          {done > 0 && (
            <button
              type="button"
              onClick={resetDemo}
              className="inline-flex min-h-11 items-center gap-1 rounded-xl border-2 border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-bold text-[var(--muted)] shadow-[2px_2px_0_var(--edge)] transition-[transform,box-shadow,background-color,color] hover:text-[var(--ink)] hover:bg-[var(--soft)] hover:-translate-y-0.5 active:translate-y-0 active:shadow-none"
              aria-label="Start the demonstration path again"
            >
              <RotateCcw size={12} aria-hidden /> Again
            </button>
          )}
        </div>
      }
    >
      {done > 0 && done < DEMO_STEPS.length && (
        <details className="mb-2.5 rounded-xl border-2 border-[var(--border)] bg-[var(--surface)] shadow-[2px_2px_0_var(--edge)]">
          <summary className="list-item min-h-11 cursor-pointer px-3.5 py-3 text-sm font-bold text-[var(--muted)]">
            {done} step{done === 1 ? "" : "s"} done
          </summary>
          <ul className="space-y-1 px-3.5 pb-3 text-sm">
            {DEMO_STEPS.filter(step => progress[step.id]).map(step => (
              <li key={step.id} className="flex items-center gap-2 font-medium">
                <Check size={14} className="text-lime-400" aria-hidden />
                {step.title}
              </li>
            ))}
          </ul>
        </details>
      )}

      <ol className="space-y-2">
        {DEMO_STEPS.map((step, index) => ({ step, index }))
          .filter(({ step }) => done === DEMO_STEPS.length || !progress[step.id])
          .map(({ step, index }) => {
            const finished = Boolean(progress[step.id]);
            const isNext = next?.id === step.id;
            return (
              <li key={step.id}>
                <Link
                  to={step.to}
                  className={`group flex min-h-11 items-start gap-3 rounded-xl border-2 p-3 transition-[transform,box-shadow,background-color,border-color] shadow-[2px_2px_0_var(--edge)] hover:shadow-[3px_3px_0_var(--edge)] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0 active:translate-y-0 active:shadow-none ${
                    isNext ? "border-[var(--info)] bg-sky-400/10 shadow-[3px_3px_0_rgba(56,189,248,0.25)]" : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--muted)]"
                  }`}
                >
                  <span
                    className={`grid size-7 shrink-0 place-items-center rounded-full border-2 text-xs font-black shadow-[1px_1px_0_var(--edge)] ${
                      finished
                        ? "border-emerald-400 bg-lime-500 text-slate-950"
                        : isNext
                          ? "border-sky-300 bg-sky-400 text-slate-950"
                          : "border-[var(--border)] bg-[var(--soft)] text-[var(--muted)]"
                    }`}
                  >
                    {finished ? <Check size={14} aria-label="done" /> : index + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <b className="flex items-center gap-1.5 text-sm font-bold text-[var(--ink)]">
                      {step.title}
                      {isNext && (
                        <span className="rounded-full border border-sky-300 bg-[var(--info)] dark:bg-blue-700 px-2 py-0.5 text-xs font-black text-white shadow-[1px_1px_0_var(--edge)]">
                          next
                        </span>
                      )}
                    </b>
                    {!finished && <span className="block text-[13px] leading-5 text-[var(--muted)]">{step.body}</span>}
                  </span>
                </Link>
              </li>
            );
          })}
      </ol>
    </Card>
  );
}

/** What the gateway decided lately, without the console's own reads and lab services that are not running. */
function LatestDecisions({ api }: SectionProps) {
  const events = useQuery({
    queryKey: key("edge-events", "recent"),
    queryFn: () => api.edgeEvents({ limit: 150 }),
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
    staleTime: 3000,
  });
  const shown = (events.data?.items ?? [])
    .filter(item => (item.decision !== "allow" || item.event_type !== "crypto_api_request") && !isLabService(item.reason))
    .slice(0, 10);

  return (
    <Card
      title="Latest gateway decisions"
      action={
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone={events.isError ? "amber" : "green"}>
            <span className="flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-emerald-400" aria-hidden />
              {events.isError ? "edge log unavailable" : "live · 5 s"}
            </span>
          </Badge>
          <Link to="/crypto/telemetry" className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center whitespace-nowrap px-2 text-sm font-bold text-[var(--info)] hover:underline">
            All →
          </Link>
        </span>
      }
    >
      {events.isPending ? (
        <InlineSkeleton lines={4} label="Reading the edge log…" />
      ) : events.isError ? (
        <p className="text-sm text-[var(--muted)]">{errorText(events.error)}</p>
      ) : !shown.length ? (
        <p className="rounded-xl border-2 border-dashed border-[var(--border)] py-6 text-center text-sm text-[var(--muted)]">
          Nothing yet besides this console's own reads. Send a request from Request Studio.
        </p>
      ) : (
        <ul className="divide-y-2 divide-[var(--border)]">
          {shown.map(item => (
            <li
              key={`${item.id}-${item.request_id}`}
              className="flex flex-wrap items-start gap-x-3 gap-y-1.5 py-2.5 text-xs transition-colors hover:bg-[var(--soft)]/40 rounded-lg px-2 -mx-2"
            >
              <Badge tone={item.status === 429 ? "violet" : toneFor(item.decision)}>
                {item.status === 429 ? "429" : item.decision}
              </Badge>
              <span className="min-w-0 flex-1 basis-48">
                <Mono>{item.method ?? ""} {item.route ?? "—"}</Mono>
                {item.decision === "deny" ? (
                  <div className="mt-1">
                    <Reason code={item.reason} compact />
                  </div>
                ) : (
                  <div className="mt-0.5 font-medium text-[var(--muted)]">{item.event_type.replace(/_/g, " ")}</div>
                )}
              </span>
              <span className="font-mono text-xs tabular-nums text-[var(--muted)]">
                <When value={item.event_time} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function SweepCard({ api }: SectionProps) {
  const client = useQueryClient();
  const sweep = useSweep(api);
  const now = useMutation({
    mutationFn: () => api.sweepDetections(),
    onSuccess: result => {
      client.setQueryData(key("sweep"), result);
      refreshAfterSweep(client, result);
    },
  });
  const result = now.data ?? sweep.data;
  const failure = now.error ?? sweep.error;

  return (
    <Card
      title="Detection sweep"
      action={
        <Button
          variant="secondary"
          className="min-h-11 border-2 border-[var(--border)] px-3 text-xs font-bold shadow-[2px_2px_0_var(--edge)] hover:-translate-y-0.5 active:translate-y-0 active:shadow-none"
          disabled={now.isPending}
          onClick={() => now.mutate()}
        >
          <ScanSearch size={14} className={now.isPending ? "animate-pulse" : ""} /> Run now
        </Button>
      }
    >
      {failure ? (
        <p role="alert" className="text-xs text-rose-400">{errorText(failure)}</p>
      ) : !result ? (
        <p role="status" className="text-xs text-[var(--muted)]">The first sweep runs when the console opens.</p>
      ) : (
        <dl className="grid grid-cols-2 gap-3 text-xs">
          <div className="rounded-xl border-2 border-[var(--border)] bg-[var(--soft)]/50 p-2.5 shadow-[1px_1px_0_var(--edge)]">
            <dt className="text-[var(--muted)] font-bold uppercase tracking-wider text-xs">Last sweep</dt>
            <dd className="mt-0.5 font-mono font-bold tabular-nums text-[var(--ink)]">
              <When value={result.swept_at} />
            </dd>
          </div>
          <div className="rounded-xl border-2 border-[var(--border)] bg-[var(--soft)]/50 p-2.5 shadow-[1px_1px_0_var(--edge)]">
            <dt className="text-[var(--muted)] font-bold uppercase tracking-wider text-xs">Scanned log</dt>
            <dd className="mt-0.5 font-mono font-bold tabular-nums text-[var(--ink)]">
              {result.edge_available ? `${number(result.scanned.edge_events, 0)} edge` : "edge log offline"} · {result.scanned.chain_events} chained
            </dd>
          </div>
          <div className="rounded-xl border-2 border-[var(--border)] bg-[var(--soft)]/50 p-2.5 shadow-[1px_1px_0_var(--edge)]">
            <dt className="text-[var(--muted)] font-bold uppercase tracking-wider text-xs">Detections</dt>
            <dd className="mt-0.5 font-mono font-bold tabular-nums text-[var(--ink)]">
              {result.inserted} new{result.rules.length ? ` (${result.rules.join(", ")})` : ""}
              {result.updated ? ` · ${result.updated} updated` : ""}
            </dd>
          </div>
          <div className="rounded-xl border-2 border-[var(--border)] bg-[var(--soft)]/50 p-2.5 shadow-[1px_1px_0_var(--edge)]">
            <dt className="text-[var(--muted)] font-bold uppercase tracking-wider text-xs">Chain sealing</dt>
            <dd className="mt-0.5 font-mono font-bold tabular-nums text-[var(--ink)]">
              {result.chain.ok ? "intact" : `broken at #${result.chain.first_bad_event_id}`}
              {result.sealed ? ` · ${result.sealed} sealed` : ""}
            </dd>
          </div>
        </dl>
      )}
      <p className="mt-3 text-xs leading-4 text-[var(--muted)]">
        Every minute while the console is open: rules H1–H13 scan the last 24 h of the gateway log.
      </p>
    </Card>
  );
}

/** 9try Vibrant Block Requirements SVG Circular Dial / Gauge */
function RequirementsDial({ pass, fail, total }: { pass: number; fail: number; total: number }) {
  const coverage = total > 0 ? pass / total : 0;
  const radius = 24;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - coverage);

  return (
    <div className="flex items-center gap-4">
      <div className="relative size-16 shrink-0" role="img" aria-label={`Requirements coverage: ${Math.round(coverage * 100)}% (${pass} pass, ${fail} fail)`}>
        <svg viewBox="0 0 60 60" className="size-16 -rotate-90">
          <circle cx="30" cy="30" r={radius} fill="none" stroke="var(--soft)" strokeWidth="6" />
          <circle
            cx="30"
            cy="30"
            r={radius}
            fill="none"
            stroke="#4ade80"
            strokeWidth="6"
            strokeDasharray={circumference}
            strokeDashoffset={strokeDashoffset}
            strokeLinecap="round"
            className="transition-[stroke-dashoffset] duration-500 ease-out motion-reduce:transition-none"
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center font-mono text-sm font-black tabular-nums text-[var(--ink)]">
          {Math.round(coverage * 100)}%
        </div>
      </div>
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-md border border-lime-400 bg-lime-400/15 px-1.5 py-0.5 font-mono text-xs font-bold text-lime-300">
            ✓ {pass} pass
          </span>
          {fail > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-rose-400 bg-rose-400/15 px-1.5 py-0.5 font-mono text-xs font-bold text-rose-300">
              ✕ {fail} fail
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--soft)] px-1.5 py-0.5 font-mono text-xs font-bold text-[var(--muted)]">
              0 fail
            </span>
          )}
        </div>
        <p className="text-xs text-[var(--muted)]">{total} specifications verified</p>
      </div>
    </div>
  );
}

export default function OverviewSection({ api }: SectionProps) {
  const overview = useQuery({ queryKey: key("overview"), queryFn: () => api.overview() });
  const activity = useQuery({
    queryKey: key("telemetry", "chart", "7d"),
    queryFn: () => {
      const to = new Date();
      return api.telemetry(new Date(to.getTime() - 7 * 86_400_000).toISOString(), to.toISOString());
    },
  });
  const siem = useQuery({ queryKey: key("siem", "summary", "24h"), queryFn: () => api.siemSummary(), retry: false });
  const datasets = useQuery({ queryKey: key("siem", "datasets", "24h"), queryFn: () => api.siemDatasets({ limit: 1 }), retry: false });

  if (overview.isPending) return <Loading />;
  if (overview.error) return <QueryError error={overview.error} retry={() => void overview.refetch()} />;

  const data = overview.data;
  const dataset = datasets.data?.items[0];
  const allowPct = data.events_last_24h > 0 ? (data.allow_last_24h / data.events_last_24h) * 100 : 100;
  const denyPct = data.events_last_24h > 0 ? (data.deny_last_24h / data.events_last_24h) * 100 : 0;

  return (
    <div className="space-y-5">
      {/* 4-Module Cyber Lab Launcher Grid */}
      <CyberLabLauncherGrid data={data} />

      {/* 9try Vibrant Block Telemetry Cards & Dials */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="min-w-0 rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] p-4 shadow-[3px_3px_0_var(--edge)] transition-[box-shadow,border-color] hover:shadow-[4px_4px_0_var(--edge)]">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
              <Zap size={14} className="shrink-0 text-amber-400" aria-hidden />
              Chained events · 24 h
            </p>
            <span className="shrink-0 font-mono text-xs tabular-nums text-[var(--muted)]">
              {number(data.security_events, 0)} total
            </span>
          </div>
          <div className="mt-1.5 text-2xl font-black tabular-nums tracking-tight text-[var(--ink)]">
            {number(data.events_last_24h, 0)}
          </div>
          <div className="mt-2.5 space-y-1.5">
            <div className="relative h-2.5 w-full overflow-hidden rounded-[2px] border-2 border-[var(--border)] bg-[var(--soft)] shadow-[1px_1px_0_var(--edge)]">
              <div
                className="absolute inset-0 origin-left bg-lime-400 transition-transform duration-300 motion-reduce:transition-none"
                style={{ transform: `scaleX(${Math.max(0, Math.min(1, allowPct / 100))})` }}
                title={`Allow: ${data.allow_last_24h}`}
              />
              <div
                className="absolute inset-0 origin-right bg-rose-400 transition-transform duration-300 motion-reduce:transition-none"
                style={{ transform: `scaleX(${Math.max(0, Math.min(1, denyPct / 100))})` }}
                title={`Deny: ${data.deny_last_24h}`}
              />
            </div>
            <div className="flex items-center justify-between font-mono text-xs tabular-nums">
              <span className="font-bold text-lime-400">{data.allow_last_24h} allow</span>
              <span className="font-bold text-rose-400">{data.deny_last_24h} deny</span>
            </div>
          </div>
        </div>

        <div className="min-w-0 rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] p-4 shadow-[3px_3px_0_var(--edge)] transition-[box-shadow,border-color] hover:shadow-[4px_4px_0_var(--edge)]">
          <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
            <ShieldCheck size={14} className="shrink-0 text-lime-400" aria-hidden />
            Requirements Dial
          </p>
          <div className="mt-2">
            <RequirementsDial
              pass={data.requirements.pass}
              fail={data.requirements.fail}
              total={data.requirements.total}
            />
          </div>
        </div>

        <div className="min-w-0 rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] p-4 shadow-[3px_3px_0_var(--edge)] transition-[box-shadow,border-color] hover:shadow-[4px_4px_0_var(--edge)]">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
              <Lock size={14} className="shrink-0 text-purple-400" aria-hidden />
              Signed batches
            </p>
            <Badge tone={data.audit?.batches ? "green" : "slate"}>
              {data.audit?.batches ? "sealed" : "unsealed"}
            </Badge>
          </div>
          <div className="mt-1.5 text-2xl font-black tabular-nums tracking-tight text-[var(--ink)]">
            {data.audit?.batches ?? "—"}
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-[var(--muted)] font-mono">
            <span>
              {data.audit?.last_sealed_at ? (
                <>last <When value={data.audit.last_sealed_at} /></>
              ) : (
                "never sealed"
              )}
            </span>
            <span className="rounded-[2px] border border-[var(--border)] bg-[var(--soft)] px-1.5 py-0.5 font-bold tabular-nums text-purple-300">
              {data.audit?.pending_events ?? 0} waiting
            </span>
          </div>
        </div>

        <div className="min-w-0 rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] p-4 shadow-[3px_3px_0_var(--edge)] transition-[box-shadow,border-color] hover:shadow-[4px_4px_0_var(--edge)]">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
              <UserCheck size={14} className="shrink-0 text-sky-400" aria-hidden />
              Admin sessions
            </p>
            <span className="inline-flex items-center gap-1 rounded-full border border-sky-400 bg-sky-500/15 px-2 py-0.5 text-xs font-bold text-sky-300">
              <span className="size-2 rounded-full bg-sky-400" aria-hidden />
              active
            </span>
          </div>
          <div className="mt-1.5 text-2xl font-black tabular-nums tracking-tight text-[var(--ink)]">
            {data.sessions.active}
          </div>
          <div className="mt-2 flex items-center justify-between text-xs font-mono text-[var(--muted)]">
            <span>Security Officer</span>
            <span className="tabular-nums font-bold text-[var(--ink)]">
              {data.sessions.total} cumulative
            </span>
          </div>
        </div>
      </div>

      {/* Collapsible Operational LabModule 1: Needs attention & Guided 9-Step Lab Path */}
      <LabModule
        code="LAB-OPS"
        title="Needs attention & Guided 9-Step Lab Path"
        subtitle="Immediate operational alerts and interactive step-by-step Topic 09 demonstration checklist."
        icon={<SectionGlyph id="overview" size={20} />}
        defaultOpen={true}
      >
        <div className="grid items-start gap-4 xl:grid-cols-[1.15fr_.85fr]">
          <NeedsAttention api={api} />
          <DemoPath />
        </div>
      </LabModule>

      {/* Collapsible Operational LabModule 2: Live Gateway Decisions & Integrity Sweep */}
      <LabModule
        code="LAB-LIVE"
        title="Live Gateway Decisions & Integrity Sweep"
        subtitle="Real-time PEP decision feed, automated H1–H13 rule sweep, and SHA-256 chain verification."
        icon={<SectionGlyph id="telemetry" size={20} />}
        defaultOpen={true}
      >
        <div className="grid items-start gap-4 xl:grid-cols-[1.15fr_.85fr]">
          <LatestDecisions api={api} />
          <div className="space-y-4">
            <SweepCard api={api} />
            <ChainPanel chain={data.chain} api={api} />
          </div>
        </div>
      </LabModule>

      {/* Collapsible Operational LabModule 3: 7-Day Cryptographic Activity & Local Research Lab */}
      <LabModule
        code="LAB-DIAG"
        title="7-Day Cryptographic Activity & Local Research Lab"
        subtitle="Historical 7-day decision series and status of the isolated Docker research lab."
        icon={<SectionGlyph id="experiments" size={20} />}
        defaultOpen={false}
      >
        <div className="grid gap-4 xl:grid-cols-[1.3fr_.7fr]">
          <Card
            title="Chained security events · 7 days"
            action={
              <Badge tone={activity.data ? "green" : activity.error ? "amber" : "slate"}>
                {activity.data ? `${activity.data.summary.total} events` : activity.error ? "unavailable" : "loading"}
              </Badge>
            }
          >
            {activity.isPending ? (
              <InlineSkeleton lines={4} label="Loading 7-day activity series…" />
            ) : activity.error ? (
              <p role="status" className="py-8 text-sm text-[var(--muted)]">{errorText(activity.error)}</p>
            ) : (
              <ActivityChart items={activity.data.by_day} />
            )}
          </Card>

          <Card
            title="Local lab"
            action={
              <Link
                to="/crypto/experiments"
                className="inline-flex min-h-11 items-center gap-1 text-sm font-bold text-[var(--info)] hover:underline"
              >
                Experiments →
              </Link>
            }
          >
            <ul className="space-y-3.5 text-xs">
              <li className="flex items-start justify-between gap-3 rounded-xl border-2 border-transparent p-2 transition-colors hover:border-[var(--border)] hover:bg-[var(--soft)]/40">
                <span>
                  <b className="flex items-center gap-1.5 text-sm font-bold text-[var(--ink)]">
                    <Sparkles size={14} className="text-purple-400" /> Research SIEM
                  </b>
                  <span className="text-[var(--muted)]">
                    {siem.data
                      ? `${number(siem.data.total, 0)} lab events in 24 h · p95 ${siem.data.p95_ms === null ? "—" : `${number(siem.data.p95_ms, 1)} ms`}`
                      : "Runs only on the lab machine."}
                  </span>
                </span>
                <Badge tone={siem.data ? "green" : "slate"}>
                  {siem.data ? "connected" : siem.isPending ? "checking" : "not running"}
                </Badge>
              </li>

              <li className="flex items-start justify-between gap-3 rounded-xl border-2 border-transparent p-2 transition-colors hover:border-[var(--border)] hover:bg-[var(--soft)]/40">
                <span>
                  <b className="flex items-center gap-1.5 text-sm font-bold text-[var(--ink)]">
                    <FlaskConical size={14} className="text-lime-400" /> Attack corpus
                  </b>
                  <span className="text-[var(--muted)]">
                    {dataset
                      ? `${number(dataset.sample_count, 0)} samples · ${number(dataset.attack_count, 0)} attacks · seed ${dataset.seed}`
                      : "No generated corpus is reachable."}
                  </span>
                </span>
                {dataset ? (
                  <Link
                    to="/crypto/datasets"
                    className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl border-2 border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-bold text-[var(--info)] shadow-[2px_2px_0_var(--edge)] hover:bg-[var(--soft)] hover:-translate-y-0.5 active:translate-y-0 active:shadow-none"
                  >
                    Open <ExternalLink size={12} />
                  </Link>
                ) : (
                  <Badge>none</Badge>
                )}
              </li>

              <li className="flex items-start justify-between gap-3 rounded-xl border-2 border-transparent p-2 transition-colors hover:border-[var(--border)] hover:bg-[var(--soft)]/40">
                <span>
                  <b className="flex items-center gap-1.5 text-sm font-bold text-[var(--ink)]">
                    <Zap size={14} className="text-amber-400" /> Benchmarks
                  </b>
                  <span className="text-[var(--muted)]">
                    {data.benchmarks.count} recorded rows
                    {data.benchmarks.last_at ? <> · last <When value={data.benchmarks.last_at} /></> : null}
                  </span>
                </span>
                <Link
                  to="/crypto/results"
                  className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl border-2 border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-bold text-[var(--info)] shadow-[2px_2px_0_var(--edge)] hover:bg-[var(--soft)] hover:-translate-y-0.5 active:translate-y-0 active:shadow-none"
                >
                  Open <ExternalLink size={12} />
                </Link>
              </li>
            </ul>
            <p className="mt-3 flex items-center gap-1.5 text-xs text-[var(--muted)]">
              <RefreshCw size={11} aria-hidden /> Lab numbers come from <Mono>npm run lab:topic09:experiment</Mono>.
            </p>
          </Card>
        </div>
      </LabModule>
    </div>
  );
}
