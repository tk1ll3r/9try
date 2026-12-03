import type { CryptoConsoleApi, EvidenceItem, EvidenceRecord, Requirement } from "../domain/CryptoGateway";
import { fileStem, toCsv, type RunDetail, type RunSummary } from "../domain/Run";
import { zip, type ZipEntry } from "../domain/zip";
import { experiments } from "./experiments";

// The evidence bundle: the raw data of the newest run of each experiment, the traceability matrix,
// and the brief's final checklist with what supports each line. Nothing here is estimated: a line
// without a recorded run or a passed requirement says so.

interface ChecklistItem {
  text: string;
  /** Requirements that must have passed, experiments that must have a run, or a document to read. */
  requirements?: string[];
  experiments?: string[];
  document?: string;
}

/** Security architecture verification checklist. */
export const checklist: ChecklistItem[] = [
  { text: "System architecture, trust boundaries and data flows F0–F6", document: "docs/evidence/crypto-architecture.md" },
  { text: "Authentication, authorization and object/property access control are kept apart", requirements: ["T9-SR-06"], experiments: ["E8"] },
  { text: "The gateway is modelled as the enforcement point; decision point and resource server duties are clear", requirements: ["T9-SR-06", "T9-SR-15"], experiments: ["security-suite"] },
  { text: "The interactive OAuth flow uses PKCE S256", requirements: ["T9-SR-03"], experiments: ["PKCE"] },
  { text: "The JWT verifier has an algorithm allow-list and validates iss, aud, exp, type and key binding", requirements: ["T9-SR-02"], experiments: ["security-suite"] },
  { text: "At least one sender-constraining mechanism (DPoP or a certificate-bound token)", requirements: ["T9-SR-04"], experiments: ["E2", "E2-cert"] },
  { text: "mTLS / workload identity is evaluated for east–west traffic", requirements: ["T9-SR-05"], experiments: ["E5"] },
  { text: "No custom request HMAC where RFC 9421 / RFC 9530 fit", requirements: ["T9-SR-07"], experiments: ["E4"] },
  { text: "Private keys live in a KMS/HSM/Vault, or the software key is justified", requirements: ["T9-SR-08"], experiments: ["E6"] },
  { text: "The dataset and the SIEM hold no raw token, code, cookie, credential or private key", requirements: ["T9-SR-10"], experiments: ["E7"] },
  { text: "Key, certificate and JWKS rotation with stale-cache and failure tests", requirements: ["T9-SR-08"], experiments: ["E9"] },
  { text: "An object-level authorization fixture, not only a scope check at the gateway", requirements: ["T9-SR-06"], experiments: ["E8"] },
  { text: "A verification microbenchmark and system p95/p99 latency", experiments: ["E1", "E1-cycles", "E10", "E2-cert"] },
  { text: "Security tests for replay, forgery, downgrade, policy bypass and fail-open", experiments: ["security-suite", "E11"] },
  { text: "The SIEM correlates identity provider, gateway, decision point, key store and workload logs", experiments: ["E12"] },
  { text: "ATT&CK mapping rests on evidence; OWASP API risks shaped the misuse tests", document: "docs/topic09-research-plan.md", requirements: ["T9-SR-16"], experiments: ["E12", "F6"] },
  { text: "A telemetry integrity and origin strategy with a tamper and gap test", requirements: ["T9-SR-09", "T9-SR-14"], experiments: ["E7", "F6"] },
  { text: "A traceability matrix from requirement to mechanism, test and evidence", document: "traceability.csv in this bundle" },
  { text: "A runbook for deploy, rotate, rollback and failure, with residual risks", document: "docs/topic09-runbook.md" },
];

export type ChecklistState = "supported" | "partly supported" | "no evidence yet" | "document";

export function checklistState(item: ChecklistItem, requirements: readonly Requirement[], runs: readonly RunSummary[]): { state: ChecklistState; because: string } {
  // Each part is full (passed), some (a run exists but a check failed) or none (nothing recorded).
  const parts: { level: "full" | "some" | "none"; text: string }[] = [];
  for (const id of item.requirements ?? []) {
    const status = requirements.find(requirement => requirement.id === id)?.status ?? "missing";
    parts.push({ level: status === "pass" ? "full" : status === "fail" ? "some" : "none", text: `${id} ${status}` });
  }
  for (const id of item.experiments ?? []) {
    const run = runs.find(candidate => candidate.experiment === id);
    parts.push({ level: !run ? "none" : run.failed === 0 ? "full" : "some", text: run ? `${id} run ${run.id.slice(0, 8)} (${run.passed}/${run.total} checks)` : `${id} not run` });
  }
  if (!parts.length) return { state: "document", because: item.document ?? "" };
  const state = parts.every(part => part.level === "full") ? "supported" : parts.every(part => part.level === "none") ? "no evidence yet" : "partly supported";
  return { state, because: [...parts.map(part => part.text), ...(item.document ? [item.document] : [])].join("; ") };
}

/** The newest run of each experiment, in catalogue order. */
export function newestRuns(runs: readonly RunSummary[]): RunSummary[] {
  const order = experiments.map(item => item.id);
  const newest = new Map<string, RunSummary>();
  for (const run of runs) if (!newest.has(run.experiment)) newest.set(run.experiment, run);
  return [...newest.values()].sort((a, b) => (order.indexOf(a.experiment) + 1 || 999) - (order.indexOf(b.experiment) + 1 || 999));
}

export interface Bundle { name: string; bytes: Uint8Array; files: string[] }

export async function buildBundle(api: CryptoConsoleApi, say: (progress: string) => void = () => undefined): Promise<Bundle> {
  say("reading the recorded runs");
  const [{ items: runs }, traceability, keys, guard, audit, auditKeys] = await Promise.all([
    api.runs(), api.traceability(), api.keys(), api.guard(),
    api.audit().catch(() => null), api.auditKeys().catch(() => null),
  ]);
  const chosen = newestRuns(runs);
  const details: RunDetail[] = [];
  for (const run of chosen) {
    say(`reading run ${run.experiment}`);
    details.push(await api.run(run.id));
  }

  const entries: ZipEntry[] = [];
  for (const run of details) {
    const stem = `runs/${fileStem(run)}`;
    const { samples, ...manifest } = run;
    entries.push({ name: `${stem}.json`, text: JSON.stringify({ ...manifest, sample_count: samples.length, samples_file: `${fileStem(run)}.csv` }, null, 2) });
    entries.push({ name: `${stem}.csv`, text: toCsv(samples) });
    if (run.benchmarks.length) entries.push({ name: `${stem}.benchmarks.csv`, text: toCsv(run.benchmarks.map(row => ({ ...row, params: row.params ?? {} }))) });
    if (run.checks.length) entries.push({ name: `${stem}.checks.csv`, text: toCsv(run.checks.map(check => ({ test_id: check.test_id, requirement_id: check.requirement_id, status: check.status, expected: check.evidence.expected, observed: check.evidence.observed }))) });
  }

  entries.push({
    name: "traceability.csv",
    text: toCsv(traceability.items.map(item => ({
      requirement: item.id,
      title: item.title,
      threat: item.threat,
      security_requirement: item.security_requirement,
      mechanism: item.control,
      test: item.test_method,
      status: item.status,
      last_result: item.last_result,
      latest_test: item.latest_test?.test_id ?? "",
      evidence_run: (item.evidence as { run_id?: string } | null)?.run_id ?? "",
      updated_at: item.updated_at,
    }))),
  });

  const states = checklist.map(item => ({ item, ...checklistState(item, traceability.items, runs) }));
  const mark = { supported: "[x]", "partly supported": "[~]", "no evidence yet": "[ ]", document: "[doc]" } as const;
  entries.push({
    name: "checklist.md",
    text: [
      "# CryptoTrust security verification checklist",
      "",
      `Generated ${new Date().toISOString()} from ${window.location.origin}.`,
      "`[x]` supported by a passed requirement or run · `[~]` partly · `[ ]` no evidence recorded yet · `[doc]` a document, not a measurement.",
      "",
      ...states.map(({ item, state, because }) => `- ${mark[state]} ${item.text} — ${because || state}`),
      "",
    ].join("\n"),
  });

  const missing = experiments.filter(item => !chosen.some(run => run.experiment === item.id));
  entries.push({
    name: "README.md",
    text: [
      "# CryptoTrust evidence bundle",
      "",
      `Generated ${new Date().toISOString()} from ${window.location.origin}.`,
      "",
      "| File | Content |",
      "| --- | --- |",
      "| `runs/<experiment>-<time>-<id>.json` | Settings, summary and checks of the newest run of that experiment |",
      "| `runs/….csv` | Its raw samples, one row per measurement |",
      "| `runs/….benchmarks.csv` | Percentiles per algorithm or profile, when the run measured time |",
      "| `runs/….checks.csv` | Expected against observed, per test |",
      "| `traceability.csv` | Threat → requirement → mechanism → test → status |",
      "| `checklist.md` | Security verification checklist and supporting evidence |",
      "| `audit/batches.json` | Signed batches of the security log and the public audit keys that verify them |",
      "| `environment.json` | Keys, limits and the experiments without a run |",
      "",
      "## Experiments in this bundle",
      "",
      ...details.map(run => `- **${run.experiment}** ${run.title} — ${run.samples.length} samples, ${run.passed}/${run.total} checks passed, measured on ${run.environment} at ${run.started_at}.${run.notes ? ` Limits: ${run.notes}` : ""}`),
      "",
      "## Experiments without a recorded run",
      "",
      ...(missing.length ? missing.map(item => `- **${item.id}** ${item.title} — ${item.where === "lab" ? "run in the isolated local lab" : `run in the console${item.section ? ` (${item.section.label})` : ""}`}`) : ["- none"]),
      "",
    ].join("\n"),
  });

  // The signed batches and the public audit keys: enough to check each batch's signature offline,
  // and its Merkle root against the event hashes of the database it came from.
  const sealed = (audit?.batches ?? []).filter(batch => batch.metadata.format === "crypto-audit-batch-v1");
  entries.push({
    name: "audit/batches.json",
    text: JSON.stringify({
      merkle: "RFC 6962 §2.1, SHA-256, leaves = event_hash of each chained event in id order",
      signature: "compact JWS, typ crypto-audit-batch+jwt, claims {iss, sub, from, to, n, root, head, iat}",
      chain_head: audit?.chain ?? null,
      pending: audit?.pending ?? null,
      batches: sealed.map(batch => ({ id: batch.id, from_event_id: batch.from_event_id, to_event_id: batch.to_event_id, root_hash: batch.root_hash, kid: batch.kid, signature: batch.signature, sealed_at: batch.created_at, last_check: batch.metadata.last_check ?? null })),
      audit_keys: auditKeys?.keys ?? [],
    }, null, 2),
  });

  entries.push({
    name: "environment.json",
    text: JSON.stringify({
      generated_at: new Date().toISOString(),
      origin: window.location.origin,
      user_agent: navigator.userAgent,
      signing_keys: keys.items,
      active_kid: keys.active_kid,
      guard_limits: guard.limits,
      requirement_coverage: traceability.coverage,
      experiments_without_run: missing.map(item => item.id),
    }, null, 2),
  });

  const name = `cryptotrust-evidence-${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}.zip`;
  return { name, bytes: zip(entries), files: entries.map(entry => entry.name) };
}

const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, "0")).join("");

/** Computes a 64-character lowercase hexadecimal SHA-256 digest via Web Crypto. */
export async function sha256Hex(input: Uint8Array | ArrayBuffer | string): Promise<string> {
  const bytes = typeof input === "string"
    ? new TextEncoder().encode(input)
    : input instanceof Uint8Array
      ? input
      : new Uint8Array(input);
  return hex(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
}

/** Produces a crisp, report-ready Markdown snippet for security audit citations and documentation. */
export function formatEvidenceCitation(
  item: Pick<EvidenceItem, "kind" | "title" | "path" | "checksum"> & {
    created_at?: string;
    metadata?: Record<string, unknown> | null;
  },
): string {
  const meta = item.metadata ?? {};
  const reqs = Array.isArray(meta.requirements)
    ? meta.requirements.filter((req): req is string => typeof req === "string" && req.trim().length > 0)
    : typeof meta.requirement === "string" && meta.requirement.trim()
      ? [meta.requirement.trim()]
      : [];
  const notes = typeof meta.notes === "string" && meta.notes.trim()
    ? meta.notes.trim()
    : typeof meta.summary === "string" && meta.summary.trim()
      ? meta.summary.trim()
      : "";
  const environment = typeof meta.environment === "string" && meta.environment.trim() ? meta.environment.trim() : "";
  const source = typeof meta.source === "string" && meta.source.trim() ? meta.source.trim() : "";
  const eventId = typeof meta.event_id === "number" ? meta.event_id : null;

  const lines = [
    `- **${item.title}** (\`${item.kind}\` · \`${item.path}\`)`,
    `  - SHA-256: \`${item.checksum ?? "unrecorded"}\``,
  ];
  if (item.created_at) lines.push(`  - Recorded: ${item.created_at}`);
  if (eventId !== null) lines.push(`  - Chained event: #${eventId}`);
  if (reqs.length) lines.push(`  - Requirements: ${reqs.join(", ")}`);
  if (source || environment) lines.push(`  - Source: ${[source, environment].filter(Boolean).join(" · ")}`);
  if (notes) lines.push(`  - Notes: ${notes}`);
  return lines.join("\n");
}

/** Case-insensitive SHA-256 lookup across recorded evidence items for offline file verification. */
export function findEvidenceByChecksum(items: readonly EvidenceItem[], checksum: string): EvidenceItem | null {
  const target = checksum.trim().toLowerCase();
  if (!target) return null;
  return items.find(item => item.checksum?.trim().toLowerCase() === target) ?? null;
}

export interface NoteArtifactInput {
  title: string;
  kind: EvidenceRecord["kind"];
  requirementIds: string[];
  source: string;
  environment: string;
  summary: string;
  rawData?: string;
  recordedAt?: string;
}

export interface NoteArtifact {
  title: string;
  kind: EvidenceRecord["kind"];
  slug: string;
  filename: string;
  path: string;
  markdown: string;
  bytes: Uint8Array;
  metadata: Record<string, unknown>;
}

/**
 * Builds a deterministic Markdown artifact, filename slug (`note:<slug>.md`), and structured metadata
 * so field observations and real-world test outputs can be downloaded and hashed into the chained ledger.
 */
export function buildNoteArtifact(input: NoteArtifactInput): NoteArtifact {
  const title = (input.title.trim() || "Field observation").slice(0, 200);
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "observation";
  const filename = `${slug}.md`;
  const path = `note:${filename}`;
  const recordedAt = input.recordedAt ?? new Date().toISOString();
  const source = input.source.trim() || "console";
  const environment = input.environment.trim() || "local-lab";
  const requirements = [...new Set(input.requirementIds.map(id => id.trim()).filter(Boolean))];
  const summary = input.summary.trim();
  const rawData = input.rawData?.trim() ?? "";

  const lines = [
    `# ${title}`,
    "",
    `- **Kind:** ${input.kind}`,
    `- **Path:** \`${path}\``,
    `- **Recorded at:** ${recordedAt}`,
    `- **Source:** ${source}`,
    `- **Environment:** ${environment}`,
    `- **Requirements:** ${requirements.length ? requirements.join(", ") : "none"}`,
    "",
    "## Observation Summary",
    "",
    summary || "_No summary provided._",
  ];
  if (rawData) {
    lines.push("", "## Raw Evidence", "", "```", rawData, "```");
  }
  lines.push("");

  const markdown = lines.join("\n");
  const bytes = new TextEncoder().encode(markdown);
  const metadata: Record<string, unknown> = {
    format: "cryptotrust-note-v1",
    source,
    environment,
    requirements,
    summary,
    notes: summary,
    bytes: bytes.byteLength,
    has_raw_data: Boolean(rawData),
    recorded_at: recordedAt,
  };

  return { title, kind: input.kind, slug, filename, path, markdown, bytes, metadata };
}

/**
 * Seals the log, builds the bundle, and records its SHA-256 in the chain: the next sealed batch then
 * covers the record, so the file handed over can be tied to a signed state of the evidence store.
 */
export async function publishBundle(api: CryptoConsoleApi, say: (progress: string) => void = () => undefined) {
  say("sealing the security log");
  await api.sealAudit().catch(() => null);
  const bundle = await buildBundle(api, say);
  say("recording the bundle's checksum");
  const checksum = await sha256Hex(bundle.bytes);
  const recorded = await api.recordEvidence({
    kind: "bundle",
    title: "Evidence bundle",
    path: `bundle:${bundle.name}`,
    checksum,
    metadata: { files: bundle.files.length, runs: bundle.files.filter(name => /^runs\/.*\.json$/.test(name)).length, bytes: bundle.bytes.length, origin: window.location.origin },
  }).catch(() => null);
  return { ...bundle, checksum, eventId: recorded?.event_id ?? null };
}
