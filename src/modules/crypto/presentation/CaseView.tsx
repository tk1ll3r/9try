import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, FolderKanban, FolderPlus, Link2, MessageSquarePlus, RotateCcw, Shield, Sparkles, Unlink, UserCheck } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { t } from "../../../kernel/i18n";
import type {
  CryptoConsoleApi,
  SocCaseStatus,
  SocDisposition,
  SocSeverity,
} from "../domain/CryptoGateway";
import { alertStatusLabel, dispositionLabel } from "./AlertQueue";
import { useNow, useSocOrg } from "./live";
import { Timeline } from "./Timeline";
import { Badge, Button, Card, Loading, Mono, QueryError, Tabs, When, errorText, key, severityTone, short } from "./ui";

type CaseFilter = "active" | "open" | "investigating" | "contained" | "resolved" | "closed" | "all";

export function caseStatusLabel(status: SocCaseStatus | string): string {
  switch (status) {
    case "open": return t("Đang mở");
    case "investigating": return t("Đang điều tra");
    case "contained": return t("Đã cô lập");
    case "resolved": return t("Đã xử lý");
    case "closed": return t("Đã đóng");
    default: return status;
  }
}

export function CaseView({
  api,
  initialCaseId,
  onSelectCaseId,
}: {
  api: CryptoConsoleApi;
  initialCaseId?: number | null;
  onSelectCaseId?: (id: number | null) => void;
}) {
  const client = useQueryClient();
  const { org } = useSocOrg();
  const now = useNow(15_000);

  const [statusFilter, setStatusFilter] = useState<CaseFilter>("active");
  const [selectedId, setSelectedId] = useState<number | null>(initialCaseId ?? null);
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newSeverity, setNewSeverity] = useState<SocSeverity>("high");
  const [newSummary, setNewSummary] = useState("");
  const [newAssignee, setNewAssignee] = useState("");

  const [resolving, setResolving] = useState(false);
  const [targetCloseStatus, setTargetCloseStatus] = useState<"resolved" | "closed">("closed");
  const [disposition, setDisposition] = useState<SocDisposition>("true_positive");
  const [statusNote, setStatusNote] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [linkAlertId, setLinkAlertId] = useState("");

  useEffect(() => {
    if (initialCaseId && initialCaseId !== selectedId) {
      setSelectedId(initialCaseId);
    }
  }, [initialCaseId]);

  const selectCase = (id: number | null) => {
    setSelectedId(id);
    setResolving(false);
    onSelectCaseId?.(id);
  };

  const cases = useQuery({
    queryKey: key("soc-cases", org, statusFilter),
    queryFn: () => api.socCases!({ org, status: statusFilter, limit: 100 }),
    enabled: Boolean(api.socCases),
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
  });

  // Auto-select first case when list loads and none is selected
  useEffect(() => {
    const items = cases.data?.items ?? [];
    if (!items.length) return;
    if (selectedId === null || (!initialCaseId && !items.some(c => c.id === selectedId))) {
      setSelectedId(items[0].id);
    }
  }, [cases.data?.items, selectedId, initialCaseId]);

  const detail = useQuery({
    queryKey: key("soc-case-detail", org, selectedId ?? 0),
    queryFn: () => api.socCaseDetail!(org, selectedId!),
    enabled: Boolean(api.socCaseDetail && selectedId),
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
  });

  // Active alerts for quick linking
  const alertPool = useQuery({
    queryKey: key("soc-alert-queue-pool", org),
    queryFn: () => api.socAlertQueue!({ org, status: "active", limit: 100 }),
    enabled: Boolean(api.socAlertQueue && selectedId),
  });

  const refresh = () => {
    void client.invalidateQueries({ queryKey: key("soc-cases") });
    void client.invalidateQueries({ queryKey: key("soc-case-detail") });
    void client.invalidateQueries({ queryKey: key("soc-alert-queue") });
    void client.invalidateQueries({ queryKey: key("soc-alert-queue-pool") });
  };

  const createCase = useMutation({
    mutationFn: () => api.socCreateCase!({
      org,
      title: newTitle.trim(),
      severity: newSeverity,
      summary: newSummary.trim() || undefined,
      assignee_id: newAssignee || null,
    }),
    onSuccess: created => {
      setNewTitle("");
      setNewSummary("");
      setNewAssignee("");
      setCreating(false);
      selectCase(created.id);
      refresh();
    },
  });

  const updateCase = useMutation({
    mutationFn: (patch: {
      status?: SocCaseStatus;
      severity?: SocSeverity;
      disposition?: SocDisposition;
      assignee_id?: string | null;
      clear_assignee?: boolean;
      note?: string;
    }) => api.socUpdateCase!(selectedId!, { org, ...patch }),
    onSuccess: () => {
      setResolving(false);
      setStatusNote("");
      refresh();
    },
  });

  const addNote = useMutation({
    mutationFn: (body: string) => api.socAddCaseNote!(selectedId!, org, body),
    onSuccess: () => {
      setNoteDraft("");
      refresh();
    },
  });

  const linkAlert = useMutation({
    mutationFn: ({ alertId, unlink }: { alertId: number; unlink?: boolean }) =>
      api.socLinkCaseAlert!(selectedId!, org, alertId, Boolean(unlink)),
    onSuccess: () => {
      setLinkAlertId("");
      refresh();
    },
  });

  const submitCreate = (event: FormEvent) => {
    event.preventDefault();
    if (newTitle.trim().length < 3) return;
    createCase.mutate();
  };

  const submitNote = (event: FormEvent) => {
    event.preventDefault();
    if (!noteDraft.trim() || !selectedId) return;
    addNote.mutate(noteDraft.trim());
  };

  const submitClose = (event: FormEvent) => {
    event.preventDefault();
    updateCase.mutate({ status: targetCloseStatus, disposition, note: statusNote.trim() || undefined });
  };

  if (cases.isPending) return <Loading />;
  if (cases.error) return <QueryError error={cases.error} retry={() => void cases.refetch()} />;
  if (!cases.data) return null;

  const data = cases.data;
  const busy = createCase.isPending || updateCase.isPending || addNote.isPending || linkAlert.isPending;
  const failure = createCase.error ?? updateCase.error ?? addNote.error ?? linkAlert.error;
  const linkedAlertIds = new Set((detail.data?.alerts ?? []).map(a => a.id));
  const linkableAlerts = (alertPool.data?.items ?? []).filter(a => !linkedAlertIds.has(a.id));

  return (
    <div className="space-y-4">
      {/* Case KPI Bar + Create CTA */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="grid flex-1 grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="rounded-[10px] border border-[var(--q-line)] bg-[var(--q-panel)] px-3.5 py-2.5">
            <div className="text-xs font-medium text-[var(--q-muted)]">{t("Hồ sơ đang mở")}</div>
            <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[var(--q-ink)]">{data.counts.active}</div>
          </div>
          <div className={`rounded-[10px] border px-3.5 py-2.5 ${data.counts.critical_open > 0 ? "border-[var(--q-sig)] bg-[var(--q-sig-soft)]" : "border-[var(--q-line)] bg-[var(--q-panel)]"}`}>
            <div className={`text-xs font-medium ${data.counts.critical_open > 0 ? "text-[var(--q-sig-ink)]" : "text-[var(--q-muted)]"}`}>{t("Hồ sơ nghiêm trọng")}</div>
            <div className={`mt-0.5 font-mono text-lg font-bold tabular-nums ${data.counts.critical_open > 0 ? "text-[var(--q-sig-ink)]" : "text-[var(--q-ink)]"}`}>{data.counts.critical_open}</div>
          </div>
          <div className="rounded-[10px] border border-[var(--q-line)] bg-[var(--q-panel)] px-3.5 py-2.5">
            <div className="text-xs font-medium text-[var(--q-muted)]">{t("Đã cô lập")}</div>
            <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[var(--q-ink)]">{data.counts.contained}</div>
          </div>
          <div className="rounded-[10px] border border-[var(--q-line)] bg-[var(--q-panel)] px-3.5 py-2.5">
            <div className="text-xs font-medium text-[var(--q-muted)]">{t("Đã đóng")}</div>
            <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[var(--q-ink)]">{data.counts.closed}</div>
          </div>
        </div>
        <Button variant="primary" onClick={() => setCreating(v => !v)}>
          <FolderPlus size={15} aria-hidden="true" />
          {creating ? t("Đóng biểu mẫu") : t("Tạo hồ sơ mới")}
        </Button>
      </div>

      {/* Inline Case Creator */}
      {creating ? (
        <Card title={t("Mở hồ sơ sự cố mới")}>
          <form onSubmit={submitCreate} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block text-xs sm:col-span-2">
                <span className="mb-1 block font-semibold text-[var(--q-muted)]">{t("Tiêu đề hồ sơ")}</span>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={200}
                  value={newTitle}
                  onChange={e => setNewTitle(e.target.value)}
                  placeholder={t("Ví dụ: Điều tra chuỗi phát lại DPoP bất thường")}
                  className="min-h-11 w-full rounded-[6px] border border-[var(--q-field-line)] bg-[var(--q-soft)] px-3 text-xs text-[var(--q-ink)]"
                />
              </label>
              <label className="block text-xs">
                <span className="mb-1 block font-semibold text-[var(--q-muted)]">{t("Mức độ nghiêm trọng")}</span>
                <select
                  value={newSeverity}
                  onChange={e => setNewSeverity(e.target.value as SocSeverity)}
                  className="min-h-11 w-full rounded-[6px] border border-[var(--q-field-line)] bg-[var(--q-soft)] px-2.5 text-xs font-semibold text-[var(--q-ink)]"
                >
                  <option value="critical">critical</option>
                  <option value="high">high</option>
                  <option value="medium">medium</option>
                  <option value="low">low</option>
                </select>
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block text-xs sm:col-span-2">
                <span className="mb-1 block font-semibold text-[var(--q-muted)]">{t("Tóm tắt ban đầu")}</span>
                <input
                  type="text"
                  maxLength={2000}
                  value={newSummary}
                  onChange={e => setNewSummary(e.target.value)}
                  placeholder={t("Phạm vi ảnh hưởng, giả thuyết điều tra hoặc hành động ưu tiên…")}
                  className="min-h-11 w-full rounded-[6px] border border-[var(--q-field-line)] bg-[var(--q-soft)] px-3 text-xs text-[var(--q-ink)]"
                />
              </label>
              <label className="block text-xs">
                <span className="mb-1 block font-semibold text-[var(--q-muted)]">{t("Người phụ trách")}</span>
                <select
                  value={newAssignee}
                  onChange={e => setNewAssignee(e.target.value)}
                  className="min-h-11 w-full rounded-[6px] border border-[var(--q-field-line)] bg-[var(--q-soft)] px-2.5 text-xs font-semibold text-[var(--q-ink)]"
                >
                  <option value="">{t("Chưa gán")}</option>
                  {data.members.map(m => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.display_name || m.username || short(m.user_id, 10)} ({m.role})
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setCreating(false)}>{t("Hủy")}</Button>
              <Button type="submit" variant="primary" disabled={createCase.isPending || newTitle.trim().length < 3}>
                <FolderPlus size={14} aria-hidden="true" />
                {createCase.isPending ? t("Đang tạo…") : t("Mở hồ sơ")}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      <Tabs<CaseFilter>
        label={t("Trạng thái hồ sơ sự cố")}
        value={statusFilter}
        panelId="soc-cases-panel"
        onChange={setStatusFilter}
        tabs={[
          { id: "active", label: t("Cần xử lý"), count: data.counts.active },
          { id: "open", label: t("Đang mở"), count: data.counts.open },
          { id: "investigating", label: t("Đang điều tra"), count: data.counts.investigating },
          { id: "contained", label: t("Đã cô lập"), count: data.counts.contained },
          { id: "resolved", label: t("Đã xử lý"), count: data.counts.resolved },
          { id: "closed", label: t("Đã đóng"), count: data.counts.closed },
          { id: "all", label: t("Tất cả"), count: data.counts.total },
        ]}
      />

      {failure ? (
        <p role="alert" className="flex items-center gap-2 rounded-[8px] border border-[var(--q-sig)] bg-[var(--q-sig-soft)] px-3 py-2 text-xs font-semibold text-[var(--q-sig-ink)]">
          <AlertTriangle size={14} aria-hidden="true" />
          {errorText(failure)}
        </p>
      ) : null}

      <div id="soc-cases-panel" role="tabpanel" className="grid gap-4 lg:grid-cols-[minmax(18rem,0.9fr)_minmax(0,1.4fr)] lg:items-start">
        {/* Left: Case list */}
        <section aria-label={t("Danh sách hồ sơ sự cố")} className="space-y-2.5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--q-muted)]">
            {t("Hồ sơ ({0})", data.items.length)}
          </h2>
          {!data.items.length ? (
            <Card>
              <p className="text-xs leading-5 text-[var(--q-muted)]">
                {t("Chưa có hồ sơ sự cố nào trong bộ lọc này. Hệ thống tự động gom nhóm khi có ≥ 2 cảnh báo cùng thực thể hoặc cảnh báo Critical trong cửa sổ 2 giờ.")}
              </p>
            </Card>
          ) : (
            <ul className="space-y-2">
              {data.items.map(item => {
                const active = item.id === selectedId;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-current={active ? "true" : undefined}
                      onClick={() => selectCase(item.id)}
                      className={`w-full cursor-pointer rounded-[10px] border p-3.5 text-left transition-colors ${
                        active
                          ? "border-[var(--q-ink)] bg-[var(--q-soft)] shadow-[var(--q-shadow)]"
                          : "border-[var(--q-line)] bg-[var(--q-panel)] hover:border-[var(--q-line-strong)] hover:bg-[var(--q-hover)]"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Mono>{item.code}</Mono>
                          <Badge tone={severityTone(item.severity)} mark>{item.severity}</Badge>
                          <Badge tone={item.status === "closed" || item.status === "resolved" ? "quiet" : "ink"}>
                            {caseStatusLabel(item.status)}
                          </Badge>
                        </div>
                        {item.sla_breached_count > 0 ? (
                          <Badge tone="critical">{t("{0} vi phạm SLA", item.sla_breached_count)}</Badge>
                        ) : null}
                      </div>

                      <p className="mt-2 line-clamp-2 text-sm font-bold leading-5 text-[var(--q-ink)]">
                        {item.title}
                      </p>

                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--q-muted)]">
                        <span>{t("{0} cảnh báo", item.alert_count)}</span>
                        <span>{t("{0} ghi chú", item.note_count)}</span>
                        {item.auto_grouped ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-[var(--q-ink)]">
                            <Sparkles size={11} aria-hidden="true" />
                            {t("Tự động gom")}
                          </span>
                        ) : null}
                        {item.assignee_name || item.assignee_username ? (
                          <span>{item.assignee_name || item.assignee_username}</span>
                        ) : null}
                        <span className="ml-auto font-mono"><When value={item.updated_at} now={now} /></span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Right: Case Detail + Linked Alerts + Notes + Timeline */}
        <section aria-label={t("Chi tiết hồ sơ sự cố")} className="min-w-0 space-y-4">
          {!selectedId ? (
            <Card>
              <div className="flex items-center gap-2 text-sm text-[var(--q-muted)]">
                <FolderKanban size={18} aria-hidden="true" />
                <span>{t("Chọn một hồ sơ ở danh sách để xem chi tiết, cảnh báo liên kết và dòng thời gian.")}</span>
              </div>
            </Card>
          ) : detail.isPending ? (
            <Loading />
          ) : detail.error ? (
            <QueryError error={detail.error} retry={() => void detail.refetch()} />
          ) : detail.data ? (() => {
            const c = detail.data.case;
            const isClosed = c.status === "resolved" || c.status === "closed";
            return (
              <>
                <Card
                  title={
                    <span className="inline-flex flex-wrap items-center gap-2">
                      <Mono>{c.code}</Mono>
                      <span>{c.title}</span>
                    </span>
                  }
                  action={
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={severityTone(c.severity)} mark>{c.severity}</Badge>
                      <Badge tone={isClosed ? "quiet" : "ink"}>{caseStatusLabel(c.status)}</Badge>
                      {c.disposition ? <Badge tone="quiet">{dispositionLabel(c.disposition)}</Badge> : null}
                      {c.reopen_count > 0 ? <Badge tone="alert">{t("Mở lại {0} lần", c.reopen_count)}</Badge> : null}
                    </div>
                  }
                >
                  <div className="space-y-4">
                    {c.summary ? (
                      <p className="text-xs leading-5 text-[var(--q-ink)]">{c.summary}</p>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--q-muted)]">
                      {c.entity_key ? (
                        <span>{t("Thực thể:")} <Mono>{short(c.entity_key, 36)}</Mono></span>
                      ) : null}
                      {c.auto_grouped ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-[var(--q-ink)]">
                          <Sparkles size={12} aria-hidden="true" /> {t("Tự động gom nhóm (cửa sổ 2 giờ)")}
                        </span>
                      ) : null}
                      <span>{t("Mở lúc:")} <When value={c.created_at} now={now} /></span>
                      <span>{t("Cập nhật:")} <When value={c.updated_at} now={now} /></span>
                    </div>

                    {/* Assignment & Lifecycle Action Bar */}
                    <div className="flex flex-wrap items-end gap-2.5 border-t border-[var(--q-line)] pt-3">
                      <label className="min-w-[12rem] flex-1 text-xs">
                        <span className="mb-1 flex items-center gap-1 font-semibold text-[var(--q-muted)]">
                          <UserCheck size={12} aria-hidden="true" />
                          {t("Người phụ trách")}
                        </span>
                        <select
                          aria-label={t("Phân công hồ sơ {0}", c.code)}
                          disabled={busy}
                          value={c.assignee_id ?? ""}
                          onChange={e => updateCase.mutate({
                            assignee_id: e.target.value || null,
                            clear_assignee: e.target.value === "",
                          })}
                          className="min-h-11 w-full rounded-[6px] border border-[var(--q-field-line)] bg-[var(--q-soft)] px-2.5 text-xs font-semibold text-[var(--q-ink)]"
                        >
                          <option value="">{t("Chưa gán")}</option>
                          {data.members.map(m => (
                            <option key={m.user_id} value={m.user_id}>
                              {m.display_name || m.username || short(m.user_id, 10)} ({m.role})
                            </option>
                          ))}
                        </select>
                      </label>

                      <div className="flex flex-wrap gap-2">
                        {c.status === "open" ? (
                          <Button variant="secondary" disabled={busy} onClick={() => updateCase.mutate({ status: "investigating" })}>
                            {t("Bắt đầu điều tra")}
                          </Button>
                        ) : null}
                        {(c.status === "open" || c.status === "investigating") ? (
                          <Button variant="secondary" disabled={busy} onClick={() => updateCase.mutate({ status: "contained" })}>
                            <Shield size={14} aria-hidden="true" />
                            {t("Đánh dấu đã cô lập")}
                          </Button>
                        ) : null}
                        {!isClosed ? (
                          <Button variant="primary" disabled={busy} onClick={() => setResolving(v => !v)}>
                            <CheckCircle2 size={14} aria-hidden="true" />
                            {resolving ? t("Ẩn biểu mẫu") : t("Xử lý / Đóng hồ sơ…")}
                          </Button>
                        ) : (
                          <Button variant="secondary" disabled={busy} onClick={() => updateCase.mutate({ status: "investigating", note: t("Mở lại hồ sơ để tiếp tục điều tra") })}>
                            <RotateCcw size={14} aria-hidden="true" />
                            {t("Mở lại hồ sơ")}
                          </Button>
                        )}
                      </div>
                    </div>

                    {resolving && !isClosed ? (
                      <form onSubmit={submitClose} className="space-y-2.5 rounded-[8px] border border-[var(--q-line-strong)] bg-[var(--q-soft)] p-3">
                        <div className="grid gap-2 sm:grid-cols-2">
                          <label className="block text-xs">
                            <span className="mb-1 block font-semibold text-[var(--q-muted)]">{t("Trạng thái đích")}</span>
                            <select
                              value={targetCloseStatus}
                              onChange={e => setTargetCloseStatus(e.target.value as "resolved" | "closed")}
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
                          <span className="mb-1 block font-semibold text-[var(--q-muted)]">{t("Tóm tắt kết luận")}</span>
                          <input
                            type="text"
                            maxLength={2000}
                            value={statusNote}
                            onChange={e => setStatusNote(e.target.value)}
                            placeholder={t("Ghi nhận nguyên nhân gốc và biện pháp khắc phục…")}
                            className="min-h-11 w-full rounded-[6px] border border-[var(--q-field-line)] bg-[var(--q-panel)] px-3 text-xs text-[var(--q-ink)]"
                          />
                        </label>
                        <div className="flex flex-wrap justify-end gap-2">
                          <Button type="button" variant="ghost" onClick={() => setResolving(false)}>{t("Hủy")}</Button>
                          <Button type="submit" variant="primary" disabled={busy}>
                            {targetCloseStatus === "closed" ? t("Đóng hồ sơ") : t("Đánh dấu đã xử lý")}
                          </Button>
                        </div>
                      </form>
                    ) : null}
                  </div>
                </Card>

                {/* Linked Alerts */}
                <Card
                  title={t("Cảnh báo liên kết ({0})", detail.data.alerts.length)}
                  action={
                    linkableAlerts.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <select
                          aria-label={t("Chọn cảnh báo để gắn vào hồ sơ")}
                          value={linkAlertId}
                          onChange={e => setLinkAlertId(e.target.value)}
                          className="min-h-11 max-w-[14rem] rounded-[6px] border border-[var(--q-field-line)] bg-[var(--q-soft)] px-2 text-xs text-[var(--q-ink)]"
                        >
                          <option value="">{t("Gắn thêm cảnh báo…")}</option>
                          {linkableAlerts.map(a => (
                            <option key={a.id} value={String(a.id)}>
                              #{a.id} · {a.rule_id} · {short(a.title, 36)}
                            </option>
                          ))}
                        </select>
                        <Button
                          variant="secondary"
                          disabled={!linkAlertId || busy}
                          onClick={() => linkAlert.mutate({ alertId: Number(linkAlertId) })}
                        >
                          <Link2 size={14} aria-hidden="true" />
                          {t("Gắn")}
                        </Button>
                      </div>
                    ) : null
                  }
                >
                  {!detail.data.alerts.length ? (
                    <p className="text-xs text-[var(--q-muted)]">{t("Chưa có cảnh báo nào được gắn vào hồ sơ này.")}</p>
                  ) : (
                    <ul className="space-y-2">
                      {detail.data.alerts.map(alert => (
                        <li key={alert.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--q-line)] bg-[var(--q-soft)] px-3 py-2.5 text-xs">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge tone={severityTone(alert.severity)} mark>{alert.severity}</Badge>
                              <Mono>{alert.rule_id}</Mono>
                              <Badge tone="quiet">{alertStatusLabel(alert.status)}</Badge>
                              {(alert.ack_sla_breached || alert.resolve_sla_breached) ? (
                                <Badge tone="critical">{t("Vi phạm SLA")}</Badge>
                              ) : null}
                            </div>
                            <p className="font-semibold text-[var(--q-ink)]">{alert.title}</p>
                          </div>
                          <Button
                            variant="ghost"
                            disabled={busy}
                            onClick={() => linkAlert.mutate({ alertId: alert.id, unlink: true })}
                          >
                            <Unlink size={14} aria-hidden="true" />
                            {t("Gỡ")}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>

                {/* Note Composer + Chronological Timeline */}
                <Card title={t("Nhật ký điều tra & dòng thời gian")}>
                  <form onSubmit={submitNote} className="mb-4 space-y-2">
                    <label className="block text-xs">
                      <span className="mb-1 block font-semibold text-[var(--q-muted)]">{t("Thêm ghi chú phân tích (ghi vào chuỗi băm Audit)")}</span>
                      <textarea
                        rows={2}
                        maxLength={2000}
                        value={noteDraft}
                        onChange={e => setNoteDraft(e.target.value)}
                        placeholder={t("Nhập nhận định kỹ thuật, chỉ dấu IOC hoặc bước xử lý tiếp theo…")}
                        className="w-full rounded-[8px] border border-[var(--q-field-line)] bg-[var(--q-soft)] p-2.5 text-xs text-[var(--q-ink)]"
                      />
                    </label>
                    <div className="flex justify-end">
                      <Button type="submit" variant="primary" disabled={addNote.isPending || !noteDraft.trim()}>
                        <MessageSquarePlus size={14} aria-hidden="true" />
                        {addNote.isPending ? t("Đang lưu…") : t("Thêm ghi chú")}
                      </Button>
                    </div>
                  </form>

                  <Timeline items={detail.data.timeline} now={now} />
                </Card>
              </>
            );
          })() : null}
        </section>
      </div>
    </div>
  );
}
