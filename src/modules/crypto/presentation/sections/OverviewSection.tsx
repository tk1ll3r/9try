import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle, ArrowRight, Ban, Check, CheckCircle2, ChevronDown, CircleCheck, KeyRound,
  Lock, PlayCircle, RefreshCw, RotateCcw, ScanSearch, ShieldAlert, ShieldCheck, UserCheck, Zap,
} from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { Link } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { DEMO_STEPS, loadProgress, nextStep, resetDemo, subscribeDemo } from "../../application/demoProgress";
import type { Detection, DetectionEvidence, SecurityEvent } from "../../domain/CryptoGateway";
import { isLabService } from "../../domain/reasons";
import { ActivityChart } from "../charts";
import { PepPipelineSchematic } from "../CryptoGlyphs";
import { refreshAfterSweep, useSweep } from "../live";
import { Reason } from "../parts";
import {
  Badge, Button, Card, ChainPanel, InlineSkeleton, Loading, Mono, QueryError, When,
  errorText, key, number, severityTone, short, toneFor,
} from "../ui";
import type { SectionProps } from ".";

export type ThreatLaneId = "privilege" | "token" | "tamper" | "flood";

export const THREAT_LANES: readonly {
  id: ThreatLaneId;
  label: string;
  rules: readonly string[];
  tone: "danger" | "warn" | "violet" | "cyan";
  summary: string;
}[] = [
  {
    id: "privilege",
    label: t("Leo thang & Lạm quyền"),
    rules: ["H3", "H4", "H10"],
    tone: "danger",
    summary: t("Tài khoản thường đòi token admin (H3), dùng lại phiên đã hủy (H4), ghi thẳng DB né Gateway (H10)."),
  },
  {
    id: "token",
    label: t("Đánh cắp / Giả mạo Token"),
    rules: ["H1", "H2", "H11", "H13"],
    tone: "warn",
    summary: t("Sai khóa DPoP (H1), thiếu/lỗi proof (H2), phát lại DPoP (H11), giả mạo chữ ký / hạ cấp thuật toán (H13)."),
  },
  {
    id: "tamper",
    label: t("Xâm phạm Log Kiểm toán"),
    rules: ["H6"],
    tone: "violet",
    summary: t("Đứt chuỗi băm SHA-256 hoặc lô Merkle ký số không khớp — dấu hiệu sửa xóa log trong DB (H6)."),
  },
  {
    id: "flood",
    label: t("Dò quét & Tấn công tràn"),
    rules: ["H5", "H8", "H12"],
    tone: "cyan",
    summary: t("Quá tải endpoint cấp token (H5), dò đường dẫn bí mật (H8), tự động khóa nguồn sau nhiều lần sai (H12)."),
  },
];

const PRIVILEGED_EVENT_RE = /^(account_|app_admin_|admin_role_changed|key_rotated|key_retired|session_revoked|sessions_revoked|block_removed|rule_changed)/;
const evidenceOf = (item: Detection) => item.evidence as DetectionEvidence;

function GuidedShowcaseStrip() {
  const progress = useSyncExternalStore(subscribeDemo, loadProgress, loadProgress);
  const [open, setOpen] = useState(true);
  const doneCount = DEMO_STEPS.filter(step => Boolean(progress[step.id])).length;
  const upcoming = nextStep(progress);

  return (
    <section aria-label={t("Lộ trình kiểm chứng trực tiếp 6 bước")} className="ops-card rounded-[10px] border border-[var(--ops-line)] bg-[var(--ops-panel)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-[7px] border border-[color-mix(in_srgb,var(--ops-accent)_40%,var(--ops-line))] bg-[var(--ops-info-bg)] text-[var(--ops-accent)]" aria-hidden="true">
            <PlayCircle size={18} />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-extrabold text-[var(--ops-ink)]">{t("Lộ trình Kiểm chứng Trực tiếp (6 bước)")}</h3>
              <Badge tone={doneCount === DEMO_STEPS.length ? "green" : "blue"}>
                {t("{0}/{1} đã hoàn thành", doneCount, DEMO_STEPS.length)}
              </Badge>
            </div>
            <p className="text-xs text-[var(--ops-muted)]">
              {upcoming
                ? t("Bấm từng bước để kiểm chứng trực tiếp cơ chế mật mã từ DPoP, BOLA, DDoS tới xoay khóa và niêm phong Merkle.")
                : t("Đã hoàn thành toàn bộ 6 bước kiểm chứng mật mã Zero-Trust trên phiên này.")}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {doneCount > 0 && (
            <button type="button" onClick={() => resetDemo()} className="ops-icon-button !text-xs">
              <RotateCcw size={13} aria-hidden="true" />
              <span>{t("Đặt lại")}</span>
            </button>
          )}
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(v => !v)}
            className="ops-icon-button !text-xs"
          >
            <span>{open ? t("Thu gọn") : t("Mở lộ trình")}</span>
            <ChevronDown size={14} className={`transition-transform duration-150 ${open ? "rotate-180" : ""}`} aria-hidden="true" />
          </button>
        </div>
      </div>

      {open && (
        <ol className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-6">
          {DEMO_STEPS.map(step => {
            const done = Boolean(progress[step.id]);
            const isNext = upcoming?.id === step.id;
            return (
              <li key={step.id} className="min-w-0">
                <Link
                  to={step.to}
                  className={`flex h-full min-h-11 flex-col justify-between gap-2 rounded-[8px] border p-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ops-accent)] ${
                    done
                      ? "border-[color-mix(in_srgb,var(--ops-ok)_45%,transparent)] bg-[var(--ops-ok-bg)]"
                      : isNext
                        ? "border-[var(--ops-accent)] bg-[var(--ops-info-bg)]"
                        : "border-[var(--ops-line)] bg-[var(--ops-soft)] hover:border-[var(--ops-line-strong)] hover:bg-[var(--ops-hover)]"
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-xs font-extrabold text-[var(--ops-ink)]">{step.title}</span>
                      {done && <CheckCircle2 size={15} className="shrink-0 text-[var(--ops-ok)]" aria-hidden="true" />}
                    </div>
                    <p className="mt-1 text-xs leading-5 text-[var(--ops-muted)]">{step.body}</p>
                  </div>
                  <span className={`inline-flex items-center gap-1 font-mono text-xs font-bold ${done ? "text-[var(--ops-ok)]" : "text-[var(--ops-accent)]"}`}>
                    {done ? t("Đã kiểm chứng") : t("Thử ngay")} <ArrowRight size={12} aria-hidden="true" />
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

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
      title={t("Luồng quyết định Gateway trực tiếp")}
      action={
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone={events.isError ? "amber" : "green"}>
            <span className="size-1.5 rounded-full bg-[var(--ops-ok)]" aria-hidden="true" />
            {events.isError ? t("ngoại tuyến") : "live · 5s"}
          </Badge>
          <Link to="/crypto/telemetry" className="inline-flex min-h-11 items-center px-2 font-mono text-xs font-bold text-[var(--ops-accent)] hover:underline">
            {t("Xem tất cả")} →
          </Link>
        </span>
      }
    >
      {events.isPending ? (
        <InlineSkeleton lines={4} label={t("Đang đọc nhật ký Gateway…")} />
      ) : events.isError ? (
        <p className="text-xs text-[var(--ops-muted)]">{errorText(events.error)}</p>
      ) : !shown.length ? (
        <p className="rounded-[7px] border border-dashed border-[var(--ops-line)] py-6 text-center text-xs text-[var(--ops-muted)]">
          {t("Chưa có quyết định bất thường nào ngoài lưu lượng đọc của SOC. Hãy bấm một kịch bản ở Giả lập Tấn công & PEP để xem phản hồi trực tiếp.")}
        </p>
      ) : (
        <ul className="divide-y divide-[var(--ops-line)]">
          {shown.map(item => (
            <li key={`${item.id}-${item.request_id}`} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2.5 text-xs transition-colors hover:bg-[var(--ops-hover)]/50">
              <Badge tone={item.status === 429 ? "violet" : toneFor(item.decision)}>
                {item.status === 429 ? "429" : item.decision}
              </Badge>
              <span className="min-w-0 flex-1 basis-44">
                <Mono>{item.method ?? ""} {item.route ?? "—"}</Mono>
                {item.decision === "deny"
                  ? <div className="mt-1"><Reason code={item.reason} compact /></div>
                  : <div className="mt-0.5 font-medium text-[var(--ops-muted)]">{item.event_type.replace(/_/g, " ")}</div>}
              </span>
              <span className="font-mono text-xs tabular-nums text-[var(--ops-muted)]">
                <When value={item.event_time} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function PrivilegedAuditFeed({ events, loading }: { events: SecurityEvent[]; loading: boolean }) {
  const sensitive = events.filter(ev => PRIVILEGED_EVENT_RE.test(ev.event_type)).slice(0, 8);
  return (
    <Card
      title={t("Theo dõi Thao tác Đặc quyền (Admin Trail)")}
      action={
        <div className="flex flex-wrap items-center gap-1.5">
          <Link to="/crypto/keys?tab=sessions" className="inline-flex min-h-11 items-center gap-1 rounded-[6px] border border-[var(--ops-line)] bg-[var(--ops-soft)] px-2.5 font-mono text-xs font-bold text-[var(--ops-ink)] hover:border-[var(--ops-line-strong)]">
            <KeyRound size={12} aria-hidden="true" />{t("Phiên DPoP")}
          </Link>
          <Link to="/crypto/audit" className="inline-flex min-h-11 items-center px-2 font-mono text-xs font-bold text-[var(--ops-accent)] hover:underline">
            {t("Chuỗi Audit")} →
          </Link>
        </div>
      }
    >
      {loading ? <InlineSkeleton lines={4} label={t("Đang tải nhật ký đặc quyền…")} /> : !sensitive.length ? (
        <p className="rounded-[7px] border border-dashed border-[var(--ops-line)] py-6 text-center text-xs text-[var(--ops-muted)]">
          {t("Chưa ghi nhận thao tác thay đổi đặc quyền hoặc khóa ký nào gần đây trong chuỗi kiểm toán.")}
        </p>
      ) : (
        <ul className="divide-y divide-[var(--ops-line)]">
          {sensitive.map(ev => {
            const meta = (ev.metadata ?? {}) as Record<string, unknown>;
            const reason = typeof meta.reason === "string" ? meta.reason : ev.reason;
            return (
              <li key={ev.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5 text-xs">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={ev.event_type.includes("revoke") || ev.event_type.includes("delete") || ev.event_type.includes("retire") ? "red" : "violet"}>
                      {ev.event_type}
                    </Badge>
                    <Mono>#{ev.id}</Mono>
                    {ev.request_id && (
                      <Link to={`/crypto/telemetry?request=${encodeURIComponent(ev.request_id)}`} className="inline-flex min-h-11 items-center font-mono text-xs text-[var(--ops-accent)] hover:underline">
                        req:{short(ev.request_id, 10)}
                      </Link>
                    )}
                  </div>
                  {reason && <p className="truncate text-[var(--ops-muted)]">{reason}</p>}
                </div>
                <span className="font-mono text-xs text-[var(--ops-muted)]"><When value={ev.event_time} /></span>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** CryptoTrust SOC Overview: Threat Posture -> 4 KPIs -> Interactive 6-Stage PEP -> 6-Step Guided Showcase -> Hacker Radar -> Live Decisions & Admin Trail. */
export default function OverviewSection({ api }: SectionProps) {
  const client = useQueryClient();
  const overview = useQuery({ queryKey: key("overview"), queryFn: () => api.overview() });
  const openList = useQuery({ queryKey: key("detections", "open"), queryFn: () => api.detections("open") });
  const guard = useQuery({ queryKey: key("guard"), queryFn: () => api.guard() });
  const me = useQuery({ queryKey: key("me"), queryFn: () => api.me() });
  const audit = useQuery({ queryKey: key("audit"), queryFn: () => api.audit() });
  const activity = useQuery({
    queryKey: key("telemetry", "chart", "7d"),
    queryFn: () => {
      const to = new Date();
      return api.telemetry(new Date(to.getTime() - 7 * 86_400_000).toISOString(), to.toISOString());
    },
  });
  const sweep = useSweep(api);

  const sweepNow = useMutation({
    mutationFn: () => api.sweepDetections(),
    onSuccess: result => {
      client.setQueryData(key("sweep"), result);
      refreshAfterSweep(client, result);
    },
  });
  const ack = useMutation({
    mutationFn: (id: number) => api.ackDetection(id),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: key("detections") });
      void client.invalidateQueries({ queryKey: key("overview") });
    },
  });
  const block = useMutation({
    mutationFn: (item: Detection) => api.block(evidenceOf(item).guard_key!, 900, `soc-block ${item.rule_id} #${item.id}`.slice(0, 80)),
    onSuccess: () => { void client.invalidateQueries({ queryKey: key("guard") }); },
  });

  if (overview.isPending) return <Loading />;
  if (overview.error) return <QueryError error={overview.error} retry={() => void overview.refetch()} />;

  const data = overview.data;
  const openItems = (openList.data?.items ?? []).filter(item => item.status === "open");
  const blockedKeys = new Set((guard.data?.items ?? []).map(item => item.key));
  const blockedCount = guard.data?.items.length ?? 0;
  const openCount = data.detections?.open ?? data.open_detections;
  const criticalCount = data.detections?.critical_open ?? 0;
  const failedBatches = data.audit?.failed_batches ?? 0;
  const allowPct = data.events_last_24h > 0 ? (data.allow_last_24h / data.events_last_24h) * 100 : 100;
  const denyPct = data.events_last_24h > 0 ? (data.deny_last_24h / data.events_last_24h) * 100 : 0;
  const lastSweep = sweepNow.data ?? sweep.data;

  const postureState: "secure" | "warn" | "alert" =
    criticalCount > 0 || failedBatches > 0 ? "alert"
    : openCount > 0 || blockedCount > 0 || data.attestation !== "enforced" ? "warn"
    : "secure";

  return (
    <div className="space-y-4">
      {/* 1. Live Threat Posture Strip */}
      <section aria-label={t("Trạng thái an ninh trực tiếp")} className="ops-posture" data-state={postureState}>
        <div className="flex min-w-0 items-center gap-3">
          <span className={`grid size-10 shrink-0 place-items-center rounded-[7px] border ${
            postureState === "alert"
              ? "border-[var(--ops-danger)] bg-[var(--ops-danger-bg)] text-[var(--ops-danger)]"
              : postureState === "warn"
                ? "border-[var(--ops-warn)] bg-[var(--ops-warn-bg)] text-[var(--ops-warn)]"
                : "border-[var(--ops-ok)] bg-[var(--ops-ok-bg)] text-[var(--ops-ok)]"
          }`} aria-hidden="true">
            {postureState === "alert" ? <ShieldAlert size={20} /> : postureState === "warn" ? <AlertTriangle size={20} /> : <CircleCheck size={20} />}
          </span>
          <div className="min-w-0">
            <p className="font-mono text-xs font-bold uppercase tracking-wider text-[var(--ops-muted)]">
              {postureState === "alert"
                ? t("MỨC CẢNH BÁO CAO · PHÁT HIỆN XÂM NHẬP / LẠM QUYỀN")
                : postureState === "warn"
                  ? t("CẦN RÀ SOÁT · CÓ CẢNH BÁO HOẶC NGUỒN BỊ CHẶN")
                  : t("HỆ THỐNG AN TOÀN · ZERO-TRUST VERIFIED")}
            </p>
            <p className="mt-0.5 text-sm font-bold text-[var(--ops-ink)]">
              {openCount > 0
                ? t("{0} cảnh báo đang mở ({1} nghiêm trọng) · {2} nguồn đang bị khóa ở Edge Guard.", openCount, criticalCount, blockedCount)
                : t("0 cảnh báo xâm nhập đang mở · chuỗi Audit toàn vẹn · DB Attestation: {0}.", data.attestation ?? "off")}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" disabled={sweepNow.isPending} onClick={() => sweepNow.mutate()}>
            <ScanSearch size={14} className={sweepNow.isPending ? "animate-pulse" : ""} aria-hidden="true" />
            {sweepNow.isPending ? t("Đang quét…") : t("Quét H1–H13 ngay")}
          </Button>
          <Link to="/crypto/requests?preset=proof.replay" className="ops-icon-button !text-xs">
            <Zap size={14} aria-hidden="true" className="text-[var(--ops-accent)]" />
            <span>{t("Thử tấn công 6 tầng PEP")}</span>
          </Link>
        </div>
      </section>

      {/* 2. Four Sharp Tactical KPI Cards */}
      <section aria-label={t("Chỉ số vận hành CryptoTrust")} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="ops-kpi" data-rail="cyan">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-[var(--ops-muted)]">
              <Zap size={13} className="text-[var(--ops-accent)]" aria-hidden="true" />
              {t("Quyết định 24h")}
            </span>
            <span className="font-mono text-xs text-[var(--ops-muted)]">{t("{0} tổng", number(data.security_events, 0))}</span>
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums">{number(data.events_last_24h, 0)}</p>
          <div className="mt-2.5 space-y-1">
            <div className="relative h-2 w-full overflow-hidden rounded-[3px] border border-[var(--ops-line)] bg-[var(--ops-soft)]">
              <div className="absolute inset-0 origin-left bg-[var(--ops-ok)]" style={{ transform: `scaleX(${Math.max(0, Math.min(1, allowPct / 100))})` }} />
              <div className="absolute inset-0 origin-right bg-[var(--ops-danger)]" style={{ transform: `scaleX(${Math.max(0, Math.min(1, denyPct / 100))})` }} />
            </div>
            <div className="flex justify-between font-mono text-xs tabular-nums">
              <span className="font-bold text-[var(--ops-ok)]">{data.allow_last_24h} allow</span>
              <span className="font-bold text-[var(--ops-danger)]">{data.deny_last_24h} deny</span>
            </div>
          </div>
        </div>

        <div className="ops-kpi" data-rail={criticalCount > 0 ? "danger" : openCount > 0 ? "warn" : "ok"}>
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-[var(--ops-muted)]">
              <ShieldAlert size={13} className={openCount > 0 ? "text-[var(--ops-danger)]" : "text-[var(--ops-ok)]"} aria-hidden="true" />
              {t("Hacker & Lạm quyền")}
            </span>
            <Badge tone={criticalCount > 0 ? "red" : openCount > 0 ? "amber" : "green"}>{criticalCount} critical</Badge>
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums">{openCount}</p>
          <p className="mt-2 flex items-center justify-between font-mono text-xs text-[var(--ops-muted)]">
            <span>{t("Đang chặn ở Guard")}</span>
            <b className="text-[var(--ops-ink)]">{blockedCount}</b>
          </p>
        </div>

        <div className="ops-kpi" data-rail={failedBatches > 0 ? "danger" : "violet"}>
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-[var(--ops-muted)]">
              <Lock size={13} className="text-[var(--ops-violet)]" aria-hidden="true" />
              {t("Chuỗi Audit & Merkle")}
            </span>
            <Badge tone={failedBatches > 0 ? "red" : data.audit?.batches ? "green" : "slate"}>
              {failedBatches > 0 ? "tampered" : data.audit?.batches ? "sealed" : "unsealed"}
            </Badge>
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums">{data.audit?.batches ?? 0}</p>
          <p className="mt-2 flex items-center justify-between font-mono text-xs text-[var(--ops-muted)]">
            <span>{data.audit?.last_sealed_at ? <When value={data.audit.last_sealed_at} /> : t("chưa niêm phong")}</span>
            <b className="text-[var(--ops-ink)]">{t("{0} chờ", data.audit?.pending_events ?? 0)}</b>
          </p>
        </div>

        <div className="ops-kpi" data-rail={data.attestation === "enforced" ? "ok" : "warn"}>
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-[var(--ops-muted)]">
              <UserCheck size={13} className="text-[var(--ops-accent)]" aria-hidden="true" />
              {t("Phiên DPoP & DB HMAC")}
            </span>
            <Badge tone={data.attestation === "enforced" ? "green" : "amber"}>{data.attestation ?? "off"}</Badge>
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums">{data.sessions.active}</p>
          <p className="mt-2 flex items-center justify-between font-mono text-xs text-[var(--ops-muted)]">
            <span>{t("Phiên admin hoạt động")}</span>
            <b className="text-[var(--ops-ink)]">{t("{0} tổng", data.sessions.total)}</b>
          </p>
        </div>
      </section>

      {/* 3. Interactive 6-Stage PEP Pipeline Blueprint */}
      <PepPipelineSchematic interactiveLinks />

      {/* 4. 6-Step Guided Live Cryptographic Showcase Bar */}
      <GuidedShowcaseStrip />

      {/* 5. Hacker & Privilege Abuse Radar (Core SOC Watchboard) */}
      <Card
        title={t("Radar Giám sát Hacker & Lạm quyền (H1–H13)")}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {lastSweep && (
              <span className="font-mono text-xs text-[var(--ops-muted)]">
                {t("Quét lúc")} <When value={lastSweep.swept_at} /> · {lastSweep.scanned.edge_events} edge
              </span>
            )}
            <Link to="/crypto/detections" className="inline-flex min-h-11 items-center gap-1 px-2 font-mono text-xs font-bold text-[var(--ops-accent)] hover:underline">
              {t("Hàng đợi đầy đủ")} <ArrowRight size={13} aria-hidden="true" />
            </Link>
          </div>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {THREAT_LANES.map(lane => {
            const laneHits = openItems.filter(item => lane.rules.includes(item.rule_id));
            return (
              <Link
                key={lane.id}
                to={`/crypto/detections?lane=${lane.id}`}
                className="ops-lane flex min-w-0 flex-col justify-between gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ops-accent)]"
                data-tone={laneHits.length > 0 ? lane.tone : "ok"}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold uppercase tracking-wider text-[var(--ops-muted)]">
                      {lane.rules.join(" · ")}
                    </span>
                    <Badge tone={laneHits.length > 0 ? (lane.tone === "danger" ? "red" : lane.tone === "warn" ? "amber" : lane.tone === "violet" ? "violet" : "blue") : "green"}>
                      {laneHits.length > 0 ? t("{0} cảnh báo", laneHits.length) : t("An toàn")}
                    </Badge>
                  </div>
                  <p className="mt-1.5 text-sm font-extrabold text-[var(--ops-ink)]">{lane.label}</p>
                  <p className="mt-1 text-xs leading-5 text-[var(--ops-muted)]">{lane.summary}</p>
                </div>
                <span className="inline-flex items-center gap-1 font-mono text-xs font-bold text-[var(--ops-accent)]">
                  {t("Kiểm tra chi tiết")} <ArrowRight size={12} aria-hidden="true" />
                </span>
              </Link>
            );
          })}
        </div>

        {/* Immediate 1-Click Rogue Actor Response Queue */}
        <div className="mt-4 border-t border-[var(--ops-line)] pt-4">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-[var(--ops-muted)]">
              {t("Sự cố xâm nhập / lạm quyền đang mở ({0})", openItems.length)}
            </h3>
            {(ack.error || block.error || sweepNow.error) && (
              <p role="alert" className="text-xs font-bold text-[var(--ops-danger)]">
                {errorText(ack.error ?? block.error ?? sweepNow.error)}
              </p>
            )}
          </div>
          {openList.isPending ? (
            <InlineSkeleton lines={3} label={t("Đang tải cảnh báo đang mở…")} />
          ) : openItems.length === 0 ? (
            <div className="flex items-center gap-3 rounded-[8px] border border-[color-mix(in_srgb,var(--ops-ok)_40%,transparent)] bg-[var(--ops-ok-bg)] p-3 text-xs font-semibold text-[var(--ops-ok)]">
              <ShieldCheck size={18} className="shrink-0" aria-hidden="true" />
              <span>{t("Không phát hiện hành vi hacker hoặc lạm quyền nào đang mở. Bộ quy tắc H1–H13 vẫn đang quét tự động mỗi phút.")}</span>
            </div>
          ) : (
            <ul className="grid gap-2.5">
              {openItems.slice(0, 6).map(item => {
                const ev = evidenceOf(item);
                const isBlocked = Boolean(ev.guard_key && blockedKeys.has(ev.guard_key));
                const isOwn = Boolean(me.data?.guard_key && ev.guard_key === me.data.guard_key);
                return (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[var(--ops-line)] bg-[var(--ops-soft)] p-3">
                    <div className="min-w-0 flex-1 basis-56 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={severityTone(item.severity)}>{item.severity}</Badge>
                        <Mono>{item.rule_id}</Mono>
                        <b className="text-sm text-[var(--ops-ink)]">{item.title}</b>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-[var(--ops-muted)]">
                        {ev.group && <span>{t("Nguồn:")} {short(ev.group, 28)}</span>}
                        {ev.count !== undefined && <span>{ev.count}×</span>}
                        <span><When value={ev.last_seen ?? item.created_at} /></span>
                        {ev.request_ids?.[0] && (
                          <Link to={`/crypto/telemetry?request=${encodeURIComponent(ev.request_ids[0])}`} className="inline-flex min-h-11 items-center font-bold text-[var(--ops-accent)] hover:underline">
                            {t("Truy vết")} {short(ev.request_ids[0], 10)} →
                          </Link>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {ev.guard_key && !isOwn && (
                        <Button variant="danger" disabled={block.isPending || isBlocked} onClick={() => block.mutate(item)}>
                          <Ban size={13} aria-hidden="true" />{isBlocked ? t("Đã chặn") : t("Chặn nguồn")}
                        </Button>
                      )}
                      <Button variant="secondary" disabled={ack.isPending} onClick={() => ack.mutate(item.id)}>
                        <Check size={13} aria-hidden="true" />{t("Xác nhận")}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Card>

      {/* 6. Live Gateway Decisions + Privileged Admin Activity Trail */}
      <div className="grid items-start gap-4 xl:grid-cols-[1.15fr_.85fr]">
        <LatestDecisions api={api} />
        <PrivilegedAuditFeed events={audit.data?.events ?? []} loading={audit.isPending} />
      </div>

      {/* 7. 7-Day Telemetry Series + Hash-Chain Integrity Verifier */}
      <div className="grid items-start gap-4 xl:grid-cols-[1.25fr_.75fr]">
        <Card
          title={t("Biểu đồ sự kiện bảo mật · 7 ngày")}
          action={
            <Badge tone={activity.data ? "green" : activity.error ? "amber" : "slate"}>
              {activity.data ? t("{0} sự kiện", activity.data.summary.total) : activity.error ? t("tạm mất kết nối") : t("đang tải")}
            </Badge>
          }
        >
          {activity.isPending ? (
            <InlineSkeleton lines={4} label={t("Đang tải chuỗi sự kiện 7 ngày…")} />
          ) : activity.error ? (
            <p role="status" className="py-6 text-xs text-[var(--ops-muted)]">{errorText(activity.error)}</p>
          ) : (
            <ActivityChart items={activity.data.by_day} />
          )}
        </Card>
        <div className="space-y-4">
          <ChainPanel chain={data.chain} api={api} />
          <Card title={t("Phản ứng & Kiểm chứng nhanh")}>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <Link to="/crypto/detections?tab=guard" className="ops-icon-button justify-start"><Ban size={14} aria-hidden="true" className="text-[var(--ops-danger)]" />{t("Nguồn bị chặn")}</Link>
              <Link to="/crypto/keys" className="ops-icon-button justify-start"><KeyRound size={14} aria-hidden="true" className="text-[var(--ops-warn)]" />{t("Xoay / Thu khóa")}</Link>
              <Link to="/crypto/keys?tab=sessions" className="ops-icon-button justify-start"><ShieldCheck size={14} aria-hidden="true" className="text-[var(--ops-ok)]" />{t("Phiên DPoP & HMAC")}</Link>
              <Link to="/crypto/audit" className="ops-icon-button justify-start"><RefreshCw size={14} aria-hidden="true" className="text-[var(--ops-accent)]" />{t("Niêm phong Merkle")}</Link>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
