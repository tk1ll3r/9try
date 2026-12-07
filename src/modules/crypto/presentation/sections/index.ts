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

// 8 operational workspaces in 3 groups: Vận hành, Điều tra, Tin cậy & bằng chứng.
// Legacy sub-paths (/crypto/guard, /crypto/shield, /crypto/access, /crypto/evidence, /crypto/experiments,
// /crypto/results, /crypto/datasets, /crypto/workflow, etc.) redirect cleanly while preserving query params.
export const groups = [
  { id: "ops", label: t("Vận hành") },
  { id: "investigate", label: t("Điều tra") },
  { id: "trust", label: t("Tin cậy & bằng chứng") },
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
  // Group 1 — Vận hành (3)
  section(
    "overview",
    t("Tình hình"),
    "ops",
    t("Trung tâm chỉ huy 1 màn hình: 6 ô tình trạng, biến động 24 giờ so với nền 7 ngày, hàng cần xử lý và quyết định mới nhất."),
    () => import("./OverviewSection"),
  ),
  section(
    "detections",
    t("Cảnh báo"),
    "ops",
    t("Hàng đợi cảnh báo xâm nhập, nguồn bị chặn ở Edge Guard và bộ quy tắc phát hiện H1–H14."),
    () => import("./DetectionsSection"),
  ),
  section(
    "review",
    t("Kiểm duyệt"),
    "ops",
    t("Duyệt hai người cho thao tác nhạy cảm, soát nhật ký quản trị và theo dõi tổng hợp nội dung / tài khoản."),
    () => import("./ReviewSection"),
  ),

  // Group 2 — Điều tra (2)
  section(
    "telemetry",
    t("Lưu lượng"),
    "investigate",
    t("Quyết định cho phép/từ chối tại Gateway, chuỗi sự kiện bảo mật và truy vết theo mã yêu cầu."),
    () => import("./TelemetrySection"),
  ),
  section(
    "requests",
    t("Mô phỏng tấn công"),
    "investigate",
    t("Kiểm thử trực tiếp 6 tầng PEP với 24 kịch bản tấn công và mô phỏng chặn tràn DDoS tại Edge Guard."),
    () => import("./RequestStudioSection"),
  ),

  // Group 3 — Tin cậy & bằng chứng (3)
  section(
    "keys",
    t("Khóa & phiên"),
    "trust",
    t("Vòng đời khóa ký Ed25519/ES256 (JWKS), xoay khóa không gián đoạn, phiên DPoP P-256 và xác thực DB HMAC."),
    () => import("./KeysSection"),
  ),
  section(
    "audit",
    t("Chuỗi audit"),
    "trust",
    t("Chuỗi băm SHA-256 chống sửa xóa, niêm phong lô Merkle RFC 6962 ký ngoài DB và xác minh toàn vẹn."),
    () => import("./AuditSection"),
  ),
  section(
    "verify",
    t("Bằng chứng"),
    "trust",
    t("Kiến trúc phòng thủ 10 lớp, bản đồ tin cậy, ma trận kiểm soát SR, đo hiệu năng và sổ cái bằng chứng SHA-256."),
    () => import("./VerifySection"),
  ),
];

/** Legacy sub-paths redirected into the 8 workspaces while preserving extra query params. */
const LEGACY_REDIRECTS: Record<string, { path: string; defaultTab?: string }> = {
  queue: { path: "/crypto/detections" },
  cases: { path: "/crypto/detections", defaultTab: "cases" },
  guard: { path: "/crypto/detections", defaultTab: "guard" },
  shield: { path: "/crypto/requests", defaultTab: "ddos" },
  access: { path: "/crypto/keys", defaultTab: "sessions" },
  sources: { path: "/crypto/keys", defaultTab: "sources" },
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
