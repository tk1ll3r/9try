import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Pause, Play } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { useAdminRoleAccess } from "../../../../kernel/ui/RoleSwitch";
import { analyzeHourly, bucketFromEdgeEvents, changes, DAY_MS } from "../../application/anomaly";
import { attention, SEAL_OVERDUE, type AttentionTone } from "../../application/attention";
import type { DetectionEvidence } from "../../domain/CryptoGateway";
import { explain } from "../../domain/reasons";
import { HourlyAnomalyChart } from "../charts";
import { useNow } from "../live";
import { Badge, InlineSkeleton, key, Mono, number, relative, short } from "../ui";
import type { SectionProps } from ".";

type Range = "24h" | "7d";

interface StatusTile {
  id: string;
  to: string;
  label: string;
  value: string;
  sub: string;
  alert: boolean;
  readAt: number;
  every: number;
}

const ATTENTION_MARK: Record<AttentionTone, string> = {
  critical: "■",
  attention: "▲",
  info: "◆",
};

function useCompactHeight() {
  const [compact, setCompact] = useState(() => (typeof window !== "undefined" ? window.innerHeight <= 820 : false));
  useEffect(() => {
    const onResize = () => setCompact(window.innerHeight <= 820);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return compact;
}

function decisionText(decision: string, status?: number | null) {
  if (status === 429) return t("Giới hạn");
  if (decision === "allow") return t("Cho qua");
  if (decision === "deny") return t("Từ chối");
  return decision;
}

function formatClock(value: string | number) {
  const ms = typeof value === "number" ? value : Date.parse(value);
  if (!Number.isFinite(ms)) return "—";
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/**
 * 1-Screen Quiet Signal SOC Command Center (/crypto).
 * Fits 100dvh on desktop (1280x800 and 1440x900) without outer page scroll; stacks cleanly on phone.
 */
export default function OverviewSection({ api }: SectionProps) {
  const { hasAppAdmin } = useAdminRoleAccess();
  const [range, setRange] = useState<Range>("24h");
  const [paused, setPaused] = useState(false);
  const now = useNow(5000);
  const compactHeight = useCompactHeight();

  // Stable 5-minute window anchor so 7d telemetry doesn't change query key every tick
  const anchor = Math.floor(now / 300_000) * 300_000;

  const overview = useQuery({
    queryKey: key("overview"),
    queryFn: () => api.overview(),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    staleTime: 25_000,
  });

  const guard = useQuery({
    queryKey: key("guard"),
    queryFn: () => api.guard(),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    staleTime: 10_000,
  });

  const keys = useQuery({
    queryKey: key("keys"),
    queryFn: () => api.keys(),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    staleTime: 50_000,
  });

  const edgeTelemetry = useQuery({
    queryKey: key("edge-telemetry", "7d", String(anchor)),
    queryFn: () => api.edgeTelemetry(anchor - 7 * DAY_MS, anchor + 300_000),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    staleTime: 50_000,
  });

  const edgeEvents = useQuery({
    queryKey: key("edge-events", "live"),
    queryFn: () => api.edgeEvents({ limit: 12 }),
    refetchInterval: paused ? false : 5_000,
    refetchIntervalInBackground: false,
    staleTime: 4_000,
  });

  const openDetectionsQuery = useQuery({
    queryKey: key("detections", "open"),
    queryFn: () => api.detections("open"),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    staleTime: 25_000,
  });

  const adminHealth = useQuery({
    queryKey: key("admin-health"),
    queryFn: () => api.adminHealth(),
    enabled: hasAppAdmin,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    staleTime: 50_000,
    retry: false,
  });

  const data = overview.data;
  const activeKey = keys.data?.items.find(item => item.status === "active");
  const overlapKeys = keys.data?.items.filter(item => item.status === "verify").length ?? 0;
  const blockedItems = guard.data?.items ?? [];
  const blockedCount = guard.data ? blockedItems.length : null;
  const detections = data?.detections;
  const audit = data?.audit;

  const auditOverdue = Boolean(
    audit &&
      audit.pending_events > 0 &&
      (!audit.batches ||
        audit.pending_events >= SEAL_OVERDUE.events ||
        (audit.oldest_pending_at ? now - Date.parse(audit.oldest_pending_at) >= SEAL_OVERDUE.ms : false)),
  );

  const tiles: StatusTile[] = [
    {
      id: "gateway",
      to: "/crypto/telemetry",
      label: "Gateway",
      value: overview.isError ? t("mất kết nối") : data ? t("hoạt động") : "…",
      sub: overview.dataUpdatedAt ? relative(overview.dataUpdatedAt, now) : t("đang kết nối"),
      alert: overview.isError,
      readAt: overview.dataUpdatedAt,
      every: 30_000,
    },
    {
      id: "detections",
      to: "/crypto/detections",
      label: t("Cảnh báo"),
      value: detections ? t("{0} đang mở", detections.open) : overview.isError ? "—" : "…",
      sub: detections?.critical_open ? t("{0} nghiêm trọng", detections.critical_open) : t("0 nghiêm trọng"),
      alert: Boolean((detections?.open ?? 0) > 0),
      readAt: overview.dataUpdatedAt,
      every: 30_000,
    },
    {
      id: "audit",
      to: "/crypto/audit",
      label: t("Chuỗi audit"),
      value: audit
        ? audit.failed_batches
          ? t("{0} lô lỗi", audit.failed_batches)
          : audit.pending_events
            ? t("{0} chờ ký", audit.pending_events)
            : t("đã niêm phong")
        : overview.isError
          ? "—"
          : "…",
      sub: audit?.last_sealed_at ? relative(audit.last_sealed_at, now) : t("chưa niêm phong"),
      alert: Boolean((audit?.failed_batches ?? 0) > 0 || auditOverdue),
      readAt: overview.dataUpdatedAt,
      every: 30_000,
    },
    {
      id: "keys",
      to: "/crypto/keys",
      label: t("Khóa ký"),
      value: activeKey ? `${activeKey.alg} · ${short(activeKey.kid, 8)}` : keys.isError ? "—" : "…",
      sub: overlapKeys ? t("{0} khóa chuyển tiếp", overlapKeys) : activeKey?.origin === "ephemeral" ? t("khóa tạm") : t("ổn định"),
      alert: activeKey?.origin === "ephemeral",
      readAt: keys.dataUpdatedAt,
      every: 60_000,
    },
    {
      id: "guard",
      to: "/crypto/detections?tab=guard",
      label: t("Bảo vệ"),
      value: blockedCount === null ? (guard.isError ? "—" : "…") : blockedCount ? t("{0} đang chặn", blockedCount) : t("thông thoáng"),
      sub: t("lọc 0 µs trước chữ ký"),
      alert: Boolean(blockedCount && blockedCount > 0),
      readAt: guard.dataUpdatedAt,
      every: 15_000,
    },
    {
      id: "attestation",
      to: "/crypto/keys?tab=sessions",
      label: t("Xác thực DB"),
      value: data?.attestation === "enforced" ? t("đang bật") : data?.attestation === "dual" ? t("đang chuyển") : data?.attestation === "off" ? t("đang tắt") : overview.isError ? "—" : "…",
      sub: data?.attestation === "enforced" ? t("bắt buộc qua Gateway") : data?.attestation === "dual" ? t("đã ký v3, chưa bắt buộc") : t("cần cấu hình khóa"),
      alert: data?.attestation === "off" || data?.attestation === "dual",
      readAt: overview.dataUpdatedAt,
      every: 30_000,
    },
  ];

  // Hourly anomaly analysis (real worker by_hour, or graceful 24h fallback from edgeEvents)
  const analysis = useMemo(() => {
    const workerBuckets = edgeTelemetry.data?.by_hour;
    if (workerBuckets) {
      return analyzeHourly(workerBuckets, now, { hasBaselineData: true });
    }
    const fallback = bucketFromEdgeEvents(edgeEvents.data?.items ?? [], now);
    return analyzeHourly(fallback, now, { hasBaselineData: false });
  }, [edgeTelemetry.data?.by_hour, edgeEvents.data?.items, now]);

  const changeNotes = useMemo(() => changes(analysis), [analysis]);

  const queue = useMemo(
    () =>
      attention(
        {
          overview: overview.data,
          guard: guard.data,
          keys: keys.data,
          adminHealth: hasAppAdmin ? adminHealth.data : null,
        },
        now,
      ),
    [overview.data, guard.data, keys.data, hasAppAdmin, adminHealth.data, now],
  );

  // Correlate live decisions with open detections or actively blocked guard sources
  const openDetectionRequestIds = useMemo(() => {
    const set = new Set<string>();
    for (const det of openDetectionsQuery.data?.items ?? []) {
      const ev = det.evidence as DetectionEvidence | undefined;
      for (const reqId of ev?.request_ids ?? []) set.add(reqId);
    }
    return set;
  }, [openDetectionsQuery.data?.items]);

  const blockedHashes = useMemo(() => {
    const set = new Set<string>();
    for (const b of blockedItems) {
      const hash = b.key.includes(":") ? b.key.split(":").slice(1).join(":") : b.key;
      set.add(hash);
    }
    return set;
  }, [blockedItems]);

  const rangeTotal = range === "7d"
    ? analysis.days7.reduce((sum, d) => sum + d.total, 0)
    : analysis.points.reduce((sum, p) => sum + p.total, 0);
  const rangeDeny = range === "7d"
    ? analysis.days7.reduce((sum, d) => sum + d.deny, 0)
    : analysis.points.reduce((sum, p) => sum + p.deny, 0);
  const criticalCount = queue.filter(item => item.tone === "critical").length;
  const attentionCount = queue.filter(item => item.tone === "attention").length;
  const urgentCount = criticalCount + attentionCount;
  const recentRows = (edgeEvents.data?.items ?? []).slice(0, compactHeight ? 5 : 8);

  return (
    <div className="ops-cmd-shell">
      {/* 1. Compact Top Summary Strip + [24h | 7d] Range Toggle */}
      <div
        role="region"
        aria-label={t("Tóm tắt tình hình SOC")}
        className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[var(--q-line)] bg-[var(--q-panel)] px-3.5 py-1.5 shadow-[var(--q-shadow)]"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
          {overview.isError ? (
            <Badge tone="critical">{t("Mất kết nối Gateway")}</Badge>
          ) : urgentCount > 0 ? (
            <Badge tone={criticalCount > 0 ? "critical" : "warn"}>
              {t("{0} việc cần xử lý", queue.length)}
            </Badge>
          ) : (
            <Badge tone="ok" mark>{t("Ổn định · Không có bất thường")}</Badge>
          )}
          {queue[0] && (
            <span className="hidden truncate text-[var(--q-muted)] sm:inline">
              {queue[0].title}
            </span>
          )}
        </div>

        <div className="inline-flex items-center rounded-[10px] border border-[var(--q-line)] bg-[var(--q-soft)] p-0.5" role="group" aria-label={t("Khung thời gian biểu đồ")}>
          {(["24h", "7d"] as const).map(opt => {
            const active = range === opt;
            return (
              <button
                key={opt}
                type="button"
                aria-pressed={active}
                onClick={() => setRange(opt)}
                className={`min-h-11 cursor-pointer rounded-[8px] px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--q-info)] ${
                  active
                    ? "bg-[var(--q-panel)] text-[var(--q-ink)] shadow-xs"
                    : "text-[var(--q-muted)] hover:text-[var(--q-ink)]"
                }`}
              >
                {opt === "24h" ? t("24 giờ") : t("7 ngày")}
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Row of 6 Status Tiles */}
      <section aria-label={t("Trạng thái Gateway")} className="shrink-0">
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          {tiles.map(tile => {
            const stale = tile.readAt > 0 && now - tile.readAt > tile.every * 2;
            const isCriticalTile = (tile.id === "gateway" && overview.isError) || (tile.id === "detections" && Boolean(detections?.critical_open));
            const tileTone = isCriticalTile ? "critical" : tile.alert ? "warn" : tile.id === "gateway" && data ? "ok" : undefined;
            return (
              <li key={tile.id} className="min-w-0">
                <Link
                  to={tile.to}
                  data-alert={isCriticalTile ? "true" : undefined}
                  data-tone={tileTone}
                  aria-label={`${tile.label}: ${tile.value}, ${tile.sub}`}
                  className="ops-status-tile"
                >
                  <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-[var(--q-muted)]">
                    {!tile.alert && data ? (
                      <span className="size-1.5 shrink-0 rounded-full bg-[var(--q-ok)]" aria-hidden="true" />
                    ) : null}
                    <span className="min-w-0 truncate">{tile.label}</span>
                    {isCriticalTile ? (
                      <span className="shrink-0 text-[var(--q-sig-ink)]" aria-hidden="true">■</span>
                    ) : tile.alert ? (
                      <span className="shrink-0 text-[var(--q-warn-ink)]" aria-hidden="true">▲</span>
                    ) : null}
                    {stale && (
                      <span className="ml-auto shrink-0 rounded-full bg-[var(--q-warn-soft)] px-1.5 text-xs font-semibold text-[var(--q-warn-ink)]">
                        {t("cũ")}
                      </span>
                    )}
                  </span>
                  <span
                    className={`mt-0.5 truncate text-sm font-semibold tabular-nums ${tile.id === "keys" ? "font-mono" : ""} ${
                      isCriticalTile
                        ? "text-[var(--q-sig-ink)]"
                        : tile.alert
                          ? "text-[var(--q-warn-ink)]"
                          : tile.id === "gateway" && data
                            ? "text-[var(--q-ok-ink)]"
                            : "text-[var(--q-ink)]"
                    }`}
                  >
                    {tile.value}
                  </span>
                  <span className="truncate text-xs text-[var(--q-muted)]">{tile.sub}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      {/* 3. Main 2-Column Command Body (Desktop: 1.48fr left / 1fr right; Phone: Cần xử lý first) */}
      <div className="ops-cmd-body">
        {/* Left Column: Anomaly Chart + Recent Decisions */}
        <div className="ops-cmd-col max-lg:order-2">
          {/* Block A: Dominant 24h Anomaly Chart + "Điều gì đã thay đổi" */}
          <section aria-label={t("Biến động 24 giờ so với nền 7 ngày")} className="ops-cmd-pane flex-[1.65]">
            <div className="ops-cmd-pane-head">
              <div className="flex min-w-0 flex-wrap items-baseline gap-2">
                <h2 className="text-sm font-semibold text-[var(--q-ink)]">
                  {range === "24h" ? t("Biến động 24 giờ so với nền 7 ngày") : t("Lưu lượng 7 ngày gần nhất")}
                </h2>
                <span className="text-xs tabular-nums text-[var(--q-muted)]">
                  {t("Tổng {0} · Từ chối {1}", number(rangeTotal, 0), number(rangeDeny, 0))}
                </span>
              </div>
              <Link
                to="/crypto/telemetry"
                className="inline-flex min-h-11 items-center gap-1 rounded-[6px] px-2 text-xs font-semibold text-[var(--q-muted)] transition-colors hover:bg-[var(--q-hover)] hover:text-[var(--q-ink)]"
              >
                <span>{t("Lưu lượng")}</span>
                <ArrowRight size={13} aria-hidden="true" />
              </Link>
            </div>

            <div className="flex min-h-0 flex-1 flex-col justify-between px-3.5 py-2.5">
              {edgeTelemetry.isPending && !edgeEvents.data ? (
                <InlineSkeleton lines={4} label={t("Đang tải biểu đồ lưu lượng…")} />
              ) : (
                <HourlyAnomalyChart analysis={analysis} range={range} />
              )}

              {/* "Điều gì đã thay đổi" (max 3 plain-language notes) */}
              <div className="mt-2 shrink-0 border-t border-[var(--q-line)] pt-2">
                <p className="text-xs font-semibold text-[var(--q-muted)]">{t("Điều gì đã thay đổi")}</p>
                {changeNotes.length > 0 ? (
                  <ul className="mt-1 space-y-0.5 text-xs">
                    {changeNotes.map(note => (
                      <li key={`${note.hour}-${note.kind}`} className="flex items-baseline gap-1.5 text-[var(--q-sig-ink)]">
                        <span className="shrink-0 font-mono font-semibold" aria-hidden="true">▲</span>
                        <span className="min-w-0 truncate font-medium">{note.text}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-0.5 text-xs text-[var(--q-muted)]">
                    {analysis.baselineStatus === "ready"
                      ? t("✓ Lưu lượng 24 giờ nằm trong dải nền 7 ngày.")
                      : t("Đang tích lũy dữ liệu nền ({0}/3 ngày).", analysis.baselineDays)}
                  </p>
                )}
              </div>
            </div>
          </section>

          {/* Block B: Recent Decisions Stream */}
          <section aria-label={t("Quyết định mới nhất")} className="ops-cmd-pane flex-[0.95]">
            <div className="ops-cmd-pane-head">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-[var(--q-ink)]">{t("Quyết định mới nhất")}</h2>
                <span className="text-xs text-[var(--q-muted)]">
                  {paused ? t("tạm dừng") : t("cập nhật 5 giây")}
                </span>
              </div>
              <button
                type="button"
                aria-pressed={paused}
                onClick={() => setPaused(p => !p)}
                className="ops-icon-button !px-2.5 !text-xs"
              >
                {paused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
                <span>{paused ? t("Tiếp tục") : t("Dừng")}</span>
              </button>
            </div>

            <div className="ops-cmd-pane-scroll">
              {edgeEvents.isPending ? (
                <div className="p-3">
                  <InlineSkeleton lines={3} label={t("Đang tải quyết định mới nhất…")} />
                </div>
              ) : !recentRows.length ? (
                <p className="p-4 text-xs text-[var(--q-muted)]">{t("Chưa có quyết định nào được ghi nhận.")}</p>
              ) : (
                <ul className="divide-y divide-[var(--q-line)]">
                  {recentRows.map(ev => {
                    const correlated =
                      ev.decision === "deny" &&
                      Boolean(
                        (ev.request_id && openDetectionRequestIds.has(ev.request_id)) ||
                          (ev.ip_hash && blockedHashes.has(ev.ip_hash)),
                      );
                    const explained = explain(ev.reason);
                    const reasonLabel = ev.decision === "deny" ? (explained?.text ?? ev.reason ?? "—") : "—";
                    const decisionTone = ev.status === 429
                      ? "warn"
                      : ev.decision === "deny"
                        ? (correlated ? "alert" : "warn")
                        : ev.decision === "allow"
                          ? "ok"
                          : "quiet";
                    return (
                      <li
                        key={`${ev.id}-${ev.request_id ?? ev.event_time}`}
                        className="flex items-center gap-2.5 px-3 py-2 text-xs transition-colors hover:bg-[var(--q-hover)]/60"
                      >
                        <Badge tone={decisionTone} mark={ev.decision === "deny" ? "▲" : ev.decision === "allow" ? "✓" : undefined}>
                          {decisionText(ev.decision, ev.status)}
                        </Badge>
                        <span className="min-w-0 flex-1 truncate" title={ev.decision === "deny" ? reasonLabel : `${ev.method ?? "GET"} ${ev.route ?? ""}`}>
                          <Mono>{ev.method ?? "GET"} {ev.route ?? "—"}</Mono>
                          {ev.decision === "deny" && (
                            <span className="ml-2 text-[var(--q-muted)]">{reasonLabel}</span>
                          )}
                        </span>
                        <span className="shrink-0 font-mono text-xs tabular-nums text-[var(--q-muted)]">
                          {formatClock(ev.event_time)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        </div>

        {/* Right Column: Actionable "Cần xử lý" Queue */}
        <section aria-label={t("Cần xử lý")} className="ops-cmd-pane max-lg:order-1">
          <div className="ops-cmd-pane-head">
            <h2 className="text-sm font-semibold text-[var(--q-ink)]">{t("Cần xử lý")}</h2>
            <Badge tone={criticalCount > 0 ? "critical" : attentionCount > 0 ? "alert" : "quiet"}>
              {queue.length ? t("{0} mục", queue.length) : t("0 mục")}
            </Badge>
          </div>

          <div className="ops-cmd-pane-scroll">
            {overview.isPending ? (
              <div className="p-3">
                <InlineSkeleton lines={4} label={t("Đang kiểm tra hàng đợi cần xử lý…")} />
              </div>
            ) : !queue.length ? (
              <div className="p-4 text-xs leading-5 text-[var(--q-muted)]">
                <p className="font-semibold text-[var(--q-ink)]">✓ {t("Không có mục nào cần xử lý lúc này.")}</p>
                <p className="mt-1">
                  {t("Các cảnh báo mở, lô Merkle quá hạn, khóa ký tạm và yêu cầu duyệt hai người sẽ hiện tại đây theo mức độ ưu tiên.")}
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-[var(--q-line)]">
                {queue.map(item => {
                  const titleColor =
                    item.tone === "critical"
                      ? "text-[var(--q-sig-ink)]"
                      : item.tone === "attention"
                        ? "text-[var(--q-warn-ink)]"
                        : "text-[var(--q-info-ink)]";
                  return (
                    <li
                      key={item.id}
                      className={`flex items-start justify-between gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-[var(--q-hover)]/50 ${
                        item.tone === "critical"
                          ? "border-l-[3px] border-l-[var(--q-sig)] bg-[color-mix(in_srgb,var(--q-sig-soft)_48%,var(--q-panel))]"
                          : item.tone === "attention"
                            ? "border-l-[3px] border-l-[var(--q-warn)]"
                            : ""
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className={`flex items-baseline gap-1.5 text-xs font-semibold ${titleColor}`}>
                          <span className="shrink-0 font-mono" aria-hidden="true">{ATTENTION_MARK[item.tone]}</span>
                          <span className="min-w-0">{item.title}</span>
                        </p>
                        <p className="mt-0.5 line-clamp-2 text-xs leading-5 text-[var(--q-muted)]">{item.detail}</p>
                      </div>
                      <Link
                        to={item.action.to}
                        className="ops-icon-button shrink-0 !px-2.5 !text-xs"
                      >
                        {item.action.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="flex shrink-0 items-center justify-between border-t border-[var(--q-line)] bg-[var(--q-soft)] px-3 py-1">
            <span className="text-xs text-[var(--q-muted)]">{t("Duyệt hai người & soát thao tác")}</span>
            <Link
              to="/crypto/review"
              className="inline-flex min-h-11 items-center gap-1 rounded-[6px] px-2 text-xs font-semibold text-[var(--q-ink)] transition-colors hover:bg-[var(--q-hover)]"
            >
              <span>{t("Mở Kiểm duyệt")}</span>
              <ArrowRight size={13} aria-hidden="true" />
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
