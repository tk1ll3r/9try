import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, ClipboardCheck, ShieldAlert, UserCheck, XCircle } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { Button } from "../../../../kernel/ui/Button";
import { useAdminRoleAccess } from "../../../../kernel/ui/RoleSwitch";
import { markDemo } from "../../application/demoProgress";
import type { AdminTrailItem, ApprovalItem, ApprovalKind } from "../../domain/CryptoGateway";
import { useNow } from "../live";
import { Segmented } from "../parts";
import { Badge, Card, Cell, errorText, InlineSkeleton, key, Metric, Mono, QueryError, relative, Row, Table, Tabs, type Tone } from "../ui";
import type { SectionProps } from ".";

type ReviewTab = "approvals" | "trail" | "content";
type TrailFilter = "unreviewed" | "suspicious" | "reviewed" | "all";

function kindLabel(kind: ApprovalKind, args: Record<string, unknown>): string {
  if (kind === "role_grant") {
    const role = String(args?.role ?? "");
    if (role === "crypto_admin") return t("Cấp quyền Admin Crypto");
    if (role === "app_admin") return t("Cấp quyền quản trị ứng dụng");
    return t("Cấp quyền quản trị");
  }
  if (kind === "account_delete") return t("Xóa hẳn tài khoản");
  if (kind === "rule_disable") return t("Tắt quy tắc phát hiện");
  if (kind === "soc_role_grant") return t("Cấp quyền quản trị tổ chức SOC");
  if (kind === "source_activate") return t("Kích hoạt nguồn log ký");
  return t("Thu hồi khóa ký sớm");
}

function approvalTargetText(item: ApprovalItem): string {
  if (item.kind === "key_retire" || item.kind === "rule_disable" || item.kind === "source_activate" || item.kind === "soc_role_grant") {
    return item.target;
  }
  if (item.target_name && item.target_username) return `${item.target_name} (@${item.target_username})`;
  return item.target_name || item.target_username || item.target;
}

function executeHref(item: ApprovalItem): string {
  if (item.kind === "key_retire") return "/crypto/keys";
  if (item.kind === "source_activate" || item.kind === "soc_role_grant") return "/crypto/keys?tab=sources";
  if (item.kind === "rule_disable") return "/crypto/detections";
  return `/admin/members?user=${encodeURIComponent(item.target)}`;
}

function approvalStatusLabel(status: ApprovalItem["status"]): string {
  switch (status) {
    case "pending": return t("Chờ duyệt");
    case "approved": return t("Đã duyệt");
    case "rejected": return t("Từ chối");
    case "cancelled": return t("Đã hủy");
    case "expired": return t("Hết hạn");
    case "executed": return t("Đã thực hiện");
  }
}

function approvalStatusTone(status: ApprovalItem["status"]): Tone {
  switch (status) {
    case "pending": return "ink";
    case "approved": return "ink";
    case "rejected": return "alert";
    case "expired": return "alert";
    case "cancelled":
    case "executed": return "quiet";
  }
}

function formatCountdown(seconds: number): string {
  const clamped = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function trailVerdictLabel(verdict: AdminTrailItem["verdict"]): string {
  switch (verdict) {
    case "unreviewed": return t("Chưa soát");
    case "ok": return t("Đã soát");
    case "suspicious": return t("Đáng ngờ");
    case "resolved": return t("Đã xử lý");
  }
}

function trailVerdictTone(verdict: AdminTrailItem["verdict"]): Tone {
  switch (verdict) {
    case "suspicious": return "alert";
    case "unreviewed": return "ink";
    case "ok":
    case "resolved": return "quiet";
  }
}

export default function ReviewSection({ api }: SectionProps) {
  const client = useQueryClient();
  const { hasAppAdmin } = useAdminRoleAccess();
  const [params, setParams] = useSearchParams();
  const rawTab = params.get("tab");
  const tab: ReviewTab = rawTab === "trail" || rawTab === "content" ? rawTab : "approvals";
  const now = useNow(1000);

  const setTab = (nextTab: ReviewTab) => {
    setParams(current => {
      const next = new URLSearchParams(current);
      if (nextTab === "approvals") next.delete("tab"); else next.set("tab", nextTab);
      return next;
    }, { replace: true });
  };

  // Approvals state
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [approvalFeedback, setApprovalFeedback] = useState<string | null>(null);

  // Admin trail state (cursor-based pagination using `next_before`)
  const [trailFilter, setTrailFilter] = useState<TrailFilter>("unreviewed");
  const [olderTrailItems, setOlderTrailItems] = useState<AdminTrailItem[]>([]);
  const [olderNextBefore, setOlderNextBefore] = useState<number | null | undefined>(undefined);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [flagTarget, setFlagTarget] = useState<{ id: number; mode: "suspicious" | "resolved" } | null>(null);
  const [flagNote, setFlagNote] = useState("");
  const [trailFeedback, setTrailFeedback] = useState<string | null>(null);

  const overview = useQuery({
    queryKey: key("overview"),
    queryFn: () => api.overview(),
    staleTime: 20_000,
  });

  const approvals = useQuery({
    queryKey: key("approvals"),
    queryFn: () => api.approvals("all"),
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
    staleTime: 10_000,
  });

  const trail = useQuery({
    queryKey: key("admin-trail", trailFilter),
    queryFn: () => api.adminTrail({ status: trailFilter, limit: 50 }),
    enabled: tab === "trail",
    staleTime: 15_000,
  });

  const loadMoreTrail = useMutation({
    mutationFn: (before: number) => api.adminTrail({ status: trailFilter, limit: 50, before }),
    onSuccess: page => {
      setOlderTrailItems(prev => {
        const seen = new Set(prev.map(i => i.id));
        return [...prev, ...page.items.filter(i => !seen.has(i.id))];
      });
      setOlderNextBefore(page.next_before);
    },
  });

  const adminHealth = useQuery({
    queryKey: key("admin-health"),
    queryFn: () => api.adminHealth(),
    enabled: hasAppAdmin,
    staleTime: 50_000,
    retry: false,
  });

  const refreshReview = () => {
    setOlderTrailItems([]);
    setOlderNextBefore(undefined);
    void client.invalidateQueries({ queryKey: key("approvals") });
    void client.invalidateQueries({ queryKey: key("admin-trail") });
    void client.invalidateQueries({ queryKey: key("overview") });
    void client.invalidateQueries({ queryKey: key("detections") });
    void client.invalidateQueries({ queryKey: key("keys") });
  };

  const decide = useMutation({
    mutationFn: ({ id, decision, note }: { id: string; decision: "approve" | "reject"; note: string }) =>
      api.decideApproval(id, decision, note),
    onSuccess: (item, vars) => {
      setNotes(prev => {
        const next = { ...prev };
        delete next[vars.id];
        return next;
      });
      if (vars.decision === "approve") {
        markDemo("approval");
        setApprovalFeedback(
          item.self_approved
            ? t("Đã tự duyệt yêu cầu (đã ghi cảnh báo H14). Hãy thực hiện trong vòng 1 giờ.")
            : t("Đã phê duyệt yêu cầu. Người gửi có 1 giờ để thực hiện thao tác."),
        );
      } else {
        setApprovalFeedback(t("Đã từ chối yêu cầu duyệt."));
      }
      refreshReview();
    },
  });

  const cancel = useMutation({
    mutationFn: (id: string) => api.cancelApproval(id),
    onSuccess: () => {
      setApprovalFeedback(t("Đã hủy yêu cầu duyệt."));
      refreshReview();
    },
  });

  const reviewEvents = useMutation({
    mutationFn: ({ ids, verdict, note }: { ids: number[]; verdict: "ok" | "suspicious" | "resolved"; note?: string }) =>
      api.reviewAdminEvents(ids, verdict, note),
    onSuccess: (res) => {
      setSelectedIds([]);
      setFlagTarget(null);
      setFlagNote("");
      setTrailFeedback(
        res.verdict === "ok"
          ? t("Đã đánh dấu {0} thao tác là hợp lệ.", res.updated)
          : res.verdict === "suspicious"
            ? t("Đã gắn cờ đáng ngờ cho {0} thao tác.", res.updated)
            : t("Đã đánh dấu xử lý xong {0} thao tác đáng ngờ.", res.updated),
      );
      refreshReview();
    },
  });

  const myUserId = overview.data?.admin.user_id ?? null;
  const soloAdmin = approvals.data?.solo_crypto_admin ?? false;
  const selfAfterSec = approvals.data?.self_approve_after_seconds ?? 1800;

  const { pendingItems, approvedItems, historyItems } = useMemo(() => {
    const items = approvals.data?.items ?? [];
    return {
      pendingItems: items.filter(item => item.status === "pending"),
      approvedItems: items.filter(item => item.status === "approved"),
      historyItems: items.filter(item => item.status !== "pending" && item.status !== "approved"),
    };
  }, [approvals.data]);

  const pendingCount = approvals.data?.counts.pending ?? overview.data?.approvals?.pending ?? 0;
  const overdueCount = approvals.data?.counts.overdue ?? overview.data?.approvals?.overdue ?? 0;
  const unreviewedTrail = trail.data?.counts.unreviewed ?? overview.data?.reviews?.unreviewed ?? 0;
  const suspiciousTrail = trail.data?.counts.suspicious ?? overview.data?.reviews?.suspicious ?? 0;
  const contentQueue = adminHealth.data
    ? adminHealth.data.openReports + adminHealth.data.unreadFeedback
    : 0;

  const allTrailItems = useMemo(() => {
    const first = trail.data?.items ?? [];
    if (!olderTrailItems.length) return first;
    const seen = new Set(first.map(i => i.id));
    return [...first, ...olderTrailItems.filter(i => !seen.has(i.id))];
  }, [trail.data?.items, olderTrailItems]);

  const activeNextBefore = olderNextBefore !== undefined ? olderNextBefore : (trail.data?.next_before ?? null);

  const selectableTrailIds = useMemo(
    () => allTrailItems.filter(item => item.verdict === "unreviewed").map(item => item.id),
    [allTrailItems],
  );

  const toggleSelect = (id: number) => {
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]));
  };

  const toggleAllVisible = () => {
    if (selectedIds.length === selectableTrailIds.length && selectableTrailIds.length > 0) {
      setSelectedIds([]);
    } else {
      setSelectedIds(selectableTrailIds);
    }
  };

  return (
    <Tabs<ReviewTab>
      label={t("Khu vực kiểm duyệt")}
      value={tab}
      onChange={setTab}
      tabs={[
        { id: "approvals", label: t("Chờ duyệt"), count: pendingCount },
        { id: "trail", label: t("Thao tác quản trị"), count: unreviewedTrail + suspiciousTrail },
        { id: "content", label: t("Tài khoản & nội dung"), count: hasAppAdmin ? contentQueue : undefined },
      ]}
    >
      {tab === "approvals" && (
        <div className="space-y-4">
          {approvalFeedback && (
            <p role="status" className="rounded-[8px] border border-[var(--q-line-strong)] bg-[var(--q-soft)] px-3 py-2 text-xs font-medium text-[var(--q-ink)]">
              {approvalFeedback}
            </p>
          )}
          {(decide.error || cancel.error) && (
            <p role="alert" className="rounded-[8px] border border-[var(--q-sig-ink)] bg-[var(--q-sig-soft)] px-3 py-2 text-xs font-medium text-[var(--q-sig-ink)]">
              {errorText(decide.error ?? cancel.error)}
            </p>
          )}

          <Card
            title={t("Hàng đợi duyệt hai người")}
            action={
              <div className="flex flex-wrap items-center gap-2">
                {overdueCount > 0 && <Badge tone="critical">{t("{0} quá 1 giờ", overdueCount)}</Badge>}
                <Badge tone={pendingCount > 0 ? "ink" : "quiet"}>{t("{0} chờ duyệt", pendingCount)}</Badge>
              </div>
            }
          >
            {approvals.isPending ? (
              <InlineSkeleton lines={3} label={t("Đang tải yêu cầu duyệt…")} />
            ) : approvals.error ? (
              <QueryError error={approvals.error} retry={() => void approvals.refetch()} />
            ) : pendingItems.length === 0 ? (
              <div className="flex items-start gap-3 py-2 text-sm text-[var(--q-muted)]">
                <ClipboardCheck size={18} className="mt-0.5 shrink-0 text-[var(--q-ink)]" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="font-medium text-[var(--q-ink)]">
                    {t("Chưa có yêu cầu thao tác nhạy cảm nào đang chờ duyệt.")}
                  </p>
                  <p className="text-xs leading-5">
                    {t("Các thao tác cấp quyền quản trị, xóa tài khoản và thu hồi sớm khóa ký sẽ xuất hiện tại đây để quản trị viên thứ hai phê duyệt hoặc từ chối kèm ghi chú.")}
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {pendingItems.map(item => {
                  const isMine = myUserId != null && item.requested_by === myUserId;
                  const ageSec = Math.max(0, (now - Date.parse(item.requested_at)) / 1000);
                  const remainingWaitSec = Math.max(0, selfAfterSec - ageSec);
                  const canSelfApprove = isMine && soloAdmin && remainingWaitSec <= 0;
                  const isOverdue = ageSec > 3600;
                  const noteValue = notes[item.id] ?? "";
                  const noteValid = noteValue.trim().length >= 3 && noteValue.trim().length <= 300;

                  return (
                    <div
                      key={item.id}
                      className={`rounded-[10px] border p-3.5 ${isOverdue ? "border-[var(--q-sig-ink)] bg-[var(--q-sig-soft)]/30" : "border-[var(--q-line)] bg-[var(--q-panel)]"}`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone={isOverdue ? "critical" : "ink"}>{kindLabel(item.kind, item.args)}</Badge>
                            {isOverdue && <Badge tone="alert">{t("Quá 1 giờ chưa xử lý")}</Badge>}
                            {isMine && <Badge tone="quiet">{t("Yêu cầu của bạn")}</Badge>}
                          </div>
                          <p className="text-sm font-semibold text-[var(--q-ink)]">
                            {t("Đối tượng:")} <span className="font-mono">{approvalTargetText(item)}</span>
                          </p>
                          <p className="text-xs text-[var(--q-muted)]">
                            {t("Người yêu cầu: {0} · gửi {1} · hết hạn {2}",
                              item.requester_name || item.requester_username || item.requested_by.slice(0, 8),
                              relative(item.requested_at, now),
                              relative(item.expires_at, now),
                            )}
                          </p>
                          <p className="text-xs leading-5 text-[var(--q-ink)]">
                            <span className="text-[var(--q-muted)]">{t("Lý do:")} </span>
                            {item.reason}
                          </p>
                        </div>
                        <Button
                          variant="ghost"
                          className="min-h-11 px-3 text-xs"
                          disabled={cancel.isPending}
                          onClick={() => cancel.mutate(item.id)}
                        >
                          {t("Hủy yêu cầu")}
                        </Button>
                      </div>

                      <div className="mt-3 border-t border-[var(--q-line)] pt-3">
                        {!isMine ? (
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                            <input
                              type="text"
                              value={noteValue}
                              onChange={event => setNotes(prev => ({ ...prev, [item.id]: event.target.value }))}
                              placeholder={t("Ghi chú phê duyệt hoặc từ chối (3–300 ký tự)…")}
                              aria-label={t("Ghi chú quyết định cho {0}", approvalTargetText(item))}
                              className="min-h-11 flex-1 rounded-[8px] border border-[var(--q-field-line)] bg-[var(--q-panel)] px-3 text-xs text-[var(--q-ink)]"
                            />
                            <div className="flex flex-wrap gap-2">
                              <Button
                                variant="primary"
                                className="min-h-11 px-3.5 text-xs"
                                disabled={!noteValid || decide.isPending}
                                onClick={() => decide.mutate({ id: item.id, decision: "approve", note: noteValue.trim() })}
                              >
                                <CheckCircle2 size={14} aria-hidden="true" />
                                {t("Duyệt")}
                              </Button>
                              <Button
                                variant="danger"
                                className="min-h-11 px-3.5 text-xs"
                                disabled={!noteValid || decide.isPending}
                                onClick={() => decide.mutate({ id: item.id, decision: "reject", note: noteValue.trim() })}
                              >
                                <XCircle size={14} aria-hidden="true" />
                                {t("Từ chối")}
                              </Button>
                            </div>
                          </div>
                        ) : !soloAdmin ? (
                          <p className="text-xs text-[var(--q-muted)]">
                            {t("Chờ người khác duyệt — đang có Admin Crypto khác hoạt động nên không thể tự duyệt.")}
                          </p>
                        ) : !canSelfApprove ? (
                          <p className="text-xs text-[var(--q-muted)]">
                            {t("Bạn là Admin Crypto duy nhất. Tự duyệt được sau {0} (hệ thống sẽ tạo cảnh báo H14).", formatCountdown(remainingWaitSec))}
                          </p>
                        ) : (
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                            <input
                              type="text"
                              value={noteValue}
                              onChange={event => setNotes(prev => ({ ...prev, [item.id]: event.target.value }))}
                              placeholder={t("Ghi lý do tự duyệt khẩn cấp (3–300 ký tự)…")}
                              aria-label={t("Ghi chú tự duyệt cho {0}", approvalTargetText(item))}
                              className="min-h-11 flex-1 rounded-[8px] border border-[var(--q-field-line)] bg-[var(--q-panel)] px-3 text-xs text-[var(--q-ink)]"
                            />
                            <Button
                              variant="danger"
                              className="min-h-11 px-3.5 text-xs"
                              disabled={!noteValid || decide.isPending}
                              onClick={() => decide.mutate({ id: item.id, decision: "approve", note: noteValue.trim() })}
                            >
                              <ShieldAlert size={14} aria-hidden="true" />
                              {t("Tự duyệt (tạo cảnh báo H14)")}
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {approvedItems.length > 0 && (
            <Card
              title={t("Đã duyệt — chờ thực hiện (hạn 1 giờ)")}
              action={<Badge tone="ink">{approvedItems.length}</Badge>}
            >
              <div className="space-y-2.5">
                {approvedItems.map(item => {
                  const leftSec = item.execute_by ? Math.max(0, (Date.parse(item.execute_by) - now) / 1000) : 0;
                  return (
                    <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[var(--q-line)] bg-[var(--q-soft)] px-3 py-2.5">
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone="ink">{kindLabel(item.kind, item.args)}</Badge>
                          {item.self_approved && <Badge tone="alert">{t("Tự duyệt · H14")}</Badge>}
                          <span className="font-mono text-xs font-semibold text-[var(--q-ink)]">{approvalTargetText(item)}</span>
                        </div>
                        <p className="text-xs text-[var(--q-muted)]">
                          {t("Người duyệt: {0} · còn {1} để thực hiện",
                            item.decider_name || item.decided_by?.slice(0, 8) || "—",
                            formatCountdown(leftSec),
                          )}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Link to={executeHref(item)} className="ops-icon-button !text-xs">
                          <span>{t("Tới màn hình thực hiện")}</span>
                          <ArrowRight size={13} aria-hidden="true" />
                        </Link>
                        <Button
                          variant="ghost"
                          className="min-h-11 px-3 text-xs"
                          disabled={cancel.isPending}
                          onClick={() => cancel.mutate(item.id)}
                        >
                          {t("Hủy yêu cầu")}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          {historyItems.length > 0 && (
            <details className="rounded-[10px] border border-[var(--q-line)] bg-[var(--q-panel)]">
              <summary className="flex min-h-11 cursor-pointer items-center justify-between px-4 py-2 text-xs font-semibold text-[var(--q-ink)]">
                <span>{t("Lịch sử yêu cầu duyệt ({0})", historyItems.length)}</span>
                <span className="text-[var(--q-muted)]">{t("Bấm để mở rộng")}</span>
              </summary>
              <div className="border-t border-[var(--q-line)] p-3">
                <Table
                  columns={[t("Thao tác"), t("Đối tượng"), t("Trạng thái"), t("Người duyệt"), t("Ghi chú"), t("Thời điểm")]}
                  empty={historyItems.length === 0}
                >
                  {historyItems.map(item => (
                    <Row key={item.id}>
                      <Cell>
                        <div className="font-medium text-[var(--q-ink)]">{kindLabel(item.kind, item.args)}</div>
                        {item.self_approved && <div className="mt-1"><Badge tone="alert">H14</Badge></div>}
                      </Cell>
                      <Cell><Mono>{approvalTargetText(item)}</Mono></Cell>
                      <Cell><Badge tone={approvalStatusTone(item.status)}>{approvalStatusLabel(item.status)}</Badge></Cell>
                      <Cell>{item.decider_name || "—"}</Cell>
                      <Cell className="max-w-xs truncate">{item.decision_note || item.reason}</Cell>
                      <Cell>{relative(item.executed_at || item.decided_at || item.requested_at, now)}</Cell>
                    </Row>
                  ))}
                </Table>
              </div>
            </details>
          )}
        </div>
      )}

      {tab === "trail" && (
        <Card
          title={t("Nhật ký thao tác quản trị cần soát")}
          action={
            <div className="flex flex-wrap items-center gap-2">
              {suspiciousTrail > 0 && <Badge tone="alert">{t("{0} đáng ngờ", suspiciousTrail)}</Badge>}
              <Badge tone={unreviewedTrail > 0 ? "ink" : "quiet"}>{t("{0} chưa soát", unreviewedTrail)}</Badge>
            </div>
          }
        >
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Segmented<TrailFilter>
                label={t("Lọc trạng thái soát thao tác quản trị")}
                value={trailFilter}
                onChange={next => {
                  setTrailFilter(next);
                  setOlderTrailItems([]);
                  setOlderNextBefore(undefined);
                  setSelectedIds([]);
                  setFlagTarget(null);
                }}
                options={[
                  { value: "unreviewed", label: `${t("Chưa soát")} (${trail.data?.counts.unreviewed ?? unreviewedTrail})` },
                  { value: "suspicious", label: `${t("Đáng ngờ")} (${trail.data?.counts.suspicious ?? suspiciousTrail})` },
                  { value: "reviewed", label: `${t("Đã soát")} (${trail.data?.counts.reviewed ?? 0})` },
                  { value: "all", label: `${t("Tất cả")} (${trail.data?.counts.total ?? 0})` },
                ]}
              />
              {selectedIds.length > 0 && (
                <Button
                  variant="primary"
                  className="min-h-11 px-3.5 text-xs"
                  disabled={reviewEvents.isPending}
                  onClick={() => reviewEvents.mutate({ ids: selectedIds, verdict: "ok" })}
                >
                  <CheckCircle2 size={14} aria-hidden="true" />
                  {t("Đánh dấu đã soát ({0})", selectedIds.length)}
                </Button>
              )}
            </div>

            {trailFeedback && (
              <p role="status" className="rounded-[8px] border border-[var(--q-line-strong)] bg-[var(--q-soft)] px-3 py-2 text-xs font-medium text-[var(--q-ink)]">
                {trailFeedback}
              </p>
            )}
            {reviewEvents.error && (
              <p role="alert" className="rounded-[8px] border border-[var(--q-sig-ink)] bg-[var(--q-sig-soft)] px-3 py-2 text-xs font-medium text-[var(--q-sig-ink)]">
                {errorText(reviewEvents.error)}
              </p>
            )}

            {trail.isPending ? (
              <InlineSkeleton lines={4} label={t("Đang đọc thao tác quản trị…")} />
            ) : trail.error ? (
              <QueryError error={trail.error} retry={() => void trail.refetch()} />
            ) : !trail.data.items.length ? (
              <div className="flex items-start gap-3 py-3 text-sm text-[var(--q-muted)]">
                <ShieldAlert size={18} className="mt-0.5 shrink-0 text-[var(--q-ink)]" aria-hidden="true" />
                <p className="text-xs leading-5">
                  {t("Không có thao tác quản trị nào trong mục lọc này.")}
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {selectableTrailIds.length > 0 && (
                  <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-xs font-medium text-[var(--q-muted)]">
                    <input
                      type="checkbox"
                      className="size-4 accent-[var(--q-ink)]"
                      checked={selectedIds.length === selectableTrailIds.length && selectableTrailIds.length > 0}
                      onChange={toggleAllVisible}
                    />
                    {t("Chọn tất cả dòng chưa soát ({0})", selectableTrailIds.length)}
                  </label>
                )}

                {allTrailItems.map(item => {
                  const isSelected = selectedIds.includes(item.id);
                  const isFlagging = flagTarget?.id === item.id;
                  const canFlagSuspicious = item.verdict === "unreviewed" || item.verdict === "ok";
                  const canResolve = item.verdict === "suspicious";

                  return (
                    <div
                      key={item.id}
                      className={`rounded-[10px] border p-3 ${item.verdict === "suspicious" ? "border-[var(--q-sig-ink)] bg-[var(--q-sig-soft)]/25" : "border-[var(--q-line)] bg-[var(--q-panel)]"}`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5">
                          {item.verdict === "unreviewed" && (
                            <label className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
                              <input
                                type="checkbox"
                                className="size-4 accent-[var(--q-ink)]"
                                checked={isSelected}
                                aria-label={t("Chọn sự kiện #{0}", item.id)}
                                onChange={() => toggleSelect(item.id)}
                              />
                            </label>
                          )}
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge tone={trailVerdictTone(item.verdict)}>{trailVerdictLabel(item.verdict)}</Badge>
                              <span className="font-semibold text-[var(--q-ink)]"><Mono>{item.action}</Mono></span>
                              <span className="text-xs text-[var(--q-muted)]">{relative(item.event_time, now)}</span>
                            </div>
                            <p className="text-xs text-[var(--q-ink)]">
                              <span className="text-[var(--q-muted)]">{t("Người làm:")} </span>
                              {item.actor_name || item.actor_username || item.actor_id?.slice(0, 8) || "—"}
                              {item.target && (
                                <>
                                  {" · "}
                                  <span className="text-[var(--q-muted)]">{t("Đối tượng:")} </span>
                                  <span className="font-mono">{item.target_name || item.target_username || item.target}</span>
                                </>
                              )}
                            </p>
                            {item.reason && (
                              <p className="text-xs text-[var(--q-muted)]">
                                {t("Lý do:")} <span className="text-[var(--q-ink)]">{item.reason}</span>
                              </p>
                            )}
                            {item.review_note && (
                              <p className="text-xs text-[var(--q-muted)]">
                                {t("Ghi chú soát:")} <span className="text-[var(--q-ink)]">{item.review_note}</span>
                              </p>
                            )}
                            <div className="flex flex-wrap items-center gap-3 text-xs">
                              {item.request_id && (
                                <Link
                                  to={`/crypto/telemetry?request=${encodeURIComponent(item.request_id)}`}
                                  className="inline-flex min-h-11 items-center font-mono underline decoration-[var(--q-line-strong)] underline-offset-4 hover:text-[var(--q-ink)]"
                                >
                                  req:{item.request_id.slice(0, 12)}
                                </Link>
                              )}
                              {(item.before != null || item.after != null) && (
                                <details className="inline-block">
                                  <summary className="inline-flex min-h-11 cursor-pointer items-center text-xs text-[var(--q-muted)] underline underline-offset-4">
                                    {t("Xem trước → sau")}
                                  </summary>
                                  <pre className="mt-1 max-w-xl overflow-x-auto rounded-[8px] border border-[var(--q-line)] bg-[var(--q-soft)] p-2 font-mono text-xs text-[var(--q-ink)]">
                                    {JSON.stringify({ before: item.before, after: item.after }, null, 2)}
                                  </pre>
                                </details>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {item.verdict === "unreviewed" && (
                            <Button
                              variant="secondary"
                              className="min-h-11 px-3 text-xs"
                              disabled={reviewEvents.isPending}
                              onClick={() => reviewEvents.mutate({ ids: [item.id], verdict: "ok" })}
                            >
                              {t("Đã soát")}
                            </Button>
                          )}
                          {canFlagSuspicious && (
                            <Button
                              variant="danger"
                              className="min-h-11 px-3 text-xs"
                              disabled={reviewEvents.isPending}
                              onClick={() => {
                                setFlagTarget({ id: item.id, mode: "suspicious" });
                                setFlagNote("");
                              }}
                            >
                              {t("Đáng ngờ…")}
                            </Button>
                          )}
                          {canResolve && (
                            <Button
                              variant="primary"
                              className="min-h-11 px-3 text-xs"
                              disabled={reviewEvents.isPending}
                              onClick={() => {
                                setFlagTarget({ id: item.id, mode: "resolved" });
                                setFlagNote("");
                              }}
                            >
                              {t("Đã xử lý…")}
                            </Button>
                          )}
                        </div>
                      </div>

                      {isFlagging && flagTarget && (
                        <div className="mt-3 flex flex-col gap-2 border-t border-[var(--q-line)] pt-3 sm:flex-row sm:items-center">
                          <input
                            type="text"
                            value={flagNote}
                            onChange={event => setFlagNote(event.target.value)}
                            placeholder={
                              flagTarget.mode === "suspicious"
                                ? t("Ghi rõ lý do đánh dấu đáng ngờ (3–300 ký tự)…")
                                : t("Ghi kết quả xử lý sự kiện đáng ngờ (3–300 ký tự)…")
                            }
                            aria-label={t("Ghi chú kiểm duyệt cho sự kiện #{0}", item.id)}
                            className="min-h-11 flex-1 rounded-[8px] border border-[var(--q-field-line)] bg-[var(--q-panel)] px-3 text-xs text-[var(--q-ink)]"
                          />
                          <div className="flex gap-2">
                            <Button
                              variant={flagTarget.mode === "suspicious" ? "danger" : "primary"}
                              className="min-h-11 px-3 text-xs"
                              disabled={flagNote.trim().length < 3 || flagNote.trim().length > 300 || reviewEvents.isPending}
                              onClick={() => reviewEvents.mutate({ ids: [item.id], verdict: flagTarget.mode, note: flagNote.trim() })}
                            >
                              {flagTarget.mode === "suspicious" ? t("Xác nhận đáng ngờ") : t("Xác nhận đã xử lý")}
                            </Button>
                            <Button
                              variant="ghost"
                              className="min-h-11 px-3 text-xs"
                              onClick={() => setFlagTarget(null)}
                            >
                              {t("Hủy")}
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}

                {activeNextBefore != null && (
                  <div className="pt-2">
                    <Button
                      variant="secondary"
                      className="min-h-11 px-4 text-xs"
                      disabled={loadMoreTrail.isPending}
                      onClick={() => loadMoreTrail.mutate(activeNextBefore)}
                    >
                      {loadMoreTrail.isPending ? t("Đang tải thêm…") : t("Tải thêm thao tác cũ hơn")}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
        </Card>
      )}

      {tab === "content" && (
        <Card
          title={t("Tổng hợp tài khoản & nội dung")}
          action={
            hasAppAdmin ? (
              <Link to="/admin/moderation" className="ops-icon-button !text-xs">
                <span>{t("Mở /admin")}</span>
                <ArrowRight size={13} aria-hidden="true" />
              </Link>
            ) : undefined
          }
        >
          {!hasAppAdmin ? (
            <div className="flex items-start gap-3 py-2 text-sm text-[var(--q-muted)]">
              <UserCheck size={18} className="mt-0.5 shrink-0 text-[var(--q-ink)]" aria-hidden="true" />
              <p className="text-xs leading-5">
                {t("Cần quyền quản trị ứng dụng (app_admin) để xem hàng đợi báo cáo nội dung, góp ý và tài khoản tạm khóa.")}
              </p>
            </div>
          ) : adminHealth.isPending ? (
            <InlineSkeleton lines={3} label={t("Đang đọc tình trạng quản trị ứng dụng…")} />
          ) : adminHealth.data ? (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <Link to="/admin/moderation" className="block min-h-11 rounded-[10px] transition hover:opacity-90">
                  <Metric
                    label={t("Báo cáo nội dung mở")}
                    value={adminHealth.data.openReports}
                    rail={adminHealth.data.openReports > 0 ? "danger" : undefined}
                  />
                </Link>
                <Link to="/admin/feedback" className="block min-h-11 rounded-[10px] transition hover:opacity-90">
                  <Metric label={t("Góp ý chưa đọc")} value={adminHealth.data.unreadFeedback} />
                </Link>
                <Link to="/admin/system" className="block min-h-11 rounded-[10px] transition hover:opacity-90">
                  <Metric
                    label={t("Lỗi ứng dụng 24h")}
                    value={adminHealth.data.errorKinds24h}
                    rail={adminHealth.data.errorKinds24h > 0 ? "danger" : undefined}
                  />
                </Link>
                <Link to="/admin/members?filter=suspended" className="block min-h-11 rounded-[10px] transition hover:opacity-90">
                  <Metric label={t("Tài khoản tạm khóa")} value={adminHealth.data.suspendedUsers} />
                </Link>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link to="/admin/moderation" className="ops-icon-button !text-xs">
                  {t("Báo cáo nội dung")} ({adminHealth.data.openReports})
                </Link>
                <Link to="/admin/feedback" className="ops-icon-button !text-xs">
                  {t("Góp ý")} ({adminHealth.data.unreadFeedback})
                </Link>
                <Link to="/admin/members?filter=suspended" className="ops-icon-button !text-xs">
                  {t("Thành viên tạm khóa")} ({adminHealth.data.suspendedUsers})
                </Link>
                <Link to="/admin/system" className="ops-icon-button !text-xs">
                  {t("Lỗi ứng dụng")} ({adminHealth.data.errorKinds24h})
                </Link>
              </div>
            </div>
          ) : (
            <p className="text-xs text-[var(--q-muted)]">
              {t("Không thể đọc số liệu tổng hợp quản trị ứng dụng lúc này.")}
            </p>
          )}
        </Card>
      )}
    </Tabs>
  );
}
