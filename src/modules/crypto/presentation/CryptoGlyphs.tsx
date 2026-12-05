import {
  Activity, ArrowRight, Ban, BarChart3, ClipboardCheck, Database, FileCheck2,
  FlaskConical, KeyRound, Lock, Radio, ScrollText, Shield, ShieldAlert, Users, Zap,
} from "lucide-react";
import { Link } from "react-router-dom";
import { t } from "../../../kernel/i18n";

/** Monochrome lucide-react section icons inheriting currentColor (Quiet Signal). */
export function SectionGlyph({
  id,
  size = 18,
  className = "",
}: {
  id: string;
  size?: number;
  className?: string;
}) {
  const props = { size, strokeWidth: 1.75, "aria-hidden": true as const, className: `shrink-0 ${className}` };
  switch (id.toLowerCase()) {
    case "overview":
    case "monitor":
      return <Activity {...props} />;
    case "detections":
    case "siem":
      return <ShieldAlert {...props} />;
    case "review":
      return <ClipboardCheck {...props} />;
    case "telemetry":
    case "gateway":
      return <Radio {...props} />;
    case "requests":
    case "demo":
      return <Zap {...props} />;
    case "keys":
    case "control":
      return <KeyRound {...props} />;
    case "audit":
    case "merkle":
      return <ScrollText {...props} />;
    case "guard":
      return <Ban {...props} />;
    case "shield":
      return <Shield {...props} />;
    case "access":
    case "attestation":
    case "token":
      return <Lock {...props} />;
    case "accounts":
      return <Users {...props} />;
    case "experiments":
      return <FlaskConical {...props} />;
    case "results":
      return <BarChart3 {...props} />;
    case "datasets":
      return <Database {...props} />;
    case "verify":
    case "workflow":
    case "report":
    case "evidence":
    default:
      return <FileCheck2 {...props} />;
  }
}

const PEP_STAGES = [
  {
    id: "guard",
    aliases: ["guard", "rate", "strike", "1"],
    num: "01",
    title: "1. Edge Guard",
    cost: "0 µs",
    spec: "DO Strike Memory",
    glyph: "guard",
    to: "/crypto/requests?tab=ddos",
  },
  {
    id: "token",
    aliases: ["token", "jwt", "jws", "kid", "2"],
    num: "02",
    title: "2. Token JWS",
    cost: "~56 µs",
    spec: "RFC 8725 kid→alg",
    glyph: "keys",
    to: "/crypto/requests?preset=token.alg_hs256",
  },
  {
    id: "proof",
    aliases: ["proof", "dpop", "jkt", "jti", "3"],
    num: "03",
    title: "3. DPoP Proof",
    cost: "~67 µs",
    spec: "RFC 9449 jkt + jti",
    glyph: "access",
    to: "/crypto/requests?preset=proof.replay",
  },
  {
    id: "quota",
    aliases: ["quota", "budget", "4"],
    num: "04",
    title: "4. Quota",
    cost: "~12 µs",
    spec: t("Hạn mức định danh"),
    glyph: "telemetry",
    to: "/crypto/detections?tab=guard",
  },
  {
    id: "policy",
    aliases: ["policy", "pdp", "rbac", "abac", "rebac", "bola", "5"],
    num: "05",
    title: "5. Policy",
    cost: "~1 µs",
    spec: "Fail-Closed ReBAC",
    glyph: "shield",
    to: "/crypto/requests?preset=policy.bola_rebac",
  },
  {
    id: "backend",
    aliases: ["backend", "hmac", "rls", "pass", "ok", "6"],
    num: "06",
    title: "6. Backend DB",
    cost: "~9 µs",
    spec: "HMAC-SHA256 + RLS",
    glyph: "evidence",
    to: "/crypto/keys?tab=sessions",
  },
] as const;

function matchStageIndex(step: string | null | undefined): number {
  if (!step) return -1;
  const normalized = step.toLowerCase().trim();
  return PEP_STAGES.findIndex(
    (s) => s.id === normalized || s.aliases.some((alias) => normalized.includes(alias)),
  );
}

/**
 * Interactive 6-Stage Cost-Ordered PEP Blueprint Schematic.
 * Monochrome Quiet Signal in Light & Dark modes; red reserved exclusively for blocked/failed stages.
 */
export function PepPipelineSchematic({
  activeStep,
  failedStep,
  interactiveLinks = false,
}: {
  activeStep?: string | null;
  failedStep?: string | null;
  interactiveLinks?: boolean;
}) {
  const failedIdx = matchStageIndex(failedStep);
  const activeIdx = matchStageIndex(activeStep);

  return (
    <div
      role="region"
      aria-label={t("Đường ống kiểm soát 6 tầng PEP xếp theo chi phí mật mã")}
      className="ops-schematic rounded-[10px] border border-[var(--q-line)] p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-[6px] border border-[var(--q-line-strong)] bg-[var(--q-soft)] px-2 py-0.5 font-mono text-xs font-semibold uppercase tracking-wider text-[var(--q-ink)]">
            PEP-06 · COST-ORDERED PIPELINE
          </span>
          <span className="text-xs font-medium text-[var(--q-muted)]">
            {t("Lọc 0 µs trước chữ ký → RFC 8725 JWS → RFC 9449 DPoP → Fail-Closed ReBAC → DB HMAC")}
          </span>
        </div>
        <span className="font-mono text-xs font-semibold text-[var(--q-muted)]">
          {t("Tổng độ trễ trung vị: ~145 µs")}
        </span>
      </div>

      <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {PEP_STAGES.map((stage, idx) => {
          const isFailed = failedIdx === idx;
          const isSkippedAfterFail = failedIdx !== -1 && idx > failedIdx;
          const isPassedBeforeFail = failedIdx !== -1 && idx < failedIdx;
          const isActive = !isFailed && (activeIdx === idx || (activeIdx > idx && failedIdx === -1));

          const cardTone = isFailed
            ? "border-[var(--q-sig-ink)] bg-[var(--q-sig-soft)] text-[var(--q-sig-ink)]"
            : isActive || isPassedBeforeFail
              ? "border-[var(--q-ink)] bg-[var(--q-panel)] text-[var(--q-ink)]"
              : isSkippedAfterFail
                ? "border-dashed border-[var(--q-line)] bg-[var(--q-soft)] text-[var(--q-muted)] opacity-70"
                : "border-[var(--q-line)] bg-[var(--q-soft)] text-[var(--q-ink)] hover:border-[var(--q-line-strong)]";

          const inner = (
            <>
              <div>
                <div className="flex items-center justify-between gap-1.5">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold tracking-wider text-[var(--q-muted)]">
                    <SectionGlyph id={stage.glyph} size={14} />
                    <span>{t("TẦNG {0}", stage.num)}</span>
                  </span>
                  {isFailed ? (
                    <span className="rounded border border-[var(--q-sig)] bg-[var(--q-sig)] px-1.5 py-0.5 font-mono text-xs font-semibold uppercase text-[var(--q-on-sig)]">
                      ■ {t("CHẶN")}
                    </span>
                  ) : isActive || isPassedBeforeFail ? (
                    <span className="rounded border border-[var(--q-ink)] bg-[var(--q-panel)] px-1.5 py-0.5 font-mono text-xs font-semibold uppercase text-[var(--q-ink)]">
                      ✓ {t("ĐẠT")}
                    </span>
                  ) : (
                    <span className="font-mono text-xs font-medium text-[var(--q-muted)]">{stage.cost}</span>
                  )}
                </div>

                <p className="mt-1.5 text-sm font-semibold tracking-tight text-[var(--q-ink)]">{stage.title}</p>
                {(isFailed || isActive || isPassedBeforeFail) && (
                  <p className="mt-0.5 font-mono text-xs font-medium text-[var(--q-muted)]">{stage.cost}</p>
                )}
              </div>

              <div className="mt-2 flex items-center justify-between gap-1 border-t border-[var(--q-line)] pt-1.5">
                <span className="text-xs font-medium text-[var(--q-muted)]">{stage.spec}</span>
                {idx < PEP_STAGES.length - 1 && (
                  <ArrowRight size={14} aria-hidden="true" className="shrink-0 text-[var(--q-muted)]" />
                )}
              </div>
            </>
          );

          return (
            <li key={stage.id} data-stage={stage.id} data-state={isFailed ? "failed" : isActive || isPassedBeforeFail ? "active" : "idle"} className="min-w-0">
              {interactiveLinks ? (
                <Link
                  to={stage.to}
                  className={`flex h-full min-h-11 flex-col justify-between rounded-[8px] border p-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--q-ink)] ${cardTone}`}
                >
                  {inner}
                </Link>
              ) : (
                <div className={`flex h-full flex-col justify-between rounded-[8px] border p-3 transition-colors ${cardTone}`}>
                  {inner}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * RFC 6962 Tamper-Evident Merkle & Hash-Chain Schematic.
 */
export function MerkleChainSchematic({
  headEventId,
  pendingEvents,
  sealedBatches,
  chainOk = true,
}: {
  headEventId?: number | null;
  pendingEvents?: number | null;
  sealedBatches?: number | null;
  chainOk?: boolean;
}) {
  const steps = [
    {
      num: "01",
      title: t("1. Ghi nối chuỗi băm"),
      formula: "h_i = SHA-256(h_{i-1} || payload)",
      stat: `#${headEventId ?? "—"}`,
      glyph: "telemetry",
    },
    {
      num: "02",
      title: t("2. Cây Merkle RFC 6962"),
      formula: "0x00 Leaf · 0x01 Node",
      stat: t("{0} chờ ký", pendingEvents ?? 0),
      glyph: "audit",
    },
    {
      num: "03",
      title: t("3. Ký lô bằng khóa Audit"),
      formula: "crypto-audit-batch+jwt",
      stat: t("{0} lô đã ký", sealedBatches ?? 0),
      glyph: "keys",
    },
    {
      num: "04",
      title: t("4. Kiểm chứng độc lập"),
      formula: ".well-known/audit-keys.json",
      stat: chainOk ? `✓ ${t("TOÀN VẸN")}` : `▲ ${t("BỊ SỬA ĐỔI")}`,
      glyph: "evidence",
    },
  ];

  return (
    <div
      role="region"
      aria-label={t("Sơ đồ chuỗi băm SHA-256 và cây Merkle RFC 6962")}
      className="ops-schematic rounded-[10px] border border-[var(--q-line)] p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-[6px] border border-[var(--q-line-strong)] bg-[var(--q-soft)] px-2 py-0.5 font-mono text-xs font-semibold uppercase tracking-wider text-[var(--q-ink)]">
            RFC 6962 · MERKLE AUDIT LEDGER
          </span>
          <span className="text-xs font-medium text-[var(--q-muted)]">
            {t("Chi phí xác minh ~2,25 µs/sự kiện · phát hiện 7/7 kiểu sửa xóa log DB")}
          </span>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-[6px] border px-2 py-0.5 font-mono text-xs font-semibold uppercase ${
            chainOk
              ? "border-[var(--q-line-strong)] bg-[var(--q-soft)] text-[var(--q-ink)]"
              : "border-[var(--q-sig)] bg-[var(--q-sig)] text-[var(--q-on-sig)]"
          }`}
        >
          <span>{chainOk ? `✓ ${t("Chuỗi: TOÀN VẸN")}` : `■ ${t("Chuỗi: PHÁT HIỆN SỬA ĐỔI")}`}</span>
        </span>
      </div>

      <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {steps.map((step, idx) => (
          <li
            key={step.num}
            className={`flex flex-col justify-between rounded-[8px] border p-3 ${
              idx === 3 && !chainOk
                ? "border-[var(--q-sig-ink)] bg-[var(--q-sig-soft)]"
                : "border-[var(--q-line)] bg-[var(--q-soft)]"
            }`}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-[var(--q-muted)]">
                  <SectionGlyph id={step.glyph} size={14} />
                  <span>{t("BƯỚC {0}", step.num)}</span>
                </span>
                <span
                  className={`rounded border px-2 py-0.5 font-mono text-xs font-semibold ${
                    idx === 3 && !chainOk
                      ? "border-[var(--q-sig)] bg-[var(--q-sig)] text-[var(--q-on-sig)]"
                      : "border-[var(--q-line-strong)] bg-[var(--q-panel)] text-[var(--q-ink)]"
                  }`}
                >
                  {step.stat}
                </span>
              </div>
              <p className="mt-1.5 text-sm font-semibold text-[var(--q-ink)]">{step.title}</p>
            </div>
            <div className="mt-2 flex items-center justify-between gap-1 border-t border-[var(--q-line)] pt-1.5">
              <span className="font-mono text-xs text-[var(--q-muted)]">{step.formula}</span>
              {idx < steps.length - 1 && (
                <ArrowRight size={14} aria-hidden="true" className="shrink-0 text-[var(--q-muted)]" />
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * Asymmetric Key Lifecycle & Zero-Downtime Rotation Schematic.
 */
export function KeyLifecycleSchematic({
  activeKid,
  activeAlg,
  overlapCount = 0,
  overlapSeconds = 360,
}: {
  activeKid?: string | null;
  activeAlg?: string | null;
  overlapCount?: number;
  overlapSeconds?: number;
}) {
  const stages = [
    {
      num: "01",
      title: t("1. Khóa ký chính ({0})", activeAlg ?? "EdDSA/ES256"),
      detail: t("Ký token mới phát hành; khóa cứng kid → alg chống hạ cấp thuật toán (RFC 8725)."),
      badge: "SIGN + VERIFY",
      emphasis: true,
      glyph: "keys",
    },
    {
      num: "02",
      title: t("2. Cửa sổ chuyển tiếp ({0} khóa · {1} phút)", overlapCount, Math.round(overlapSeconds / 60)),
      detail: t("Khóa cũ tiếp tục xác minh token đang lưu hành tới hết TTL (0% gián đoạn phiên thật)."),
      badge: "VERIFY-ONLY",
      emphasis: overlapCount > 0,
      glyph: "access",
    },
    {
      num: "03",
      title: t("3. Thu hồi & Rút khỏi JWKS"),
      detail: t("Khi diễn tập hoặc nghi lộ khóa, thu hồi tức thời và gỡ khóa công khai khỏi JWKS."),
      badge: "RETIRED",
      emphasis: false,
      glyph: "shield",
    },
  ];

  return (
    <div
      role="region"
      aria-label={t("Sơ đồ vòng đời khóa ký bất đối xứng")}
      className="ops-schematic rounded-[10px] border border-[var(--q-line)] p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-[6px] border border-[var(--q-line-strong)] bg-[var(--q-soft)] px-2 py-0.5 font-mono text-xs font-semibold uppercase tracking-wider text-[var(--q-ink)]">
            RFC 8725 · KEY LIFECYCLE
          </span>
          <span className="text-xs font-medium text-[var(--q-muted)]">
            {t("Xoay khóa Ed25519 (EdDSA) & ECDSA P-256 (ES256) không gián đoạn")}
          </span>
        </div>
        <span className="font-mono text-xs font-semibold text-[var(--q-ink)]">
          {activeAlg ?? "EdDSA/ES256"} · {activeKid ?? "configured"}
        </span>
      </div>

      <ol className="grid grid-cols-1 gap-2 lg:grid-cols-3">
        {stages.map((stage, idx) => (
          <li
            key={stage.num}
            className="flex flex-col justify-between rounded-[8px] border border-[var(--q-line)] bg-[var(--q-soft)] p-3"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-[var(--q-muted)]">
                  <SectionGlyph id={stage.glyph} size={14} />
                  <span>{t("PHA {0}", stage.num)}</span>
                </span>
                <span
                  className={`rounded border px-2 py-0.5 font-mono text-xs font-semibold ${
                    stage.emphasis
                      ? "border-[var(--q-ink)] bg-[var(--q-panel)] text-[var(--q-ink)]"
                      : "border-[var(--q-line)] bg-[var(--q-panel)] text-[var(--q-muted)]"
                  }`}
                >
                  {stage.badge}
                </span>
              </div>
              <p className="mt-1.5 text-sm font-semibold text-[var(--q-ink)]">{stage.title}</p>
            </div>
            <div className="mt-2 flex items-center justify-between gap-1 border-t border-[var(--q-line)] pt-1.5">
              <span className="text-xs text-[var(--q-muted)]">{stage.detail}</span>
              {idx < stages.length - 1 && (
                <ArrowRight size={14} aria-hidden="true" className="shrink-0 text-[var(--q-muted)]" />
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
