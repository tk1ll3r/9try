import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Ban, CheckCircle2, Clock, FolderPlus, RotateCcw, ScanSearch, Search, UserCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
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
import { markDemo } from "../application/demoProgress";
import { refreshAfterSweep, useNow, useSocOrg } from "./live";
import { Badge, Button, Card, Json, Loading, Mono, QueryError, Tabs, When, errorText, key, number, severityTone, short } from "./ui";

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

const SEVERITIES: SocSeverity[] = ["critical", "high", "medium", "low"];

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

export function dispositionLabel(disposition: SocDisposition | string | null | undefined): string {
  switch (disposition) {
    case "true_positive": return t("Dương tính thật (TP)");
    case "false_positive": return t("Dương tính giả (FP)");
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

function SlaPill({
  label,
  deadline,
  completedAt,
  breached,
  now,
}: {
  label: string;
  deadline: string | null;
  completedAt: string | null;
  breached: boolean;
  now: number;
}) {
  if (!deadline) return null;
  const deadlineMs = Date.parse(deadline);
  if (Number.isNaN(deadlineMs)) return null;

  const doneMs = completedAt ? Date.parse(completedAt) : null;
  const isBreached = breached || (doneMs !== null ? doneMs > deadlineMs : now > deadlineMs);

  let text: string;
  if (doneMs !== null) {
    text = isBreached ? t("{0}: trễ hạn", label) : t("{0}: đạt", label);
  } else {
    const delta = deadlineMs - now;
    text = delta < 0
      ? t("{0}: quá hạn {1}", label, formatDurationCompact(-delta))
      : t("{0}: còn {1}", label, formatDurationCompact(delta));
  }

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-[5px] border px-2 py-0.5 font-mono text-xs font-semibold tabular-nums ${
        isBreached
          ? "border-[var(--q-sig)] bg-[var(--q-sig-soft)] text-[var(--q-sig-ink)]"
          : "border-[var(--q-line)] bg-[var(--q-soft)] text-[var(--q-muted)]"
      }`}
    >
      <Clock size={11} aria-hidden="true" />
      {text}
    </span>
  );
}

function ResolveForm({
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
  const [targetStatus, setTargetStatus] = useState<"resolved" | "closed">("resolved");
  const [disposition, setDisposition] = useState<SocDisposition>(alert.disposition ?? "true_positive");
  const [note, setNote] = useState(alert.resolution ?? "");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit(targetStatus, disposition, note.trim());
  };

  return (
    <form onSubmit={submit} className="mt-3 space-y-2.5 rounded-[8px] border border-[var(--q-line-strong)] bg-[var(--q-soft)] p-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-xs">
          <span className="mb-1 block font-semibold text-[var(--q-muted)]">{t("Trạng thái đích")}</span>
          <select
            value={targetStatus}
            onChange={e => setTargetStatus(e.target.value as "resolved" | "closed")}
            className="min-h-11 w-full rounded-[6px] border border-[var(--q-field-line)] bg-[var(--q-panel)] px-2.5 text-xs font-semibold text-[var(--q-ink)]"
          >
            <option value="resolved">{t("Đã xử lý")}</option>
            <option value="closed">{t("Đã đóng")}</option>
          </select>
        </label>
        <label className="block text-xs">
          <span className="mb-1 block font-semibold text-[var(--q-muted)]">{t("Phân loại kết luận")}</span>
          <select
            value={disposition}
            onChange={e => setDisposition(e.target.value as SocDisposition)}
            className="min-h-11 w-full rounded-[6px] border border-[var(--q-field-line)] bg-[var(--q-panel)] px-2.5 text-xs font-semibold text-[var(--q-ink)]"
          >
            <option value="true_positive">{t("Dương tính thật (TP)")}</option>
            <option value="false_positive">{t("Dương tính giả (FP)")}</option>
            <option value="benign">{t("Lành tính")}</option>
            <option value="duplicate">{t("Trùng lặp")}</option>
          </select>
        </label>
      </div>
      <label className="block text-xs">
        <span className="mb-1 block font-semibold text-[var(--q-muted)]">{t("Ghi chú xử lý")}</span>
        <input
          type="text"
          value={note}
          maxLength={500}
          placeholder={t("Mô tả ngắn nguyên nhân hoặc biện pháp đã áp dụng…")}
          onChange={e => setNote(e.target.value)}
          className="min-h-11 w-full rounded-[6px] border border-[var(--q-field-line)] bg-[var(--q-panel)] px-3 text-xs text-[var(--q-ink)]"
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

function AlertCard({
  item,
  rule,
  members,
  blocked,
  own,
  selected,
  busy,
  now,
  onSelect,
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
  selected: boolean;
  busy: boolean;
  now: number;
  onSelect: (on: boolean) => void;
  onTransition: (status: SocAlertStatus, disposition?: SocDisposition, note?: string) => void;
  onAssign: (assigneeId: string | null) => void;
  onBlock: () => void;
  onOpenCase: (caseId: number) => void;
  onCreateCase: () => void;
}) {
  const [resolving, setResolving] = useState(false);
  const evidence = evidenceOf(item);
  const isClosed = item.status === "resolved" || item.status === "closed";
  const borderClass = isClosed
    ? "border-l-[var(--q-line-strong)] opacity-90"
    : item.severity === "critical" || item.ack_sla_breached || item.resolve_sla_breached
      ? "border-l-[var(--q-sig)]"
      : item.severity === "high"
        ? "border-l-[var(--q-sig-ink)]"
        : "border-l-[var(--q-ink)]";

  return (
    <li className={`rounded-[10px] border border-[var(--q-line)] border-l-4 ${borderClass} bg-[var(--q-panel)] p-4`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <label className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-[6px] hover:bg-[var(--q-hover)]">
              <input
                type="checkbox"
                checked={selected}
                onChange={e => onSelect(e.target.checked)}
                aria-label={t("Chọn cảnh báo {0}", item.rule_id)}
                className="size-4 accent-[var(--q-ink)]"
              />
            </label>
            <Badge tone={severityTone(item.severity)} mark>{item.severity}</Badge>
            <Mono>{item.rule_id}</Mono>
            <Badge tone={isClosed ? "quiet" : item.status === "investigating" ? "ink" : "quiet"}>
              {alertStatusLabel(item.status)}
            </Badge>
            {item.disposition ? <Badge tone="quiet">{dispositionLabel(item.disposition)}</Badge> : null}
            {item.reopen_count > 0 ? (
              <Badge tone="alert">{t("Mở lại {0} lần", item.reopen_count)}</Badge>
            ) : null}
            {item.case_id && item.case_code ? (
              <button
                type="button"
                onClick={() => onOpenCase(item.case_id!)}
                className="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-[6px] border border-[var(--q-line-strong)] bg-[var(--q-soft)] px-2.5 font-mono text-xs font-semibold text-[var(--q-ink)] hover:bg-[var(--q-hover)]"
              >
                {item.case_code}
              </button>
            ) : null}
            {blocked ? <Badge tone="alert">{t("Đã chặn")}</Badge> : null}
          </div>

          <h3 className="text-sm font-bold leading-5 text-[var(--q-ink)]">{item.title}</h3>
          {rule ? <p className="text-xs leading-5 text-[var(--q-muted)]">{rule.description}</p> : null}

          <div className="flex flex-wrap items-center gap-1.5">
            <SlaPill
              label="Ack SLA"
              deadline={item.ack_sla_at}
              completedAt={item.triaged_at ?? item.acknowledged_at}
              breached={item.ack_sla_breached}
              now={now}
            />
            <SlaPill
              label="Resolve SLA"
              deadline={item.resolve_sla_at}
              completedAt={item.resolved_at ?? item.closed_at}
              breached={item.resolve_sla_breached}
              now={now}
            />
          </div>

          <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            <div>
              <dt className="inline text-[var(--q-muted)]">{t("Độ tin cậy:")} </dt>
              <dd className="inline font-mono font-semibold tabular-nums">{Math.round(Number(item.confidence) * 100)}%</dd>
            </div>
            {item.fingerprint ? (
              <div>
                <dt className="inline text-[var(--q-muted)]">{t("Dấu vân tay:")} </dt>
                <dd className="inline font-mono text-[var(--q-ink)]" title={item.fingerprint}>{short(item.fingerprint, 28)}</dd>
              </div>
            ) : null}
            {evidence.count !== undefined ? (
              <div>
                <dt className="inline text-[var(--q-muted)]">{t("Số sự kiện:")} </dt>
                <dd className="inline font-mono font-semibold tabular-nums">{number(evidence.count, 0)}</dd>
              </div>
            ) : null}
            {evidence.group ? (
              <div>
                <dt className="inline text-[var(--q-muted)]">{t("Nguồn:")} </dt>
                <dd className="inline font-mono">{short(evidence.group, 28)}</dd>
              </div>
            ) : null}
            {(evidence.technique || evidence.owasp) ? (
              <div>
                <dt className="inline text-[var(--q-muted)]">{t("Ánh xạ:")} </dt>
                <dd className="inline font-semibold">
                  {[evidence.technique && `ATT&CK ${evidence.technique}`, evidence.owasp && `OWASP ${evidence.owasp}`].filter(Boolean).join(" · ")}
                </dd>
              </div>
            ) : null}
            <div>
              <dt className="inline text-[var(--q-muted)]">{t("Phát hiện:")} </dt>
              <dd className="inline font-semibold"><When value={item.created_at} now={now} /></dd>
            </div>
          </dl>

          {evidence.request_ids?.length ? (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-[var(--q-muted)]">{t("Truy vết yêu cầu:")}</span>
              {evidence.request_ids.slice(0, 4).map(id => (
                <Link
                  key={id}
                  to={`/crypto/telemetry?request=${encodeURIComponent(id)}`}
                  className="inline-flex min-h-11 items-center rounded-[6px] border border-[var(--q-line)] bg-[var(--q-soft)] px-2 font-mono text-[var(--q-ink)] hover:underline"
                >
                  {short(id, 14)}
                </Link>
              ))}
            </div>
          ) : null}

          {item.resolution ? (
            <p className="text-xs text-[var(--q-ink)]">
              <span className="text-[var(--q-muted)]">{t("Ghi chú:")} </span>
              {item.resolution}
            </p>
          ) : null}

          <details className="text-xs">
            <summary className="list-item min-h-11 cursor-pointer py-3 text-[var(--q-muted)]">
              {t("Xem chi tiết bằng chứng JSON")}
            </summary>
            <Json value={item.evidence} />
          </details>
        </div>

        <div className="flex w-full shrink-0 flex-col gap-2 sm:w-52">
          <label className="block text-xs">
            <span className="mb-1 flex items-center gap-1 font-semibold text-[var(--q-muted)]">
              <UserCheck size={12} aria-hidden="true" />
              {t("Người phụ trách")}
            </span>
            <select
              aria-label={t("Phân công cảnh báo #{0}", item.id)}
              disabled={busy}
              value={item.assignee_id ?? ""}
              onChange={e => onAssign(e.target.value || null)}
              className="min-h-11 w-full rounded-[6px] border border-[var(--q-field-line)] bg-[var(--q-soft)] px-2.5 text-xs font-semibold text-[var(--q-ink)]"
            >
              <option value="">{t("Chưa gán")}</option>
              {members.map(m => (
                <option key={m.user_id} value={m.user_id}>
                  {m.display_name || m.username || short(m.user_id, 10)} ({m.role})
                </option>
              ))}
            </select>
          </label>

          {item.status === "open" ? (
            <Button variant="secondary" disabled={busy} onClick={() => onTransition("triaged")}>
              {t("Sàng lọc")}
            </Button>
          ) : null}

          {(item.status === "open" || item.status === "triaged") ? (
            <Button variant="secondary" disabled={busy} onClick={() => onTransition("investigating")}>
              <Search size={14} aria-hidden="true" />
              {t("Điều tra")}
            </Button>
          ) : null}

          {!isClosed ? (
            <Button variant="primary" disabled={busy} onClick={() => setResolving(v => !v)}>
              <CheckCircle2 size={14} aria-hidden="true" />
              {resolving ? t("Ẩn biểu mẫu") : t("Xử lý / Đóng…")}
            </Button>
          ) : (
            <Button variant="secondary" disabled={busy} onClick={() => onTransition("investigating", undefined, t("Mở lại điều tra"))}>
              <RotateCcw size={14} aria-hidden="true" />
              {t("Mở lại")}
            </Button>
          )}

          {!item.case_id ? (
            <Button variant="ghost" disabled={busy} onClick={onCreateCase}>
              <FolderPlus size={14} aria-hidden="true" />
              {t("Tạo hồ sơ")}
            </Button>
          ) : null}

          {evidence.guard_key && !blocked ? (
            own ? (
              <span className="text-xs leading-4 text-[var(--q-muted)]">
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

      {resolving && !isClosed ? (
        <ResolveForm
          alert={item}
          busy={busy}
          onCancel={() => setResolving(false)}
          onSubmit={(status, disposition, note) => {
            onTransition(status, disposition, note || undefined);
            setResolving(false);
          }}
        />
      ) : null}
    </li>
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
    onSuccess: () => { markDemo("detect"); refresh(); },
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
    onSuccess: () => { markDemo("detect"); void client.invalidateQueries({ queryKey: key("guard") }); },
  });

  if (queue.isPending) return <Loading />;
  if (queue.error) return <QueryError error={queue.error} retry={() => void queue.refetch()} />;
  if (!queue.data) return null;

  const data = queue.data;
  const rules = new Map(data.rules.map(r => [r.id, r]));
  const blockedKeys = new Set((guard.data?.items ?? []).map(b => b.key));
  const busy = updateAlert.isPending || createCase.isPending || block.isPending;
  const failure = updateAlert.error ?? createCase.error ?? block.error ?? runNow.error;
  const last = runNow.data;
  const tickJob = socJobs.data?.items.find(j => j.name === `hunts:${org}`) ?? socJobs.data?.items.find(j => j.name === "soc-tick");
  const activeLaneRules = lane === "all" ? null : new Set(THREAT_LANES.find(l => l.id === lane)?.rules ?? []);
  const shownItems = activeLaneRules ? data.items.filter(item => activeLaneRules.has(item.rule_id)) : data.items;
  const totalSlaBreached = data.counts.ack_sla_breached + data.counts.resolve_sla_breached;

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

  return (
    <div className="space-y-4">
      {/* KPI & SLA Posture Bar */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-[10px] border border-[var(--q-line)] bg-[var(--q-panel)] px-3.5 py-3">
          <div className="text-xs font-medium text-[var(--q-muted)]">{t("Cảnh báo đang mở")}</div>
          <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[var(--q-ink)]">{data.counts.active}</div>
        </div>
        <div className={`rounded-[10px] border px-3.5 py-3 ${data.counts.critical_open > 0 ? "border-[var(--q-sig)] bg-[var(--q-sig-soft)]" : "border-[var(--q-line)] bg-[var(--q-panel)]"}`}>
          <div className={`text-xs font-medium ${data.counts.critical_open > 0 ? "text-[var(--q-sig-ink)]" : "text-[var(--q-muted)]"}`}>{t("Nghiêm trọng (Critical)")}</div>
          <div className={`mt-1 font-mono text-lg font-bold tabular-nums ${data.counts.critical_open > 0 ? "text-[var(--q-sig-ink)]" : "text-[var(--q-ink)]"}`}>{data.counts.critical_open}</div>
        </div>
        <div className={`rounded-[10px] border px-3.5 py-3 ${data.counts.ack_sla_breached > 0 ? "border-[var(--q-sig)] bg-[var(--q-sig-soft)]" : "border-[var(--q-line)] bg-[var(--q-panel)]"}`}>
          <div className={`text-xs font-medium ${data.counts.ack_sla_breached > 0 ? "text-[var(--q-sig-ink)]" : "text-[var(--q-muted)]"}`}>{t("Vi phạm Ack SLA")}</div>
          <div className={`mt-1 font-mono text-lg font-bold tabular-nums ${data.counts.ack_sla_breached > 0 ? "text-[var(--q-sig-ink)]" : "text-[var(--q-ink)]"}`}>{data.counts.ack_sla_breached}</div>
        </div>
        <div className={`rounded-[10px] border px-3.5 py-3 ${data.counts.resolve_sla_breached > 0 ? "border-[var(--q-sig)] bg-[var(--q-sig-soft)]" : "border-[var(--q-line)] bg-[var(--q-panel)]"}`}>
          <div className={`text-xs font-medium ${data.counts.resolve_sla_breached > 0 ? "text-[var(--q-sig-ink)]" : "text-[var(--q-muted)]"}`}>{t("Vi phạm Resolve SLA")}</div>
          <div className={`mt-1 font-mono text-lg font-bold tabular-nums ${data.counts.resolve_sla_breached > 0 ? "text-[var(--q-sig-ink)]" : "text-[var(--q-ink)]"}`}>{data.counts.resolve_sla_breached}</div>
        </div>
        <div className="col-span-2 rounded-[10px] border border-[var(--q-line)] bg-[var(--q-panel)] px-3.5 py-3 sm:col-span-1">
          <div className="text-xs font-medium text-[var(--q-muted)]">{t("Chưa phân công")}</div>
          <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[var(--q-ink)]">{data.counts.unassigned}</div>
        </div>
      </div>

      {/* Continuous Sweep Banner */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs leading-5">
            <p className="text-sm font-semibold text-[var(--q-ink)]">
              {last
                ? <>{t("Quét gần nhất")} <When value={last.swept_at} now={now} />: {t("{0} mới", last.inserted)}{last.updated ? ` · ${t("{0} cập nhật", last.updated)}` : ""}</>
                : tickJob?.last_ok_at
                  ? <>{t("Quét liên tục ở máy chủ")} · <When value={tickJob.last_ok_at} now={now} /></>
                  : t("Quét liên tục ở máy chủ")}
            </p>
            <p className="text-[var(--q-muted)]">
              {last
                ? t("{0} sự kiện Edge và {1} sự kiện chuỗi Audit trong 24h qua · Chuỗi băm: {2}", number(last.scanned.edge_events, 0), last.scanned.chain_events, last.chain.ok ? t("toàn vẹn") : `#${last.chain.first_bad_event_id}`)
                : t("Bộ quy tắc H1–H14 chạy định kỳ mỗi phút ở Postgres (soc-tick) và hỗ trợ quét thủ công ngay khi cần.")}
            </p>
          </div>
          <Button variant="primary" disabled={runNow.isPending} onClick={() => runNow.mutate()}>
            <ScanSearch size={15} className={runNow.isPending ? "animate-pulse" : ""} aria-hidden="true" />
            {runNow.isPending ? t("Đang quét…") : t("Quét H1–H14 ngay")}
          </Button>
        </div>
      </Card>

      {/* Threat Category Filter Chips (preserves lane=token URL behavior) */}
      <div role="group" aria-label={t("Nhóm hành vi tấn công")} className="flex flex-wrap gap-1.5">
        <button
          type="button"
          aria-pressed={lane === "all"}
          onClick={() => setLane("all")}
          className={`min-h-11 cursor-pointer rounded-[8px] border px-3 text-xs font-semibold tabular-nums transition-colors ${
            lane === "all"
              ? "border-[var(--q-ink)] bg-[var(--q-ink)] text-[var(--q-on-ink)]"
              : "border-[var(--q-line)] bg-[var(--q-panel)] text-[var(--q-muted)] hover:border-[var(--q-line-strong)] hover:text-[var(--q-ink)]"
          }`}
        >
          {t("Tất cả quy tắc ({0})", data.items.length)}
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
              className={`min-h-11 cursor-pointer rounded-[8px] border px-3 text-xs font-semibold tabular-nums transition-colors ${
                active
                  ? "border-[var(--q-ink)] bg-[var(--q-ink)] text-[var(--q-on-ink)]"
                  : "border-[var(--q-line)] bg-[var(--q-panel)] text-[var(--q-muted)] hover:border-[var(--q-line-strong)] hover:text-[var(--q-ink)]"
              }`}
            >
              {item.label} ({hitCount})
            </button>
          );
        })}
      </div>

      {/* Status Tabs + Facet Filters */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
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

        <div className="grid gap-2 sm:grid-cols-3">
          <label className="block text-xs">
            <span className="mb-1 block font-semibold text-[var(--q-muted)]">{t("Lọc mức độ")}</span>
            <select
              value={severityFilter}
              onChange={e => setSeverityFilter(e.target.value)}
              className="min-h-11 w-full rounded-[8px] border border-[var(--q-field-line)] bg-[var(--q-panel)] px-2.5 text-xs font-semibold text-[var(--q-ink)]"
            >
              <option value="all">{t("Tất cả mức độ")}</option>
              <option value="critical">critical</option>
              <option value="high">high</option>
              <option value="medium">medium</option>
              <option value="low">low</option>
            </select>
          </label>
          <label className="block text-xs">
            <span className="mb-1 block font-semibold text-[var(--q-muted)]">{t("Lọc phụ trách")}</span>
            <select
              value={assigneeFilter}
              onChange={e => setAssigneeFilter(e.target.value)}
              className="min-h-11 w-full rounded-[8px] border border-[var(--q-field-line)] bg-[var(--q-panel)] px-2.5 text-xs font-semibold text-[var(--q-ink)]"
            >
              <option value="all">{t("Mọi người phụ trách")}</option>
              <option value="me">{t("Giao cho tôi")}</option>
              <option value="unassigned">{t("Chưa gán")}</option>
              {data.members.map(m => (
                <option key={m.user_id} value={m.user_id}>
                  {m.display_name || m.username || short(m.user_id, 10)}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs">
            <span className="mb-1 block font-semibold text-[var(--q-muted)]">{t("Lọc trạng thái SLA")}</span>
            <select
              value={slaFilter}
              onChange={e => setSlaFilter(e.target.value)}
              className="min-h-11 w-full rounded-[8px] border border-[var(--q-field-line)] bg-[var(--q-panel)] px-2.5 text-xs font-semibold text-[var(--q-ink)]"
            >
              <option value="all">{t("Tất cả trạng thái SLA")}</option>
              <option value="breached">{t("Vi phạm SLA ({0})", totalSlaBreached)}</option>
              <option value="ok">{t("Trong hạn SLA")}</option>
            </select>
          </label>
        </div>
      </div>

      {failure ? (
        <p role="alert" className="flex items-center gap-2 rounded-[8px] border border-[var(--q-sig)] bg-[var(--q-sig-soft)] px-3 py-2 text-xs font-semibold text-[var(--q-sig-ink)]">
          <AlertTriangle size={14} aria-hidden="true" />
          {errorText(failure)}
        </p>
      ) : null}

      <div id="soc-alert-queue-panel" role="tabpanel">
        {!shownItems.length ? (
          <Card>
            <p className="text-sm text-[var(--q-muted)]">
              {t("Không có cảnh báo nào khớp bộ lọc hiện tại.")}
            </p>
          </Card>
        ) : (
          <div className="space-y-4">
            {SEVERITIES.map(severity => {
              const group = shownItems.filter(item => item.severity === severity);
              if (!group.length) return null;
              return (
                <section key={severity} aria-label={severity} className="space-y-2.5">
                  <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--q-muted)]">
                    <Badge tone={severityTone(severity)} mark>{severity}</Badge>
                    <span className="font-mono">{group.length}</span>
                  </h2>
                  <ul className="space-y-2.5">
                    {group.map(item => (
                      <AlertCard
                        key={item.id}
                        item={item}
                        rule={rules.get(item.rule_id)}
                        members={data.members}
                        blocked={Boolean(evidenceOf(item).guard_key && blockedKeys.has(evidenceOf(item).guard_key!))}
                        own={Boolean(me.data?.guard_key && evidenceOf(item).guard_key === me.data.guard_key)}
                        selected={selected.has(item.id)}
                        busy={busy}
                        now={now}
                        onSelect={on => toggle(item.id, on)}
                        onTransition={(status, disposition, note) => updateAlert.mutate({ id: item.id, status, disposition, note })}
                        onAssign={assigneeId => updateAlert.mutate({ id: item.id, assigneeId, clearAssignee: assigneeId === null })}
                        onBlock={() => block.mutate(item)}
                        onOpenCase={onOpenCase}
                        onCreateCase={() => createCase.mutate({
                          title: `${item.rule_id}: ${item.title}`,
                          severity: item.severity,
                          alertIds: [item.id],
                        })}
                      />
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
