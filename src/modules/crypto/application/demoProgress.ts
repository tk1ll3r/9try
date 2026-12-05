import { t } from "../../../kernel/i18n";

// Live 7-step cryptographic showcase progress stored per browser.
// Keeps compatibility with legacy step keys ("detect", "bundle") if triggered elsewhere.

export const DEMO_STEPS = [
  {
    id: "valid",
    to: "/crypto/requests?preset=valid",
    title: t("1. Request DPoP hợp lệ"),
    body: t("Gửi yêu cầu gắn khóa P-256 và quan sát cả 6 tầng PEP xác minh đạt."),
  },
  {
    id: "misuse",
    to: "/crypto/requests?preset=proof.replay",
    title: t("2. Giả mạo & Replay DPoP"),
    body: t("Phát lại proof, đổi khóa ký hoặc hạ cấp thuật toán — bị chặn ngay với mã 401."),
  },
  {
    id: "bola",
    to: "/crypto/requests?preset=policy.bola_rebac",
    title: t("3. Chặn đọc trộm BOLA"),
    body: t("So sánh RBAC, ABAC và ReBAC: yêu cầu vượt quyền đối tượng bị chặn 403."),
  },
  {
    id: "flood",
    to: "/crypto/requests?tab=ddos",
    title: t("4. Chặn tràn DDoS (0 µs)"),
    body: t("Edge Guard chặn lưu lượng tràn và tự khóa nguồn trước bước kiểm tra chữ ký."),
  },
  {
    id: "rotate",
    to: "/crypto/keys",
    title: t("5. Xoay khóa Ed25519 / ES256"),
    body: t("Đổi khóa ký không gián đoạn với cửa sổ 360 giây hoặc diễn tập thu hồi ngay."),
  },
  {
    id: "seal",
    to: "/crypto/audit",
    title: t("6. Niêm phong & Xác minh Merkle"),
    body: t("Ký gốc Merkle RFC 6962 bằng khóa Audit ngoài DB và xác minh 4 điểm toàn vẹn."),
  },
  {
    id: "approval",
    to: "/crypto/review",
    title: t("7. Duyệt hai người"),
    body: t("Gửi yêu cầu thao tác nhạy cảm, duyệt chéo (hoặc tự duyệt sau 30 phút kèm H14) và thực hiện trong 1 giờ."),
  },
] as const;

export type CoreDemoStep = (typeof DEMO_STEPS)[number]["id"];
export type DemoStep = CoreDemoStep | "detect" | "bundle";
export type DemoProgress = Partial<Record<DemoStep, number>>;

const KEY = "crypto.demo.v1";
const listeners = new Set<() => void>();
let current: DemoProgress | null = null;

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

const VALID_IDS = new Set<string>([...DEMO_STEPS.map(s => s.id), "detect", "bundle"]);

export function loadProgress(): DemoProgress {
  if (current) return current;
  try {
    const parsed = JSON.parse(storage()?.getItem(KEY) ?? "{}") as Record<string, unknown>;
    current = Object.fromEntries(
      Object.entries(parsed).filter(([id, at]) => VALID_IDS.has(id) && typeof at === "number"),
    ) as DemoProgress;
  } catch {
    current = {};
  }
  return current;
}

function save(next: DemoProgress) {
  current = next;
  try { storage()?.setItem(KEY, JSON.stringify(next)); } catch { /* progress stays in memory */ }
  for (const listener of listeners) listener();
}

export function markDemo(step: DemoStep, at = Date.now()) {
  const progress = loadProgress();
  if (progress[step]) return;
  save({ ...progress, [step]: at });
}

export function resetDemo() {
  save({});
}

export function subscribeDemo(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The first core showcase step not yet completed, for the guided bar in Overview. */
export function nextStep(progress: DemoProgress) {
  return DEMO_STEPS.find(step => !progress[step.id]) ?? null;
}
