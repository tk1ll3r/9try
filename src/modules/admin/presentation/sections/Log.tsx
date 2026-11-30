import { useQuery } from "@tanstack/react-query";
import { Bug, Flag, Megaphone, MicOff, ScrollText, Trash2, Trophy } from "lucide-react";
import { t } from "../../../../kernel/i18n";
import { Card } from "../../../../kernel/ui/Card";
import type { AdminAction } from "../../domain/Admin";
import { adminKey, Empty, Failed, Loading, useAdmin, when } from "../parts";

const text = (value: unknown) => typeof value === "string" ? value : value == null ? "" : String(value);
const minutes = (value: unknown) => {
  const count = Number(value) || 0;
  return count >= 1440 && count % 1440 === 0 ? t("{0} ngày", count / 1440) : count >= 60 && count % 60 === 0 ? t("{0} giờ", count / 60) : t("{0} phút", count);
};
const kinds: Record<string, string> = { message: t("một tin nhắn ở Kênh chung"), wish: t("một điều ước"), feed_post: t("một bài viết") };

/** One line of the log in words: who did what, to what, and why when a reason was given. */
function describe(action: AdminAction): string {
  const who = action.adminName || t("Một quản trị viên");
  const target = action.targetName || t("một người");
  const detail = action.detail;
  switch (action.action) {
    case "report.remove": return t("{0} gỡ {1} bị báo cáo", who, kinds[action.targetKind ?? ""] ?? t("một nội dung"));
    case "report.dismiss": return t("{0} bỏ qua báo cáo về {1}", who, kinds[action.targetKind ?? ""] ?? t("một nội dung"));
    case "content.remove": return t("{0} gỡ {1}", who, kinds[action.targetKind ?? ""] ?? t("một nội dung"));
    case "mute.set": return t("{0} tắt tiếng {1} ở Kênh chung trong {2}", who, target, minutes(detail.minutes));
    case "mute.lift": return t("{0} bỏ tắt tiếng {1}", who, target);
    case "broadcast.send": return t("{0} gửi “{1}” tới {2} người", who, text(detail.title), text(detail.recipients));
    case "error.resolve": return t("{0} đánh dấu đã xử lý lỗi “{1}”", who, text(detail.message));
    case "error.reopen": return t("{0} mở lại lỗi “{1}”", who, text(detail.message));
    case "challenge.start": return t("{0} mở mùa “{1}”, bắt đầu {2}", who, text(detail.title), text(detail.starts_on));
    case "challenge.cancel": return t("{0} hủy mùa “{1}”", who, text(detail.title));
    default: return `${who} · ${action.action}`;
  }
}

function Icon({ action }: { action: string }) {
  const props = { size: 16, "aria-hidden": true, className: "mt-0.5 shrink-0 text-[var(--muted)]" } as const;
  if (action.startsWith("report")) return <Flag {...props} />;
  if (action.startsWith("content")) return <Trash2 {...props} />;
  if (action.startsWith("mute")) return <MicOff {...props} />;
  if (action.startsWith("broadcast")) return <Megaphone {...props} />;
  if (action.startsWith("error")) return <Bug {...props} />;
  if (action.startsWith("challenge")) return <Trophy {...props} />;
  return <ScrollText {...props} />;
}

/** What admins did here, newest first: taking content down, mutes, notifications to everyone, errors, seasons. */
export default function Log() {
  const admin = useAdmin();
  const log = useQuery({ queryKey: [...adminKey, "log"], queryFn: () => admin.actions() });
  return <Card title={t("Nhật ký quản trị")}>
    {log.isError ? <Failed error={log.error} /> : log.isPending ? <Loading className="h-48" /> : !log.data?.length ? <Empty>{t("Chưa có thao tác nào.")}</Empty> :
      <ol className="grid gap-2">{log.data.map(item => {
        const reason = text(item.detail.reason);
        return <li key={item.id} className="admin-row">
          <Icon action={item.action} />
          <div className="min-w-0 flex-1 text-sm">
            <p className="break-words font-semibold">{describe(item)}</p>
            <p className="text-[var(--muted)]">{when(item.createdAt)}{reason ? ` · ${t("lý do: {0}", reason)}` : ""}</p>
          </div>
        </li>;
      })}</ol>}
  </Card>;
}
