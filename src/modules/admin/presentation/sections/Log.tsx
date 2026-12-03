import { useQuery } from "@tanstack/react-query";
import { Bug, Flag, Inbox, Megaphone, MicOff, PinOff, ScrollText, SlidersHorizontal, Trash2, Trophy, UserCog, UsersRound } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { Chip } from "../../../../kernel/ui/Chip";
import type { AdminAction } from "../../domain/Admin";
import { adminKey, Empty, Failed, Loading, useAdmin, when } from "../parts";
import { CsvButton, Panel } from "../ui/kit";

const text = (value: unknown) => typeof value === "string" ? value : value == null ? "" : String(value);
const isUuid = (value: string | null): value is string => Boolean(value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value));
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
    case "role.grant": return t("{0} cấp vai trò bảo mật cho {1}", who, target);
    case "role.revoke": return t("{0} thu vai trò bảo mật của {1}", who, target);
    case "feature.grant": return t("{0} cấp quyền cho {1}", who, target);
    case "feature.revoke": return t("{0} thu quyền của {1}", who, target);
    case "friend.add": return t("{0} kết bạn hộ cho {1}", who, target);
    case "friend.remove": return t("{0} gỡ kết bạn của {1}", who, target);
    case "relationship.remove": return t("{0} gỡ nhãn quan hệ của {1}", who, target);
    case "block.remove": return t("{0} gỡ chặn cho {1}", who, target);
    case "post.delete": return t("{0} gỡ bài viết của {1}", who, target);
    case "comment.delete": return t("{0} xóa bình luận của {1}", who, target);
    case "moment.delete": return t("{0} gỡ khoảnh khắc của {1}", who, target);
    case "content.purge_public": return t("{0} dọn nội dung công khai của {1}", who, target);
    case "notify.send": return t("{0} gửi nhắc nhở tới {1}", who, target);
    case "push.reset": return t("{0} gỡ thiết bị nhận thông báo của {1}", who, target);
    case "config.update": return t("{0} cập nhật cấu hình vận hành", who);
    case "feedback.read": return t("{0} đánh dấu đã đọc {1} góp ý", who, text(detail.count || "1"));
    case "feedback.unread": return t("{0} đánh dấu chưa đọc {1} góp ý", who, text(detail.count || "1"));
    case "feedback.reply": return t("{0} phản hồi góp ý của {1}", who, target);
    case "group.archive": return t("{0} lưu trữ nhóm “{1}”", who, text(detail.name) || target);
    case "group.restore": return t("{0} khôi phục nhóm “{1}”", who, text(detail.name) || target);
    case "pin.set": return t("{0} ghim một nội dung nổi bật", who);
    case "pin.remove": return t("{0} bỏ ghim một nội dung", who);
    case "channel.announce": return t("{0} đăng thông báo vào Kênh chung", who);
    case "bulk.notify.send": return t("{0} gửi nhắc nhở hàng loạt tới {1} người", who, text(detail.affected));
    case "bulk.mute.set": return t("{0} tắt tiếng hàng loạt {1} người trong {2}", who, text(detail.affected), minutes(detail.minutes));
    default: return `${who} · ${action.action}`;
  }
}

function Icon({ action }: { action: string }) {
  const props = { size: 16, "aria-hidden": true, className: "mt-0.5 shrink-0 text-[var(--a-muted)]" } as const;
  if (action.startsWith("report")) return <Flag {...props} />;
  if (action.startsWith("content")) return <Trash2 {...props} />;
  if (action.startsWith("mute") || action.startsWith("bulk.mute")) return <MicOff {...props} />;
  if (action.startsWith("broadcast") || action.startsWith("bulk.notify") || action.startsWith("channel.")) return <Megaphone {...props} />;
  if (action.startsWith("error")) return <Bug {...props} />;
  if (action.startsWith("challenge")) return <Trophy {...props} />;
  if (action.startsWith("config")) return <SlidersHorizontal {...props} />;
  if (action.startsWith("feedback")) return <Inbox {...props} />;
  if (action.startsWith("group")) return <UsersRound {...props} />;
  if (action.startsWith("pin")) return <PinOff {...props} />;
  if (/^(account|profile|role|feature|friend|relationship|block|post|comment|moment|notify|push)\./.test(action)) return <UserCog {...props} />;
  return <ScrollText {...props} />;
}

const groups: [group: string, label: string, test: (action: string) => boolean][] = [
  ["all", t("Tất cả"), () => true],
  ["accounts", t("Tài khoản & Quyền"), action => /^(account|profile|role|feature|friend|relationship|block|notify|push|bulk)\./.test(action)],
  ["content", t("Nội dung & Cộng đồng"), action => /^(report|content|post|comment|moment|mute|group|pin|channel|feedback)\./.test(action)],
  ["controls", t("Điều khiển"), action => action.startsWith("config.")],
  ["broadcast", t("Thông báo chung"), action => action.startsWith("broadcast")],
  ["challenge", t("Thử thách"), action => action.startsWith("challenge")],
  ["errors", t("Lỗi"), action => action.startsWith("error")],
];

function DiffSummary({ before, after }: { before?: unknown; after?: unknown }) {
  if (!before && !after) return null;
  const b = (before && typeof before === "object") ? before as Record<string, unknown> : null;
  const a = (after && typeof after === "object") ? after as Record<string, unknown> : null;
  const keys = Array.from(new Set([...Object.keys(b ?? {}), ...Object.keys(a ?? {})])).filter(k =>
    JSON.stringify(b?.[k]) !== JSON.stringify(a?.[k])
  );
  if (keys.length === 0) return null;
  return <details className="mt-1.5 rounded-xl border border-[var(--a-line)] bg-[var(--a-soft)] px-3 py-1.5 text-xs">
    <summary className="cursor-pointer font-semibold text-[var(--a-muted)]">{t("Chi tiết thay đổi ({0})", keys.length)}</summary>
    <dl className="mt-1.5 grid gap-1 font-mono">
      {keys.map(k => (
        <div key={k} className="flex flex-wrap gap-x-2">
          <dt className="font-bold text-[var(--a-ink)]">{k}:</dt>
          <dd className="break-all text-[var(--a-muted)]">
            {b && k in b ? <span className="line-through opacity-75">{JSON.stringify(b[k])}</span> : null}
            {b && k in b && a && k in a ? " → " : ""}
            {a && k in a ? <span className="font-bold text-[var(--a-ink)]">{JSON.stringify(a[k])}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  </details>;
}

/** Audit log: newest first, filterable by action group or person, CSV export, clickable user links, and Before→After diffs. */
export default function Log() {
  const admin = useAdmin();
  const [, setParams] = useSearchParams();
  const log = useQuery({ queryKey: [...adminKey, "log"], queryFn: () => admin.actions() });
  const [group, setGroup] = useState("all");
  const [who, setWho] = useState("");
  const test = groups.find(([key]) => key === group)?.[2] ?? (() => true);
  const needle = who.trim().toLowerCase();
  const shown = (log.data ?? []).filter(item => test(item.action)
    && (!needle || [item.targetName, item.adminName, text(item.detail.title), text(item.detail.name)].some(value => (value ?? "").toLowerCase().includes(needle))));
  const openMember = (id: string) => setParams(current => { const next = new URLSearchParams(current); next.set("user", id); return next; });

  return <Panel
    title={t("Nhật ký quản trị")}
    hint={t("Mỗi thao tác lên tài khoản và cấu hình vận hành còn được ghi vào chuỗi kiểm toán của CryptoTrust.")}
    actions={shown.length > 0 ? <CsvButton
      name="admin-audit-log"
      what={t("Nhật ký quản trị")}
      rows={() => [
        [t("Thời gian"), t("Quản trị viên"), t("Thao tác"), t("Mô tả"), t("Đối tượng"), t("Lý do")],
        ...shown.map(item => [item.createdAt, item.adminName, item.action, describe(item), item.targetName ?? item.targetId ?? "", text(item.detail.reason)]),
      ]}
    /> : undefined}
  >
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
        const canOpenUser = item.targetKind === "user" && isUuid(item.targetId);
        return <li key={item.id} className="admin-row">
          <Icon action={item.action} />
          <div className="min-w-0 flex-1 text-sm">
            <p className="break-words font-semibold">
              {describe(item)}
              {canOpenUser && (
                <>{" "}
                  <button type="button" onClick={() => openMember(item.targetId!)} className="text-xs font-bold text-[var(--chart-1)] underline-offset-4 hover:underline">
                    {t("Xem hồ sơ")}
                  </button>
                </>
              )}
            </p>
            <p className="text-xs text-[var(--a-muted)]">{when(item.createdAt)}{reason ? ` · ${t("lý do: {0}", reason)}` : ""}</p>
            <DiffSummary before={item.detail.before} after={item.detail.after} />
          </div>
        </li>;
      })}</ol>}</div>
  </Panel>;
}
