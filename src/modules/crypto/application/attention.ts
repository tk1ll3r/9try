import { t } from "../../../kernel/i18n";
import type { AdminHealthSummary, Overview } from "../domain/CryptoGateway";
import type { GuardState, KeyState } from "../domain/Exchange";

// What needs the operator's attention now, worst first.
// Pure function of data already fetched by the console so tiles, queue, and tests stay consistent.

export type AttentionTone = "critical" | "attention" | "info";

export interface AttentionItem {
  id: string;
  tone: AttentionTone;
  title: string;
  detail: string;
  action: { label: string; to: string };
}

export interface AttentionInput {
  overview?: Overview | null;
  guard?: GuardState | null;
  keys?: KeyState | null;
  adminHealth?: Pick<AdminHealthSummary, "openReports" | "unreadFeedback" | "errorKinds24h"> | null;
}

/** Events may wait this long, or this many, before sealing is overdue (the sweep's own rule). */
export const SEAL_OVERDUE = { events: 200, ms: 3_600_000 };

export function attention({ overview, guard, keys, adminHealth }: AttentionInput, now = Date.now()): AttentionItem[] {
  const items: AttentionItem[] = [];
  const order: Record<AttentionTone, number> = { critical: 0, attention: 1, info: 2 };

  if (overview) {
    const critical = overview.detections?.critical_open ?? 0;
    const open = overview.detections?.open ?? overview.open_detections;
    if (critical > 0) {
      items.push({
        id: "detections-critical",
        tone: "critical",
        title: t("{0} cảnh báo nghiêm trọng đang mở", critical),
        detail: t("Dấu hiệu dùng token với khóa lạ hoặc log bảo mật bị sửa đổi. Mở bằng chứng và xử lý ngay."),
        action: { label: t("Xem xét"), to: "/crypto/detections" },
      });
    }

    const audit = overview.audit;
    if (audit?.failed_batches) {
      items.push({
        id: "batch-failed",
        tone: "critical",
        title: t("{0} lô Merkle không khớp nhật ký DB", audit.failed_batches),
        detail: t("Dữ liệu sự kiện đã thay đổi sau khi niêm phong. Xuất bằng chứng trước khi thao tác."),
        action: { label: t("Mở Chuỗi audit"), to: "/crypto/audit" },
      });
    }

    const suspiciousReviews = overview.reviews?.suspicious ?? 0;
    if (suspiciousReviews > 0) {
      items.push({
        id: "reviews-suspicious",
        tone: "critical",
        title: t("{0} thao tác quản trị đáng ngờ chưa xử lý", suspiciousReviews),
        detail: t("Đã bị đánh dấu bất thường trong nhật ký quản trị, cần điều tra và ghi nhận kết luận."),
        action: { label: t("Kiểm duyệt"), to: "/crypto/review?tab=trail" },
      });
    }

    const overdueApprovals = overview.approvals?.overdue ?? 0;
    if (overdueApprovals > 0) {
      items.push({
        id: "approvals-overdue",
        tone: "critical",
        title: t("{0} yêu cầu duyệt quá 1 giờ chưa xử lý", overdueApprovals),
        detail: t("Yêu cầu thao tác nhạy cảm đang chờ quá hạn, cần người duyệt thứ hai quyết định."),
        action: { label: t("Duyệt"), to: "/crypto/review" },
      });
    }

    if (open - critical > 0) {
      items.push({
        id: "detections-open",
        tone: "attention",
        title: t("{0} cảnh báo đang chờ xử lý", open - critical),
        detail: t("Xác nhận mục đang điều tra hoặc đóng kèm ghi chú nếu phát sinh từ kiểm thử."),
        action: { label: t("Xem xét"), to: "/crypto/detections" },
      });
    }

    const waitingForOthers = overview.approvals?.waiting_for_others ?? 0;
    if (waitingForOthers > 0) {
      items.push({
        id: "approvals-waiting",
        tone: "attention",
        title: t("{0} yêu cầu đang chờ người khác duyệt", waitingForOthers),
        detail: t("Cần quản trị viên thứ hai phê duyệt để mở cửa sổ thực hiện 1 giờ."),
        action: { label: t("Duyệt"), to: "/crypto/review" },
      });
    }

    if (overview.attestation === "off") {
      items.push({
        id: "attestation-off",
        tone: "attention",
        title: t("Xác thực DB HMAC đang tắt"),
        detail: t("PostgreSQL chưa từ chối lời gọi RPC đi thẳng né Gateway. Cần cấu hình secret chung."),
        action: { label: t("Cấu hình"), to: "/crypto/keys?tab=sessions" },
      });
    }

    if (audit && audit.pending_events > 0) {
      const waited = audit.oldest_pending_at ? now - Date.parse(audit.oldest_pending_at) : 0;
      if (!audit.batches) {
        items.push({
          id: "never-sealed",
          tone: "attention",
          title: t("Chuỗi audit chưa từng được niêm phong"),
          detail: t("{0} sự kiện mới chỉ có chuỗi băm SHA-256, chưa có chữ ký gốc Merkle ngoài DB.", audit.pending_events),
          action: { label: t("Ký lô"), to: "/crypto/audit" },
        });
      } else if (audit.pending_events >= SEAL_OVERDUE.events || waited >= SEAL_OVERDUE.ms) {
        items.push({
          id: "seal-due",
          tone: "attention",
          title: t("{0} sự kiện chưa niêm phong quá hạn", audit.pending_events),
          detail: t("Tích lũy vượt ngưỡng 200 sự kiện hoặc quá 1 giờ kể từ lần niêm phong trước."),
          action: { label: t("Ký lô"), to: "/crypto/audit" },
        });
      }
    }

    const failing = overview.requirements.failing ?? [];
    if (failing.length || overview.requirements.fail) {
      items.push({
        id: "requirements-failing",
        tone: "attention",
        title: t("{0} tiêu chuẩn kiểm soát đang lỗi", failing.length || overview.requirements.fail),
        detail: failing.length ? failing.join(", ") : t("Lần đo gần nhất ghi nhận mục chưa đạt."),
        action: { label: t("Xem ma trận"), to: "/crypto/verify?tab=matrix" },
      });
    }

    const unreviewed = overview.reviews?.unreviewed ?? 0;
    if (unreviewed > 0) {
      items.push({
        id: "reviews-unreviewed",
        tone: "attention",
        title: t("{0} thao tác quản trị chưa soát", unreviewed),
        detail: t("Xác nhận hợp lệ hoặc đánh dấu đáng ngờ các lệnh phát sinh từ /admin."),
        action: { label: t("Soát ngay"), to: "/crypto/review?tab=trail" },
      });
    }

    const approvedMine = overview.approvals?.approved_mine ?? 0;
    if (approvedMine > 0) {
      items.push({
        id: "approvals-mine",
        tone: "info",
        title: t("{0} yêu cầu của bạn đã được duyệt", approvedMine),
        detail: t("Cửa sổ thực hiện có hiệu lực 1 giờ kể từ lúc duyệt. Mở Kiểm duyệt để xem chi tiết."),
        action: { label: t("Thực hiện"), to: "/crypto/review" },
      });
    }
  }

  const blocked = guard?.items.length ?? 0;
  if (blocked > 0) {
    items.push({
      id: "blocked",
      tone: "attention",
      title: t("{0} nguồn đang bị chặn tại Edge Guard", blocked),
      detail: t("Từ chối ngay ở tầng 1 trước khi kiểm tra chữ ký. Gỡ chặn nếu là địa chỉ kiểm thử."),
      action: { label: t("Mở Bảo vệ"), to: "/crypto/detections?tab=guard" },
    });
  }

  if (keys) {
    if (keys.items.some(item => item.origin === "ephemeral" && item.status === "active")) {
      items.push({
        id: "key-ephemeral",
        tone: "critical",
        title: t("Đang dùng khóa ký tạm (chưa cấu hình)"),
        detail: t("Khóa thay đổi theo từng phiên bản Worker và không thể xoay khóa. Cần đặt CRYPTO_ADMIN_PRIVATE_JWK."),
        action: { label: t("Mở Khóa"), to: "/crypto/keys" },
      });
    }
    for (const key of keys.items.filter(item => item.status === "verify" && item.verify_until)) {
      items.push({
        id: `overlap-${key.kid}`,
        tone: "info",
        title: t("Khóa {0} đang trong cửa sổ chuyển tiếp", key.kid),
        detail: t("Còn xác minh token cũ tới {0}. Yêu cầu thu hồi sớm nếu nghi lộ khóa.", new Date(key.verify_until! * 1000).toLocaleTimeString()),
        action: { label: t("Mở Khóa"), to: "/crypto/keys" },
      });
    }
  }

  if (adminHealth) {
    const adminPending = adminHealth.openReports + adminHealth.unreadFeedback + adminHealth.errorKinds24h;
    if (adminPending > 0) {
      items.push({
        id: "admin-pending",
        tone: "info",
        title: t("{0} việc đang chờ ở /admin", adminPending),
        detail: t("{0} báo cáo · {1} góp ý · {2} nhóm lỗi 24h.", adminHealth.openReports, adminHealth.unreadFeedback, adminHealth.errorKinds24h),
        action: { label: t("Mở /admin"), to: "/admin/reports" },
      });
    }
  }

  return items.sort((a, b) => order[a.tone] - order[b.tone]);
}
