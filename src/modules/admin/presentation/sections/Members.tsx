import { useQuery } from "@tanstack/react-query";
import { Bot, Download, Flag, KeyRound, LogOut, MessageCircle, MicOff, Search, ShieldAlert, ShieldCheck, UserRound } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { Avatar } from "../../../../kernel/ui/Avatar";
import { Button } from "../../../../kernel/ui/Button";
import { Chip } from "../../../../kernel/ui/Chip";
import { MoreMenu } from "../../../../kernel/ui/MoreMenu";
import type { Member, MemberFilter, MemberSort } from "../../domain/Admin";
import { adminKey, dayLabel, Failed, Loading, seen, useAdmin } from "../parts";
import { formatNumber } from "../ui/charts";
import { DataTable } from "../ui/DataTable";
import { Badge, downloadCsv, Empty, Panel } from "../ui/kit";
import { ActionDialog, type Pending } from "./accountActions";

const filters: [MemberFilter, string][] = [
  ["all", t("Tất cả")], ["new", t("Mới 7 ngày")], ["active", t("Hoạt động 7 ngày")], ["inactive", t("Vắng 30 ngày")], ["reported", t("Bị báo cáo")],
  ["muted", t("Đang tắt tiếng")], ["suspended", t("Đang khóa")], ["admins", t("Quản trị viên")], ["bots", t("Bot và thử")],
];
const page = 50;

function Status({ member }: { member: Member }) {
  return <span className="flex flex-wrap justify-end gap-1 md:justify-start">
    {member.admin && <Badge tone="info"><ShieldCheck size={12} aria-hidden="true" />{t("Admin")}</Badge>}
    {member.suspendedUntil && <Badge tone="danger"><ShieldAlert size={12} aria-hidden="true" />{t("Đang khóa")}</Badge>}
    {member.mutedUntil && <Badge tone="warn"><MicOff size={12} aria-hidden="true" />{t("Tắt tiếng")}</Badge>}
    {member.bot && <Badge><Bot size={12} aria-hidden="true" />{t("Bot")}</Badge>}
    {member.test && <Badge>{t("Tài khoản thử")}</Badge>}
    {!member.admin && !member.suspendedUntil && !member.mutedUntil && !member.bot && !member.test && <span className="text-[var(--a-muted)]">—</span>}
  </span>;
}

/** Everyone with an account, in columns to compare: found, filtered, sorted, opened, and acted on from their row. */
export default function Members() {
  const admin = useAdmin();
  const [, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<MemberFilter>("all");
  const [sort, setSort] = useState<MemberSort>("new");
  const [limit, setLimit] = useState(page);
  const [pending, setPending] = useState<{ member: Member; action: Pending } | null>(null);
  const [exporting, setExporting] = useState(false);
  const typed = useDeferredValue(query.trim());
  const list = useQuery({
    queryKey: [...adminKey, "members", typed, filter, sort, limit], queryFn: () => admin.members(typed, filter, sort, limit),
    placeholderData: previous => previous,
  });
  const open = (id: string) => setParams(current => { const next = new URLSearchParams(current); next.set("user", id); return next; });
  async function exportAll() {
    setExporting(true);
    try {
      const all = await admin.members(typed, filter, sort, 500);
      downloadCsv("thanh-vien", [
        [t("Tên"), "@username", "Email", t("Tham gia"), t("Mở app lần cuối"), t("Bạn bè"), t("Thiết bị"), t("Hoạt động 30 ngày"), t("Báo cáo"), t("Admin"), t("Đang khóa"), t("Tắt tiếng"), t("Bot"), t("Thử")],
        ...all.members.map(member => [member.name, member.username, member.email, member.joinedAt.slice(0, 10), member.lastActive, member.friends, member.pushDevices,
          member.actions30d, member.reports, member.admin ? 1 : 0, member.suspendedUntil ? 1 : 0, member.mutedUntil ? 1 : 0, member.bot ? 1 : 0, member.test ? 1 : 0]),
      ]);
    } finally { setExporting(false); }
  }

  return <div className="admin-grid">
    <Panel title={t("Thành viên")} hint={list.data ? t("{0} thành viên khớp", formatNumber(list.data.total)) : undefined}
      actions={<button type="button" className="admin-icon-button" onClick={() => void exportAll()} disabled={exporting} aria-label={t("Tải CSV: {0}", t("Thành viên"))}>
        <Download size={16} aria-hidden="true" /><span className="hidden sm:inline">CSV</span></button>}>
      <div className="admin-toolbar">
        <label className="grid min-w-[16rem] flex-1 gap-1 text-sm font-semibold">{t("Tìm theo tên, @username hoặc email")}
          <span className="relative">
            <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--a-muted)]" />
            <input type="search" className="field !pl-9" value={query} onChange={event => { setQuery(event.target.value); setLimit(page); }} />
          </span>
        </label>
      </div>
      <div role="group" aria-label={t("Lọc thành viên")} className="admin-chips mt-3">
        {filters.map(([value, label]) => <Chip key={value} pressed={filter === value} onClick={() => { setFilter(value); setLimit(page); }}>{label}</Chip>)}
      </div>
      <div className="mt-3">
        {list.isError ? <Failed error={list.error} /> : !list.data ? <Loading className="h-64" /> : list.data.members.length === 0 ? <Empty>{t("Không có ai khớp.")}</Empty>
          : <DataTable label={t("Danh sách thành viên")} rows={list.data.members} rowKey={member => member.id} sort={sort} onSort={value => { setSort(value as MemberSort); setLimit(page); }}
            onOpen={member => open(member.id)} openLabel={member => t("Mở {0}", member.name || member.username || "")}
            columns={[
              { key: "member", label: t("Thành viên"), sort: "name", cell: member => <>
                <span aria-hidden="true"><Avatar name={member.name || "?"} src={member.avatarUrl} className="size-9 bg-[var(--a-ink)] text-xs font-black text-[var(--a-panel)]" /></span>
                <span className="min-w-0"><b className="block truncate">{member.name || t("(chưa có tên)")}</b>
                  {member.username && <span className="block truncate text-xs text-[var(--a-muted)]">@{member.username}</span>}</span>
              </> },
              { key: "email", label: "Email", wide: true, cell: member => <span className="text-[var(--a-muted)]">{member.email ?? "—"}</span> },
              { key: "joined", label: t("Tham gia"), sort: "new", cell: member => dayLabel(member.joinedAt) },
              { key: "seen", label: t("Mở app"), sort: "active", cell: member => seen(member.lastActive) },
              { key: "friends", label: t("Bạn bè"), sort: "friends", align: "end", cell: member => formatNumber(member.friends) },
              { key: "devices", label: t("Thiết bị"), align: "end", wide: true, cell: member => formatNumber(member.pushDevices) },
              { key: "actions", label: t("Hoạt động 30 ngày"), sort: "activity", align: "end", cell: member => <b>{formatNumber(member.actions30d)}</b> },
              { key: "reports", label: t("Báo cáo"), sort: "reports", align: "end", cell: member => member.reports
                ? <span className="inline-flex items-center gap-1 font-bold text-[var(--danger)]"><Flag size={13} aria-hidden="true" />{member.reports}</span> : "0" },
              { key: "status", label: t("Trạng thái"), cell: member => <Status member={member} /> },
            ]}
            menu={member => <MoreMenu label={t("Thao tác với {0}", member.name || member.username || "")}>
              <button type="button" onClick={() => open(member.id)}><UserRound size={16} aria-hidden="true" />{t("Xem chi tiết")}</button>
              <Link to={`/chat/with/${member.id}`}><MessageCircle size={16} aria-hidden="true" />{t("Nhắn tin")}</Link>
              <button type="button" onClick={() => setPending({ member, action: { kind: member.mutedUntil ? "unmute" : "mute" } })}>
                <MicOff size={16} aria-hidden="true" />{member.mutedUntil ? t("Bỏ tắt tiếng") : t("Tắt tiếng ở Kênh chung")}</button>
              {!member.admin && <button type="button" onClick={() => setPending({ member, action: { kind: "sign_out" } })}><LogOut size={16} aria-hidden="true" />{t("Đăng xuất mọi thiết bị")}</button>}
              {!member.admin && <button type="button" className="text-[var(--danger)]" onClick={() => setPending({ member, action: { kind: member.suspendedUntil ? "unsuspend" : "suspend" } })}>
                <KeyRound size={16} aria-hidden="true" />{member.suspendedUntil ? t("Mở khóa") : t("Khóa tài khoản")}</button>}
            </MoreMenu>} />}
        {list.data && list.data.members.length < list.data.total
          && <Button variant="ghost" className="mt-3" disabled={list.isFetching} onClick={() => setLimit(limit + page)}>{t("Xem thêm")}</Button>}
      </div>
    </Panel>
    {pending && <ActionDialog target={{ id: pending.member.id, name: pending.member.name, username: pending.member.username }} pending={pending.action} onClose={() => setPending(null)} />}
  </div>;
}
