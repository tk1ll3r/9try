import { useQuery } from "@tanstack/react-query";
import { Bug, Flag, Megaphone, MicOff, ScrollText, Trash2, Trophy, UserCog } from "lucide-react";
import { useState } from "react";
import { t } from "../../../../kernel/i18n";
import { Chip } from "../../../../kernel/ui/Chip";
import type { AdminAction } from "../../domain/Admin";
import { adminKey, Empty, Failed, Loading, useAdmin, when } from "../parts";
import { Panel } from "../ui/kit";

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
    case "account.suspend": return t("{0} khóa tài khoản {1}", who, target);
    case "account.unsuspend": return t("{0} mở khóa tài khoản {1}", who, target);
    case "account.sign_out": return t("{0} đăng xuất {1} khỏi mọi thiết bị", who, target);
    case "account.delete": return t("{0} xóa tài khoản {1}", who, text((detail.before as Record<string, unknown> | undefined)?.username) || target);
    case "profile.update": return t("{0} sửa hồ sơ của {1}", who, target);
    case "profile.clear_avatar": return t("{0} gỡ ảnh đại diện của {1}", who, target);
    case "feature.grant": return t("{0} cấp quyền cho {1}", who, target);
    case "feature.revoke": return t("{0} thu quyền của {1}", who, target);
    case "content.purge_public": return t("{0} dọn nội dung công khai của {1}", who, target);
    case "notify.send": return t("{0} gửi nhắc nhở tới {1}", who, target);
    case "push.reset": return t("{0} gỡ thiết bị nhận thông báo của {1}", who, target);
    default: return `${who} · ${action.action}`;
  }
}

function Icon({ action }: { action: string }) {
  const props = { size: 16, "aria-hidden": true, className: "mt-0.5 shrink-0 text-[var(--a-muted)]" } as const;
  if (action.startsWith("report")) return <Flag {...props} />;
  if (action.startsWith("content")) return <Trash2 {...props} />;
  if (action.startsWith("mute")) return <MicOff {...props} />;
  if (action.startsWith("broadcast")) return <Megaphone {...props} />;
  if (action.startsWith("error")) return <Bug {...props} />;
  if (action.startsWith("challenge")) return <Trophy {...props} />;
  if (/^(account|profile|feature|notify|push)\./.test(action)) return <UserCog {...props} />;
  return <ScrollText {...props} />;
}

const groups: [group: string, label: string, test: (action: string) => boolean][] = [
  ["all", t("Tất cả"), () => true],
  ["accounts", t("Tài khoản"), action => /^(account|profile|feature|notify|push)\./.test(action)],
  ["content", t("Nội dung"), action => /^(report|content|mute)\./.test(action)],
  ["broadcast", t("Thông báo chung"), action => action.startsWith("broadcast")],
  ["challenge", t("Thử thách"), action => action.startsWith("challenge")],
  ["errors", t("Lỗi"), action => action.startsWith("error")],
];

/** What admins did here, newest first, filtered by kind or by whom it touched. */
export default function Log() {
  const admin = useAdmin();
  const log = useQuery({ queryKey: [...adminKey, "log"], queryFn: () => admin.actions() });
  const [group, setGroup] = useState("all");
  const [who, setWho] = useState("");
  const test = groups.find(([key]) => key === group)?.[2] ?? (() => true);
  const needle = who.trim().toLowerCase();
  const shown = (log.data ?? []).filter(item => test(item.action)
    && (!needle || [item.targetName, item.adminName, text(item.detail.title)].some(value => (value ?? "").toLowerCase().includes(needle))));
  return <Panel title={t("Nhật ký quản trị")} hint={t("Mỗi thao tác lên tài khoản còn được ghi vào chuỗi kiểm toán của CryptoTrust.")}>
    <div className="admin-toolbar">
      <div role="group" aria-label={t("Loại thao tác")} className="admin-chips flex-1">
        {groups.map(([key, label]) => <Chip key={key} pressed={group === key} onClick={() => setGroup(key)}>{label}</Chip>)}
      </div>
      <label className="grid gap-1 text-sm font-semibold">{t("Tìm theo người")}
        <input type="search" className="field" value={who} onChange={event => setWho(event.target.value)} />
      </label>
    </div>
    <div className="mt-3">{log.isError ? <Failed error={log.error} /> : log.isPending ? <Loading className="h-48" /> : !shown.length ? <Empty>{t("Chưa có thao tác nào.")}</Empty> :
      <ol className="grid gap-2">{shown.map(item => {
        const reason = text(item.detail.reason);
        return <li key={item.id} className="admin-row">
          <Icon action={item.action} />
          <div className="min-w-0 flex-1 text-sm">
            <p className="break-words font-semibold">{describe(item)}</p>
            <p className="text-[var(--a-muted)]">{when(item.createdAt)}{reason ? ` · ${t("lý do: {0}", reason)}` : ""}</p>
          </div>
        </li>;
      })}</ol>}</div>
  </Panel>;
}
