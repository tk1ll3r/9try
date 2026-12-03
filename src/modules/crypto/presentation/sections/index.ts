import { lazy, type ComponentType } from "react";
import { t } from "../../../../kernel/i18n";
import type { CryptoConsoleApi } from "../../domain/CryptoGateway";

export interface SectionProps {
  api: CryptoConsoleApi;
}

export interface SectionDef {
  id: string;
  label: string;
  group: GroupId;
  summary: string;
  Component: ComponentType<SectionProps>;
}

// 7 cohesive operational workspaces grouped into 3 clear security pillars.
// Every legacy route (/crypto/guard, /crypto/shield, /crypto/access, /crypto/evidence, /crypto/experiments,
// /crypto/results, /crypto/datasets, /crypto/workflow, etc.) redirects cleanly to the matching workspace + tab.
export const groups = [
  { id: "defense", label: t("Giám sát & Phòng thủ") },
  { id: "infra", label: t("Hạ tầng Mật mã") },
  { id: "verify", label: t("Kiểm chứng & Kiến trúc") },
] as const;

export type GroupId = (typeof groups)[number]["id"];

const section = (
  id: string,
  label: string,
  group: GroupId,
  summary: string,
  load: () => Promise<{ default: ComponentType<SectionProps> }>,
): SectionDef => ({ id, label, group, summary, Component: lazy(load) });

export const sections: SectionDef[] = [
  // Group 1 — Giám sát & Phòng thủ (4)
  section(
    "overview",
    t("Tổng quan SOC"),
    "defense",
    t("Trạng thái bảo mật trực tiếp, sơ đồ 6 tầng PEP tương tác, lộ trình trình diễn 6 bước và radar bắt hacker lạm quyền (H1–H13)."),
    () => import("./OverviewSection"),
  ),
  section(
    "requests",
    t("Giả lập Tấn công & PEP"),
    "defense",
    t("Bấm thử 24 kịch bản tấn công (DPoP replay, giả mạo chữ ký, BOLA) và mô phỏng chặn tràn DDoS ngay tại Edge Guard."),
    () => import("./RequestStudioSection"),
  ),
  section(
    "detections",
    t("Phát hiện & Chặn nguồn"),
    "defense",
    t("Hàng đợi cảnh báo Hacker & Lạm quyền (H1–H13), lọc 4 nhóm hành vi, chặn nguồn 1 chạm và bảng hạn mức Edge Guard."),
    () => import("./DetectionsSection"),
  ),
  section(
    "telemetry",
    t("Lưu lượng Gateway"),
    "defense",
    t("Mọi quyết định cho phép/từ chối tại edge PEP, phân tích lý do chặn, độ trễ p50/p95/p99 và truy vết theo mã yêu cầu."),
    () => import("./TelemetrySection"),
  ),

  // Group 2 — Hạ tầng Mật mã (2)
  section(
    "keys",
    t("Khóa ký & Phiên DPoP"),
    "infra",
    t("Vòng đời khóa Ed25519/ES256 (JWKS), xoay khóa không gián đoạn, quản lý phiên DPoP P-256 và xác thực DB HMAC."),
    () => import("./KeysSection"),
  ),
  section(
    "audit",
    t("Chuỗi Audit & Merkle"),
    "infra",
    t("Chuỗi băm SHA-256 chống sửa xóa, niêm phong lô Merkle RFC 6962 ký bằng khóa ngoài DB và xác minh toàn vẹn 4 điểm."),
    () => import("./AuditSection"),
  ),

  // Group 3 — Kiểm chứng & Kiến trúc (1)
  section(
    "verify",
    t("Kiến trúc & Kiểm chứng"),
    "verify",
    t("Bản đồ 10 lớp bảo vệ Zero-Trust, ma trận kiểm soát SR-01..16, đo hiệu năng p50/p95/p99 và sổ cái bằng chứng SHA-256."),
    () => import("./VerifySection"),
  ),
];

/** Legacy sub-paths redirected into the 7 unified workspaces while preserving extra query params. */
const LEGACY_REDIRECTS: Record<string, { path: string; defaultTab?: string }> = {
  guard: { path: "/crypto/detections", defaultTab: "guard" },
  shield: { path: "/crypto/requests", defaultTab: "ddos" },
  access: { path: "/crypto/keys", defaultTab: "sessions" },
  evidence: { path: "/crypto/verify", defaultTab: "matrix" },
  traceability: { path: "/crypto/verify", defaultTab: "matrix" },
  experiments: { path: "/crypto/verify", defaultTab: "benchmarks" },
  results: { path: "/crypto/verify", defaultTab: "benchmarks" },
  benchmarks: { path: "/crypto/verify", defaultTab: "benchmarks" },
  lab: { path: "/crypto/verify", defaultTab: "benchmarks" },
  datasets: { path: "/crypto/verify", defaultTab: "datasets" },
  workflow: { path: "/crypto/verify", defaultTab: "architecture" },
};

/** Where an old sub-address now leads (preserving existing query params like ?tab=record or ?requirement=), or null when current. */
export function aliasOf(pathname: string, search = ""): string | null {
  const id = pathname.split("/")[2];
  const mapped = id ? LEGACY_REDIRECTS[id] : undefined;
  if (!mapped) return null;
  const params = new URLSearchParams(search);
  if (mapped.defaultTab && !params.has("tab")) {
    params.set("tab", mapped.defaultTab);
  }
  const qs = params.toString();
  return qs ? `${mapped.path}?${qs}` : mapped.path;
}

export function sectionAt(pathname: string): SectionDef {
  const id = pathname.split("/")[2];
  const redirectedId = id && LEGACY_REDIRECTS[id] ? LEGACY_REDIRECTS[id].path.split("/")[2] : id;
  return sections.find(item => item.id === redirectedId) ?? sections[0];
}

export const pathOf = (item: SectionDef) => (item.id === "overview" ? "/crypto" : `/crypto/${item.id}`);
