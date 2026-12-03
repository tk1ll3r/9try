import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { t } from "../../../kernel/i18n";

// High-precision dual-tone Cyber & Cryptographic SVG Vector Emblems & Interactive Schematics
// Designed for the CryptoTrust SOC Console.

export function SectionGlyph({
  id,
  size = 20,
  className = "",
}: {
  id: string;
  size?: number;
  className?: string;
}) {
  const key = id.toLowerCase();

  const renderPaths = (): ReactNode => {
    switch (key) {
      case "overview":
      case "monitor":
        // Cyber radar reticle with concentric rings + live sweep line & node vertices (#38BDF8 + #4ADE80)
        return (
          <>
            <circle cx="12" cy="12" r="9.5" stroke="#38BDF8" strokeWidth="1.6" strokeDasharray="4 2" opacity="0.85" />
            <circle cx="12" cy="12" r="5.5" stroke="#38BDF8" strokeWidth="1.4" opacity="0.65" />
            <path d="M12 2.5V6M12 18V21.5M2.5 12H6M18 12H21.5" stroke="#38BDF8" strokeWidth="1.5" strokeLinecap="round" />
            <path d="M12 12L18.5 6.5" stroke="#4ADE80" strokeWidth="2" strokeLinecap="round" />
            <circle cx="12" cy="12" r="2.2" fill="#4ADE80" />
            <circle cx="17.8" cy="7.2" r="1.7" fill="#4ADE80" />
            <circle cx="7.4" cy="15.8" r="1.4" fill="#38BDF8" />
          </>
        );

      case "requests":
      case "demo":
        // Hexagonal PEP packet prism with cryptographic key-lock vector & signal arrows (#38BDF8 + #A855F7)
        return (
          <>
            <polygon
              points="12,2.4 20.2,7.1 20.2,16.9 12,21.6 3.8,16.9 3.8,7.1"
              stroke="#38BDF8"
              strokeWidth="1.7"
              fill="rgba(56, 189, 248, 0.1)"
            />
            <polygon
              points="12,6.2 16.8,9 16.8,15 12,17.8 7.2,15 7.2,9"
              stroke="#A855F7"
              strokeWidth="1.4"
              strokeDasharray="2.5 1.5"
              fill="none"
            />
            <circle cx="10.6" cy="12" r="2.1" stroke="#4ADE80" strokeWidth="1.7" />
            <path d="M12.7 12H16.2M14.9 12V13.8" stroke="#4ADE80" strokeWidth="1.7" strokeLinecap="round" />
            <circle cx="12" cy="2.4" r="1.3" fill="#38BDF8" />
            <circle cx="20.2" cy="12" r="1.3" fill="#A855F7" />
          </>
        );

      case "shield":
        // Layered hexagonal DDoS deflection barrier with deflected strike vectors (#FB7185 + #F59E0B)
        return (
          <>
            <path
              d="M12 2.5L19.8 5.8V11.8C19.8 16.6 16.4 20.2 12 21.7C7.6 20.2 4.2 16.6 4.2 11.8V5.8L12 2.5Z"
              stroke="#FB7185"
              strokeWidth="1.8"
              fill="rgba(251, 113, 133, 0.12)"
            />
            <path
              d="M12 5.6L16.8 7.7V11.6C16.8 14.8 14.7 17.3 12 18.4C9.3 17.3 7.2 14.8 7.2 11.6V7.7L12 5.6Z"
              stroke="#F59E0B"
              strokeWidth="1.4"
              fill="none"
            />
            <path d="M12.8 8.4L10.3 12.2H13.7L11.2 16" stroke="#F59E0B" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="12" cy="2.5" r="1.2" fill="#FB7185" />
          </>
        );

      case "telemetry":
      case "gateway":
        // Multi-channel cryptographic oscilloscope waveform & telemetry pulses (#38BDF8 + #4ADE80)
        return (
          <>
            <rect x="2.5" y="3.5" width="19" height="17" rx="3" stroke="#38BDF8" strokeWidth="1.6" fill="rgba(56, 189, 248, 0.08)" />
            <path d="M5 8H19" stroke="#38BDF8" strokeWidth="1" strokeDasharray="2 2" opacity="0.5" />
            <path d="M5 16H19" stroke="#38BDF8" strokeWidth="1" strokeDasharray="2 2" opacity="0.5" />
            <path
              d="M4.5 12.5H7.4L9.2 7.2L11.6 16.8L14 9.5L15.6 12.5H19.5"
              stroke="#4ADE80"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="9.2" cy="7.2" r="1.4" fill="#38BDF8" />
            <circle cx="14" cy="9.5" r="1.4" fill="#4ADE80" />
          </>
        );

      case "detections":
      case "siem":
        // Threat matrix crosshair with alert diamond & MITRE/SIEM node (#FB7185 + #F59E0B)
        return (
          <>
            <polygon
              points="12,2.4 21.6,12 12,21.6 2.4,12"
              stroke="#FB7185"
              strokeWidth="1.7"
              fill="rgba(251, 113, 133, 0.12)"
            />
            <circle cx="12" cy="12" r="4.5" stroke="#F59E0B" strokeWidth="1.5" strokeDasharray="3 1.5" />
            <path d="M12 8.8V12.6" stroke="#FB7185" strokeWidth="2" strokeLinecap="round" />
            <circle cx="12" cy="15.2" r="1.1" fill="#F59E0B" />
            <path d="M3.5 4.5L6.2 7.2M20.5 4.5L17.8 7.2M3.5 19.5L6.2 16.8M20.5 19.5L17.8 16.8" stroke="#F59E0B" strokeWidth="1.4" strokeLinecap="round" />
          </>
        );

      case "accounts":
        // Identity badge with Zero-Trust verification ring (#38BDF8 + #4ADE80)
        return (
          <>
            <rect x="3" y="3.5" width="18" height="17" rx="3.2" stroke="#38BDF8" strokeWidth="1.6" fill="rgba(56, 189, 248, 0.08)" />
            <circle cx="10" cy="10" r="2.8" stroke="#4ADE80" strokeWidth="1.7" />
            <path d="M5.6 17.2C6.4 14.9 8.1 13.8 10 13.8C11.9 13.8 13.6 14.9 14.4 17.2" stroke="#38BDF8" strokeWidth="1.7" strokeLinecap="round" />
            <path d="M15.4 9.5L16.8 10.9L19.2 8.2" stroke="#4ADE80" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M15.2 14.2H18.8" stroke="#38BDF8" strokeWidth="1.5" strokeLinecap="round" />
          </>
        );

      case "guard":
        // Admission gate barrier with strike counter & rate-limit gauge (#F59E0B + #FB7185)
        return (
          <>
            <polygon
              points="7.8,2.5 16.2,2.5 21.5,7.8 21.5,16.2 16.2,21.5 7.8,21.5 2.5,16.2 2.5,7.8"
              stroke="#F59E0B"
              strokeWidth="1.7"
              fill="rgba(245, 158, 11, 0.1)"
            />
            <path d="M6.8 12H17.2" stroke="#FB7185" strokeWidth="2.4" strokeLinecap="round" />
            <path d="M8.5 8.2H15.5M8.5 15.8H15.5" stroke="#F59E0B" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="2 2" />
            <circle cx="7.8" cy="2.5" r="1.2" fill="#FB7185" />
            <circle cx="16.2" cy="2.5" r="1.2" fill="#FB7185" />
          </>
        );

      case "keys":
      case "control":
        // Dual interlocking asymmetric key rings / elliptic curve orbit (#A855F7 + #4ADE80)
        return (
          <>
            <ellipse cx="12" cy="12" rx="9.2" ry="5.2" transform="rotate(-28 12 12)" stroke="#A855F7" strokeWidth="1.6" />
            <ellipse cx="12" cy="12" rx="9.2" ry="5.2" transform="rotate(28 12 12)" stroke="#38BDF8" strokeWidth="1.5" strokeDasharray="3 2" />
            <circle cx="9.5" cy="12" r="2.7" stroke="#4ADE80" strokeWidth="1.8" fill="#0F172A" />
            <path d="M12.2 12H17.5M15.4 12V14.4M17.3 12V13.8" stroke="#4ADE80" strokeWidth="1.8" strokeLinecap="round" />
            <circle cx="18.2" cy="7.5" r="1.4" fill="#A855F7" />
          </>
        );

      case "access":
      case "attestation":
      case "token":
        // DPoP P-256 session certificate & JKT thumbprint emblem (#38BDF8 + #4ADE80)
        return (
          <>
            <rect x="4.5" y="10.5" width="15" height="10.5" rx="2.6" stroke="#38BDF8" strokeWidth="1.7" fill="rgba(56, 189, 248, 0.1)" />
            <path d="M8 10.5V7.3C8 5.1 9.8 3.3 12 3.3C14.2 3.3 16 5.1 16 7.3V10.5" stroke="#4ADE80" strokeWidth="1.8" strokeLinecap="round" />
            <circle cx="12" cy="15.2" r="1.8" fill="#4ADE80" />
            <path d="M12 17V18.8" stroke="#4ADE80" strokeWidth="1.8" strokeLinecap="round" />
            <circle cx="7.4" cy="15.5" r="1" fill="#38BDF8" />
            <circle cx="16.6" cy="15.5" r="1" fill="#38BDF8" />
          </>
        );

      case "audit":
      case "merkle":
        // Binary Merkle tree lattice with hash-chain links & root seal (#4ADE80 + #A855F7)
        return (
          <>
            <path d="M12 5.5L6.8 11.5M12 5.5L17.2 11.5" stroke="#A855F7" strokeWidth="1.7" strokeLinecap="round" />
            <path d="M6.8 11.5L4.4 18.2M6.8 11.5L9.4 18.2M17.2 11.5L14.6 18.2M17.2 11.5L19.6 18.2" stroke="#38BDF8" strokeWidth="1.5" strokeLinecap="round" />
            <circle cx="12" cy="4.8" r="2.4" fill="#0F172A" stroke="#4ADE80" strokeWidth="1.9" />
            <circle cx="6.8" cy="11.5" r="2" fill="#0F172A" stroke="#A855F7" strokeWidth="1.7" />
            <circle cx="17.2" cy="11.5" r="2" fill="#0F172A" stroke="#A855F7" strokeWidth="1.7" />
            <rect x="3" y="17.2" width="2.8" height="2.8" rx="0.7" fill="#4ADE80" />
            <rect x="8" y="17.2" width="2.8" height="2.8" rx="0.7" fill="#38BDF8" />
            <rect x="13.2" y="17.2" width="2.8" height="2.8" rx="0.7" fill="#38BDF8" />
            <rect x="18.2" y="17.2" width="2.8" height="2.8" rx="0.7" fill="#4ADE80" />
          </>
        );

      case "verify":
      case "workflow":
      case "report":
        // Architecture & verification blueprint glyph (#38BDF8 + #A855F7)
        return (
          <>
            <rect x="3" y="2.8" width="18" height="18.4" rx="2.8" stroke="#38BDF8" strokeWidth="1.6" fill="rgba(168, 85, 247, 0.08)" />
            <path
              d="M15.8 7H8.4L12.6 12L8.4 17H16"
              stroke="#A855F7"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="16.5" cy="7" r="1.3" fill="#4ADE80" />
            <circle cx="16.5" cy="17" r="1.3" fill="#38BDF8" />
            <circle cx="12.6" cy="12" r="1.3" fill="#4ADE80" />
          </>
        );

      case "experiments":
        // Cyber lab flask with benchmark bar vectors (#4ADE80 + #38BDF8)
        return (
          <>
            <path
              d="M9.2 3.2H14.8M10.2 3.2V8.2L4.6 17.4C3.9 18.6 4.7 20.2 6.2 20.2H17.8C19.3 20.2 20.1 18.6 19.4 17.4L13.8 8.2V3.2"
              stroke="#38BDF8"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="rgba(74, 222, 128, 0.09)"
            />
            <path d="M6.8 14.5H17.2" stroke="#4ADE80" strokeWidth="1.5" strokeDasharray="2.5 1.5" />
            <circle cx="9.6" cy="17" r="1.3" fill="#4ADE80" />
            <circle cx="13.8" cy="16.3" r="1.6" fill="#38BDF8" />
            <circle cx="12" cy="11.6" r="1.1" fill="#4ADE80" />
          </>
        );

      case "results":
        // Percentile distribution curve & benchmark gauge (#38BDF8 + #F59E0B)
        return (
          <>
            <path d="M3.2 19.5H20.8" stroke="#38BDF8" strokeWidth="1.7" strokeLinecap="round" />
            <rect x="5" y="13" width="2.6" height="6.5" rx="0.8" fill="#38BDF8" opacity="0.8" />
            <rect x="9.2" y="8.5" width="2.6" height="11" rx="0.8" fill="#4ADE80" />
            <rect x="13.4" y="10.8" width="2.6" height="8.7" rx="0.8" fill="#38BDF8" opacity="0.85" />
            <rect x="17.6" y="6" width="2.6" height="13.5" rx="0.8" fill="#F59E0B" />
            <path d="M4.5 11.2C7.2 11 8.8 5.5 11.2 5.5C13.6 5.5 15.2 9.4 19.2 4.5" stroke="#F59E0B" strokeWidth="1.7" strokeLinecap="round" />
          </>
        );

      case "datasets":
        // CTGAN neural lattice / synthetic attack matrix (#A855F7 + #FB7185)
        return (
          <>
            <path d="M6 6L12 4L18 6L20 12L18 18L12 20L6 18L4 12Z" stroke="#A855F7" strokeWidth="1.5" fill="rgba(168, 85, 247, 0.09)" />
            <path d="M6 6L18 18M18 6L6 18M12 4V20M4 12H20" stroke="#FB7185" strokeWidth="1.2" opacity="0.7" />
            <circle cx="12" cy="12" r="2.4" fill="#FB7185" stroke="#0F172A" strokeWidth="1" />
            <circle cx="6" cy="6" r="1.6" fill="#A855F7" />
            <circle cx="18" cy="6" r="1.6" fill="#38BDF8" />
            <circle cx="6" cy="18" r="1.6" fill="#38BDF8" />
            <circle cx="18" cy="18" r="1.6" fill="#A855F7" />
          </>
        );

      case "evidence":
      default:
        // Cryptographic seal stamp with SHA-256 hex lattice (#4ADE80 + #38BDF8)
        return (
          <>
            <polygon
              points="12,2.2 14.9,4.2 18.4,4.2 19.5,7.5 21.8,10.2 20.7,13.6 21.5,17 18.4,19 16.2,21.6 12.7,20.6 9.2,21.6 7,19 3.9,17 4.7,13.6 3.6,10.2 5.9,7.5 7,4.2 10.5,4.2"
              stroke="#4ADE80"
              strokeWidth="1.5"
              fill="rgba(74, 222, 128, 0.1)"
            />
            <circle cx="12" cy="12" r="5.2" stroke="#38BDF8" strokeWidth="1.5" />
            <path d="M9.4 12.1L11.2 13.9L14.8 10.1" stroke="#4ADE80" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </>
        );
    }
  };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {renderPaths()}
    </svg>
  );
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
 * Highlights `activeStep` (emerald glow) and `failedStep` (rose alert border + "CHẶN TẠI ĐÂY" badge).
 * When `interactiveLinks` is enabled, each stage links directly to its live test or operational view.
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
      className="ops-schematic rounded-[10px] border border-slate-700/80 p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-[5px] border border-sky-400/50 bg-sky-500/15 px-2 py-0.5 font-mono text-xs font-bold uppercase tracking-wider text-sky-300">
            PEP-06 · COST-ORDERED PIPELINE
          </span>
          <span className="text-xs font-medium text-slate-300">
            {t("Lọc 0 µs trước chữ ký → RFC 8725 JWS → RFC 9449 DPoP → Fail-Closed ReBAC → DB HMAC")}
          </span>
        </div>
        <span className="font-mono text-xs font-bold text-emerald-300">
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
            ? "border-rose-400 bg-rose-500/15 text-rose-100"
            : isActive || isPassedBeforeFail
              ? "border-emerald-400/80 bg-emerald-500/12 text-emerald-100"
              : isSkippedAfterFail
                ? "border-dashed border-slate-700 bg-slate-900/40 text-slate-400 opacity-75"
                : "border-slate-700/90 bg-slate-900/75 text-slate-100 hover:border-sky-400/70";

          const inner = (
            <>
              <div>
                <div className="flex items-center justify-between gap-1.5">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold tracking-wider text-sky-300">
                    <SectionGlyph id={stage.glyph} size={15} />
                    <span>{t("TẦNG {0}", stage.num)}</span>
                  </span>
                  {isFailed ? (
                    <span className="rounded border border-rose-400 bg-rose-950 px-1.5 py-0.5 font-mono text-xs font-bold uppercase text-rose-200">
                      {t("CHẶN")}
                    </span>
                  ) : isActive || isPassedBeforeFail ? (
                    <span className="rounded border border-emerald-400/70 bg-emerald-950/90 px-1.5 py-0.5 font-mono text-xs font-bold uppercase text-emerald-200">
                      {t("ĐẠT")}
                    </span>
                  ) : (
                    <span className="font-mono text-xs font-semibold text-slate-300">{stage.cost}</span>
                  )}
                </div>

                <p className="mt-1.5 text-sm font-extrabold tracking-tight text-white">{stage.title}</p>
                {(isFailed || isActive || isPassedBeforeFail) && (
                  <p className="mt-0.5 font-mono text-xs font-semibold text-sky-300">{stage.cost}</p>
                )}
              </div>

              <div className="mt-2 flex items-center justify-between gap-1 border-t border-slate-700/70 pt-1.5">
                <span className="text-xs font-medium text-slate-300">{stage.spec}</span>
                {idx < PEP_STAGES.length - 1 && (
                  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="shrink-0 text-sky-400">
                    <path d="M3 8H12.5M9.5 4.5L13 8L9.5 11.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </div>
            </>
          );

          return (
            <li key={stage.id} data-stage={stage.id} data-state={isFailed ? "failed" : isActive || isPassedBeforeFail ? "active" : "idle"} className="min-w-0">
              {interactiveLinks ? (
                <Link
                  to={stage.to}
                  className={`flex h-full min-h-11 flex-col justify-between rounded-[8px] border p-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${cardTone}`}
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
      stat: chainOk ? t("TOÀN VẸN") : t("BỊ SỬA ĐỔI"),
      glyph: "evidence",
    },
  ];

  return (
    <div
      role="region"
      aria-label={t("Sơ đồ chuỗi băm SHA-256 và cây Merkle RFC 6962")}
      className="ops-schematic rounded-[10px] border border-slate-700/80 p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-[5px] border border-purple-400/50 bg-purple-500/15 px-2 py-0.5 font-mono text-xs font-bold uppercase tracking-wider text-purple-300">
            RFC 6962 · MERKLE AUDIT LEDGER
          </span>
          <span className="text-xs font-medium text-slate-300">
            {t("Chi phí xác minh ~2,25 µs/sự kiện · phát hiện 7/7 kiểu sửa xóa log DB")}
          </span>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-[5px] border px-2 py-0.5 font-mono text-xs font-bold uppercase ${
            chainOk
              ? "border-emerald-400/70 bg-emerald-500/15 text-emerald-300"
              : "border-rose-400 bg-rose-500/15 text-rose-300"
          }`}
        >
          <span>{chainOk ? t("Chuỗi: TOÀN VẸN") : t("Chuỗi: PHÁT HIỆN SỬA ĐỔI")}</span>
        </span>
      </div>

      <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {steps.map((step, idx) => (
          <li
            key={step.num}
            className="flex flex-col justify-between rounded-[8px] border border-slate-700/90 bg-slate-900/75 p-3"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-purple-300">
                  <SectionGlyph id={step.glyph} size={15} />
                  <span>{t("BƯỚC {0}", step.num)}</span>
                </span>
                <span
                  className={`rounded border px-2 py-0.5 font-mono text-xs font-bold ${
                    idx === 3 && !chainOk
                      ? "border-rose-400 bg-rose-500/20 text-rose-200"
                      : "border-emerald-400/60 bg-emerald-500/15 text-emerald-300"
                  }`}
                >
                  {step.stat}
                </span>
              </div>
              <p className="mt-1.5 text-sm font-extrabold text-white">{step.title}</p>
            </div>
            <div className="mt-2 flex items-center justify-between gap-1 border-t border-slate-700/70 pt-1.5">
              <span className="font-mono text-xs text-sky-300">{step.formula}</span>
              {idx < steps.length - 1 && (
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="shrink-0 text-purple-400">
                  <path d="M3 8H12.5M9.5 4.5L13 8L9.5 11.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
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
      tone: "border-emerald-400/70 bg-emerald-500/15 text-emerald-300",
      glyph: "keys",
    },
    {
      num: "02",
      title: t("2. Cửa sổ chuyển tiếp ({0} khóa · {1} phút)", overlapCount, Math.round(overlapSeconds / 60)),
      detail: t("Khóa cũ tiếp tục xác minh token đang lưu hành tới hết TTL (0% gián đoạn phiên thật)."),
      badge: "VERIFY-ONLY",
      tone: "border-amber-400/70 bg-amber-500/15 text-amber-300",
      glyph: "access",
    },
    {
      num: "03",
      title: t("3. Thu hồi & Rút khỏi JWKS"),
      detail: t("Khi diễn tập hoặc nghi lộ khóa, thu hồi tức thời và gỡ khóa công khai khỏi JWKS."),
      badge: "RETIRED",
      tone: "border-sky-400/70 bg-sky-500/15 text-sky-300",
      glyph: "shield",
    },
  ];

  return (
    <div
      role="region"
      aria-label={t("Sơ đồ vòng đời khóa ký bất đối xứng")}
      className="ops-schematic rounded-[10px] border border-slate-700/80 p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-[5px] border border-emerald-400/50 bg-emerald-500/15 px-2 py-0.5 font-mono text-xs font-bold uppercase tracking-wider text-emerald-300">
            RFC 8725 · KEY LIFECYCLE
          </span>
          <span className="text-xs font-medium text-slate-300">
            {t("Xoay khóa Ed25519 (EdDSA) & ECDSA P-256 (ES256) không gián đoạn")}
          </span>
        </div>
        <span className="font-mono text-xs font-bold text-sky-300">
          {activeAlg ?? "EdDSA/ES256"} · {activeKid ?? "configured"}
        </span>
      </div>

      <ol className="grid grid-cols-1 gap-2 lg:grid-cols-3">
        {stages.map((stage, idx) => (
          <li
            key={stage.num}
            className="flex flex-col justify-between rounded-[8px] border border-slate-700/90 bg-slate-900/75 p-3"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-sky-300">
                  <SectionGlyph id={stage.glyph} size={15} />
                  <span>{t("PHA {0}", stage.num)}</span>
                </span>
                <span className={`rounded border px-2 py-0.5 font-mono text-xs font-bold ${stage.tone}`}>
                  {stage.badge}
                </span>
              </div>
              <p className="mt-1.5 text-sm font-extrabold text-white">{stage.title}</p>
            </div>
            <div className="mt-2 flex items-center justify-between gap-1 border-t border-slate-700/70 pt-1.5">
              <span className="text-xs text-slate-300">{stage.detail}</span>
              {idx < stages.length - 1 && (
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="shrink-0 text-emerald-400">
                  <path d="M3 8H12.5M9.5 4.5L13 8L9.5 11.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
