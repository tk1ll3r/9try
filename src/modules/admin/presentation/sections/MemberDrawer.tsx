import { useQuery } from "@tanstack/react-query";
import {
  Ban, Bell, BellOff, Bot, Brush, Check, Copy, Eraser, HeartHandshake, Image, ImageOff, KeyRound, Lock, LogOut,
  MessageCircle, MessageSquareX, MicOff, Music, Pencil, Pin, PinOff, Plus, Search, ShieldAlert, ShieldCheck, Smartphone,
  Trash2, Unlock, UserMinus, UserPlus, Wallet,
} from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { locale, t } from "../../../../kernel/i18n";
import { Avatar } from "../../../../kernel/ui/Avatar";
import { Button } from "../../../../kernel/ui/Button";
import type { AdminApproval, MemberDetail, SecurityRole } from "../../domain/Admin";
import { adminKey, Failed, Loading, number, seen, serviceName, Stat, useAct, useAdmin, when } from "../parts";
import { Drawer } from "../ui/Drawer";
import { Badge } from "../ui/kit";
import { ActionDialog, featureNames, roleNames, type Pending } from "./accountActions";

const actionNames: Record<string, string> = {
  "account.suspend": t("Khóa tài khoản"), "account.unsuspend": t("Mở khóa"), "account.sign_out": t("Đăng xuất mọi thiết bị"), "account.delete": t("Xóa tài khoản"),
  "profile.update": t("Sửa hồ sơ"), "profile.clear_avatar": t("Gỡ ảnh đại diện"),
  "role.grant": t("Cấp vai trò bảo mật"), "role.revoke": t("Thu vai trò bảo mật"),
  "feature.grant": t("Cấp quyền"), "feature.revoke": t("Thu quyền"),
  "friend.add": t("Kết bạn hộ"), "friend.remove": t("Hủy kết bạn"), "relationship.remove": t("Gỡ nhãn quan hệ"), "block.remove": t("Gỡ chặn"),
  "post.delete": t("Gỡ bài viết"), "comment.delete": t("Xóa bình luận"), "moment.delete": t("Gỡ khoảnh khắc"),
  "content.purge_public": t("Dọn nội dung công khai"), "notify.send": t("Gửi nhắc nhở"), "push.reset": t("Gỡ thiết bị nhận thông báo"),
  "mute.set": t("Tắt tiếng ở Kênh chung"), "mute.lift": t("Bỏ tắt tiếng"),
};

function Action({ icon, label, onClick, danger, disabled }: { icon: ReactNode; label: string; onClick(): void; danger?: boolean; disabled?: boolean }) {
  return <button type="button" onClick={onClick} disabled={disabled} className={`admin-action ${danger ? "admin-action-danger" : ""}`}>{icon}{label}</button>;
}

/** Unified 5-tab member drawer over any admin section (?user=): Activity, Content, Friends & Groups, Permissions & Actions, History. */
export default function MemberDrawer({ id, onClose, hasCryptoAdmin = false }: { id: string; onClose(): void; hasCryptoAdmin?: boolean }) {
  const admin = useAdmin();
  const detail = useQuery({ queryKey: [...adminKey, "member", id], queryFn: () => admin.member(id) });
  const [pending, setPending] = useState<Pending | null>(null);
  const person = detail.data;

  return <Drawer open onClose={onClose} title={person?.name || t("Thành viên")}
    description={person ? [person.username ? `@${person.username}` : "", person.email ?? ""].filter(Boolean).join(" · ") || t("Thành viên") : t("Đang tải…")}>
    {detail.isError ? <Failed error={detail.error} /> : !person ? <Loading className="h-64" /> : <Body person={person} act={setPending} hasCryptoAdmin={hasCryptoAdmin} />}
    {person && pending && <ActionDialog target={{ id: person.id, name: person.name, username: person.username, displayName: person.displayName, bio: person.bio }}
      pending={pending} onClose={() => setPending(null)} onDeleted={onClose} />}
  </Drawer>;
}

function FriendPicker({ exclude, onPick }: { exclude: Set<string>; onPick(person: { id: string; name: string }): void }) {
  const admin = useAdmin();
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const found = useQuery({
    queryKey: [...adminKey, "friend-pick", submitted],
    queryFn: () => admin.members(submitted, "all", "active", 8),
    enabled: submitted.length >= 2,
  });
  const items = (found.data?.members ?? []).filter(item => !exclude.has(item.id));
  return <div className="space-y-2 rounded-2xl border border-[var(--a-line-strong)] bg-[var(--a-soft)] p-3">
    <form className="flex gap-2" onSubmit={event => { event.preventDefault(); setSubmitted(query.trim()); }}>
      <label className="relative min-w-0 flex-1">
        <span className="sr-only">{t("Tìm tài khoản để kết bạn")}</span>
        <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--a-muted)]" />
        <input className="field pl-8" value={query} onChange={event => setQuery(event.target.value)} placeholder={t("Gõ tên, @username hoặc email…")} />
      </label>
      <Button type="submit" variant="secondary">{t("Tìm")}</Button>
    </form>
    {found.isFetching ? <p className="text-xs text-[var(--a-muted)]">{t("Đang tìm…")}</p>
      : submitted.length >= 2 && !items.length ? <p className="text-xs text-[var(--a-muted)]">{t("Không tìm thấy tài khoản phù hợp.")}</p> : null}
    {items.length > 0 && <ul className="grid gap-1">{items.map(item => (
      <li key={item.id}>
        <button type="button" onClick={() => onPick({ id: item.id, name: item.name || item.username || item.email || t("Thành viên") })}
          className="flex min-h-11 w-full items-center gap-2 rounded-xl px-2.5 text-left text-sm font-semibold hover:bg-[var(--a-panel)]">
          <UserPlus size={14} aria-hidden="true" className="shrink-0 text-[var(--a-ink)]" />
          <span className="truncate">{item.name || t("Thành viên")}</span>
          {item.username && <span className="truncate font-mono text-xs font-normal text-[var(--a-muted)]">@{item.username}</span>}
        </button>
      </li>
    ))}</ul>}
  </div>;
}

function approvalLabel(item: AdminApproval): string {
  if (item.kind === "account_delete") return t("Xóa hẳn tài khoản");
  const role = String(item.args?.role ?? "");
  if (role === "crypto_admin") return t("Cấp quyền Admin Crypto");
  if (role === "app_admin") return t("Cấp quyền {0}", featureNames.app_admin);
  return t("Cấp quyền quản trị");
}

function formatLeft(iso: string | null): string {
  if (!iso) return "—";
  const leftSec = Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 1000));
  const mins = Math.floor(leftSec / 60);
  const secs = leftSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function Body({ person, act, hasCryptoAdmin }: { person: MemberDetail; act(pending: Pending): void; hasCryptoAdmin: boolean }) {
  const admin = useAdmin();
  const { run, busy } = useAct();
  const [tab, setTab] = useState<"overview" | "content" | "social" | "actions" | "history">("overview");
  const [copiedId, setCopiedId] = useState(false);
  const [addingFriend, setAddingFriend] = useState(false);
  const [customFeature, setCustomFeature] = useState("");
  const myApprovals = useQuery({
    queryKey: [...adminKey, "approvals", person.id],
    queryFn: () => admin.myApprovals(person.id),
    retry: false,
  });
  const activeApprovals = (myApprovals.data ?? []).filter(item => item.status === "pending" || item.status === "approved" || item.status === "rejected");

  function executeApproval(item: AdminApproval) {
    if (item.kind === "account_delete") {
      act({ kind: "delete", executeApproved: true });
      return;
    }
    const role = String(item.args?.role ?? "");
    if (role === "crypto_admin") {
      act({ kind: "role_grant", role: "crypto_admin", executeApproved: true });
      return;
    }
    if (role === "app_admin") {
      act({ kind: "grant", feature: "app_admin", executeApproved: true });
    }
  }

  const protectedAccount = person.admin || person.cryptoAdmin;
  const on = new Set(person.activeDays.map(day => day.slice(0, 10)));
  const today = new Date();
  const days = Array.from({ length: 30 }, (_, index) => {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29 + index);
    return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  });
  const opened = days.filter(day => on.has(day)).length;
  const hasExpenses = person.features.includes("couple_expenses");
  const extraFeatures = person.features.filter(f => f !== "app_admin" && f !== "couple_expenses");
  const activeRole = (role: SecurityRole) => person.roles.some(item => item.role === role && !item.revokedAt) || (role === "crypto_admin" && person.cryptoAdmin);

  const acceptedFriends = person.friendsList.filter(f => f.status === "accepted");
  const pendingFriends = person.friendsList.filter(f => f.status !== "accepted");
  const excludeFriendIds = new Set([person.id, ...acceptedFriends.map(f => f.id)]);
  const contentCount = person.posts.length + person.comments.length + person.moments.length;

  const copyUserId = () => {
    void navigator.clipboard?.writeText(person.id).then(() => {
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1800);
    });
  };

  const addCustomFeature = (event: FormEvent) => {
    event.preventDefault();
    const cleaned = customFeature.trim().toLowerCase();
    if (/^[a-z][a-z_]{1,39}$/.test(cleaned) && cleaned !== "crypto_admin") {
      setCustomFeature("");
      act({ kind: "grant", feature: cleaned });
    }
  };

  return <>
    <div className="flex items-start gap-3 rounded-2xl border border-[var(--a-line)] bg-[var(--a-panel)] p-3.5">
      <span aria-hidden="true"><Avatar name={person.name || "?"} src={person.avatarUrl} className="size-14 bg-[var(--a-ink)] text-lg font-black text-[var(--a-panel)]" /></span>
      <div className="min-w-0 flex-1 text-sm">
        <div className="flex flex-wrap gap-1.5">
          {person.admin && <Badge tone="info"><ShieldCheck size={12} aria-hidden="true" />{t("Admin")}</Badge>}
          {person.cryptoAdmin && <Badge tone="info"><Lock size={11} aria-hidden="true" />CryptoTrust</Badge>}
          {person.bot && <Badge><Bot size={12} aria-hidden="true" />{t("Bot")}</Badge>}
          {person.test && <Badge>{t("Tài khoản thử")}</Badge>}
          {person.suspendedUntil && <Badge tone="danger"><ShieldAlert size={12} aria-hidden="true" />{t("Khóa tới {0}", when(person.suspendedUntil))}</Badge>}
          {person.mutedUntil && <Badge tone="warn"><MicOff size={12} aria-hidden="true" />{t("Tắt tiếng tới {0}", when(person.mutedUntil))}</Badge>}
        </div>
        <p className="mt-1 text-xs text-[var(--a-muted)]">
          {[
            t("Tham gia {0}", new Date(person.joinedAt).toLocaleDateString(locale)),
            person.lastSignInAt ? t("đăng nhập lần cuối {0}", when(person.lastSignInAt)) : "",
            person.authSessions > 0 ? t("{0} phiên", person.authSessions) : "",
            person.authProviders.length > 0 ? person.authProviders.join(", ") : "",
            person.timeZone ?? "",
          ].filter(Boolean).join(" · ")}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <code className="rounded-md bg-[var(--a-soft)] px-1.5 py-0.5 font-mono text-xs text-[var(--a-muted)]">{person.id.slice(0, 18)}…</code>
          <button type="button" onClick={copyUserId} className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-[var(--a-line)] bg-[var(--a-soft)] px-2.5 text-xs font-semibold text-[var(--a-ink)] hover:bg-[var(--a-hover)]">
            {copiedId ? <><Check size={12} aria-hidden="true" />{t("Đã chép")}</> : <><Copy size={12} aria-hidden="true" />ID</>}
          </button>
        </div>
      </div>
    </div>

    <div role="radiogroup" aria-label={t("Mục hồ sơ")} className="flex flex-wrap gap-1.5 rounded-2xl border border-[var(--a-line)] bg-[var(--a-soft)] p-1.5">
      {([
        { value: "overview", label: t("Hoạt động") },
        { value: "content", label: contentCount ? t("Nội dung ({0})", contentCount) : t("Nội dung") },
        { value: "social", label: t("Bạn bè ({0})", person.friends) },
        { value: "actions", label: t("Quyền & Thao tác") },
        { value: "history", label: t("Lịch sử ({0})", person.history.length) },
      ] as const).map(option => {
        const active = tab === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setTab(option.value)}
            className={`min-h-11 flex-1 cursor-pointer whitespace-nowrap rounded-xl px-3 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] ${
              active ? "bg-[var(--a-ink)] text-[var(--a-panel)] shadow-xs" : "text-[var(--a-muted)] hover:bg-[var(--a-hover)] hover:text-[var(--a-ink)]"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>

    {tab === "overview" && <>
      <section aria-label={t("Mở app 30 ngày qua")} className="rounded-2xl border border-[var(--a-line)] bg-[var(--a-panel)] p-3.5">
        <p className="mb-2 text-sm font-bold">{t("Mở app {0} trên 30 ngày qua · lần cuối {1}", opened, seen(person.lastActive))}</p>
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

      {person.devices.length > 0 && <section aria-label={t("Thiết bị nhận thông báo")} className="rounded-2xl border border-[var(--a-line)] bg-[var(--a-panel)] p-3.5">
        <h3 className="mb-2 flex items-center gap-2 text-sm font-bold"><Smartphone size={16} aria-hidden="true" />{t("Thiết bị nhận thông báo")}</h3>
        <ul className="grid gap-1.5 text-sm">{person.devices.map((device, index) => <li key={index} className="flex justify-between gap-3 rounded-xl bg-[var(--a-soft)] px-3 py-2">
          <span className="font-semibold">{serviceName(device.service)}</span><span className="font-mono text-xs text-[var(--a-muted)]">{t("từ {0}", new Date(device.since).toLocaleDateString(locale))}</span>
        </li>)}</ul>
      </section>}

      {person.reports.length > 0 && <section aria-label={t("Bị báo cáo")} className="rounded-2xl border border-[var(--a-line)] bg-[var(--a-panel)] p-3.5">
        <h3 className="mb-2 text-sm font-bold">{t("Bị báo cáo")}</h3>
        <ul className="grid gap-1.5 text-sm">{person.reports.map((report, index) => <li key={index} className="rounded-xl bg-[var(--a-soft)] px-3 py-2">
          <span className="block text-xs font-semibold text-[var(--a-muted)]">{when(report.createdAt)} · {report.status === "open" ? t("đang chờ") : report.status === "removed" ? t("đã gỡ") : t("đã bỏ qua")}</span>
          {report.excerpt && <span className="block break-words">“{report.excerpt}”</span>}
        </li>)}</ul>
      </section>}

      <section className="admin-actions" aria-label={t("Thao tác nhanh")}>
        <h3>{t("Thao tác nhanh")}</h3>
        <div>
          <Link to={`/chat/with/${person.id}`} className="admin-action"><MessageCircle size={16} aria-hidden="true" />{t("Nhắn tin")}</Link>
          <Action icon={<Bell size={16} aria-hidden="true" />} label={t("Gửi nhắc nhở")} onClick={() => act({ kind: "notify" })} />
          <Action icon={<Pencil size={16} aria-hidden="true" />} label={t("Sửa hồ sơ")} onClick={() => act({ kind: "profile" })} />
          <Action icon={<ShieldCheck size={16} aria-hidden="true" />} label={person.admin ? t("Thu quyền {0}", featureNames.app_admin) : t("Cấp quyền {0}", featureNames.app_admin)}
            onClick={() => act({ kind: person.admin ? "revoke" : "grant", feature: "app_admin" })} danger={person.admin} />
          <Action icon={<Eraser size={16} aria-hidden="true" />} label={t("Dọn nội dung công khai")} onClick={() => act({ kind: "purge" })} danger />
          {person.suspendedUntil
            ? <Action icon={<Unlock size={16} aria-hidden="true" />} label={t("Mở khóa")} onClick={() => act({ kind: "unsuspend" })} />
            : <Action icon={<KeyRound size={16} aria-hidden="true" />} label={t("Khóa tài khoản")} onClick={() => act({ kind: "suspend" })} danger disabled={protectedAccount} />}
          <Action icon={<Trash2 size={16} aria-hidden="true" />} label={t("Xóa hẳn tài khoản")} onClick={() => act({ kind: "delete" })} danger disabled={protectedAccount} />
        </div>
      </section>
    </>}

    {tab === "content" && <div className="space-y-4">
      <section aria-label={t("Bài viết Bảng tin")} className="space-y-2 rounded-2xl border border-[var(--a-line)] bg-[var(--a-panel)] p-3.5">
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--a-muted)]">{t("Bài viết gần đây ({0})", person.posts.length)}</h3>
        {person.posts.length === 0 ? <p className="text-sm text-[var(--a-muted)]">{t("Chưa có bài viết nào.")}</p> : (
          <ul className="grid gap-2">{person.posts.map(post => (
            <li key={post.id} className="rounded-xl border border-[var(--a-line)] bg-[var(--a-soft)] p-3 text-sm">
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--a-muted)]">
                <span>{when(post.createdAt)}</span>
                {post.pinnedEveryone && <Badge tone="info"><Pin size={11} aria-hidden="true" />{t("Ghim chung")}</Badge>}
                {post.hasPhoto && <span className="inline-flex items-center gap-1"><Image size={12} aria-hidden="true" />{t("Ảnh")}</span>}
                {post.music && <span className="inline-flex items-center gap-1"><Music size={12} aria-hidden="true" />{post.music}</span>}
                <span className="font-mono">{t("{0} cảm xúc · {1} bình luận", post.reactions, post.comments)}</span>
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words">{post.body || <em className="text-[var(--a-muted)]">{t("(không có chữ)")}</em>}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Action icon={post.pinnedEveryone ? <PinOff size={14} aria-hidden="true" /> : <Pin size={14} aria-hidden="true" />}
                  label={post.pinnedEveryone ? t("Bỏ ghim chung") : t("Ghim cho mọi người")}
                  onClick={() => act({ kind: "post_pin", postId: post.id, pinned: !post.pinnedEveryone })} />
                <Action icon={<Trash2 size={14} aria-hidden="true" />} label={t("Gỡ bài viết")} danger
                  onClick={() => act({ kind: "post_delete", postId: post.id, excerpt: post.body.slice(0, 80) })} />
              </div>
            </li>
          ))}</ul>
        )}
      </section>

      <section aria-label={t("Bình luận")} className="space-y-2 rounded-2xl border border-[var(--a-line)] bg-[var(--a-panel)] p-3.5">
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--a-muted)]">{t("Bình luận gần đây ({0})", person.comments.length)}</h3>
        {person.comments.length === 0 ? <p className="text-sm text-[var(--a-muted)]">{t("Chưa có bình luận nào.")}</p> : (
          <ul className="grid gap-2">{person.comments.map(comment => (
            <li key={comment.id} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-[var(--a-line)] bg-[var(--a-soft)] p-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="break-words">{comment.body}</p>
                <p className="mt-1 text-xs text-[var(--a-muted)]">{when(comment.createdAt)}{comment.postAuthor ? ` · ${t("dưới bài của {0}", comment.postAuthor)}` : ""}</p>
              </div>
              <Action icon={<MessageSquareX size={14} aria-hidden="true" />} label={t("Xóa")} danger onClick={() => act({ kind: "comment_delete", commentId: comment.id })} />
            </li>
          ))}</ul>
        )}
      </section>

      <section aria-label={t("Khoảnh khắc 24 giờ")} className="space-y-2 rounded-2xl border border-[var(--a-line)] bg-[var(--a-panel)] p-3.5">
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--a-muted)]">{t("Khoảnh khắc 24 giờ ({0})", person.moments.length)}</h3>
        {person.moments.length === 0 ? <p className="text-sm text-[var(--a-muted)]">{t("Chưa có khoảnh khắc nào.")}</p> : (
          <ul className="grid gap-2">{person.moments.map(moment => (
            <li key={moment.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--a-line)] bg-[var(--a-soft)] p-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{moment.caption || <em className="text-[var(--a-muted)]">{t("(không có chú thích)")}</em>}</p>
                <p className="mt-0.5 text-xs text-[var(--a-muted)]">{when(moment.createdAt)} · {moment.audience} · {moment.live ? t("đang hiện") : t("đã hết hạn")}</p>
              </div>
              <Action icon={<Trash2 size={14} aria-hidden="true" />} label={t("Gỡ")} danger onClick={() => act({ kind: "moment_delete", momentId: moment.id })} />
            </li>
          ))}</ul>
        )}
      </section>
    </div>}

    {tab === "social" && <div className="space-y-4">
      <section aria-label={t("Danh sách bạn bè")} className="space-y-2.5 rounded-2xl border border-[var(--a-line)] bg-[var(--a-panel)] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--a-muted)]">{t("Bạn bè · {0}", acceptedFriends.length)}</h3>
          <Button variant="secondary" className="!min-h-11 !px-3 text-xs" onClick={() => setAddingFriend(v => !v)}>
            <UserPlus size={14} aria-hidden="true" />{t("Kết bạn hộ…")}
          </Button>
        </div>
        {addingFriend && <FriendPicker exclude={excludeFriendIds} onPick={other => {
          setAddingFriend(false);
          act({ kind: "friend_add", otherId: other.id, otherName: other.name });
        }} />}
        {acceptedFriends.length === 0 ? <p className="text-sm text-[var(--a-muted)]">{t("Chưa có bạn bè.")}</p> : (
          <ul className="grid gap-2">{acceptedFriends.map(friend => (
            <li key={friend.id} className="flex flex-wrap items-center gap-2.5 rounded-xl border border-[var(--a-line)] bg-[var(--a-soft)] p-2.5 text-sm">
              <Avatar name={friend.name || "?"} src={friend.avatarUrl} className="size-8 shrink-0 bg-[var(--a-ink)] text-xs font-black text-[var(--a-panel)]" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">{friend.name || t("Thành viên")}</p>
                <p className="truncate text-xs text-[var(--a-muted)]">
                  {friend.username ? `@${friend.username}` : t("chưa có username")}
                  {friend.relationship ? ` · ${friend.relationship}` : ""}
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {friend.relationship && <Action icon={<HeartHandshake size={14} aria-hidden="true" />} label={t("Gỡ nhãn")}
                  onClick={() => act({ kind: "relationship_remove", otherId: friend.id, otherName: friend.name, relationship: friend.relationship })} />}
                <Action icon={<UserMinus size={14} aria-hidden="true" />} label={t("Hủy kết bạn")} danger
                  onClick={() => act({ kind: "friend_remove", otherId: friend.id, otherName: friend.name })} />
              </div>
            </li>
          ))}</ul>
        )}
      </section>

      {pendingFriends.length > 0 && <section aria-label={t("Lời mời kết bạn")} className="space-y-2 rounded-2xl border border-[var(--a-line)] bg-[var(--a-panel)] p-3.5">
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--a-muted)]">{t("Lời mời & yêu cầu cũ · {0}", pendingFriends.length)}</h3>
        <ul className="grid gap-2">{pendingFriends.map(friend => (
          <li key={friend.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--a-line)] bg-[var(--a-soft)] p-2.5 text-sm">
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold">{friend.name}</p>
              <p className="text-xs text-[var(--a-muted)]">{friend.direction === "sent" ? t("đã gửi") : t("đã nhận")} · {friend.status}</p>
            </div>
            <Action icon={<Trash2 size={14} aria-hidden="true" />} label={t("Xóa")} danger
              onClick={() => act({ kind: "friend_remove", otherId: friend.id, otherName: friend.name, pending: true })} />
          </li>
        ))}</ul>
      </section>}

      {person.blocksList.length > 0 && <section aria-label={t("Danh sách chặn")} className="space-y-2 rounded-2xl border border-[var(--a-line)] bg-[var(--a-panel)] p-3.5">
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--a-muted)]">{t("Chặn · {0}", person.blocksList.length)}</h3>
        <ul className="grid gap-2">{person.blocksList.map(block => (
          <li key={`${block.id}-${block.direction}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--a-line)] bg-[var(--a-soft)] p-2.5 text-sm">
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold">{block.name}</p>
              <p className="text-xs text-[var(--a-muted)]">{block.direction === "blocks" ? t("đang chặn người này") : t("bị người này chặn")}</p>
            </div>
            <Action icon={<Ban size={14} aria-hidden="true" />} label={t("Gỡ chặn")} danger
              onClick={() => act({ kind: "block_remove", otherId: block.id, otherName: block.name })} />
          </li>
        ))}</ul>
      </section>}

      {person.groupsList.length > 0 && <section aria-label={t("Nhóm tham gia")} className="space-y-2 rounded-2xl border border-[var(--a-line)] bg-[var(--a-panel)] p-3.5">
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--a-muted)]">{t("Nhóm tham gia · {0}", person.groupsList.length)}</h3>
        <ul className="grid gap-1.5 text-sm">{person.groupsList.map(group => (
          <li key={group.id} className="flex items-center justify-between gap-2 rounded-xl bg-[var(--a-soft)] px-3 py-2">
            <span className="truncate font-semibold">{group.name}</span>
            <span className="flex items-center gap-1.5">
              <Badge>{group.role}</Badge>
              {group.archived && <Badge tone="warn">{t("Đã lưu trữ")}</Badge>}
            </span>
          </li>
        ))}</ul>
      </section>}
    </div>}

    {tab === "actions" && <>
      {activeApprovals.length > 0 && (
        <section className="admin-actions" aria-label={t("Yêu cầu duyệt hai người")}>
          <h3>{t("Yêu cầu duyệt hai người")}</h3>
          <ul className="grid gap-2">
            {activeApprovals.map(item => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--a-line)] bg-[var(--a-panel)] p-3 text-sm">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="flex flex-wrap items-center gap-2 font-bold">
                    <span>{approvalLabel(item)}</span>
                    <Badge tone={item.status === "approved" ? "ok" : item.status === "rejected" ? "danger" : "warn"}>
                      {item.status === "approved"
                        ? t("Đã duyệt — còn {0}", formatLeft(item.executeBy))
                        : item.status === "rejected"
                          ? t("Từ chối")
                          : t("Chờ duyệt")}
                    </Badge>
                  </p>
                  <p className="text-xs text-[var(--a-muted)]">
                    {item.decisionNote ? `${t("Ghi chú:")} ${item.decisionNote}` : item.reason}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {item.status === "approved" && (
                    <Button
                      variant={item.kind === "account_delete" ? "danger" : "primary"}
                      className="!min-h-11 text-xs"
                      disabled={busy}
                      onClick={() => executeApproval(item)}
                    >
                      {t("Thực hiện")}
                    </Button>
                  )}
                  {(item.status === "pending" || item.status === "approved") && (
                    <Button
                      variant="ghost"
                      className="!min-h-11 text-xs"
                      disabled={busy}
                      onClick={() => void run(async () => {
                        await admin.cancelApproval(item.id);
                        return t("Đã hủy yêu cầu duyệt.");
                      })}
                    >
                      {t("Hủy yêu cầu")}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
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

      <section className="admin-actions" aria-label={t("Vai trò bảo mật")}>
        <h3>{t("Vai trò bảo mật (CryptoTrust)")}</h3>
        <ul className="grid gap-2">
          {(["crypto_admin", "security_auditor"] as const).map(role => {
            const granted = activeRole(role);
            return <li key={role} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--a-line)] bg-[var(--a-panel)] p-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 font-bold">
                  <Lock size={14} aria-hidden="true" className="text-[var(--a-ink)]" />
                  {roleNames[role].label}
                  <Badge tone={granted ? "info" : undefined}>{granted ? t("Đang cấp") : t("Chưa cấp")}</Badge>
                </p>
                <p className="mt-0.5 text-xs text-[var(--a-muted)]">{roleNames[role].note}</p>
              </div>
              <Action
                icon={<ShieldCheck size={15} aria-hidden="true" />}
                label={granted ? t("Thu vai trò") : t("Cấp vai trò")}
                danger={granted}
                disabled={!hasCryptoAdmin}
                onClick={() => act({ kind: granted ? "role_revoke" : "role_grant", role })}
              />
            </li>;
          })}
        </ul>
        {!hasCryptoAdmin && <p className="text-xs text-[var(--a-muted)]">{t("Chỉ quản trị viên có quyền CryptoTrust mới được cấp hoặc thu các vai trò bảo mật này.")}</p>}
      </section>

      <section className="admin-actions" aria-label={t("Quyền")}>
        <h3>{t("Quyền tính năng")}</h3>
        <div>
          <Action icon={<ShieldCheck size={16} aria-hidden="true" />} label={person.admin ? t("Thu quyền {0}", featureNames.app_admin) : t("Cấp quyền {0}", featureNames.app_admin)}
            onClick={() => act({ kind: person.admin ? "revoke" : "grant", feature: "app_admin" })} danger={person.admin} />
          <Action icon={<Wallet size={16} aria-hidden="true" />} label={hasExpenses ? t("Thu quyền {0}", featureNames.couple_expenses) : t("Cấp quyền {0}", featureNames.couple_expenses)}
            onClick={() => act({ kind: hasExpenses ? "revoke" : "grant", feature: "couple_expenses" })} />
          {extraFeatures.map(feature => (
            <Action key={feature} icon={<ShieldCheck size={15} aria-hidden="true" />} label={t("Tắt {0}", feature)} danger
              onClick={() => act({ kind: "revoke", feature })} />
          ))}
        </div>
        <form onSubmit={addCustomFeature} className="mt-1 flex flex-wrap gap-2">
          <input aria-label={t("Bật mã tính năng khác")} className="field min-w-[10rem] flex-1 font-mono text-xs"
            placeholder="feature_name" pattern="[a-z][a-z_]{1,39}" value={customFeature} onChange={event => setCustomFeature(event.target.value)} />
          <Button type="submit" variant="secondary" className="!min-h-11 text-xs" disabled={!/^[a-z][a-z_]{1,39}$/.test(customFeature.trim()) || customFeature.trim() === "crypto_admin"}>
            <Plus size={14} aria-hidden="true" />{t("Cấp tính năng")}
          </Button>
        </form>
      </section>

      <section className="admin-actions admin-danger" aria-label={t("Vùng nguy hiểm")}>
        <h3>{t("Vùng nguy hiểm")}</h3>
        <p className="text-xs text-[var(--a-muted)]">{t("Xóa hẳn tài khoản không hoàn tác được. Muốn tạm dừng, hãy khóa tài khoản.")}</p>
        <div><Action icon={<Trash2 size={16} aria-hidden="true" />} label={t("Xóa hẳn tài khoản")} onClick={() => act({ kind: "delete" })} danger disabled={protectedAccount} /></div>
      </section>
    </>}

    {tab === "history" && (
      <section aria-label={t("Lịch sử thao tác")} className="rounded-2xl border border-[var(--a-line)] bg-[var(--a-panel)] p-3.5">
        <h3 className="mb-2 flex items-center gap-2 text-sm font-bold"><Brush size={16} aria-hidden="true" />{t("Lịch sử thao tác")}</h3>
        {person.history.length === 0 ? <p className="text-sm text-[var(--a-muted)]">{t("Chưa có thao tác nào lên tài khoản này.")}</p>
          : <ol className="grid gap-2 text-sm">{person.history.map((item, index) => {
            const before = item.detail.before;
            const after = item.detail.after;
            return <li key={index} className="rounded-xl bg-[var(--a-soft)] px-3 py-2.5">
              <b>{actionNames[item.action] ?? item.action}</b>
              <span className="block text-xs text-[var(--a-muted)]">{[when(item.createdAt), item.adminName, typeof item.detail.reason === "string" ? t("lý do: {0}", item.detail.reason) : ""].filter(Boolean).join(" · ")}</span>
              {(before !== undefined || after !== undefined) && (
                <details className="mt-1.5 text-xs">
                  <summary className="cursor-pointer font-semibold text-[var(--a-muted)]">{t("Xem trước → sau")}</summary>
                  <pre className="mt-1 max-h-32 overflow-auto rounded-lg border border-[var(--a-line)] bg-[var(--a-panel)] p-2 font-mono text-[11px]">{JSON.stringify({ before, after }, null, 2)}</pre>
                </details>
              )}
            </li>;
          })}</ol>}
      </section>
    )}
  </>;
}
