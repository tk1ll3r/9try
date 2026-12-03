import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Download, FileCheck2, FilePlus2, Hash, ShieldAlert, Upload } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import {
  buildNoteArtifact,
  findEvidenceByChecksum,
  formatEvidenceCitation,
  sha256Hex,
} from "../../application/evidence";
import { formatControlId } from "../../domain/architecture";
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

type TabId = "matrix" | "files" | "record";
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
      <p className="text-xs font-semibold text-[var(--ops-muted)]">{t("Tiêu chuẩn kiểm soát liên quan (tùy chọn)")}</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label={t("Tiêu chuẩn kiểm soát liên quan")}>
        {available.map(req => {
          const active = selected.includes(req.id);
          return (
            <button
              key={req.id}
              type="button"
              title={req.title}
              aria-pressed={active}
              onClick={() => onToggle(req.id)}
              className={`inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-[7px] border px-3 font-mono text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ops-accent)] ${
                active
                  ? "border-[var(--ops-ink)] bg-[var(--ops-ink)] text-[var(--ops-panel)]"
                  : "border-[var(--ops-line)] bg-[var(--ops-soft)] text-[var(--ops-muted)] hover:border-[var(--ops-line-strong)] hover:text-[var(--ops-ink)]"
              }`}
            >
              <span>{formatControlId(req.id)}</span>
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
      className="rounded-[8px] border border-[color-mix(in_srgb,var(--ops-ok)_50%,transparent)] bg-[var(--ops-ok-bg)] p-4 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-black text-[var(--ops-ok)]">
          <CheckCircle2 size={16} aria-hidden="true" />
          {t("Đã neo vào chuỗi Audit băm liên kết · sự kiện #{0}", result.eventId)}
        </p>
        <Badge tone="green">{result.item.kind}</Badge>
      </div>
      <p className="mt-1.5 text-xs text-[var(--ops-ink)]">
        <b>{result.item.title}</b> · <Mono>{result.item.path}</Mono>
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="font-semibold text-[var(--ops-muted)]">SHA-256:</span>
        <Mono>{result.item.checksum}</Mono>
        {result.item.checksum && <CopyButton value={result.item.checksum} label={t("Sao chép SHA-256")} />}
        <CopyButton value={citation} label={t("Sao chép trích dẫn Markdown")} />
        {onDownloadNote && (
          <Button variant="secondary" onClick={onDownloadNote}>
            <Download size={14} aria-hidden="true" /> {t("Tải tệp .md")}
          </Button>
        )}
      </div>
    </div>
  );
}

export function EvidenceRecordView({ api }: SectionProps) {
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
  const [fileEnv, setFileEnv] = useState("production");
  const [fileNotes, setFileNotes] = useState("");
  const [fileRecorded, setFileRecorded] = useState<RecordedResult | null>(null);

  // Mode 2: Field observation / test log state
  const [noteTitle, setNoteTitle] = useState("");
  const [noteKind, setNoteKind] = useState<EvidenceRecord["kind"]>("report");
  const [noteSource, setNoteSource] = useState("curl/wireshark");
  const [noteEnv, setNoteEnv] = useState("production");
  const [noteSummary, setNoteSummary] = useState("");
  const [noteRaw, setNoteRaw] = useState("");
  const [noteTimestamp, setNoteTimestamp] = useState(() => new Date().toISOString());
  const [noteRecorded, setNoteRecorded] = useState<RecordedResult | null>(null);

  // Instant File Verifier state
  const [verifyFile, setVerifyFile] = useState<HashedFile | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyInputHash, setVerifyInputHash] = useState("");

  const requirements = useMemo(
    () => (traceability.data?.items ?? []).map(item => ({ id: item.id, title: item.title })),
    [traceability.data],
  );

  const toggleReq = (id: string) =>
    setSelectedReqs(current => (current.includes(id) ? current.filter(item => item !== id) : [...current, id]));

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
      if (!hashedFile) throw new Error(t("Hãy chọn một tệp cần băm trước."));
      const title = (fileTitle.trim() || hashedFile.name).slice(0, 200);
      const path = (filePath.trim() || `file:${hashedFile.name}`).slice(0, 300);
      const metadata: Record<string, unknown> = {
        filename: hashedFile.name,
        bytes: hashedFile.size,
        mime_type: hashedFile.type,
        environment: fileEnv.trim() || "production",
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
    onSuccess: res => {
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
    onSuccess: res => {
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
    <div className="space-y-4">
      <Card
        title={t("Ghi nhận bằng chứng & Neo SHA-256")}
        action={<Badge tone="green">{t("SHA-256 tại trình duyệt · SR-10")}</Badge>}
      >
        <p className="mb-4 text-xs leading-5 text-[var(--ops-muted)]">
          {t("Tính băm SHA-256 cục bộ qua Web Crypto cho mọi tệp bằng chứng (.pcap, .json, .csv, .log, ảnh chụp, PDF, ZIP) hoặc lập biên bản kiểm thử. Dữ liệu tệp gốc không rời khỏi máy bạn — chỉ mã băm 64 ký tự và siêu dữ liệu được neo vào chuỗi Audit.")}
        </p>

        <div className="mb-4 max-w-md">
          <Segmented<LoggerMode>
            label={t("Chế độ ghi nhận bằng chứng")}
            value={mode}
            onChange={setMode}
            options={[
              { value: "file", label: t("1 · Băm tệp & Ghi nhận") },
              { value: "note", label: t("2 · Ghi chú kiểm thử thực địa") },
            ]}
          />
        </div>

        {mode === "file" ? (
          <div key="file-mode" className="space-y-4">
            <div
              onDragOver={event => event.preventDefault()}
              onDrop={event => {
                event.preventDefault();
                void handleLoggerFile(event.dataTransfer.files?.[0]);
              }}
              className="rounded-[8px] border border-dashed border-[var(--ops-line-strong)] bg-[var(--ops-soft)] p-4"
            >
              <Field
                label={t("Chọn hoặc kéo thả tệp cần băm (.pcap, .pdf, .json, .csv, .log, .png, .zip)")}
                hint={t("Tính toán hoàn toàn trên trình duyệt; không tải nội dung tệp lên máy chủ.")}
              >
                <input
                  type="file"
                  className={`${inputClass} max-w-full overflow-hidden py-2 file:mr-3 file:rounded-[6px] file:border file:border-[var(--ops-line)] file:bg-[var(--ops-soft)] file:px-3 file:py-1 file:text-xs file:font-bold file:text-[var(--ops-ink)]`}
                  onChange={event => void handleLoggerFile(event.target.files?.[0])}
                />
              </Field>

              {hashingFile && (
                <p role="status" className="mt-2 text-xs font-semibold text-[var(--ops-muted)]">
                  {t("Đang tính mã băm SHA-256…")}
                </p>
              )}
              {fileError && (
                <p role="alert" className="mt-2 text-xs font-bold text-[var(--ops-danger)]">
                  {fileError}
                </p>
              )}
              {hashedFile && (
                <div className="mt-3 rounded-[7px] border border-[var(--ops-line)] bg-[var(--ops-panel)] p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-[var(--ops-ink)]">{hashedFile.name}</span>
                    <span className="font-mono text-[var(--ops-muted)]">
                      {number(hashedFile.size / 1024, 2)} kB · {hashedFile.type}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[var(--ops-muted)]">SHA-256:</span>
                    <Mono>{hashedFile.checksum}</Mono>
                    <CopyButton value={hashedFile.checksum} label={t("Sao chép SHA-256")} />
                  </div>
                </div>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Field label={t("Tiêu đề bằng chứng")}>
                <input
                  className={inputClass}
                  value={fileTitle}
                  maxLength={200}
                  onChange={event => setFileTitle(event.target.value)}
                  placeholder={t("VD: Bản bắt gói Wireshark DPoP replay")}
                />
              </Field>
              <Field label={t("Đường dẫn / định danh tệp")}>
                <input
                  className={inputClass}
                  value={filePath}
                  maxLength={300}
                  onChange={event => setFilePath(event.target.value)}
                  placeholder="file:capture.pcap"
                />
              </Field>
              <Field label={t("Phân loại")}>
                <select
                  className={inputClass}
                  value={fileKind}
                  onChange={event => setFileKind(event.target.value as EvidenceRecord["kind"])}
                >
                  <option value="report">report</option>
                  <option value="export">export</option>
                  <option value="bundle">bundle</option>
                </select>
              </Field>
              <Field label={t("Môi trường / nguồn")}>
                <input
                  className={inputClass}
                  value={fileEnv}
                  maxLength={100}
                  onChange={event => setFileEnv(event.target.value)}
                  placeholder="production, staging, local-lab"
                />
              </Field>
            </div>

            <RequirementPicker available={requirements} selected={selectedReqs} onToggle={toggleReq} />

            <Field
              label={t("Ghi chú quan sát (tùy chọn)")}
              hint={t("Lưu kèm vào bản ghi bằng chứng và hiển thị trong trích dẫn Markdown.")}
            >
              <input
                className={inputClass}
                value={fileNotes}
                maxLength={500}
                onChange={event => setFileNotes(event.target.value)}
                placeholder={t("Bối cảnh, tham số kiểm thử hoặc lệnh đã dùng để kiểm chứng")}
              />
            </Field>

            <div className="flex flex-wrap items-center gap-3">
              <Button
                onClick={() => recordFileMutation.mutate()}
                disabled={!hashedFile || recordFileMutation.isPending}
              >
                <Upload size={15} aria-hidden="true" />
                {recordFileMutation.isPending ? t("Đang neo vào chuỗi Audit…") : t("Ghi nhận vào chuỗi băm")}
              </Button>
              {recordFileMutation.error && (
                <span role="alert" className="text-xs font-bold text-[var(--ops-danger)]">
                  {errorText(recordFileMutation.error)}
                </span>
              )}
            </div>

            {fileRecorded && <RecordedBanner result={fileRecorded} />}
          </div>
        ) : (
          <div key="note-mode" className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Field label={t("Tiêu đề ghi nhận")}>
                <input
                  className={inputClass}
                  value={noteTitle}
                  maxLength={200}
                  onChange={event => setNoteTitle(event.target.value)}
                  placeholder={t("VD: Kiểm thử DPoP replay qua k6")}
                />
              </Field>
              <Field label={t("Phân loại")}>
                <select
                  className={inputClass}
                  value={noteKind}
                  onChange={event => setNoteKind(event.target.value as EvidenceRecord["kind"])}
                >
                  <option value="report">report</option>
                  <option value="export">export</option>
                </select>
              </Field>
              <Field label={t("Công cụ / nguồn kiểm thử")}>
                <input
                  className={inputClass}
                  value={noteSource}
                  maxLength={80}
                  onChange={event => setNoteSource(event.target.value)}
                  placeholder="curl/wireshark, k6, pytest"
                />
              </Field>
              <Field label={t("Môi trường")}>
                <input
                  className={inputClass}
                  value={noteEnv}
                  maxLength={80}
                  onChange={event => setNoteEnv(event.target.value)}
                  placeholder="production, staging, local-lab"
                />
              </Field>
            </div>

            <RequirementPicker available={requirements} selected={selectedReqs} onToggle={toggleReq} />

            <Field
              label={t("Tóm tắt kết quả quan sát")}
              hint={t("Mô tả bài test đã chạy, hành vi kỳ vọng và kết quả thực tế ghi nhận.")}
            >
              <textarea
                rows={3}
                className={`${inputClass} py-2.5`}
                value={noteSummary}
                onChange={event => setNoteSummary(event.target.value)}
                placeholder={t("Ghi nhận mã 401 dpop_replayed ngay lần gửi lại thứ 2 trong cửa sổ 50ms…")}
              />
            </Field>

            <Field
              label={t("Đoạn log thô đính kèm (tùy chọn — HTTP trace, JSON hoặc CLI)")}
              hint={`${noteArtifact.path} · ${number(noteArtifact.bytes.byteLength, 0)} bytes`}
            >
              <textarea
                rows={4}
                className={`${inputClass} py-2.5 font-mono text-xs`}
                value={noteRaw}
                onChange={event => setNoteRaw(event.target.value)}
                placeholder={"HTTP/1.1 401 Unauthorized\nx-request-id: ..."}
              />
            </Field>

            <div className="flex flex-wrap items-center gap-3">
              <Button
                onClick={() => recordNoteMutation.mutate()}
                disabled={(!noteTitle.trim() && !noteSummary.trim()) || recordNoteMutation.isPending}
              >
                <Hash size={15} aria-hidden="true" />
                {recordNoteMutation.isPending ? t("Đang băm & neo chuỗi…") : t("Băm & Neo vào chuỗi Audit")}
              </Button>
              <Button
                variant="secondary"
                onClick={() => download(noteArtifact.filename, noteArtifact.markdown, "text/markdown;charset=utf-8")}
              >
                <Download size={15} aria-hidden="true" /> {t("Tải tệp .md")}
              </Button>
              {recordNoteMutation.error && (
                <span role="alert" className="text-xs font-bold text-[var(--ops-danger)]">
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
        title={t("Đối chiếu tính toàn vẹn tệp tức thời (SHA-256)")}
        action={
          <Badge tone={matchedEvidence ? "green" : activeVerifyHash ? "amber" : "slate"}>
            {matchedEvidence ? t("khớp sổ cái") : activeVerifyHash ? t("chưa có trong sổ cái") : t("kiểm tra ngoại tuyến")}
          </Badge>
        }
      >
        <p className="mb-3 text-xs leading-5 text-[var(--ops-muted)]">
          {t("Kéo thả bất kỳ gói bằng chứng ZIP, báo cáo hay tệp thu thập nào để tính SHA-256 và đối chiếu xem đúng chuỗi byte đó đã được neo trong sổ cái của Gateway hay chưa.")}
        </p>

        <div
          onDragOver={event => event.preventDefault()}
          onDrop={event => {
            event.preventDefault();
            void handleVerifierFile(event.dataTransfer.files?.[0]);
          }}
          className="grid gap-3 sm:grid-cols-2"
        >
          <Field label={t("Chọn tệp cục bộ cần đối chiếu")}>
            <input
              type="file"
              className={`${inputClass} max-w-full overflow-hidden py-2 file:mr-3 file:rounded-[6px] file:border file:border-[var(--ops-line)] file:bg-[var(--ops-soft)] file:px-3 file:py-1 file:text-xs file:font-bold file:text-[var(--ops-ink)]`}
              onChange={event => void handleVerifierFile(event.target.files?.[0])}
            />
          </Field>
          <Field label={t("Hoặc dán mã băm SHA-256 (64 ký tự)")}>
            <input
              className={`${inputClass} font-mono text-xs`}
              value={verifyInputHash}
              maxLength={64}
              onChange={event => setVerifyInputHash(event.target.value)}
              placeholder="e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
            />
          </Field>
        </div>

        {verifying && (
          <p role="status" className="mt-3 text-xs font-semibold text-[var(--ops-muted)]">
            {t("Đang tính mã băm SHA-256…")}
          </p>
        )}

        {activeVerifyHash && !verifying && (
          <div className="mt-4">
            {matchedEvidence ? (
              <div
                role="status"
                className="rounded-[8px] border border-[color-mix(in_srgb,var(--ops-ok)_50%,transparent)] bg-[var(--ops-ok-bg)] p-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-sm font-black text-[var(--ops-ok)]">
                    <FileCheck2 size={16} aria-hidden="true" />
                    {t("Đã xác minh khớp trong sổ cái bằng chứng")}
                  </p>
                  <Badge tone="green">{matchedEvidence.kind}</Badge>
                </div>
                <dl className="mt-2 grid gap-2 sm:grid-cols-2">
                  <div>
                    <dt className="text-[var(--ops-muted)]">{t("Tiêu đề")}</dt>
                    <dd className="font-bold text-[var(--ops-ink)]">{matchedEvidence.title}</dd>
                  </div>
                  <div>
                    <dt className="text-[var(--ops-muted)]">{t("Thời gian ghi nhận")}</dt>
                    <dd><When value={matchedEvidence.created_at} /></dd>
                  </div>
                  <div>
                    <dt className="text-[var(--ops-muted)]">{t("Đường dẫn")}</dt>
                    <dd><Mono>{matchedEvidence.path}</Mono></dd>
                  </div>
                  <div>
                    <dt className="text-[var(--ops-muted)]">SHA-256</dt>
                    <dd><Mono>{matchedEvidence.checksum}</Mono></dd>
                  </div>
                </dl>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <CopyButton value={formatEvidenceCitation(matchedEvidence)} label={t("Sao chép trích dẫn")} />
                  {matchedEvidence.checksum && (
                    <CopyButton value={matchedEvidence.checksum} label={t("Sao chép SHA-256")} />
                  )}
                </div>
              </div>
            ) : (
              <div
                role="status"
                className="rounded-[8px] border border-[color-mix(in_srgb,var(--ops-warn)_50%,transparent)] bg-[var(--ops-warn-bg)] p-4 text-xs"
              >
                <p className="flex items-center gap-1.5 text-sm font-black text-[var(--ops-warn)]">
                  <ShieldAlert size={16} aria-hidden="true" />
                  {t("Không tìm thấy mã băm này trong sổ cái")}
                </p>
                <p className="mt-1 text-[var(--ops-ink)]">
                  {t("Chưa có bằng chứng nào khớp mã SHA-256")} <Mono>{activeVerifyHash}</Mono>.
                </p>
                {verifyFile && (
                  <div className="mt-3">
                    <Button variant="secondary" onClick={prefillFromVerifier}>
                      <FilePlus2 size={14} aria-hidden="true" />
                      {t("Điền sẵn vào biểu mẫu ghi nhận ({0})", verifyFile.name)}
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

export function EvidenceFilesView({ api, onLogNew }: SectionProps & { onLogNew: () => void }) {
  const evidence = useQuery({ queryKey: key("evidence"), queryFn: () => api.evidence() });
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState("all");

  if (evidence.isPending) return <Loading />;
  if (evidence.error) return <QueryError error={evidence.error} retry={() => void evidence.refetch()} />;

  const search = query.trim().toLowerCase();
  const filtered = evidence.data.items.filter(item => {
    if (kindFilter !== "all" && item.kind !== kindFilter) return false;
    if (!search) return true;
    return (
      item.title.toLowerCase().includes(search) ||
      item.path.toLowerCase().includes(search) ||
      (item.checksum?.toLowerCase().includes(search) ?? false) ||
      JSON.stringify(item.metadata ?? {}).toLowerCase().includes(search)
    );
  });

  const bundles = filtered.filter(item => item.kind === "bundle");
  const files = filtered.filter(item => item.kind !== "bundle");

  return (
    <div className="space-y-4">
      <Card
        title={t("Lọc & Trích dẫn Bằng chứng")}
        action={
          <Button onClick={onLogNew}>
            <FilePlus2 size={15} aria-hidden="true" /> {t("Ghi nhận bằng chứng mới")}
          </Button>
        }
      >
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
          <Field label={t("Tìm theo tiêu đề, đường dẫn, tiêu chuẩn SR hoặc mã SHA-256")}>
            <input
              className={inputClass}
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder={t("Lọc sổ cái bằng chứng…")}
            />
          </Field>
          <Field label={t("Phân loại")}>
            <select
              className={inputClass}
              value={kindFilter}
              onChange={event => setKindFilter(event.target.value)}
            >
              <option value="all">{t("Tất cả ({0})", evidence.data.items.length)}</option>
              <option value="bundle">bundle</option>
              <option value="report">report</option>
              <option value="export">export</option>
            </select>
          </Field>
        </div>
      </Card>

      <Card title={t("Gói bằng chứng ZIP đã niêm phong")} action={<Badge tone="violet">{t("{0} gói", bundles.length)}</Badge>}>
        <p className="mb-3 text-xs leading-5 text-[var(--ops-muted)]">
          {t("Mỗi gói ZIP xuất từ mục Hiệu năng & Kiểm thử đều được băm SHA-256 ngay trên trình duyệt và ghi nối chuỗi Audit để đối chiếu độc lập bằng lệnh sha256sum.")}
        </p>
        <Table
          columns={[t("Gói bằng chứng"), "SHA-256", t("Nội dung"), t("Thời gian"), t("Trích dẫn")]}
          empty={!bundles.length}
          emptyText={t("Chưa có gói ZIP nào. Vào Hiệu năng & Kiểm thử để xuất gói hoặc ghi nhận mới.")}
        >
          {bundles.map(item => (
            <Row key={item.id}>
              <Cell>
                <b>{item.title}</b>
                <div className="text-[var(--ops-muted)]">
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
                {typeof item.metadata.files === "number" ? t("{0} tệp", item.metadata.files) : "—"}
                {typeof item.metadata.runs === "number" ? ` · ${t("{0} lần chạy", item.metadata.runs)}` : ""}
              </Cell>
              <Cell><When value={item.created_at} /></Cell>
              <Cell>
                <CopyButton value={formatEvidenceCitation(item)} label={t("Sao chép trích dẫn")} />
              </Cell>
            </Row>
          ))}
        </Table>
      </Card>

      <Card
        title={t("Tệp bằng chứng & Ghi nhận thực địa")}
        action={<span className="font-mono text-xs text-[var(--ops-muted)]">{t("{0} mục", files.length)}</span>}
      >
        <Table
          columns={[t("Loại"), t("Tiêu đề"), t("Đường dẫn"), "SHA-256", t("Thời gian"), t("Trích dẫn")]}
          empty={!files.length}
          emptyText={t("Chưa có tệp nào được ghi nhận. Hãy dùng tab Ghi nhận & Đối chiếu.")}
          scroll
        >
          {files.map(item => (
            <Row key={item.id}>
              <Cell>
                <Badge tone={item.kind === "report" ? "green" : "blue"}>{item.kind}</Badge>
              </Cell>
              <Cell>
                <b>{item.title}</b>
                <details className="mt-1">
                  <summary className="list-item min-h-11 cursor-pointer py-3 text-xs font-semibold text-[var(--ops-muted)]">
                    {t("siêu dữ liệu")}
                  </summary>
                  <Json value={item.metadata} />
                </details>
              </Cell>
              <Cell><Mono>{item.path}</Mono></Cell>
              <Cell>
                <span className="inline-flex flex-wrap items-center gap-1">
                  <Mono>{short(item.checksum, 16)}</Mono>
                  {item.checksum && <CopyButton value={item.checksum} />}
                </span>
              </Cell>
              <Cell><When value={item.created_at} /></Cell>
              <Cell>
                <CopyButton value={formatEvidenceCitation(item)} label={t("Sao chép trích dẫn")} />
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
    <div className="space-y-4">
      <Tabs
        label={t("Chế độ sổ cái bằng chứng")}
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "matrix", label: t("Ma trận Kiểm soát") },
          { id: "files", label: t("Sổ cái Bằng chứng"), count },
          { id: "record", label: t("Ghi nhận & Đối chiếu") },
        ]}
      />
      {tab === "matrix" ? (
        <TraceabilityView api={api} />
      ) : tab === "files" ? (
        <EvidenceFilesView api={api} onLogNew={() => setTab("record")} />
      ) : (
        <EvidenceRecordView api={api} />
      )}
    </div>
  );
}
