import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight, Ban, Check, CheckCircle2, Clock, Copy, FolderKanban, FolderPlus,
  RotateCcw, ScanSearch, Search, ShieldAlert, UserCheck, X,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { t } from "../../../kernel/i18n";
import type {
  CryptoConsoleApi,
  DetectionRule,
  SocAlertItem,
  SocAlertStatus,
  SocAssigneeOption,
  SocDisposition,
  SocSeverity,
} from "../domain/CryptoGateway";
import { ruleSummary } from "../domain/reasons";
import { markDemo } from "../application/demoProgress";
import { refreshAfterSweep, useNow, useSocOrg } from "./live";
import {
  Badge, Button, Card, FeedbackBanner, Json, Loading, Mono, QueryError,
  Tabs, When, errorText, key, number, severityLabel, severityTone, short, time, type Tone,
} from "./ui";

type QueueFilter = "active" | "open" | "triaged" | "investigating" | "resolved" | "closed" | "all";
export type ThreatLaneId = "privilege" | "token" | "tamper" | "flood" | "other";
type ThreatLane = "all" | ThreatLaneId;

export const THREAT_LANES: readonly {
  id: ThreatLaneId;
  label: string;
  rules: readonly string[];
  summary: string;
}[] = [
  {
    id: "privilege",
    label: t("Leo thang & Lạm quyền"),
    rules: ["H3", "H4", "H10"],
    summary: t("Tài khoản thường đòi token admin (H3), dùng lại phiên đã hủy (H4), ghi thẳng DB né Gateway (H10)."),
  },
  {
    id: "token",
    label: t("Đánh cắp / Giả mạo Token"),
    rules: ["H1", "H2", "H11", "H13"],
    summary: t("Sai khóa DPoP (H1), thiếu/lỗi proof (H2), phát lại DPoP (H11), giả mạo chữ ký / hạ cấp thuật toán (H13)."),
  },
  {
    id: "tamper",
    label: t("Xâm phạm Log Kiểm toán"),
    rules: ["H6"],
    summary: t("Đứt chuỗi băm SHA-256 hoặc lô Merkle ký số không khớp — dấu hiệu sửa xóa log trong DB (H6)."),
  },
  {
    id: "flood",
    label: t("Dò quét & Tấn công tràn"),
    rules: ["H5", "H8", "H12"],
    summary: t("Quá tải endpoint cấp token (H5), dò đường dẫn bí mật (H8), tự động khóa nguồn sau nhiều lần sai (H12)."),
  },
  {
    id: "other",
    label: t("Khác"),
    rules: ["H7", "H9", "H14", "H23"],
    summary: t("Từ chối bất thường (H7), sự kiện ngoài chuẩn (H9), tự duyệt thao tác nguy hiểm sau 30 phút (H14)."),
  },
];

export const DISPOSITION_OPTIONS: readonly { id: SocDisposition; label: string; hint: string }[] = [
  { id: "true_positive", label: t("Dương tính thật"), hint: t("Xác nhận có hành vi tấn công/vi phạm thật") },
  { id: "false_positive", label: t("Cảnh báo nhầm"), hint: t("Quy tắc kích hoạt nhầm trên lưu lượng hợp lệ") },
  { id: "benign", label: t("Lành tính"), hint: t("Hoạt động kiểm thử hoặc bảo trì được phê duyệt") },
  { id: "duplicate", label: t("Trùng lặp"), hint: t("Đã được ghi nhận và xử lý ở cảnh báo/hồ sơ khác") },
];

export function alertStatusLabel(status: SocAlertStatus | string): string {
  switch (status) {
    case "open": return t("Đang mở");
    case "triaged":
    case "acknowledged": return t("Đã sàng lọc");
    case "investigating": return t("Đang điều tra");
    case "resolved": return t("Đã xử lý");
    case "closed": return t("Đã đóng");
    default: return status;
  }
}

export function alertStatusTone(status: SocAlertStatus | string): Tone {
  switch (status) {
    case "open": return "warn";
    case "triaged":
    case "acknowledged":
    case "investigating": return "info";
    case "resolved": return "ok";
    case "closed": return "quiet";
    default: return "quiet";
  }
}

export function dispositionLabel(disposition: SocDisposition | string | null | undefined): string {
  switch (disposition) {
    case "true_positive": return t("Dương tính thật");
    case "false_positive": return t("Cảnh báo nhầm");
    case "benign": return t("Lành tính");
    case "duplicate": return t("Trùng lặp");
    default: return "—";
  }
}

export function formatDurationCompact(ms: number): string {
  const abs = Math.abs(ms);
  const mins = Math.max(1, Math.round(abs / 60_000));
  if (mins < 60) return t("{0} phút", mins);
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) return remMins > 0 ? t("{0}g {1}p", hours, remMins) : t("{0} giờ", hours);
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? t("{0}n {1}g", days, remHours) : t("{0} ngày", days);
}

interface EvidenceShape {
  count?: number;
  group?: string;
  guard_key?: string;
  first_seen?: string;
  last_seen?: string;
  request_ids?: string[];
  technique?: string;
  owasp?: string;
  window_seconds?: number;
}

function evidenceOf(item: SocAlertItem): EvidenceShape {
  return (item.evidence ?? {}) as EvidenceShape;
}

function slaState(
  createdAt: string,
  deadline: string | null,
  completedAt: string | null,
  breachedFlag: boolean,
  now: number,
): { tone: "ok" | "warn" | "alert" | "quiet"; text: string; pct: number } | null {
  if (!deadline) return null;
  const startMs = Date.parse(createdAt);
  const deadlineMs = Date.parse(deadline);
  if (Number.isNaN(deadlineMs)) return null;
  const totalWindow = Math.max(60_000, deadlineMs - (Number.isNaN(startMs) ? deadlineMs - 3_600_000 : startMs));
  const doneMs = completedAt ? Date.parse(completedAt) : null;
  const isBreached = breachedFlag || (doneMs !== null ? doneMs > deadlineMs : now > deadlineMs);

  if (doneMs !== null) {
    return {
      tone: isBreached ? "alert" : "ok",
      text: isBreached ? t("Trễ hạn") : t("Đạt hạn"),
      pct: 100,
    };
  }
  const remaining = deadlineMs - now;
  const elapsedPct = Math.max(4, Math.min(100, ((now - (deadlineMs - totalWindow)) / totalWindow) * 100));
  if (remaining < 0) {
    return {
      tone: "alert",
      text: t("Quá hạn {0}", formatDurationCompact(-remaining)),
      pct: 100,
    };
  }
  const nearDue = remaining / totalWindow <= 0.25;
  return {
    tone: nearDue ? "warn" : "quiet",
    text: t("Còn {0}", formatDurationCompact(remaining)),
    pct: elapsedPct,
  };
}

function CompactSlaBadge({ item, now }: { item: SocAlertItem; now: number }) {
  const showAck = item.status === "open";
  const info = showAck
    ? slaState(item.created_at, item.ack_sla_at, item.triaged_at ?? item.acknowledged_at, item.ack_sla_breached, now)
    : slaState(item.created_at, item.resolve_sla_at, item.resolved_at ?? item.closed_at, item.resolve_sla_breached, now);
  if (!info) return null;
  const prefix = showAck ? "Ack" : "Resolve";
  return (
    <Badge tone={info.tone}>
      <Clock size={11} aria-hidden="true" />
      <span>{prefix}: {info.text}</span>
    </Badge>
  );
}

function SlaProgressCard({
  title,
  hint,
  createdAt,
  deadline,
  completedAt,
  breached,
  now,
}: {
  title: string;
  hint: string;
  createdAt: string;
  deadline: string | null;
  completedAt: string | null;
  breached: boolean;
  now: number;
}) {
  const state = slaState(createdAt, deadline, completedAt, breached, now);
  if (!state) return null;
  const barColor =
    state.tone === "alert"
      ? "bg-[var(--q-sig)]"
      : state.tone === "warn"
        ? "bg-[var(--q-warn)]"
        : state.tone === "ok"
          ? "bg-[var(--q-ok)]"
          : "bg-[var(--q-info)]";

  return (
    <div
      className={`rounded-[12px] border p-3 ${
        state.tone === "alert"
          ? "border-[color-mix(in_srgb,var(--q-sig)_40%,transparent)] bg-[var(--q-sig-soft)]/55"
          : state.tone === "ok"
            ? "border-[color-mix(in_srgb,var(--q-ok)_30%,transparent)] bg-[var(--q-ok-soft)]/45"
            : "border-[var(--q-line)] bg-[var(--q-soft)]"
      }`}
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-[var(--q-ink)]">{title}</span>
        <Badge tone={state.tone}>{state.text}</Badge>
      </div>
      <p className="mt-0.5 text-xs text-[var(--q-muted)]">{hint}</p>
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--q-line)]" aria-hidden="true">
        <div
          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
          style={{ width: `${state.pct}%` }}
        />
      </div>
      {deadline ? (
        <p className="mt-1.5 font-mono text-xs text-[var(--q-muted)]">
          {completedAt ? t("Hoàn thành: {0}", time(completedAt)) : t("Hạn chót: {0}", time(deadline))}
        </p>
      ) : null}
    </div>
  );
}

function ResolvePanel({
  alert,
  busy,
  onSubmit,
  onCancel,
}: {
  alert: SocAlertItem;
  busy: boolean;
  onSubmit: (status: "resolved" | "closed", disposition: SocDisposition, note: string) => void;
  onCancel: () => void;
}) {
  const [targetStatus, setTargetStatus] = useState<"resolved" | "closed">("closed");
  const [disposition, setDisposition] = useState<SocDisposition>(alert.disposition ?? "true_positive");
  const [note, setNote] = useState(alert.resolution ?? "");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit(targetStatus, disposition, note.trim());
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-[12px] border border-[var(--q-line-strong)] bg-[var(--q-soft)] p-3.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-[var(--q-ink)]">{t("Kết luận & đóng cảnh báo")}</p>
        <div className="inline-flex rounded-[10px] border border-[var(--q-line)] bg-[var(--q-panel)] p-0.5" role="group" aria-label={t("Trạng thái đích")}>
          {(["resolved", "closed"] as const).map(st => (
            <button
              key={st}
              type="button"
              aria-pressed={targetStatus === st}
              onClick={() => setTargetStatus(st)}
              className={`min-h-11 cursor-pointer rounded-[8px] px-2.5 text-xs font-semibold transition-colors ${
                targetStatus === st
                  ? "bg-[var(--q-info-soft)] text-[var(--q-info-ink)]"
                  : "text-[var(--q-muted)] hover:text-[var(--q-ink)]"
              }`}
            >
              {st === "resolved" ? t("Đã xử lý") : t("Đã đóng")}
            </button>
          ))}
        </div>
      </div>

      <fieldset className="space-y-1.5">
        <legend className="text-xs font-semibold text-[var(--q-muted)]">{t("Phân loại kết luận")}</legend>
        <div className="grid grid-cols-2 gap-1.5">
          {DISPOSITION_OPTIONS.map(opt => {
            const active = disposition === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                title={opt.hint}
                onClick={() => setDisposition(opt.id)}
                className={`min-h-11 cursor-pointer rounded-[10px] border px-2.5 py-2 text-left text-xs font-semibold transition-colors ${
                  active
                    ? "border-[var(--q-info)] bg-[var(--q-info-soft)] text-[var(--q-info-ink)]"
                    : "border-[var(--q-line)] bg-[var(--q-panel)] text-[var(--q-ink)] hover:border-[var(--q-line-strong)]"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </fieldset>

      <label className="block text-xs">
        <span className="mb-1 block font-semibold text-[var(--q-muted)]">{t("Ghi chú xử lý")}</span>
        <input
          type="text"
          value={note}
          maxLength={500}
          placeholder={t("Mô tả ngắn nguyên nhân hoặc biện pháp đã áp dụng…")}
          onChange={e => setNote(e.target.value)}
          className="min-h-11 w-full rounded-[10px] border border-[var(--q-field-line)] bg-[var(--q-panel)] px-3 text-xs text-[var(--q-ink)]"
        />
      </label>

      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>{t("Hủy")}</Button>
        <Button type="submit" variant="primary" disabled={busy}>
          <CheckCircle2 size={14} aria-hidden="true" />
          {busy ? t("Đang cập nhật…") : targetStatus === "closed" ? t("Đóng cảnh báo") : t("Đánh dấu đã xử lý")}
        </Button>
      </div>
    </form>
  );
}

function AlertInspector({
  item,
  rule,
  members,
  blocked,
  own,
  busy,
  now,
  onTransition,
  onAssign,
  onBlock,
  onOpenCase,
  onCreateCase,
}: {
  item: SocAlertItem;
  rule: DetectionRule | undefined;
  members: SocAssigneeOption[];
  blocked: boolean;
  own: boolean;
  busy: boolean;
  now: number;
  onTransition: (status: SocAlertStatus, disposition?: SocDisposition, note?: string) => void;
  onAssign: (assigneeId: string | null) => void;
  onBlock: () => void;
  onOpenCase: (caseId: number) => void;
  onCreateCase: () => void;
}) {
  const [resolving, setResolving] = useState(false);
  const [copiedFp, setCopiedFp] = useState(false);

  useEffect(() => {
    setResolving(false);
    setCopiedFp(false);
  }, [item.id]);

  const evidence = evidenceOf(item);
  const isClosed = item.status === "resolved" || item.status === "closed";
  const stepIndex = item.status === "open" ? 0 : item.status === "triaged" ? 1 : item.status === "investigating" ? 2 : 3;

  const copyFingerprint = () => {
    if (!item.fingerprint) return;
    void navigator.clipboard?.writeText(item.fingerprint);
    setCopiedFp(true);
    setTimeout(() => setCopiedFp(false), 1800);
  };

  return (
    <Card className="space-y-4">
      {/* Header */}
      <div className="space-y-2 border-b border-[var(--q-line)] pb-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={severityTone(item.severity)} mark>{severityLabel(item.severity)}</Badge>
          <span className="rounded-[8px] border border-[var(--q-line)] bg-[var(--q-soft)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--q-ink)]">
            {item.rule_id}
          </span>
          <Badge tone={alertStatusTone(item.status)}>{alertStatusLabel(item.status)}</Badge>
          {item.disposition ? <Badge tone="quiet">{dispositionLabel(item.disposition)}</Badge> : null}
          {item.reopen_count > 0 ? <Badge tone="warn">{t("Mở lại {0} lần", item.reopen_count)}</Badge> : null}
          {blocked ? <Badge tone="alert">{t("Đã chặn")}</Badge> : null}
        </div>
        <h2 className="text-base font-semibold leading-6 text-[var(--q-ink)]">{item.title}</h2>
        <p className="text-xs leading-5 text-[var(--q-muted)]">
          {ruleSummary(item.rule_id, rule?.description)}
        </p>
      </div>

      {/* 4-Step Interactive Lifecycle Stepper */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-[var(--q-muted)]">{t("Tiến trình xử lý cảnh báo")}</h3>
          {isClosed ? (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => onTransition("investigating", undefined, t("Mở lại điều tra"))}
            >
              <RotateCcw size={14} aria-hidden="true" />
              {t("Mở lại điều tra")}
            </Button>
          ) : null}
        </div>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4" role="group" aria-label={t("Chuyển bước xử lý cảnh báo")}>
          {[
            { id: "open" as const, idx: 0, label: t("1. Mở") },
            { id: "triaged" as const, idx: 1, label: t("2. Sàng lọc") },
            { id: "investigating" as const, idx: 2, label: t("3. Điều tra") },
            { id: "closed" as const, idx: 3, label: t("4. Kết thúc") },
          ].map(step => {
            const current = stepIndex === step.idx;
            const passed = stepIndex > step.idx;
            return (
              <button
                key={step.id}
                type="button"
                disabled={busy || (current && step.id !== "closed")}
                aria-current={current ? "step" : undefined}
                onClick={() => {
                  if (step.id === "closed") {
                    if (!isClosed) setResolving(v => !v);
                  } else {
                    setResolving(false);
                    onTransition(step.id);
                  }
                }}
                className={`min-h-11 cursor-pointer rounded-[10px] border px-2.5 text-xs font-semibold transition-colors disabled:cursor-default ${
                  current
                    ? isClosed
                      ? "border-[var(--q-ok)] bg-[var(--q-ok-soft)] text-[var(--q-ok-ink)]"
                      : "border-[var(--q-info)] bg-[var(--q-info-soft)] text-[var(--q-info-ink)]"
                    : passed
                      ? "border-[var(--q-line)] bg-[var(--q-soft)] text-[var(--q-ink)] hover:border-[var(--q-line-strong)]"
                      : "border-[var(--q-line)] bg-[var(--q-panel)] text-[var(--q-muted)] hover:border-[var(--q-line-strong)] hover:text-[var(--q-ink)]"
                }`}
              >
                {passed ? "✓ " : ""}{step.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Inline 1-tap Resolution Panel */}
      {resolving && !isClosed ? (
        <ResolvePanel
          alert={item}
          busy={busy}
          onCancel={() => setResolving(false)}
          onSubmit={(status, disposition, note) => {
            onTransition(status, disposition, note || undefined);
            setResolving(false);
          }}
        />
      ) : null}

      {/* Dual SLA Progress Cards */}
      <div className="grid gap-2.5 sm:grid-cols-2">
        <SlaProgressCard
          title={t("Hạn tiếp nhận (Ack SLA)")}
          hint={t("Thời hạn xác nhận & phân công")}
          createdAt={item.created_at}
          deadline={item.ack_sla_at}
          completedAt={item.triaged_at ?? item.acknowledged_at}
          breached={item.ack_sla_breached}
          now={now}
        />
        <SlaProgressCard
          title={t("Hạn xử lý (Resolve SLA)")}
          hint={t("Thời hạn khắc phục hoặc đóng")}
          createdAt={item.created_at}
          deadline={item.resolve_sla_at}
          completedAt={item.resolved_at ?? item.closed_at}
          breached={item.resolve_sla_breached}
          now={now}
        />
      </div>

      {/* Assignment, Case Link & Containment */}
      <div className="grid gap-2.5 border-y border-[var(--q-line)] py-3.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <label className="block text-xs">
          <span className="mb-1 flex items-center gap-1 font-semibold text-[var(--q-muted)]">
            <UserCheck size={13} aria-hidden="true" />
            {t("Người phụ trách")}
          </span>
          <select
            aria-label={t("Phân công cảnh báo #{0}", item.id)}
            disabled={busy}
            value={item.assignee_id ?? ""}
            onChange={e => onAssign(e.target.value || null)}
            className="min-h-11 w-full rounded-[10px] border border-[var(--q-field-line)] bg-[var(--q-soft)] px-3 text-xs font-semibold text-[var(--q-ink)]"
          >
            <option value="">{t("Chưa gán")}</option>
            {members.map(m => (
              <option key={m.user_id} value={m.user_id}>
                {m.display_name || m.username || short(m.user_id, 10)} ({m.role})
              </option>
            ))}
          </select>
        </label>

        <div className="flex flex-wrap gap-2">
          {item.case_id && item.case_code ? (
            <Button variant="secondary" onClick={() => onOpenCase(item.case_id!)}>
              <FolderKanban size={14} aria-hidden="true" />
              <span>{t("Mở hồ sơ {0}", item.case_code)}</span>
              <ArrowRight size={13} aria-hidden="true" />
            </Button>
          ) : (
            <Button variant="secondary" disabled={busy} onClick={onCreateCase}>
              <FolderPlus size={14} aria-hidden="true" />
              {t("Tạo hồ sơ sự cố")}
            </Button>
          )}

          {!isClosed && !resolving ? (
            <Button variant="primary" disabled={busy} onClick={() => setResolving(true)}>
              <CheckCircle2 size={14} aria-hidden="true" />
              {t("Xử lý / Đóng…")}
            </Button>
          ) : null}

          {evidence.guard_key && !blocked ? (
            own ? (
              <span className="inline-flex min-h-11 items-center text-xs text-[var(--q-muted)]">
                {t("Trùng địa chỉ trình duyệt hiện tại: không tự chặn tại đây.")}
              </span>
            ) : (
              <Button variant="danger" disabled={busy} onClick={onBlock}>
                <Ban size={14} aria-hidden="true" />
                {t("Chặn 15 phút")}
              </Button>
            )
          ) : null}
        </div>
      </div>

      {/* Structured Operational Evidence */}
      <div className="space-y-3">
        <h3 className="text-xs font-semibold text-[var(--q-muted)]">{t("Bằng chứng & ngữ cảnh phát hiện")}</h3>
        <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
          <div className="rounded-[10px] border border-[var(--q-line)] bg-[var(--q-soft)] px-3 py-2">
            <dt className="text-[var(--q-muted)]">{t("Độ tin cậy")}</dt>
            <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[var(--q-ink)]">
              {Math.round(Number(item.confidence) * 100)}%
            </dd>
          </div>
          {evidence.count !== undefined ? (
            <div className="rounded-[10px] border border-[var(--q-line)] bg-[var(--q-soft)] px-3 py-2">
              <dt className="text-[var(--q-muted)]">{t("Số sự kiện")}</dt>
              <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[var(--q-ink)]">
                {number(evidence.count, 0)}
              </dd>
            </div>
          ) : null}
          <div className="rounded-[10px] border border-[var(--q-line)] bg-[var(--q-soft)] px-3 py-2">
            <dt className="text-[var(--q-muted)]">{t("Phát hiện lúc")}</dt>
            <dd className="mt-0.5 text-xs font-semibold text-[var(--q-ink)]">
              <When value={item.created_at} now={now} />
            </dd>
          </div>
          {evidence.group ? (
            <div className="col-span-2 rounded-[10px] border border-[var(--q-line)] bg-[var(--q-soft)] px-3 py-2 sm:col-span-1">
              <dt className="text-[var(--q-muted)]">{t("Thực thể nguồn")}</dt>
              <dd className="mt-0.5 truncate font-mono text-xs font-semibold text-[var(--q-ink)]" title={evidence.group}>
                {short(evidence.group, 22)}
              </dd>
            </div>
          ) : null}
          {(evidence.technique || evidence.owasp) ? (
            <div className="col-span-2 rounded-[10px] border border-[var(--q-line)] bg-[var(--q-soft)] px-3 py-2">
              <dt className="text-[var(--q-muted)]">{t("Ánh xạ chuẩn bảo mật")}</dt>
              <dd className="mt-0.5 font-mono text-xs font-semibold text-[var(--q-ink)]">
                {[evidence.technique && `ATT&CK ${evidence.technique}`, evidence.owasp && `OWASP ${evidence.owasp}`].filter(Boolean).join(" · ")}
              </dd>
            </div>
          ) : null}
        </dl>

        {evidence.request_ids?.length ? (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-[var(--q-muted)]">{t("Truy vết yêu cầu:")}</span>
            {evidence.request_ids.slice(0, 4).map(id => (
              <Link
                key={id}
                to={`/crypto/telemetry?request=${encodeURIComponent(id)}`}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-[10px] border border-[color-mix(in_srgb,var(--q-info)_35%,var(--q-line))] bg-[var(--q-info-soft)]/60 px-3 font-mono text-xs font-semibold text-[var(--q-info-ink)] transition-colors hover:bg-[var(--q-info-soft)]"
              >
                <Search size={12} aria-hidden="true" />
                {short(id, 18)}
              </Link>
            ))}
          </div>
        ) : null}

        {item.resolution ? (
          <div className="rounded-[10px] border border-[var(--q-line)] bg-[var(--q-soft)] px-3 py-2.5 text-xs">
            <span className="font-semibold text-[var(--q-muted)]">{t("Ghi chú xử lý gần nhất:")} </span>
            <span className="text-[var(--q-ink)]">{item.resolution}</span>
          </div>
        ) : null}

        {/* Progressive disclosure: raw fingerprint & evidence JSON */}
        <details className="rounded-[10px] border border-[var(--q-line)] bg-[var(--q-soft)]/60 px-3">
          <summary className="list-item min-h-11 cursor-pointer py-3 text-xs font-semibold text-[var(--q-muted)] hover:text-[var(--q-ink)]">
            {t("Chi tiết kỹ thuật (Fingerprint & JSON)")}
          </summary>
          <div className="space-y-2.5 pb-3">
            {item.fingerprint ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--q-line)] bg-[var(--q-panel)] px-2.5 py-1.5 text-xs">
                <div className="min-w-0 flex-1">
                  <span className="mr-1.5 font-semibold text-[var(--q-muted)]">Fingerprint:</span>
                  <Mono>{item.fingerprint}</Mono>
                </div>
                <Button variant="ghost" onClick={copyFingerprint}>
                  {copiedFp ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                  {copiedFp ? t("Đã sao chép") : t("Sao chép")}
                </Button>
              </div>
            ) : null}
            <Json value={item.evidence} />
          </div>
        </details>
      </div>
    </Card>
  );
}

export function AlertQueue({
  api,
  onOpenCase,
}: {
  api: CryptoConsoleApi;
  onOpenCase: (caseId: number) => void;
}) {
  const client = useQueryClient();
  const { org } = useSocOrg();
  const [params, setParams] = useSearchParams();
  const [statusFilter, setStatusFilter] = useState<QueueFilter>("active");
  const [severityFilter, setSeverityFilter] = useState<string>("all");
  const [assigneeFilter, setAssigneeFilter] = useState<string>("all");
  const [slaFilter, setSlaFilter] = useState<string>("all");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [activeAlertId, setActiveAlertId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const now = useNow(15_000);

  const rawLane = params.get("lane") as ThreatLaneId | null;
  const lane: ThreatLane = rawLane && THREAT_LANES.some(l => l.id === rawLane) ? rawLane : "all";
  const setLane = (next: ThreatLane) => {
    const updated = new URLSearchParams(params);
    if (next === "all") updated.delete("lane");
    else updated.set("lane", next);
    setParams(updated, { replace: true });
  };

  const queue = useQuery({
    queryKey: key("soc-alert-queue", org, statusFilter, severityFilter, assigneeFilter, slaFilter),
    queryFn: () => api.socAlertQueue!({
      org,
      status: statusFilter,
      severity: severityFilter === "all" ? undefined : severityFilter,
      assignee: assigneeFilter === "all" ? undefined : assigneeFilter,
      sla: slaFilter === "all" ? undefined : slaFilter,
      limit: 200,
    }),
    enabled: Boolean(api.socAlertQueue),
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
  });

  const guard = useQuery({ queryKey: key("guard"), queryFn: () => api.guard() });
  const me = useQuery({ queryKey: key("me"), queryFn: () => api.me() });
  const socJobs = useQuery({
    queryKey: key("soc-jobs", org),
    queryFn: () => api.socJobs!(org),
    enabled: Boolean(api.socJobs),
  });

  const refresh = () => {
    void client.invalidateQueries({ queryKey: key("soc-alert-queue") });
    void client.invalidateQueries({ queryKey: key("soc-cases") });
    void client.invalidateQueries({ queryKey: key("detections") });
    void client.invalidateQueries({ queryKey: key("overview") });
  };

  const runNow = useMutation({
    mutationFn: () => (api.runSocHunts ? api.runSocHunts(org) : api.sweepDetections()),
    onSuccess: result => {
      markDemo("detect");
      client.setQueryData(key("sweep"), result);
      refreshAfterSweep(client, result);
      refresh();
      setFeedback(t("Đã quét xong H1–H14: {0} cảnh báo mới, {1} cập nhật.", result.inserted, result.updated));
    },
  });

  const updateAlert = useMutation({
    mutationFn: ({ id, status, disposition, assigneeId, clearAssignee, note }: {
      id: number;
      status?: SocAlertStatus;
      disposition?: SocDisposition;
      assigneeId?: string | null;
      clearAssignee?: boolean;
      note?: string;
    }) => api.socUpdateAlert!(id, {
      org,
      ...(status ? { status } : {}),
      ...(disposition ? { disposition } : {}),
      ...(clearAssignee ? { clear_assignee: true } : assigneeId !== undefined ? { assignee_id: assigneeId } : {}),
      ...(note ? { note } : {}),
    }),
    onSuccess: (_res, vars) => {
      markDemo("detect");
      refresh();
      if (vars.status) {
        setFeedback(t("Đã chuyển cảnh báo #{0} sang «{1}» và ghi chuỗi Audit.", vars.id, alertStatusLabel(vars.status)));
      } else {
        setFeedback(t("Đã cập nhật người phụ trách cho cảnh báo #{0}.", vars.id));
      }
    },
  });

  const createCase = useMutation({
    mutationFn: ({ title, severity, alertIds }: { title: string; severity: SocSeverity; alertIds: number[] }) =>
      api.socCreateCase!({ org, title, severity, alert_ids: alertIds }),
    onSuccess: created => {
      setSelected(new Set());
      refresh();
      onOpenCase(created.id);
    },
  });

  const block = useMutation({
    mutationFn: (item: SocAlertItem) => api.block(evidenceOf(item).guard_key!, 900, `detection ${item.rule_id} #${item.id}`.slice(0, 80)),
    onSuccess: (_res, item) => {
      markDemo("detect");
      void client.invalidateQueries({ queryKey: key("guard") });
      setFeedback(t("Đã chặn nguồn của cảnh báo #{0} trong 15 phút tại Edge Guard.", item.id));
    },
  });

  const activeLaneRules = lane === "all" ? null : new Set(THREAT_LANES.find(l => l.id === lane)?.rules ?? []);
  const shownItems = queue.data
    ? (activeLaneRules ? queue.data.items.filter(item => activeLaneRules.has(item.rule_id)) : queue.data.items)
    : [];

  useEffect(() => {
    if (!shownItems.length) {
      setActiveAlertId(null);
      return;
    }
    if (activeAlertId === null || !shownItems.some(i => i.id === activeAlertId)) {
      setActiveAlertId(shownItems[0].id);
    }
  }, [shownItems, activeAlertId]);

  if (queue.isPending) return <Loading />;
  if (queue.error) return <QueryError error={queue.error} retry={() => void queue.refetch()} />;
  if (!queue.data) return null;

  const data = queue.data;
  const rules = new Map(data.rules.map(r => [r.id, r]));
  const blockedKeys = new Set((guard.data?.items ?? []).map(b => b.key));
  const busy = updateAlert.isPending || createCase.isPending || block.isPending;
  const failure = updateAlert.error ?? createCase.error ?? block.error ?? runNow.error;
  const tickJob = socJobs.data?.items.find(j => j.name === `hunts:${org}`) ?? socJobs.data?.items.find(j => j.name === "soc-tick");
  const totalSlaBreached = data.counts.ack_sla_breached + data.counts.resolve_sla_breached;
  const hasActiveFacet = lane !== "all" || severityFilter !== "all" || assigneeFilter !== "all" || slaFilter !== "all";
  const activeAlert = shownItems.find(i => i.id === activeAlertId) ?? shownItems[0] ?? null;

  // Resolve current user's member ID for 1-click "Tiếp nhận"
  const selfMember = data.members.find(m => m.role === "owner") ?? data.members[0] ?? null;

  const toggle = (id: number, on: boolean) => setSelected(current => {
    const next = new Set(current);
    if (on) next.add(id); else next.delete(id);
    return next;
  });

  const createFromSelected = () => {
    const picked = shownItems.filter(i => selected.has(i.id));
    if (!picked.length) return;
    const rank: Record<SocSeverity, number> = { critical: 4, high: 3, medium: 2, low: 1 };
    const top = [...picked].sort((a, b) => rank[b.severity] - rank[a.severity])[0];
    createCase.mutate({
      title: picked.length === 1 ? `${top.rule_id}: ${top.title}` : t("Sự cố gồm {0} cảnh báo ({1})", picked.length, top.rule_id),
      severity: top.severity,
      alertIds: picked.map(i => i.id),
    });
  };

  const resetFilters = () => {
    setLane("all");
    setSeverityFilter("all");
    setAssigneeFilter("all");
    setSlaFilter("all");
  };

  return (
    <div className="space-y-3.5">
      {/* Tier 1: Compact KPI Strip + Integrated Live Sweep Bar */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[var(--q-line)] bg-[var(--q-panel)] px-3.5 py-2 shadow-[var(--q-shadow)]">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
            <span className="soc-live-dot shrink-0" aria-hidden="true" />
            <span className="font-semibold text-[var(--q-ink)]">
              {tickJob?.last_ok_at
                ? <>{t("Quét liên tục máy chủ")} · <When value={tickJob.last_ok_at} now={now} /></>
                : t("Quét liên tục máy chủ (pg_cron)")}
            </span>
            <span className="hidden text-[var(--q-muted)] md:inline">
              · {t("Tự động chạy H1–H14 mỗi phút và tự gom nhóm hồ sơ sự cố.")}
            </span>
          </div>
          <Button variant="secondary" disabled={runNow.isPending} onClick={() => runNow.mutate()}>
            <ScanSearch size={14} className={runNow.isPending ? "animate-pulse" : ""} aria-hidden="true" />
            {runNow.isPending ? t("Đang quét…") : t("Quét H1–H14 ngay")}
          </Button>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          <button
            type="button"
            onClick={() => { setStatusFilter("active"); resetFilters(); }}
            className="min-h-11 cursor-pointer rounded-[14px] border border-[var(--q-line)] bg-[var(--q-panel)] px-3.5 py-2.5 text-left shadow-[var(--q-shadow)] transition-colors hover:border-[var(--q-line-strong)]"
          >
            <div className="text-xs font-medium text-[var(--q-muted)]">{t("Cần xử lý")}</div>
            <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[var(--q-ink)]">{data.counts.active}</div>
          </button>

          <button
            type="button"
            onClick={() => { setStatusFilter("active"); setSeverityFilter("critical"); }}
            className={`min-h-11 cursor-pointer rounded-[14px] border px-3.5 py-2.5 text-left shadow-[var(--q-shadow)] transition-colors ${
              data.counts.critical_open > 0
                ? "border-[color-mix(in_srgb,var(--q-sig)_45%,transparent)] bg-[var(--q-sig-soft)]/70"
                : "border-[var(--q-line)] bg-[var(--q-panel)] hover:border-[var(--q-line-strong)]"
            }`}
          >
            <div className={`text-xs font-medium ${data.counts.critical_open > 0 ? "text-[var(--q-sig-ink)]" : "text-[var(--q-muted)]"}`}>
              {t("Nghiêm trọng")}
            </div>
            <div className={`mt-0.5 font-mono text-lg font-bold tabular-nums ${data.counts.critical_open > 0 ? "text-[var(--q-sig-ink)]" : "text-[var(--q-ink)]"}`}>
              {data.counts.critical_open}
            </div>
          </button>

          <button
            type="button"
            onClick={() => { setStatusFilter("open"); setSlaFilter("breached"); }}
            className={`min-h-11 cursor-pointer rounded-[14px] border px-3.5 py-2.5 text-left shadow-[var(--q-shadow)] transition-colors ${
              data.counts.ack_sla_breached > 0
                ? "border-[color-mix(in_srgb,var(--q-sig)_45%,transparent)] bg-[var(--q-sig-soft)]/70"
                : "border-[var(--q-line)] bg-[var(--q-panel)] hover:border-[var(--q-line-strong)]"
            }`}
          >
            <div className={`text-xs font-medium ${data.counts.ack_sla_breached > 0 ? "text-[var(--q-sig-ink)]" : "text-[var(--q-muted)]"}`}>
              {t("Quá hạn Ack SLA")}
            </div>
            <div className={`mt-0.5 font-mono text-lg font-bold tabular-nums ${data.counts.ack_sla_breached > 0 ? "text-[var(--q-sig-ink)]" : "text-[var(--q-ink)]"}`}>
              {data.counts.ack_sla_breached}
            </div>
          </button>

          <button
            type="button"
            onClick={() => { setStatusFilter("active"); setSlaFilter("breached"); }}
            className={`min-h-11 cursor-pointer rounded-[14px] border px-3.5 py-2.5 text-left shadow-[var(--q-shadow)] transition-colors ${
              data.counts.resolve_sla_breached > 0
                ? "border-[color-mix(in_srgb,var(--q-warn)_45%,transparent)] bg-[var(--q-warn-soft)]/70"
                : "border-[var(--q-line)] bg-[var(--q-panel)] hover:border-[var(--q-line-strong)]"
            }`}
          >
            <div className={`text-xs font-medium ${data.counts.resolve_sla_breached > 0 ? "text-[var(--q-warn-ink)]" : "text-[var(--q-muted)]"}`}>
              {t("Quá hạn Resolve SLA")}
            </div>
            <div className={`mt-0.5 font-mono text-lg font-bold tabular-nums ${data.counts.resolve_sla_breached > 0 ? "text-[var(--q-warn-ink)]" : "text-[var(--q-ink)]"}`}>
              {data.counts.resolve_sla_breached}
            </div>
          </button>

          <button
            type="button"
            onClick={() => { setStatusFilter("active"); setAssigneeFilter("unassigned"); }}
            className={`col-span-2 min-h-11 cursor-pointer rounded-[14px] border px-3.5 py-2.5 text-left shadow-[var(--q-shadow)] transition-colors sm:col-span-1 ${
              data.counts.unassigned > 0
                ? "border-[color-mix(in_srgb,var(--q-warn)_38%,var(--q-line))] bg-[var(--q-warn-soft)]/45"
                : "border-[var(--q-line)] bg-[var(--q-panel)] hover:border-[var(--q-line-strong)]"
            }`}
          >
            <div className={`text-xs font-medium ${data.counts.unassigned > 0 ? "text-[var(--q-warn-ink)]" : "text-[var(--q-muted)]"}`}>
              {t("Chưa phân công")}
            </div>
            <div className={`mt-0.5 font-mono text-lg font-bold tabular-nums ${data.counts.unassigned > 0 ? "text-[var(--q-warn-ink)]" : "text-[var(--q-ink)]"}`}>
              {data.counts.unassigned}
            </div>
          </button>
        </div>
      </div>

      {/* Tier 2: Unified Filter Toolbar */}
      <div className="space-y-2.5 rounded-[14px] border border-[var(--q-line)] bg-[var(--q-panel)] p-3 shadow-[var(--q-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <Tabs<QueueFilter>
            label={t("Trạng thái cảnh báo")}
            value={statusFilter}
            panelId="soc-alert-queue-panel"
            onChange={value => { setStatusFilter(value); setSelected(new Set()); }}
            tabs={[
              { id: "active", label: t("Cần xử lý"), count: data.counts.active },
              { id: "open", label: t("Đang mở"), count: data.counts.open },
              { id: "triaged", label: t("Đã sàng lọc"), count: data.counts.triaged },
              { id: "investigating", label: t("Đang điều tra"), count: data.counts.investigating },
              { id: "resolved", label: t("Đã xử lý"), count: data.counts.resolved },
              { id: "closed", label: t("Đã đóng"), count: data.counts.closed },
              { id: "all", label: t("Tất cả"), count: data.counts.total },
            ]}
          />
          {selected.size > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" disabled={busy} onClick={createFromSelected}>
                <FolderPlus size={14} aria-hidden="true" />
                {t("Gom {0} cảnh báo thành hồ sơ", selected.size)}
              </Button>
              <Button variant="ghost" onClick={() => setSelected(new Set())}>{t("Bỏ chọn")}</Button>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--q-line)] pt-2.5">
          <div role="group" aria-label={t("Nhóm hành vi tấn công")} className="flex flex-wrap gap-1.5">
            <button
              type="button"
              aria-pressed={lane === "all"}
              onClick={() => setLane("all")}
              className={`min-h-11 cursor-pointer rounded-full border px-3 text-xs font-semibold tabular-nums transition-colors ${
                lane === "all"
                  ? "border-[var(--q-info)] bg-[var(--q-info-soft)] text-[var(--q-info-ink)]"
                  : "border-[var(--q-line)] bg-[var(--q-soft)] text-[var(--q-muted)] hover:border-[var(--q-line-strong)] hover:text-[var(--q-ink)]"
              }`}
            >
              {t("Tất cả ({0})", data.items.length)}
            </button>
            {THREAT_LANES.map(item => {
              const hitCount = data.items.filter(d => item.rules.includes(d.rule_id)).length;
              const active = lane === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setLane(item.id)}
                  className={`min-h-11 cursor-pointer rounded-full border px-3 text-xs font-semibold tabular-nums transition-colors ${
                    active
                      ? "border-[var(--q-info)] bg-[var(--q-info-soft)] text-[var(--q-info-ink)]"
                      : "border-[var(--q-line)] bg-[var(--q-soft)] text-[var(--q-muted)] hover:border-[var(--q-line-strong)] hover:text-[var(--q-ink)]"
                  }`}
                >
                  {item.label} ({hitCount})
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={t("Lọc mức độ")}
              value={severityFilter}
              onChange={e => setSeverityFilter(e.target.value)}
              className="min-h-11 rounded-[10px] border border-[var(--q-line-strong)] bg-[var(--q-soft)] px-2.5 text-xs font-semibold text-[var(--q-ink)]"
            >
              <option value="all">{t("Mọi mức độ")}</option>
              <option value="critical">{t("Nghiêm trọng")}</option>
              <option value="high">{t("Cao")}</option>
              <option value="medium">{t("Trung bình")}</option>
              <option value="low">{t("Thấp")}</option>
            </select>
            <select
              aria-label={t("Lọc phụ trách")}
              value={assigneeFilter}
              onChange={e => setAssigneeFilter(e.target.value)}
              className="min-h-11 rounded-[10px] border border-[var(--q-line-strong)] bg-[var(--q-soft)] px-2.5 text-xs font-semibold text-[var(--q-ink)]"
            >
              <option value="all">{t("Mọi phụ trách")}</option>
              <option value="me">{t("Giao cho tôi")}</option>
              <option value="unassigned">{t("Chưa gán")}</option>
              {data.members.map(m => (
                <option key={m.user_id} value={m.user_id}>
                  {m.display_name || m.username || short(m.user_id, 10)}
                </option>
              ))}
            </select>
            <select
              aria-label={t("Lọc trạng thái SLA")}
              value={slaFilter}
              onChange={e => setSlaFilter(e.target.value)}
              className="min-h-11 rounded-[10px] border border-[var(--q-line-strong)] bg-[var(--q-soft)] px-2.5 text-xs font-semibold text-[var(--q-ink)]"
            >
              <option value="all">{t("Mọi trạng thái SLA")}</option>
              <option value="breached">{t("Vi phạm SLA ({0})", totalSlaBreached)}</option>
              <option value="ok">{t("Trong hạn SLA")}</option>
            </select>
            {hasActiveFacet ? (
              <Button variant="ghost" onClick={resetFilters}>
                <X size={13} aria-hidden="true" />
                {t("Đặt lại")}
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {/* Inline Feedback / Error Banner */}
      {failure ? <FeedbackBanner tone="alert" message={errorText(failure)} /> : null}
      {feedback && !failure ? <FeedbackBanner tone="ok" message={feedback} onDismiss={() => setFeedback(null)} /> : null}

      {/* SOC Triage Split-View */}
      <div
        id="soc-alert-queue-panel"
        role="tabpanel"
        className="grid gap-4 lg:grid-cols-[minmax(20rem,0.92fr)_minmax(0,1.28fr)] lg:items-start"
      >
        {/* Left: Compact Scannable Queue */}
        <section aria-label={t("Danh sách hàng đợi cảnh báo")} className="min-w-0 space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--q-muted)]">
              {t("Hàng đợi ({0})", shownItems.length)}
            </h2>
            {shownItems.length > 0 ? (
              <span className="text-xs text-[var(--q-muted)]">{t("Chọn 1 mục để điều tra")}</span>
            ) : null}
          </div>

          {!shownItems.length ? (
            <Card>
              <div className="flex items-start gap-3 py-2 text-xs text-[var(--q-muted)]">
                <ShieldAlert size={18} className="mt-0.5 shrink-0 text-[var(--q-ok-ink)]" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="font-semibold text-[var(--q-ink)]">{t("Không có cảnh báo nào khớp bộ lọc hiện tại.")}</p>
                  <p>{t("Thử chuyển sang tab «Tất cả» hoặc đặt lại bộ lọc để xem các cảnh báo đã xử lý.")}</p>
                </div>
              </div>
            </Card>
          ) : (
            <ul className="space-y-2">
              {shownItems.map(item => {
                const isSelected = activeAlert?.id === item.id;
                const isClosed = item.status === "resolved" || item.status === "closed";
                const railColor = isClosed
                  ? "border-l-[var(--q-line-strong)]"
                  : item.severity === "critical" || item.ack_sla_breached || item.resolve_sla_breached
                    ? "border-l-[var(--q-sig)]"
                    : item.severity === "high"
                      ? "border-l-[var(--q-warn)]"
                      : item.severity === "medium"
                        ? "border-l-[var(--q-info)]"
                        : "border-l-[var(--q-line-strong)]";

                return (
                  <li
                    key={item.id}
                    className={`rounded-[14px] border border-l-4 ${railColor} transition-all ${
                      isSelected
                        ? "border-[var(--q-info)] bg-[var(--q-info-soft)]/35 shadow-[var(--q-shadow-hover)]"
                        : "border-[var(--q-line)] bg-[var(--q-panel)] shadow-[var(--q-shadow)] hover:border-[var(--q-line-strong)]"
                    }`}
                  >
                    <div className="flex items-start gap-1.5 p-3">
                      <label className="mt-0.5 inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-[8px] hover:bg-[var(--q-hover)]">
                        <input
                          type="checkbox"
                          checked={selected.has(item.id)}
                          onChange={e => toggle(item.id, e.target.checked)}
                          aria-label={t("Chọn cảnh báo {0}", item.rule_id)}
                          className="size-4 accent-[var(--q-info)]"
                        />
                      </label>

                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          aria-current={isSelected ? "true" : undefined}
                          onClick={() => setActiveAlertId(item.id)}
                          className="w-full min-h-11 cursor-pointer rounded-[8px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--q-info)]"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone={severityTone(item.severity)} mark>{severityLabel(item.severity)}</Badge>
                            <span className="rounded-[6px] border border-[var(--q-line)] bg-[var(--q-soft)] px-1.5 py-0.5 font-mono text-xs font-semibold text-[var(--q-ink)]">
                              {item.rule_id}
                            </span>
                            <CompactSlaBadge item={item} now={now} />
                          </div>

                          <p className="mt-1.5 line-clamp-2 text-sm font-semibold leading-5 text-[var(--q-ink)]">
                            {item.title}
                          </p>

                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--q-muted)]">
                            <span className="font-semibold text-[var(--q-ink)]">{alertStatusLabel(item.status)}</span>
                            <span>·</span>
                            <span>{item.assignee_name || item.assignee_username || t("Chưa gán")}</span>
                            {item.case_code ? (
                              <>
                                <span>·</span>
                                <span className="font-mono font-semibold text-[var(--q-info-ink)]">{item.case_code}</span>
                              </>
                            ) : null}
                            <span className="ml-auto font-mono"><When value={item.created_at} now={now} /></span>
                          </div>
                        </button>

                        {item.status === "open" ? (
                          <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-[var(--q-line)]/70 pt-2">
                            <Button
                              variant="secondary"
                              disabled={busy}
                              onClick={() => {
                                setActiveAlertId(item.id);
                                updateAlert.mutate({
                                  id: item.id,
                                  status: "triaged",
                                  ...(item.assignee_id ? {} : selfMember ? { assigneeId: selfMember.user_id } : {}),
                                });
                              }}
                            >
                              <Check size={14} aria-hidden="true" />
                              {t("Tiếp nhận")}
                            </Button>
                            {item.case_id && item.case_code ? (
                              <Button variant="ghost" onClick={() => onOpenCase(item.case_id!)}>
                                {item.case_code}
                              </Button>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Right: Sticky Alert Inspector */}
        <section aria-label={t("Chi tiết và xử lý cảnh báo")} className="min-w-0 lg:sticky lg:top-20">
          {activeAlert ? (
            <AlertInspector
              item={activeAlert}
              rule={rules.get(activeAlert.rule_id)}
              members={data.members}
              blocked={Boolean(evidenceOf(activeAlert).guard_key && blockedKeys.has(evidenceOf(activeAlert).guard_key!))}
              own={Boolean(me.data?.guard_key && evidenceOf(activeAlert).guard_key === me.data.guard_key)}
              busy={busy}
              now={now}
              onTransition={(status, disposition, note) => updateAlert.mutate({ id: activeAlert.id, status, disposition, note })}
              onAssign={assigneeId => updateAlert.mutate({ id: activeAlert.id, assigneeId, clearAssignee: assigneeId === null })}
              onBlock={() => block.mutate(activeAlert)}
              onOpenCase={onOpenCase}
              onCreateCase={() => createCase.mutate({
                title: `${activeAlert.rule_id}: ${activeAlert.title}`,
                severity: activeAlert.severity,
                alertIds: [activeAlert.id],
              })}
            />
          ) : (
            <Card>
              <div className="flex items-center gap-2.5 py-4 text-xs text-[var(--q-muted)]">
                <ShieldAlert size={18} aria-hidden="true" />
                <span>{t("Chọn một cảnh báo ở danh sách bên trái để xem đầy đủ SLA, bằng chứng và thao tác xử lý.")}</span>
              </div>
            </Card>
          )}
        </section>
      </div>
    </div>
  );
}
