import { ArrowRight, ChevronDown, Download, FileCode2, FileText } from "lucide-react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import report from "../../../../../docs/nt219-workflow.md?raw";
import { t } from "../../../../kernel/i18n";
import { Button } from "../../../../kernel/ui/Button";
import { SectionGlyph } from "../CryptoGlyphs";
import { download } from "../parts";
import { Badge, Mono } from "../ui";

// The course report uses level-two headings for stages and level-three headings for their findings.
function readBlock(block: string) {
  const [title, ...paragraphs] = block.trim().split(/\r?\n\s*\r?\n/);
  return { title, paragraphs };
}

const stages = report.split(/^## /m).slice(1).map(chapter => {
  const [intro, ...findings] = chapter.split(/^### /m);
  const { title, paragraphs } = readBlock(intro);
  return { id: title.toLowerCase().replaceAll(" ", "-"), title, paragraphs, findings: findings.map(readBlock) };
});

interface TheoryToPracticeEntry {
  theory: string;
  mechanism: string;
  practice: string;
  moduleTo: string;
  moduleLabel: string;
  glyph: string;
}

const STAGE_THEORY_PRACTICE: Record<string, TheoryToPracticeEntry> = {
  "system-analysis": {
    theory: "Zero-Trust Architecture (NIST SP 800-207): explicit verification across untrusted network boundaries (TB-1..TB-4) instead of implicit perimeter trust.",
    mechanism: "4-Plane separation: Identity Plane, Edge PEP Data Plane, KMS/Key Control Plane, and Hash-Chained Telemetry/SIEM Plane.",
    practice: "Implemented in 9try (/crypto) via Cloudflare Worker PEP + Durable Object state + Supabase Postgres RPC + Topic 09 Docker Research Lab.",
    moduleTo: "/crypto",
    moduleLabel: "Explore 4-Module Lab Overview",
    glyph: "overview",
  },
  assets: {
    theory: "Formal C-I-A, Non-Repudiation & Freshness taxonomy across credentials (A1), multi-tenant data (A2), signing keys (A3), and audit logs (A4).",
    mechanism: "Web Crypto non-exportable P-256 keys (extractable: false), object ownership ACLs, isolated audit signing keys, and immutable Merkle commitments.",
    practice: "Inspect live asset protection across browser DPoP sessions, account roles, key directory, and hash-chained security events.",
    moduleTo: "/crypto/access",
    moduleLabel: "Inspect A1/A2 Sessions & Roles",
    glyph: "access",
  },
  "threat-model": {
    theory: "STRIDE + MITRE ATT&CK (T1550.001, T1562.008, T1499) + OWASP API Security Top 10 (2023) (API1, API2, API4, API5, API8).",
    mechanism: "Adversary profiles A_net (token thief), A_tenant (BOLA attacker), A_db (rogue DB admin rewriting logs), and A_flood (forged signature DoS).",
    practice: "Simulate T1–T10 live using the 24 attack variants in Request Studio and correlated SIEM rules H1–H13.",
    moduleTo: "/crypto/requests",
    moduleLabel: "Launch 24 Threat Variants",
    glyph: "requests",
  },
  "security-requirements": {
    theory: "Boundary-verifiable security specifications T9-SR-01 through T9-SR-16 with deterministic pass/fail acceptance criteria.",
    mechanism: "Traceability chain: Threat (T1..T10) → Security Requirement (T9-SR-01..16) → Cryptographic Control → Automated Verification Test.",
    practice: "Live Requirements Dial and full Threat-to-Evidence matrix with SHA-256 artifact anchoring.",
    moduleTo: "/crypto/evidence",
    moduleLabel: "Open Traceability & Evidence Matrix",
    glyph: "evidence",
  },
  "security-solution-architecture": {
    theory: "Cost-Ordered 6-Stage Policy Enforcement Point (PEP) to defeat asymmetric cryptographic DoS while enforcing Defense-in-Depth.",
    mechanism: "1. Guard (0 µs) → 2. Token (~56 µs) → 3. DPoP Proof (~67 µs) → 4. Quota (~12 µs) → 5. Policy (~1 µs) → 6. Backend HMAC + RLS (~9 µs).",
    practice: "Test volumetric admission control in DDoS Shield and trace every stage latency in Request Studio.",
    moduleTo: "/crypto/shield",
    moduleLabel: "Test 6-Stage PEP & DDoS Shield",
    glyph: "shield",
  },
  "cryptographic-requirements": {
    theory: "Formal cryptographic invariants: sender-constrained token freshness, strict kid→alg binding, rotation overlap inequality (Δ_overlap ≥ TTL + δ_skew), and external log commitment.",
    mechanism: "360 s verification overlap ≥ 300 s token TTL + 60 s clock skew; out-of-database audit key isolation.",
    practice: "Verify active signing keys, verify-only overlap windows, and compromise retirement drills in Key Lifecycle Vault.",
    moduleTo: "/crypto/keys",
    moduleLabel: "Open Key Lifecycle Vault",
    glyph: "keys",
  },
  "cryptographic-mechanisms": {
    theory: "RFC 9449 DPoP (ES256, cnf.jkt, ath, jti), RFC 8725 JWT BCP (ES256/EdDSA), RFC 6962 Merkle Tree (0x00 leaf / 0x01 node), and HMAC-SHA256 DB attestation.",
    mechanism: "h_i = SHA-256(h_{i-1} || canon(e_i)); Leaf_k = SHA-256(0x00 || h_k); Node(L,R) = SHA-256(0x01 || L || R) signed as crypto-audit-batch+jwt.",
    practice: "Seal pending events into an RFC 6962 Merkle root and run 4-point cryptographic batch verification.",
    moduleTo: "/crypto/audit",
    moduleLabel: "Seal & Verify RFC 6962 Merkle Batches",
    glyph: "audit",
  },
  implementation: {
    theory: "End-to-end production code realization without mock shortcuts: Web Crypto subtle API, Cloudflare Worker + Durable Objects, and Postgres SECURITY DEFINER RPCs.",
    mechanism: "DpopSession.ts, worker/crypto/{pep,tokens,dpop,guard,policy,audit,detect}.js, and 0090_crypto_operations.sql.",
    practice: "Inspect live correlated Worker edge events and Postgres chained events in Telemetry.",
    moduleTo: "/crypto/telemetry",
    moduleLabel: "Inspect Edge & Chained Telemetry",
    glyph: "telemetry",
  },
  "security-testing": {
    theory: "Positive & negative boundary testing across 35 automated gateway checks, 24 interactive misuse variants, and 13 runtime SIEM rules.",
    mechanism: "Automated test runner (crypto-gateway-check.mjs) + interactive browser verification + H1–H13 detection sweep.",
    practice: "Run detection sweeps over live gateway logs and inspect triggered MITRE ATT&CK / OWASP alerts.",
    moduleTo: "/crypto/detections",
    moduleLabel: "Open SIEM Detections (H1–H13)",
    glyph: "detections",
  },
  evaluation: {
    theory: "30-repetition empirical benchmarking (p50/p95/p99, IQR, hardware CPU cycles) and held-out CTGAN threat-hunting evaluation.",
    mechanism: "E1 (ES256 57µs vs EdDSA 77µs), E2 (DPoP 0/120 stolen replay vs Bearer 120/120), E7 (RFC 6962 7/7 tamper detection at 2.25µs/event), E12 (100% recall).",
    practice: "Run E1–E12 benchmarks directly or explore the 30-rep empirical charts in Results.",
    moduleTo: "/crypto/experiments",
    moduleLabel: "Run Benchmarks (E1–E12) & Results",
    glyph: "experiments",
  },
};

const linkClass = "inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-[var(--info)] hover:underline";

/** Inline code, requirement IDs and references in the course document. All text is rendered by React. */
function Paragraph({ text }: { text: string }) {
  return (
    <p className="mt-2 text-base leading-relaxed [overflow-wrap:anywhere]">
      {text.split(/(`[^`]+`|\[[^\]]+\]\(https:\/\/[^\s)]+\))/g).map((part, index) => {
        if (part.startsWith("`")) {
          const value = part.slice(1, -1);
          return /^T9-SR-\d+$/.test(value) ? (
            <Link key={index} to={`/crypto/evidence?requirement=${value}`} className="inline-flex min-h-11 items-center px-1 font-mono text-sm text-[var(--info)] underline underline-offset-2">
              {value}
            </Link>
          ) : (
            <code key={index} className="font-mono text-sm">{value}</code>
          );
        }
        const reference = /^\[([^\]]+)\]\((https:\/\/[^\s)]+)\)$/.exec(part);
        return reference ? (
          <a key={index} href={reference[2]} className="inline-flex min-h-11 items-center px-1 text-[var(--info)] underline underline-offset-2">
            {reference[1]}
          </a>
        ) : (
          part
        );
      })}
    </p>
  );
}

export default function WorkflowSection() {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const index = Math.max(0, stages.findIndex(stage => stage.id === params.get("step")));
  const stage = stages[index];
  const previous = stages[index - 1];
  const next = stages[index + 1];
  const search = (id: string) => `?step=${id}`;
  const bridge = STAGE_THEORY_PRACTICE[stage.id] ?? STAGE_THEORY_PRACTICE["system-analysis"];

  return (
    <div className="space-y-5">
      {/* 10-Stage Visual Academic Pipeline Bar */}
      <section aria-label="10-Stage Academic Proposal Pipeline" className="rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] p-4 shadow-[3px_3px_0_var(--edge)]">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="ops-glyph-box grid size-8 place-items-center rounded-xl border-2 border-[var(--border)] bg-[var(--soft)]">
              <SectionGlyph id="workflow" size={18} />
            </span>
            <div>
              <h2 className="text-sm font-black uppercase tracking-wider text-[var(--ink)]">
                NT219 Topic 09 · 10-Stage Academic Proposal &amp; Cryptographic Pipeline
              </h2>
              <p className="text-xs text-[var(--muted)]">
                Click any stage in the academic workflow to inspect its theoretical formulation and live implementation in 9try.
              </p>
            </div>
          </div>
          <Badge tone="blue">Stage {index + 1} / {stages.length}</Badge>
        </div>

        <ol className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-5">
          {stages.map((item, i) => {
            const active = i === index;
            const completed = i < index;
            return (
              <li key={item.id}>
                <Link
                  to={search(item.id)}
                  state={state}
                  preventScrollReset
                  aria-current={active ? "step" : undefined}
                  className={`flex min-h-11 items-center gap-2 rounded-xl border-2 px-2.5 py-2 text-xs font-bold transition-[transform,box-shadow,background-color,border-color,color] shadow-[1px_1px_0_var(--edge)] ${
                    active
                      ? "border-[var(--ink)] bg-[var(--brand)] text-[var(--on-brand)] shadow-[2px_2px_0_var(--edge)] -translate-y-0.5"
                      : completed
                        ? "border-emerald-500/40 bg-emerald-500/10 text-[var(--ink)] hover:border-emerald-400"
                        : "border-[var(--border)] bg-[var(--soft)]/60 text-[var(--muted)] hover:border-[var(--muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  <span
                    className={`grid size-6 shrink-0 place-items-center rounded-full border text-xs font-black tabular-nums ${
                      active
                        ? "border-[var(--on-brand)] bg-[var(--ink)] text-[var(--paper)]"
                        : completed
                          ? "border-emerald-400 bg-emerald-500/20 text-emerald-300"
                          : "border-[var(--border)] bg-[var(--surface)] text-[var(--muted)]"
                    }`}
                  >
                    {i + 1}
                  </span>
                  <span lang="en" className="truncate">{item.title}</span>
                </Link>
              </li>
            );
          })}
        </ol>
      </section>

      <div className="grid items-start gap-4 xl:grid-cols-[15rem_minmax(0,1fr)]">
        <nav aria-label={t("Các bước của quy trình")} className="rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] p-3.5 shadow-[3px_3px_0_var(--edge)]">
          <label className="block xl:hidden">
            <span className="text-sm font-bold text-[var(--muted)]">{t("Chọn bước")}</span>
            <span className="relative mt-1 block">
              <select
                value={stage.id}
                onChange={event => setParams({ step: event.target.value }, { state, preventScrollReset: true })}
                className="min-h-11 w-full appearance-none rounded-xl border-2 border-[var(--field-line)] bg-[var(--soft)] pl-3 pr-9 text-base text-[var(--ink)] shadow-[2px_2px_0_var(--edge)] transition-colors focus-visible:border-[var(--focus)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
              >
                {stages.map((item, i) => (
                  <option key={item.id} value={item.id} lang="en">{i + 1}. {item.title}</option>
                ))}
              </select>
              <ChevronDown size={16} aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
            </span>
          </label>
          <ol className="hidden space-y-1.5 xl:block">
            {stages.map((item, i) => (
              <li key={item.id}>
                <Link
                  to={search(item.id)}
                  state={state}
                  preventScrollReset
                  aria-current={i === index ? "step" : undefined}
                  className={`flex min-h-11 items-center gap-2 rounded-xl px-3 py-2 text-sm font-bold transition-[transform,box-shadow,background-color,border-color,color] ${
                    i === index
                      ? "border-2 border-[var(--edge)] bg-[var(--brand)] text-[var(--on-brand)] shadow-[2px_2px_0_var(--edge)] -translate-x-0.5 -translate-y-0.5"
                      : "border-2 border-transparent text-[var(--muted)] hover:border-[var(--border)] hover:bg-[var(--soft)] hover:text-[var(--ink)] hover:shadow-[1px_1px_0_var(--edge)]"
                  }`}
                >
                  <span className="w-5 shrink-0 tabular-nums">{i + 1}</span>
                  <span lang="en">{item.title}</span>
                </Link>
              </li>
            ))}
          </ol>
        </nav>

        <article aria-labelledby="workflow-stage" className="min-w-0 space-y-5 rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] p-4 shadow-[4px_4px_0_var(--edge)] sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[var(--border)] pb-3">
            <p className="text-sm font-semibold text-[var(--muted)]">{t("Bước {0}/{1}", index + 1, stages.length)}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" onClick={() => download("nt219-workflow.md", report, "text/markdown;charset=utf-8")}>
                <Download size={16} aria-hidden />{t("Tải báo cáo (.md)")}
              </Button>
              <Link
                to="/crypto/evidence?tab=files"
                className="inline-flex min-h-11 max-w-full flex-wrap items-center gap-1.5 rounded-xl border-2 border-[var(--border)] bg-[var(--soft)] px-3 py-2 text-xs font-bold text-[var(--ink)] shadow-[2px_2px_0_var(--edge)] transition-[background-color,border-color] hover:border-[var(--info)] hover:bg-[var(--surface)]"
              >
                <FileCode2 size={15} className="shrink-0" aria-hidden /> <span>LaTeX &amp; PDF Proposal (<Mono>NT219_Topic09_Cryptographic_Trust_Proposal.pdf</Mono>)</span>
              </Link>
            </div>
          </div>

          <div>
            <h2 id="workflow-stage" lang="en" className="text-2xl font-bold tracking-tight">{index + 1}. {stage.title}</h2>
          </div>

          {/* Theory vs. Practical Implementation in 9try Summary Box */}
          <div className="rounded-2xl border-2 border-[var(--info)]/50 bg-[var(--soft)]/60 p-4 shadow-[2px_2px_0_var(--edge)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs font-black uppercase tracking-wider text-[var(--info)]">
                <FileText size={15} aria-hidden /> Theory vs. Practical Implementation in 9try
              </span>
              <Link
                to={bridge.moduleTo}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border-2 border-[var(--ink)] bg-[var(--brand)] px-3 text-xs font-black text-[var(--on-brand)] shadow-[2px_2px_0_var(--edge)] transition-[transform,box-shadow] hover:-translate-y-0.5 active:translate-y-0 active:shadow-none"
              >
                <SectionGlyph id={bridge.glyph} size={16} />
                {bridge.moduleLabel} <ArrowRight size={13} aria-hidden />
              </Link>
            </div>
            <dl className="mt-3 grid gap-3 text-xs sm:grid-cols-3">
              <div className="rounded-xl border-2 border-[var(--border)] bg-[var(--surface)] p-3">
                <dt className="font-bold uppercase tracking-wider text-[var(--muted)]">1 · Cryptographic Theory</dt>
                <dd className="mt-1 leading-5 text-[var(--ink)]">{bridge.theory}</dd>
              </div>
              <div className="rounded-xl border-2 border-[var(--border)] bg-[var(--surface)] p-3">
                <dt className="font-bold uppercase tracking-wider text-[var(--muted)]">2 · Protocol &amp; Mathematical Mechanism</dt>
                <dd className="mt-1 leading-5 text-[var(--ink)]">{bridge.mechanism}</dd>
              </div>
              <div className="rounded-xl border-2 border-[var(--border)] bg-[var(--surface)] p-3">
                <dt className="font-bold uppercase tracking-wider text-[var(--muted)]">3 · Live Verification in 9try</dt>
                <dd className="mt-1 leading-5 text-[var(--ink)]">{bridge.practice}</dd>
              </div>
            </dl>
          </div>

          <div lang="vi">
            {stage.paragraphs.map(paragraph => <Paragraph key={paragraph} text={paragraph} />)}
            {stage.findings.map(finding => (
              <div key={finding.title} className="mt-5 border-t border-[var(--border)] pt-4">
                <h3 className="text-base font-bold text-[var(--ink)]">{finding.title}</h3>
                {finding.paragraphs.map(paragraph => <Paragraph key={paragraph} text={paragraph} />)}
              </div>
            ))}
          </div>

          <div className="mt-5 flex items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
            {previous && <Link to={search(previous.id)} state={state} preventScrollReset className={linkClass}>{t("Bước trước")}</Link>}
            {next && <Link to={search(next.id)} state={state} preventScrollReset className={`ml-auto ${linkClass}`}>{t("Bước tiếp theo")}</Link>}
          </div>
        </article>
      </div>
    </div>
  );
}
