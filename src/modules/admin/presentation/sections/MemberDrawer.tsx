import { useQuery } from "@tanstack/react-query";
import { Bell, BellOff, Bot, Brush, Eraser, ImageOff, KeyRound, LogOut, MessageCircle, MicOff, Pencil, ShieldAlert, ShieldCheck, Smartphone, Trash2, Unlock, Wallet } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { locale, t } from "../../../../kernel/i18n";
import { Avatar } from "../../../../kernel/ui/Avatar";
import type { MemberDetail } from "../../domain/Admin";
import { adminKey, Failed, Loading, number, seen, serviceName, Stat, useAdmin, when } from "../parts";
import { Drawer } from "../ui/Drawer";
import { Badge } from "../ui/kit";
import { ActionDialog, featureNames, type Pending } from "./accountActions";

const actionNames: Record<string, string> = {
  "account.suspend": t("Khóa tài khoản"), "account.unsuspend": t("Mở khóa"), "account.sign_out": t("Đăng xuất mọi thiết bị"), "account.delete": t("Xóa tài khoản"),
  "profile.update": t("Sửa hồ sơ"), "profile.clear_avatar": t("Gỡ ảnh đại diện"), "feature.grant": t("Cấp quyền"), "feature.revoke": t("Thu quyền"),
  "content.purge_public": t("Dọn nội dung công khai"), "notify.send": t("Gửi nhắc nhở"), "push.reset": t("Gỡ thiết bị nhận thông báo"),
  "mute.set": t("Tắt tiếng ở Kênh chung"), "mute.lift": t("Bỏ tắt tiếng"),
};

function Action({ icon, label, onClick, danger, disabled }: { icon: ReactNode; label: string; onClick(): void; danger?: boolean; disabled?: boolean }) {
  return <button type="button" onClick={onClick} disabled={disabled} className={`admin-action ${danger ? "admin-action-danger" : ""}`}>{icon}{label}</button>;
}

/** One member over any admin tab (?user=): who they are, their numbers, and everything an admin can do to the account. */
export default function MemberDrawer({ id, onClose }: { id: string; onClose(): void }) {
  const admin = useAdmin();
  const detail = useQuery({ queryKey: [...adminKey, "member", id], queryFn: () => admin.member(id) });
  const [pending, setPending] = useState<Pending | null>(null);
  const person = detail.data;

  return <Drawer open onClose={onClose} title={person?.name || t("Thành viên")}
    description={person ? [person.username ? `@${person.username}` : "", person.email ?? ""].filter(Boolean).join(" · ") || t("Thành viên") : t("Đang tải…")}>
    {detail.isError ? <Failed error={detail.error} /> : !person ? <Loading className="h-64" /> : <Body person={person} act={setPending} />}
    {person && pending && <ActionDialog target={{ id: person.id, name: person.name, username: person.username, displayName: person.displayName, bio: person.bio }}
      pending={pending} onClose={() => setPending(null)} onDeleted={onClose} />}
  </Drawer>;
}

function Body({ person, act }: { person: MemberDetail; act(pending: Pending): void }) {
  const protectedAccount = person.admin || person.cryptoAdmin;
  const on = new Set(person.activeDays.map(day => day.slice(0, 10)));
  const today = new Date();
  const days = Array.from({ length: 30 }, (_, index) => {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29 + index);
    return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  });
  const opened = days.filter(day => on.has(day)).length;
  const hasExpenses = person.features.includes("couple_expenses");

  return <>
    <div className="flex items-center gap-3">
      <span aria-hidden="true"><Avatar name={person.name || "?"} src={person.avatarUrl} className="size-14 bg-[var(--a-ink)] text-lg font-black text-[var(--a-panel)]" /></span>
      <div className="min-w-0 text-sm">
        <div className="flex flex-wrap gap-1.5">
          {person.admin && <Badge tone="info"><ShieldCheck size={12} aria-hidden="true" />{t("Admin")}</Badge>}
          {person.cryptoAdmin && <Badge tone="info">CryptoTrust</Badge>}
          {person.bot && <Badge><Bot size={12} aria-hidden="true" />{t("Bot")}</Badge>}
          {person.test && <Badge>{t("Tài khoản thử")}</Badge>}
          {person.suspendedUntil && <Badge tone="danger"><ShieldAlert size={12} aria-hidden="true" />{t("Khóa tới {0}", when(person.suspendedUntil))}</Badge>}
          {person.mutedUntil && <Badge tone="warn"><MicOff size={12} aria-hidden="true" />{t("Tắt tiếng tới {0}", when(person.mutedUntil))}</Badge>}
        </div>
        <p className="mt-1 text-[var(--a-muted)]">{[t("Tham gia {0}", new Date(person.joinedAt).toLocaleDateString(locale)),
          person.lastSignInAt ? t("đăng nhập lần cuối {0}", when(person.lastSignInAt)) : "", person.timeZone ?? ""].filter(Boolean).join(" · ")}</p>
      </div>
    </div>

    <section aria-label={t("Mở app 30 ngày qua")}>
      <p className="mb-1.5 text-sm font-bold">{t("Mở app {0} trên 30 ngày qua · lần cuối {1}", opened, seen(person.lastActive))}</p>
      <div className="admin-days" aria-hidden="true">{days.map(day => <i key={day} data-on={on.has(day) || undefined} title={new Date(`${day}T00:00:00`).toLocaleDateString(locale)} />)}</div>
    </section>

    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <Stat label={t("Hành động, 30 ngày")} value={number(person.actions30d)} />
      <Stat label={t("Khoảnh khắc, 30 ngày")} value={number(person.last30.moments)} />
      <Stat label={t("Tin nhắn, 30 ngày")} value={number(person.last30.messages)} />
      <Stat label={t("Phút thiền, 30 ngày")} value={number(person.last30.practiceMinutes)} />
      <Stat label={t("Bài viết, 30 ngày")} value={number(person.last30.posts)} />
      <Stat label={t("Điều ước, 30 ngày")} value={number(person.last30.wishes)} />
      <Stat label={t("Bạn bè")} value={number(person.friends)} />
      <Stat label={t("Nhóm")} value={number(person.groups)} />
    </div>

    {person.devices.length > 0 && <section aria-label={t("Thiết bị nhận thông báo")}>
      <h3 className="mb-1.5 flex items-center gap-2 text-sm font-bold"><Smartphone size={16} aria-hidden="true" />{t("Thiết bị nhận thông báo")}</h3>
      <ul className="grid gap-1 text-sm">{person.devices.map((device, index) => <li key={index} className="flex justify-between gap-3 rounded-xl bg-[var(--a-soft)] px-3 py-2">
        <span>{serviceName(device.service)}</span><span className="text-[var(--a-muted)]">{t("từ {0}", new Date(device.since).toLocaleDateString(locale))}</span>
      </li>)}</ul>
    </section>}

    {person.reports.length > 0 && <section aria-label={t("Bị báo cáo")}>
      <h3 className="mb-1.5 text-sm font-bold">{t("Bị báo cáo")}</h3>
      <ul className="grid gap-1 text-sm">{person.reports.map((report, index) => <li key={index} className="rounded-xl bg-[var(--a-soft)] px-3 py-2">
        <span className="block text-xs font-semibold text-[var(--a-muted)]">{when(report.createdAt)} · {report.status === "open" ? t("đang chờ") : report.status === "removed" ? t("đã gỡ") : t("đã bỏ qua")}</span>
        {report.excerpt && <span className="block break-words">“{report.excerpt}”</span>}
      </li>)}</ul>
    </section>}

    <section className="admin-actions" aria-label={t("Liên lạc")}>
      <h3>{t("Liên lạc")}</h3>
      <div>
        <Link to={`/chat/with/${person.id}`} className="admin-action"><MessageCircle size={16} aria-hidden="true" />{t("Nhắn tin")}</Link>
        <Action icon={<Bell size={16} aria-hidden="true" />} label={t("Gửi nhắc nhở")} onClick={() => act({ kind: "notify" })} />
      </div>
    </section>
    <section className="admin-actions" aria-label={t("Kênh chung và nội dung")}>
      <h3>{t("Kênh chung và nội dung")}</h3>
      <div>
        {person.mutedUntil
          ? <Action icon={<Bell size={16} aria-hidden="true" />} label={t("Bỏ tắt tiếng")} onClick={() => act({ kind: "unmute" })} />
          : <Action icon={<MicOff size={16} aria-hidden="true" />} label={t("Tắt tiếng ở Kênh chung")} onClick={() => act({ kind: "mute" })} />}
        <Action icon={<Eraser size={16} aria-hidden="true" />} label={t("Dọn nội dung công khai")} onClick={() => act({ kind: "purge" })} danger />
      </div>
    </section>
    <section className="admin-actions" aria-label={t("Tài khoản")}>
      <h3>{t("Tài khoản")}</h3>
      <div>
        <Action icon={<Pencil size={16} aria-hidden="true" />} label={t("Sửa hồ sơ")} onClick={() => act({ kind: "profile" })} />
        {person.avatarUrl && <Action icon={<ImageOff size={16} aria-hidden="true" />} label={t("Gỡ ảnh đại diện")} onClick={() => act({ kind: "clear_avatar" })} />}
        <Action icon={<LogOut size={16} aria-hidden="true" />} label={t("Đăng xuất mọi thiết bị")} onClick={() => act({ kind: "sign_out" })} disabled={person.admin} />
        {person.devices.length > 0 && <Action icon={<BellOff size={16} aria-hidden="true" />} label={t("Gỡ thiết bị nhận thông báo")} onClick={() => act({ kind: "push_reset" })} />}
        {person.suspendedUntil
          ? <Action icon={<Unlock size={16} aria-hidden="true" />} label={t("Mở khóa")} onClick={() => act({ kind: "unsuspend" })} />
          : <Action icon={<KeyRound size={16} aria-hidden="true" />} label={t("Khóa tài khoản")} onClick={() => act({ kind: "suspend" })} danger disabled={protectedAccount} />}
      </div>
      {protectedAccount && <p className="text-xs text-[var(--a-muted)]">{t("Thu quyền admin trước khi khóa hay xóa tài khoản này.")}</p>}
    </section>
    <section className="admin-actions" aria-label={t("Quyền")}>
      <h3>{t("Quyền")}</h3>
      <div>
        <Action icon={<ShieldCheck size={16} aria-hidden="true" />} label={person.admin ? t("Thu quyền {0}", featureNames.app_admin) : t("Cấp quyền {0}", featureNames.app_admin)}
          onClick={() => act({ kind: person.admin ? "revoke" : "grant", feature: "app_admin" })} danger={person.admin} />
        <Action icon={<Wallet size={16} aria-hidden="true" />} label={hasExpenses ? t("Thu quyền {0}", featureNames.couple_expenses) : t("Cấp quyền {0}", featureNames.couple_expenses)}
          onClick={() => act({ kind: hasExpenses ? "revoke" : "grant", feature: "couple_expenses" })} />
      </div>
    </section>
    <section className="admin-actions admin-danger" aria-label={t("Vùng nguy hiểm")}>
      <h3>{t("Vùng nguy hiểm")}</h3>
      <p className="text-xs text-[var(--a-muted)]">{t("Xóa hẳn tài khoản không hoàn tác được. Muốn tạm dừng, hãy khóa tài khoản.")}</p>
      <div><Action icon={<Trash2 size={16} aria-hidden="true" />} label={t("Xóa hẳn tài khoản")} onClick={() => act({ kind: "delete" })} danger disabled={protectedAccount} /></div>
    </section>

    <section aria-label={t("Lịch sử thao tác")}>
      <h3 className="mb-1.5 flex items-center gap-2 text-sm font-bold"><Brush size={16} aria-hidden="true" />{t("Lịch sử thao tác")}</h3>
      {person.history.length === 0 ? <p className="text-sm text-[var(--a-muted)]">{t("Chưa có thao tác nào lên tài khoản này.")}</p>
        : <ol className="grid gap-1 text-sm">{person.history.map((item, index) => <li key={index} className="rounded-xl bg-[var(--a-soft)] px-3 py-2">
          <b>{actionNames[item.action] ?? item.action}</b>
          <span className="block text-xs text-[var(--a-muted)]">{[when(item.createdAt), item.adminName, typeof item.detail.reason === "string" ? t("lý do: {0}", item.detail.reason) : ""].filter(Boolean).join(" · ")}</span>
        </li>)}</ol>}
    </section>
  </>;
}
