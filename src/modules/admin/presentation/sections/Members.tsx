import { useQuery } from "@tanstack/react-query";
import { BellRing, Bot, ExternalLink, Flag, MessageCircle, MicOff, Search, ShieldAlert, Smartphone, Users } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useFeatures } from "../../../../kernel/features";
import { locale, t } from "../../../../kernel/i18n";
import { Avatar } from "../../../../kernel/ui/Avatar";
import { Button } from "../../../../kernel/ui/Button";
import { Card } from "../../../../kernel/ui/Card";
import { Chip } from "../../../../kernel/ui/Chip";
import { DialogPanel } from "../../../../kernel/ui/DialogPanel";
import { daysSince, type Member, type MemberDetail, type MemberFilter, type MemberSort } from "../../domain/Admin";
import { adminKey, ConfirmButton, dayLabel, Empty, Failed, Loading, number, serviceName, Stat, useAct, useAdmin, when } from "../parts";

const filters: [MemberFilter, string][] = [
  ["all", t("Tất cả")], ["new", t("Mới 7 ngày")], ["active", t("Hoạt động 7 ngày")], ["inactive", t("Vắng 30 ngày")],
  ["reported", t("Bị báo cáo")], ["muted", t("Đang tắt tiếng")], ["suspended", t("Đang khóa")], ["bots", t("Bot và thử")],
];
const sorts: [MemberSort, string][] = [["new", t("Mới tham gia")], ["active", t("Mở app gần đây")], ["name", t("Tên A–Z")]];
const page = 50;
const muteFor: [minutes: number, label: string][] = [[60, t("Tắt tiếng 1 giờ")], [1440, t("Tắt tiếng 24 giờ")], [10080, t("Tắt tiếng 7 ngày")]];

/** "mở app hôm nay", "mở app 3 ngày trước", or "chưa mở app" for someone never seen. */
function lastSeen(day: string | null, today = new Date()): string {
  const days = daysSince(day, today);
  if (days === null) return t("chưa mở app");
  return t("mở app {0}", days <= 0 ? t("hôm nay") : days === 1 ? t("hôm qua") : t("{0} ngày trước", days));
}

/** Everyone with an account: found by name or @username, filtered, each one opened in counts. */
export default function Members() {
  const admin = useAdmin();
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<MemberFilter>("all");
  const [sort, setSort] = useState<MemberSort>("new");
  const [limit, setLimit] = useState(page);
  const typed = useDeferredValue(query.trim());
  const list = useQuery({
    queryKey: [...adminKey, "members", typed, filter, sort, limit], queryFn: () => admin.members(typed, filter, sort, limit),
    placeholderData: previous => previous,
  });
  const selected = params.get("user");
  const open = (id: string | null) => setParams(current => {
    const next = new URLSearchParams(current);
    if (id) next.set("user", id); else next.delete("user");
    return next;
  });

  return <div className="space-y-4">
    <Card>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <label className="grid gap-1 text-sm font-semibold">{t("Tìm theo tên hoặc @username")}
          <span className="relative">
            <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
            <input type="search" className="field !pl-9" value={query} onChange={event => { setQuery(event.target.value); setLimit(page); }} />
          </span>
        </label>
        <label className="grid gap-1 text-sm font-semibold">{t("Sắp xếp")}
          <select className="field" value={sort} onChange={event => setSort(event.target.value as MemberSort)}>
            {sorts.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
      <div role="group" aria-label={t("Lọc thành viên")} className="mt-3 flex gap-2 overflow-x-auto pb-1">
        {filters.map(([value, label]) => <Chip key={value} pressed={filter === value} onClick={() => { setFilter(value); setLimit(page); }}>{label}</Chip>)}
      </div>
    </Card>

    {list.isError ? <Failed error={list.error} /> : !list.data ? <Loading className="h-64" /> : <section aria-label={t("Danh sách thành viên")} className="space-y-2">
      <p aria-live="polite" className="text-sm font-semibold text-[var(--muted)]">{t("{0} người", list.data.total)}</p>
      {list.data.members.length === 0 ? <Empty>{t("Không có ai khớp.")}</Empty> : <ul className="grid gap-2">
        {list.data.members.map(member => <li key={member.id}><MemberRow member={member} onOpen={() => open(member.id)} /></li>)}
      </ul>}
      {list.data.members.length < list.data.total && <Button variant="ghost" disabled={list.isFetching} onClick={() => setLimit(limit + page)}>{t("Xem thêm")}</Button>}
    </section>}

    {selected && <MemberDialog id={selected} onClose={() => open(null)} />}
  </div>;
}

function MemberRow({ member, onOpen }: { member: Member; onOpen(): void }) {
  return <button type="button" onClick={onOpen} className="admin-row pressable w-full text-left hover:bg-[var(--surface)]">
    <span aria-hidden="true" className="shrink-0"><Avatar name={member.name || "?"} src={member.avatarUrl} className="size-11 bg-[var(--ink)] text-sm font-black text-[var(--paper)]" /></span>
    <span className="min-w-0 flex-1">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <b className="break-words">{member.name || t("(chưa có tên)")}</b>
        {member.username && <span className="text-sm text-[var(--muted)]">@{member.username}</span>}
        {member.bot && <span className="admin-badge"><Bot size={12} aria-hidden="true" />{t("Bot")}</span>}
        {member.test && <span className="admin-badge">{t("Tài khoản thử")}</span>}
        {member.mutedUntil && <span className="admin-badge" data-tone="warn"><MicOff size={12} aria-hidden="true" />{t("Tắt tiếng")}</span>}
        {member.suspendedUntil && <span className="admin-badge" data-tone="danger"><ShieldAlert size={12} aria-hidden="true" />{t("Đang khóa")}</span>}
        {member.reports > 0 && <span className="admin-badge" data-tone="danger"><Flag size={12} aria-hidden="true" />{t("{0} báo cáo", member.reports)}</span>}
      </span>
      <span className="mt-1 block text-sm text-[var(--muted)]">
        {t("Tham gia {0} · {1} · {2} bạn · {3} thiết bị", dayLabel(member.joinedAt), lastSeen(member.lastActive), member.friends, member.pushDevices)}
      </span>
    </span>
  </button>;
}

function MemberDialog({ id, onClose }: { id: string; onClose(): void }) {
  const admin = useAdmin();
  const features = useFeatures();
  const { run, busy, notice } = useAct();
  const detail = useQuery({ queryKey: [...adminKey, "member", id], queryFn: () => admin.member(id) });
  const person = detail.data;
  const mute = (minutes: number, reason: string) => run(async () => {
    await admin.mute(id, minutes, reason);
    return minutes === 0 ? t("Đã bỏ tắt tiếng.") : t("Đã tắt tiếng ở Kênh chung.");
  });

  return <DialogPanel open onOpenChange={value => { if (!value) onClose(); }} title={person?.name || t("Thành viên")}
    description={person ? [person.username ? `@${person.username}` : "", t("Tham gia {0}", dayLabel(person.joinedAt)), person.timeZone ?? ""].filter(Boolean).join(" · ") : t("Đang tải…")}>
    {detail.isError ? <Failed error={detail.error} /> : !person ? <Loading className="h-48" /> : <div className="space-y-4">
      {notice}
      <div className="flex flex-wrap gap-2">
        {person.bot && <span className="admin-badge"><Bot size={12} aria-hidden="true" />{t("Bot")}</span>}
        {person.test && <span className="admin-badge">{t("Tài khoản thử")}</span>}
        {person.suspendedUntil && <span className="admin-badge" data-tone="danger"><ShieldAlert size={12} aria-hidden="true" />{t("Đang khóa tới {0}", when(person.suspendedUntil))}</span>}
        {person.mutedUntil && <span className="admin-badge" data-tone="warn"><MicOff size={12} aria-hidden="true" />{t("Tắt tiếng tới {0}", when(person.mutedUntil))}{person.muteReason ? ` · ${person.muteReason}` : ""}</span>}
        {person.features.map(feature => <span key={feature} className="admin-badge">{feature}</span>)}
      </div>

      <ActiveDays person={person} />

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label={t("Khoảnh khắc, 30 ngày")} value={number(person.last30.moments)} />
        <Stat label={t("Tin nhắn, 30 ngày")} value={number(person.last30.messages)} />
        <Stat label={t("Bài viết, 30 ngày")} value={number(person.last30.posts)} />
        <Stat label={t("Phút thiền, 30 ngày")} value={number(person.last30.practiceMinutes)} />
        <Stat label={t("Điều ước, 30 ngày")} value={number(person.last30.wishes)} />
        <Stat label={t("Bạn bè")} value={number(person.friends)} />
        <Stat label={t("Nhóm")} value={number(person.groups)} />
        <Stat label={t("Thiết bị nhận thông báo")} value={number(person.devices.length)} />
      </div>

      {person.devices.length > 0 && <section aria-labelledby="member-devices">
        <h3 id="member-devices" className="mb-2 flex items-center gap-2 text-sm font-bold"><Smartphone size={16} aria-hidden="true" />{t("Thiết bị")}</h3>
        <ul className="grid gap-1 text-sm">{person.devices.map((device, index) => <li key={index} className="flex justify-between gap-3 rounded-xl bg-[var(--soft)] px-3 py-2">
          <span>{serviceName(device.service)}</span><span className="text-[var(--muted)]">{t("từ {0}", dayLabel(device.since))}</span>
        </li>)}</ul>
      </section>}

      {person.reports.length > 0 && <section aria-labelledby="member-reports">
        <h3 id="member-reports" className="mb-2 flex items-center gap-2 text-sm font-bold"><Flag size={16} aria-hidden="true" />{t("Bị báo cáo")}</h3>
        <ul className="grid gap-1 text-sm">{person.reports.map((report, index) => <li key={index} className="rounded-xl bg-[var(--soft)] px-3 py-2">
          <span className="block text-xs font-semibold text-[var(--muted)]">{when(report.createdAt)} · {report.status === "open" ? t("đang chờ") : report.status === "removed" ? t("đã gỡ") : t("đã bỏ qua")}</span>
          {report.excerpt && <span className="block break-words">“{report.excerpt}”</span>}
        </li>)}</ul>
      </section>}

      <section aria-labelledby="member-actions" className="space-y-2">
        <h3 id="member-actions" className="text-sm font-bold">{t("Thao tác")}</h3>
        <div className="flex flex-wrap gap-2">
          {person.mutedUntil
            ? <Button variant="secondary" disabled={busy} onClick={() => mute(0, "")}><BellRing size={16} aria-hidden="true" />{t("Bỏ tắt tiếng")}</Button>
            : <>
              {muteFor.map(([minutes, label]) =>
                <ConfirmButton key={minutes} label={label} busy={busy} reason icon={<MicOff size={16} aria-hidden="true" />}
                  title={t("Tắt tiếng {0}?", person.name)} description={t("Người này vẫn đọc được Kênh chung nhưng không gửi được tin cho tới khi hết hạn.")}
                  confirm={label} onConfirm={reason => mute(minutes, reason)} />)}
            </>}
          <Link to={`/chat/with/${person.id}`} className="pressable inline-flex min-h-11 items-center gap-2 rounded-2xl border border-[var(--border)] px-4 text-sm font-semibold hover:bg-[var(--soft)]"><MessageCircle size={16} aria-hidden="true" />{t("Nhắn tin")}</Link>
          {features.has("crypto_admin") && <Link to={`/crypto/accounts?user=${person.id}`} className="pressable inline-flex min-h-11 items-center gap-2 rounded-2xl border border-[var(--border)] px-4 text-sm font-semibold hover:bg-[var(--soft)]"><ExternalLink size={16} aria-hidden="true" />{t("Quản lý trong console")}</Link>}
        </div>
        <p className="text-xs text-[var(--muted)]">{t("Khóa tài khoản, đăng xuất từ xa và sửa hồ sơ làm trong console CryptoTrust, nơi mỗi thay đổi có lý do và được ghi vào chuỗi kiểm toán.")}</p>
      </section>
    </div>}
  </DialogPanel>;
}

/** The last thirty days, one square a day, filled on the days the app was opened. */
function ActiveDays({ person }: { person: MemberDetail }) {
  const on = new Set(person.activeDays.map(day => day.slice(0, 10)));
  const today = new Date();
  const days = Array.from({ length: 30 }, (_, index) => {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29 + index);
    return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  });
  const count = days.filter(day => on.has(day)).length;
  return <section aria-labelledby="member-days">
    <h3 id="member-days" className="mb-2 flex items-center gap-2 text-sm font-bold"><Users size={16} aria-hidden="true" />{t("Mở app {0} trên 30 ngày qua", count)}</h3>
    <div className="admin-days" aria-hidden="true">{days.map(day => <i key={day} data-on={on.has(day) || undefined} title={new Date(`${day}T00:00:00`).toLocaleDateString(locale)} />)}</div>
  </section>;
}
