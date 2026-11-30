import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Download, FileCheck2, FilePlus2, Hash, ShieldAlert, Upload } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  buildNoteArtifact,
  findEvidenceByChecksum,
  formatEvidenceCitation,
  sha256Hex,
} from "../../application/evidence";
import type { EvidenceItem, EvidenceRecord } from "../../domain/CryptoGateway";
import { CopyButton, download, Field, inputClass, Segmented } from "../parts";
import {
  Badge,
  Button,
  Card,
  Cell,
  errorText,
  Json,
  key,
  Loading,
  Mono,
  number,
  QueryError,
  Row,
  short,
  Table,
  Tabs,
  When,
} from "../ui";
import TraceabilityView from "./TraceabilitySection";
import type { SectionProps } from ".";

// The traceability matrix, the recorded evidence ledger (bundles + files), and the browser-local
// real-world evidence logger and file verifier.

const tabs = [
  { id: "matrix", label: "Traceability matrix" },
  { id: "files", label: "Files & bundles" },
  { id: "record", label: "Log & verify" },
] as const;

type TabId = (typeof tabs)[number]["id"];
type LoggerMode = "file" | "note";

interface HashedFile {
  name: string;
  size: number;
  type: string;
  checksum: string;
}

interface RecordedResult {
  id: string;
  eventId: number;
  item: Pick<EvidenceItem, "kind" | "title" | "path" | "checksum" | "created_at" | "metadata">;
}

function RequirementPicker({
  available,
  selected,
  onToggle,
}: {
  available: readonly { id: string; title: string }[];
  selected: readonly string[];
  onToggle: (id: string) => void;
}) {
  if (!available.length) return null;
  return (
    <div>
      <p className="text-xs font-semibold text-[var(--muted)]">Related requirements (optional)</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Related requirements">
        {available.map((req) => {
          const active = selected.includes(req.id);
          return (
            <button
              key={req.id}
              type="button"
              title={req.title}
              aria-pressed={active}
              onClick={() => onToggle(req.id)}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl border-2 px-3 text-xs font-bold transition-[transform,box-shadow,background-color,border-color,color] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] ${
                active
                  ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)] shadow-[2px_2px_0_var(--edge,var(--border))]"
                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:border-[var(--muted)] hover:text-[var(--ink)]"
              }`}
            >
              <span>{req.id}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function RecordedBanner({
  result,
  onDownloadNote,
}: {
  result: RecordedResult;
  onDownloadNote?: () => void;
}) {
  const citation = formatEvidenceCitation(result.item);
  return (
    <div
      role="status"
      className="rounded-xl border-2 border-emerald-400/80 bg-emerald-500/10 p-4 text-xs text-emerald-100 shadow-[2px_2px_0_var(--edge,var(--border))]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-black text-emerald-200">
          <CheckCircle2 size={16} aria-hidden /> Recorded in hash-chained audit log · event #{result.eventId}
        </p>
        <Badge tone="green">{result.item.kind}</Badge>
      </div>
      <p className="mt-1.5 text-xs text-[var(--ink)]">
        <b>{result.item.title}</b> · <Mono>{result.item.path}</Mono>
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-[var(--muted)]">SHA-256:</span>
        <Mono>{result.item.checksum}</Mono>
        {result.item.checksum && <CopyButton value={result.item.checksum} label="Copy SHA-256" />}
        <CopyButton value={citation} label="Copy Markdown citation" />
        {onDownloadNote && (
          <Button variant="secondary" onClick={onDownloadNote}>
            <Download size={14} /> Download .md artifact
          </Button>
        )}
      </div>
    </div>
  );
}

function LogAndVerify({ api }: SectionProps) {
  const client = useQueryClient();
  const evidence = useQuery({ queryKey: key("evidence"), queryFn: () => api.evidence() });
  const traceability = useQuery({ queryKey: key("traceability"), queryFn: () => api.traceability() });

  const [mode, setMode] = useState<LoggerMode>("file");
  const [selectedReqs, setSelectedReqs] = useState<string[]>([]);

  // Mode 1: File hash & record state
  const [hashedFile, setHashedFile] = useState<HashedFile | null>(null);
  const [hashingFile, setHashingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [fileKind, setFileKind] = useState<EvidenceRecord["kind"]>("report");
  const [fileTitle, setFileTitle] = useState("");
  const [filePath, setFilePath] = useState("");
  const [fileEnv, setFileEnv] = useState("local-lab");
  const [fileNotes, setFileNotes] = useState("");
  const [fileRecorded, setFileRecorded] = useState<RecordedResult | null>(null);

  // Mode 2: Field observation / test log state
  const [noteTitle, setNoteTitle] = useState("");
  const [noteKind, setNoteKind] = useState<EvidenceRecord["kind"]>("report");
  const [noteSource, setNoteSource] = useState("curl/wireshark");
  const [noteEnv, setNoteEnv] = useState("local-lab");
  const [noteSummary, setNoteSummary] = useState("");
  const [noteRaw, setNoteRaw] = useState("");
  const [noteTimestamp, setNoteTimestamp] = useState(() => new Date().toISOString());
  const [noteRecorded, setNoteRecorded] = useState<RecordedResult | null>(null);

  // Instant File Verifier state
  const [verifyFile, setVerifyFile] = useState<HashedFile | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyInputHash, setVerifyInputHash] = useState("");

  const requirements = useMemo(
    () => (traceability.data?.items ?? []).map((item) => ({ id: item.id, title: item.title })),
    [traceability.data],
  );

  const toggleReq = (id: string) =>
    setSelectedReqs((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));

  const refreshAll = () => {
    for (const name of ["evidence", "audit", "overview"]) {
      void client.invalidateQueries({ queryKey: key(name) });
    }
  };

  async function inspectFile(file: File): Promise<HashedFile> {
    const buffer = await file.arrayBuffer();
    const checksum = await sha256Hex(buffer);
    return {
      name: file.name,
      size: file.size,
      type: file.type || "application/octet-stream",
      checksum,
    };
  }

  async function handleLoggerFile(file: File | null | undefined) {
    if (!file) return;
    setHashingFile(true);
    setFileError(null);
    setFileRecorded(null);
    try {
      const info = await inspectFile(file);
      setHashedFile(info);
      setFileTitle(file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() || file.name);
      setFilePath(`file:${file.name}`);
      if (file.name.endsWith(".zip")) setFileKind("bundle");
      else if (file.name.endsWith(".csv") || file.name.endsWith(".json")) setFileKind("export");
      else setFileKind("report");
    } catch (err) {
      setFileError(errorText(err));
    } finally {
      setHashingFile(false);
    }
  }

  async function handleVerifierFile(file: File | null | undefined) {
    if (!file) return;
    setVerifying(true);
    try {
      const info = await inspectFile(file);
      setVerifyFile(info);
      setVerifyInputHash(info.checksum);
    } finally {
      setVerifying(false);
    }
  }

  const recordFileMutation = useMutation({
    mutationFn: async () => {
      if (!hashedFile) throw new Error("Choose a file first.");
      const title = (fileTitle.trim() || hashedFile.name).slice(0, 200);
      const path = (filePath.trim() || `file:${hashedFile.name}`).slice(0, 300);
      const metadata: Record<string, unknown> = {
        filename: hashedFile.name,
        bytes: hashedFile.size,
        mime_type: hashedFile.type,
        environment: fileEnv.trim() || "local-lab",
        ...(selectedReqs.length ? { requirements: selectedReqs } : {}),
        ...(fileNotes.trim() ? { notes: fileNotes.trim() } : {}),
      };
      const res = await api.recordEvidence({
        kind: fileKind,
        title,
        path,
        checksum: hashedFile.checksum,
        metadata,
      });
      return {
        id: res.id,
        eventId: res.event_id,
        item: {
          kind: fileKind,
          title,
          path,
          checksum: hashedFile.checksum,
          created_at: new Date().toISOString(),
          metadata: { ...metadata, event_id: res.event_id },
        },
      };
    },
    onSuccess: (res) => {
      setFileRecorded(res);
      refreshAll();
    },
  });

  const noteArtifact = useMemo(
    () =>
      buildNoteArtifact({
        title: noteTitle || "Field observation",
        kind: noteKind,
        requirementIds: selectedReqs,
        source: noteSource,
        environment: noteEnv,
        summary: noteSummary,
        rawData: noteRaw,
        recordedAt: noteTimestamp,
      }),
    [noteTitle, noteKind, selectedReqs, noteSource, noteEnv, noteSummary, noteRaw, noteTimestamp],
  );

  const recordNoteMutation = useMutation({
    mutationFn: async () => {
      const recordedAt = new Date().toISOString();
      setNoteTimestamp(recordedAt);
      const built = buildNoteArtifact({
        title: noteTitle || "Field observation",
        kind: noteKind,
        requirementIds: selectedReqs,
        source: noteSource,
        environment: noteEnv,
        summary: noteSummary,
        rawData: noteRaw,
        recordedAt,
      });
      const checksum = await sha256Hex(built.bytes);
      const res = await api.recordEvidence({
        kind: built.kind,
        title: built.title,
        path: built.path,
        checksum,
        metadata: built.metadata,
      });
      return {
        id: res.id,
        eventId: res.event_id,
        artifact: built,
        item: {
          kind: built.kind,
          title: built.title,
          path: built.path,
          checksum,
          created_at: recordedAt,
          metadata: { ...built.metadata, event_id: res.event_id },
        },
      };
    },
    onSuccess: (res) => {
      setNoteRecorded({ id: res.id, eventId: res.eventId, item: res.item });
      refreshAll();
    },
  });

  const activeVerifyHash = verifyInputHash.trim().toLowerCase();
  const matchedEvidence = useMemo(
    () => (activeVerifyHash ? findEvidenceByChecksum(evidence.data?.items ?? [], activeVerifyHash) : null),
    [evidence.data, activeVerifyHash],
  );

  function prefillFromVerifier() {
    if (!verifyFile) return;
    setMode("file");
    setHashedFile(verifyFile);
    setFileTitle(verifyFile.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() || verifyFile.name);
    setFilePath(`file:${verifyFile.name}`);
    setFileRecorded(null);
  }

  return (
    <div className="space-y-5">
      <Card
        title="Quick evidence logger"
        action={
          <Badge tone="green">Browser-local SHA-256 · T9-SR-10</Badge>
        }
      >
        <p className="mb-4 text-xs leading-5 text-[var(--muted)]">
          Hash real-world artifacts (<Mono>.pcap</Mono>, <Mono>.json</Mono>, <Mono>.csv</Mono>, <Mono>.log</Mono>, screenshots, PDFs, or bundles) locally in your browser via Web Crypto, or compose a deterministic field observation note. Only the 64-character SHA-256 digest and metadata are sent to the gateway and chained into the audit log.
        </p>

        <div className="mb-4 max-w-md">
          <Segmented<LoggerMode>
            label="Evidence logging mode"
            value={mode}
            onChange={setMode}
            options={[
              { value: "file", label: "1 · File hash & record" },
              { value: "note", label: "2 · Field observation / test log" },
            ]}
          />
        </div>

        {mode === "file" ? (
          <div className="space-y-4">
            <div
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                void handleLoggerFile(event.dataTransfer.files?.[0]);
              }}
              className="rounded-xl border-2 border-dashed border-[var(--border)] bg-[var(--soft)]/40 p-4"
            >
              <Field
                label="Choose or drop a local artifact file (.pcap, .pdf, .json, .csv, .log, .png, .zip)"
                hint="Computed locally in the browser; raw file bytes are never uploaded."
              >
                <input
                  type="file"
                  className={`${inputClass} max-w-full overflow-hidden py-2 file:mr-3 file:rounded-lg file:border-0 file:bg-[var(--soft)] file:px-3 file:py-1 file:text-xs file:font-bold file:text-[var(--ink)]`}
                  onChange={(event) => void handleLoggerFile(event.target.files?.[0])}
                />
              </Field>

              {hashingFile && (
                <p role="status" className="mt-2 text-xs font-semibold text-[var(--muted)]">
                  Computing SHA-256 digest…
                </p>
              )}
              {fileError && (
                <p role="alert" className="mt-2 text-xs font-bold text-rose-400">
                  {fileError}
                </p>
              )}
              {hashedFile && (
                <div className="mt-3 rounded-xl border-2 border-[var(--border)] bg-[var(--surface)] p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-[var(--ink)]">{hashedFile.name}</span>
                    <span className="text-[var(--muted)]">
                      {number(hashedFile.size / 1024, 2)} kB · {hashedFile.type}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[var(--muted)]">SHA-256:</span>
                    <Mono>{hashedFile.checksum}</Mono>
                    <CopyButton value={hashedFile.checksum} label="Copy SHA-256" />
                  </div>
                </div>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Field label="Evidence title">
                <input
                  className={inputClass}
                  value={fileTitle}
                  maxLength={200}
                  onChange={(event) => setFileTitle(event.target.value)}
                  placeholder="e.g., Wireshark DPoP replay capture"
                />
              </Field>
              <Field label="Artifact path / identifier">
                <input
                  className={inputClass}
                  value={filePath}
                  maxLength={300}
                  onChange={(event) => setFilePath(event.target.value)}
                  placeholder="file:capture.pcap"
                />
              </Field>
              <Field label="Kind">
                <select
                  className={inputClass}
                  value={fileKind}
                  onChange={(event) => setFileKind(event.target.value as EvidenceRecord["kind"])}
                >
                  <option value="report">report</option>
                  <option value="export">export</option>
                  <option value="bundle">bundle</option>
                </select>
              </Field>
              <Field label="Environment / source">
                <input
                  className={inputClass}
                  value={fileEnv}
                  maxLength={100}
                  onChange={(event) => setFileEnv(event.target.value)}
                  placeholder="local-lab, staging, production"
                />
              </Field>
            </div>

            <RequirementPicker available={requirements} selected={selectedReqs} onToggle={toggleReq} />

            <Field label="Observation note (optional)" hint="Stored with the evidence record and included in Markdown citations.">
              <input
                className={inputClass}
                value={fileNotes}
                maxLength={500}
                onChange={(event) => setFileNotes(event.target.value)}
                placeholder="Context, test parameters, or verification command used"
              />
            </Field>

            <div className="flex flex-wrap items-center gap-3">
              <Button
                onClick={() => recordFileMutation.mutate()}
                disabled={!hashedFile || recordFileMutation.isPending}
              >
                <Upload size={15} />{" "}
                {recordFileMutation.isPending ? "Recording in chain…" : "Record in hash chain"}
              </Button>
              {recordFileMutation.error && (
                <span role="alert" className="text-xs font-bold text-rose-400">
                  {errorText(recordFileMutation.error)}
                </span>
              )}
            </div>

            {fileRecorded && <RecordedBanner result={fileRecorded} />}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Field label="Observation title">
                <input
                  className={inputClass}
                  value={noteTitle}
                  maxLength={200}
                  onChange={(event) => setNoteTitle(event.target.value)}
                  placeholder="e.g., mTLS east-west latency check"
                />
              </Field>
              <Field label="Kind">
                <select
                  className={inputClass}
                  value={noteKind}
                  onChange={(event) => setNoteKind(event.target.value as EvidenceRecord["kind"])}
                >
                  <option value="report">report</option>
                  <option value="export">export</option>
                </select>
              </Field>
              <Field label="Source tool / harness">
                <input
                  className={inputClass}
                  value={noteSource}
                  maxLength={80}
                  onChange={(event) => setNoteSource(event.target.value)}
                  placeholder="curl/wireshark, k6, pytest"
                />
              </Field>
              <Field label="Environment">
                <input
                  className={inputClass}
                  value={noteEnv}
                  maxLength={80}
                  onChange={(event) => setNoteEnv(event.target.value)}
                  placeholder="production, staging, local-lab"
                />
              </Field>
            </div>

            <RequirementPicker available={requirements} selected={selectedReqs} onToggle={toggleReq} />

            <Field label="Observation summary" hint="Describe what was tested, expected behavior, and observed outcome.">
              <textarea
                rows={3}
                className={`${inputClass} py-2.5`}
                value={noteSummary}
                onChange={(event) => setNoteSummary(event.target.value)}
                placeholder="Observed 401 dpop_replayed on second replay attempt within 50ms window…"
              />
            </Field>

            <Field
              label="Raw evidence snippet (optional — HTTP trace, JSON output, or CLI log)"
              hint={`Deterministic artifact: ${noteArtifact.path} · ${number(noteArtifact.bytes.byteLength, 0)} bytes`}
            >
              <textarea
                rows={4}
                className={`${inputClass} py-2.5 font-mono text-xs`}
                value={noteRaw}
                onChange={(event) => setNoteRaw(event.target.value)}
                placeholder="HTTP/1.1 401 Unauthorized&#10;x-request-id: ..."
              />
            </Field>

            <div className="flex flex-wrap items-center gap-3">
              <Button
                onClick={() => recordNoteMutation.mutate()}
                disabled={(!noteTitle.trim() && !noteSummary.trim()) || recordNoteMutation.isPending}
              >
                <Hash size={15} />{" "}
                {recordNoteMutation.isPending ? "Hashing & recording…" : "Hash & record in chain"}
              </Button>
              <Button
                variant="secondary"
                onClick={() => download(noteArtifact.filename, noteArtifact.markdown, "text/markdown;charset=utf-8")}
              >
                <Download size={15} /> Download .md artifact
              </Button>
              {recordNoteMutation.error && (
                <span role="alert" className="text-xs font-bold text-rose-400">
                  {errorText(recordNoteMutation.error)}
                </span>
              )}
            </div>

            {noteRecorded && (
              <RecordedBanner
                result={noteRecorded}
                onDownloadNote={() =>
                  download(noteArtifact.filename, noteArtifact.markdown, "text/markdown;charset=utf-8")
                }
              />
            )}
          </div>
        )}
      </Card>

      <Card
        title="Instant file verifier"
        action={
          <Badge tone={matchedEvidence ? "green" : activeVerifyHash ? "amber" : "slate"}>
            {matchedEvidence ? "verified match" : activeVerifyHash ? "unrecorded digest" : "offline check"}
          </Badge>
        }
      >
        <p className="mb-3 text-xs leading-5 text-[var(--muted)]">
          Drop any downloaded evidence bundle, report, or local capture file to compute its SHA-256 and check whether that exact byte sequence is recorded in the gateway’s evidence ledger.
        </p>

        <div
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            void handleVerifierFile(event.dataTransfer.files?.[0]);
          }}
          className="grid gap-3 sm:grid-cols-2"
        >
          <Field label="Verify a local file">
            <input
              type="file"
              className={`${inputClass} max-w-full overflow-hidden py-2 file:mr-3 file:rounded-lg file:border-0 file:bg-[var(--soft)] file:px-3 file:py-1 file:text-xs file:font-bold file:text-[var(--ink)]`}
              onChange={(event) => void handleVerifierFile(event.target.files?.[0])}
            />
          </Field>
          <Field label="Or paste a 64-character SHA-256 digest">
            <input
              className={`${inputClass} font-mono text-xs`}
              value={verifyInputHash}
              maxLength={64}
              onChange={(event) => setVerifyInputHash(event.target.value)}
              placeholder="e.g., e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
            />
          </Field>
        </div>

        {verifying && (
          <p role="status" className="mt-3 text-xs font-semibold text-[var(--muted)]">
            Computing SHA-256…
          </p>
        )}

        {activeVerifyHash && !verifying && (
          <div className="mt-4">
            {matchedEvidence ? (
              <div
                role="status"
                className="rounded-xl border-2 border-emerald-400/80 bg-emerald-500/10 p-4 text-xs shadow-[2px_2px_0_var(--edge,var(--border))]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-sm font-black text-emerald-200">
                    <FileCheck2 size={16} aria-hidden /> Verified match in evidence ledger
                  </p>
                  <Badge tone="green">{matchedEvidence.kind}</Badge>
                </div>
                <dl className="mt-2 grid gap-2 sm:grid-cols-2">
                  <div>
                    <dt className="text-[var(--muted)]">Title</dt>
                    <dd className="font-bold text-[var(--ink)]">{matchedEvidence.title}</dd>
                  </div>
                  <div>
                    <dt className="text-[var(--muted)]">Recorded</dt>
                    <dd>
                      <When value={matchedEvidence.created_at} />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[var(--muted)]">Path</dt>
                    <dd>
                      <Mono>{matchedEvidence.path}</Mono>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[var(--muted)]">SHA-256</dt>
                    <dd>
                      <Mono>{matchedEvidence.checksum}</Mono>
                    </dd>
                  </div>
                </dl>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <CopyButton value={formatEvidenceCitation(matchedEvidence)} label="Copy citation" />
                  {matchedEvidence.checksum && (
                    <CopyButton value={matchedEvidence.checksum} label="Copy SHA-256" />
                  )}
                </div>
              </div>
            ) : (
              <div
                role="status"
                className="rounded-xl border-2 border-amber-400/80 bg-amber-500/10 p-4 text-xs shadow-[2px_2px_0_var(--edge,var(--border))]"
              >
                <p className="flex items-center gap-1.5 text-sm font-black text-amber-200">
                  <ShieldAlert size={16} aria-hidden /> Not found in ledger
                </p>
                <p className="mt-1 text-[var(--muted)]">
                  No recorded evidence item matches SHA-256 <Mono>{activeVerifyHash}</Mono>.
                </p>
                {verifyFile && (
                  <div className="mt-3">
                    <Button variant="secondary" onClick={prefillFromVerifier}>
                      <FilePlus2 size={14} /> Pre-fill logger with {verifyFile.name}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

function Files({ api, onLogNew }: SectionProps & { onLogNew: () => void }) {
  const evidence = useQuery({ queryKey: key("evidence"), queryFn: () => api.evidence() });
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState("all");

  if (evidence.isPending) return <Loading />;
  if (evidence.error) return <QueryError error={evidence.error} retry={() => void evidence.refetch()} />;

  const search = query.trim().toLowerCase();
  const filtered = evidence.data.items.filter((item) => {
    if (kindFilter !== "all" && item.kind !== kindFilter) return false;
    if (!search) return true;
    return (
      item.title.toLowerCase().includes(search) ||
      item.path.toLowerCase().includes(search) ||
      (item.checksum?.toLowerCase().includes(search) ?? false) ||
      JSON.stringify(item.metadata ?? {}).toLowerCase().includes(search)
    );
  });

  const bundles = filtered.filter((item) => item.kind === "bundle");
  const files = filtered.filter((item) => item.kind !== "bundle");

  return (
    <div className="space-y-5">
      <Card
        title="Filter & cite evidence"
        action={
          <Button onClick={onLogNew}>
            <FilePlus2 size={15} /> Log new evidence
          </Button>
        }
      >
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
          <Field label="Search by title, path, requirement, or SHA-256">
            <input
              className={inputClass}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter recorded evidence…"
            />
          </Field>
          <Field label="Kind">
            <select
              className={inputClass}
              value={kindFilter}
              onChange={(event) => setKindFilter(event.target.value)}
            >
              <option value="all">All kinds ({evidence.data.items.length})</option>
              <option value="bundle">bundle</option>
              <option value="report">report</option>
              <option value="export">export</option>
            </select>
          </Field>
        </div>
      </Card>

      <Card title="Evidence bundles" action={<Badge tone="violet">{bundles.length} shown</Badge>}>
        <p className="mb-3 text-xs leading-5 text-[var(--muted)]">
          Each bundle downloaded from Experiments is hashed in the browser and its SHA-256 written to the chained log, which a signed batch then seals. Run <Mono>sha256sum</Mono> on the downloaded file and compare.
        </p>
        <Table
          columns={["Bundle", "SHA-256", "Contents", "Recorded", "Citation"]}
          empty={!bundles.length}
          emptyText="No bundle matches. Experiments → Run and download the bundle, or log one in Log & verify."
        >
          {bundles.map((item) => (
            <Row key={item.id}>
              <Cell>
                <b>{item.title}</b>
                <div className="text-[var(--muted)]">
                  <Mono>{item.path.replace(/^bundle:/, "")}</Mono>
                </div>
              </Cell>
              <Cell>
                <span className="inline-flex flex-wrap items-center gap-1">
                  <Mono>{short(item.checksum, 16)}</Mono>
                  {item.checksum && <CopyButton value={item.checksum} />}
                </span>
              </Cell>
              <Cell>
                {typeof item.metadata.files === "number" ? `${item.metadata.files} files` : "—"}
                {typeof item.metadata.runs === "number" ? ` · ${item.metadata.runs} runs` : ""}
              </Cell>
              <Cell>
                <When value={item.created_at} />
              </Cell>
              <Cell>
                <CopyButton value={formatEvidenceCitation(item)} label="Copy citation" />
              </Cell>
            </Row>
          ))}
        </Table>
      </Card>

      <Card
        title="Evidence files & field observations"
        action={<span className="text-xs text-[var(--muted)]">{files.length} shown</span>}
      >
        <Table
          columns={["Kind", "Title", "Path", "Checksum", "Recorded", "Citation"]}
          empty={!files.length}
          emptyText="No files recorded yet. Log a file or field observation in Log & verify."
          scroll
        >
          {files.map((item) => (
            <Row key={item.id}>
              <Cell>
                <Badge tone={item.kind === "report" ? "green" : "blue"}>{item.kind}</Badge>
              </Cell>
              <Cell>
                <b>{item.title}</b>
                <details className="mt-1">
                  <summary className="list-item min-h-11 cursor-pointer py-3 text-xs text-[var(--muted)]">
                    metadata
                  </summary>
                  <Json value={item.metadata} />
                </details>
              </Cell>
              <Cell>
                <Mono>{item.path}</Mono>
              </Cell>
              <Cell>
                <span className="inline-flex flex-wrap items-center gap-1">
                  <Mono>{short(item.checksum, 16)}</Mono>
                  {item.checksum && <CopyButton value={item.checksum} />}
                </span>
              </Cell>
              <Cell>
                <When value={item.created_at} />
              </Cell>
              <Cell>
                <CopyButton value={formatEvidenceCitation(item)} label="Copy citation" />
              </Cell>
            </Row>
          ))}
        </Table>
      </Card>
    </div>
  );
}

export default function EvidenceSection({ api }: SectionProps) {
  const [params, setParams] = useSearchParams();
  const evidence = useQuery({ queryKey: key("evidence"), queryFn: () => api.evidence() });
  const rawTab = params.get("tab");
  const tab: TabId = rawTab === "files" || rawTab === "record" || rawTab === "matrix" ? rawTab : "matrix";

  const setTab = (next: TabId) => {
    const updated = new URLSearchParams(params);
    if (next === "matrix") updated.delete("tab");
    else updated.set("tab", next);
    setParams(updated, { replace: true });
  };

  const count = evidence.data?.items.length ?? null;

  return (
    <div className="space-y-5">
      <Tabs
        label="Evidence"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "matrix", label: "Traceability matrix" },
          { id: "files", label: "Files & bundles", count },
          { id: "record", label: "Log & verify" },
        ]}
      />
      {tab === "matrix" ? (
        <TraceabilityView api={api} />
      ) : tab === "files" ? (
        <Files api={api} onLogNew={() => setTab("record")} />
      ) : (
        <LogAndVerify api={api} />
      )}
    </div>
  );
}
