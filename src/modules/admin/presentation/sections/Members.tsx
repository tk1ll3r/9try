import { useQuery } from "@tanstack/react-query";
import { AtSign, Bell, Bot, Download, Flag, KeyRound, LogOut, MessageCircle, MicOff, Search, ShieldAlert, ShieldCheck, Smartphone, UserRound, X } from "lucide-react";
import { useDeferredValue, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { Avatar } from "../../../../kernel/ui/Avatar";
import { Button } from "../../../../kernel/ui/Button";
import { Chip } from "../../../../kernel/ui/Chip";
import { DialogPanel } from "../../../../kernel/ui/DialogPanel";
import { MoreMenu } from "../../../../kernel/ui/MoreMenu";
import type { Member, MemberFilter, MemberSort } from "../../domain/Admin";
import { adminKey, dayLabel, Failed, Loading, seen, useAct, useAdmin } from "../parts";
import { formatNumber } from "../ui/charts";
import { DataTable } from "../ui/DataTable";
import { Badge, downloadCsv, Empty, Panel } from "../ui/kit";
import { ActionDialog, type Pending } from "./accountActions";

const filters: [MemberFilter, string][] = [
  ["all", t("Tất cả")], ["new", t("Mới 7 ngày")], ["active", t("Hoạt động 7 ngày")], ["inactive", t("Vắng 30 ngày")],
  ["no_username", t("Thiếu @username")], ["no_push", t("Chưa bật Push")], ["no_friends", t("Chưa có bạn")],
  ["reported", t("Bị báo cáo")], ["muted", t("Đang tắt tiếng")], ["suspended", t("Đang khóa")], ["admins", t("Quản trị viên")], ["bots", t("Bot và thử")],
];
const page = 50;

function Status({ member }: { member: Member }) {
  return <span className="flex flex-wrap justify-end gap-1 md:justify-start">
    {member.admin && <Badge tone="info"><ShieldCheck size={12} aria-hidden="true" />{t("Admin")}</Badge>}
    {member.suspendedUntil && <Badge tone="danger"><ShieldAlert size={12} aria-hidden="true" />{t("Đang khóa")}</Badge>}
    {member.mutedUntil && <Badge tone="warn"><MicOff size={12} aria-hidden="true" />{t("Tắt tiếng")}</Badge>}
    {!member.username && !member.bot && !member.test && <Badge tone="warn"><AtSign size={11} aria-hidden="true" />{t("Chưa đặt tên")}</Badge>}
    {member.bot && <Badge><Bot size={12} aria-hidden="true" />{t("Bot")}</Badge>}
    {member.test && <Badge>{t("Tài khoản thử")}</Badge>}
    {!member.admin && !member.suspendedUntil && !member.mutedUntil && member.username && !member.bot && !member.test && <span className="text-[var(--a-muted)]">—</span>}
  </span>;
}

const validFilters = new Set<MemberFilter>(filters.map(([key]) => key));

/** Members directory with practical activation filters (synced with ?filter=), profile health indicators, and multi-select bulk actions. */
export default function Members() {
  const admin = useAdmin();
  const { run, busy } = useAct();
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const paramFilter = params.get("filter") as MemberFilter | null;
  const filter: MemberFilter = paramFilter && validFilters.has(paramFilter) ? paramFilter : "all";
  const setFilter = (nextFilter: MemberFilter) => {
    setParams(current => {
      const next = new URLSearchParams(current);
      if (nextFilter === "all") next.delete("filter");
      else next.set("filter", nextFilter);
      return next;
    }, { replace: true });
  };
  const [sort, setSort] = useState<MemberSort>("new");
  const [limit, setLimit] = useState(page);
  const [pending, setPending] = useState<{ member: Member; action: Pending } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [bulkMode, setBulkMode] = useState<"notify" | "mute" | null>(null);
  const [bulkTitle, setBulkTitle] = useState("");
  const [bulkBody, setBulkBody] = useState("");
  const [bulkMinutes, setBulkMinutes] = useState<60 | 1440 | 10080 | 43200>(1440);
  const [bulkReason, setBulkReason] = useState("");
  const [exporting, setExporting] = useState(false);

  const typed = useDeferredValue(query.trim());
  const list = useQuery({
    queryKey: [...adminKey, "members", typed, filter, sort, limit], queryFn: () => admin.members(typed, filter, sort, limit),
    placeholderData: previous => previous,
  });
  const rows = list.data?.members ?? [];
  const open = (id: string) => setParams(current => { const next = new URLSearchParams(current); next.set("user", id); return next; });

  const toggleRow = (id: string) => setSelected(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleAll = (all: boolean) => setSelected(all ? new Set(rows.map(m => m.id)) : new Set());

  function exportCsvRows(items: Member[], filename: string) {
    downloadCsv(filename, [
      [t("Tên"), "@username", "Email", t("Tham gia"), t("Mở app lần cuối"), t("Bạn bè"), t("Thiết bị"), t("Hoạt động 30 ngày"), t("Báo cáo"), t("Admin"), t("Đang khóa"), t("Tắt tiếng"), t("Bot"), t("Thử")],
      ...items.map(member => [member.name, member.username, member.email, member.joinedAt.slice(0, 10), member.lastActive, member.friends, member.pushDevices,
        member.actions30d, member.reports, member.admin ? 1 : 0, member.suspendedUntil ? 1 : 0, member.mutedUntil ? 1 : 0, member.bot ? 1 : 0, member.test ? 1 : 0]),
    ]);
  }

  async function exportAll() {
    setExporting(true);
    try {
      const all = await admin.members(typed, filter, sort, 500);
      exportCsvRows(all.members, "thanh-vien");
    } finally { setExporting(false); }
  }

  function submitBulk(e: FormEvent) {
    e.preventDefault();
    const ids = [...selected];
    if (!ids.length || bulkReason.trim().length < 3 || !bulkMode) return;
    if (bulkMode === "notify") {
      if (bulkTitle.trim().length < 2) return;
      run(async () => {
        const n = await admin.bulkAct(ids, { action: "notify.send", title: bulkTitle.trim(), body: bulkBody.trim() }, bulkReason.trim());
        return t("Đã gửi nhắc nhở tới {0} thành viên.", n);
      }, () => { setBulkMode(null); setBulkTitle(""); setBulkBody(""); setBulkReason(""); setSelected(new Set()); });
    } else {
      run(async () => {
        const n = await admin.bulkAct(ids, { action: "mute.set", minutes: bulkMinutes }, bulkReason.trim());
        return t("Đã tắt tiếng {0} thành viên ở Kênh chung.", n);
      }, () => { setBulkMode(null); setBulkReason(""); setSelected(new Set()); });
    }
  }

  return <div className="admin-grid">
    <Panel title={t("Thành viên")} hint={list.data ? t("{0} thành viên khớp · tích chọn nhiều dòng để thao tác hàng loạt", formatNumber(list.data.total)) : undefined}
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
        {filters.map(([value, label]) => <Chip key={value} pressed={filter === value} onClick={() => { setFilter(value); setLimit(page); setSelected(new Set()); }}>{label}</Chip>)}
      </div>
      <div className="mt-3">
        {list.isError ? <Failed error={list.error} /> : !list.data ? <Loading className="h-64" /> : rows.length === 0 ? <Empty>{t("Không có ai khớp.")}</Empty>
          : <DataTable label={t("Danh sách thành viên")} rows={rows} rowKey={member => member.id} sort={sort} onSort={value => { setSort(value as MemberSort); setLimit(page); }}
            selected={selected} onToggle={toggleRow} onToggleAll={toggleAll}
            onOpen={member => open(member.id)} openLabel={member => t("Mở {0}", member.name || member.username || "")}
            selectLabel={member => t("Chọn {0}", member.name || member.username || "")}
            columns={[
              { key: "member", label: t("Thành viên"), sort: "name", cell: member => <>
                <span aria-hidden="true"><Avatar name={member.name || "?"} src={member.avatarUrl} className="size-9 bg-[var(--a-ink)] text-xs font-black text-[var(--a-panel)]" /></span>
                <span className="min-w-0"><b className="block truncate">{member.name || t("(chưa có tên)")}</b>
                  {member.username ? <span className="block truncate font-mono text-xs text-[var(--a-muted)]">@{member.username}</span>
                    : <span className="block truncate text-xs text-[var(--warn)]">{t("Chưa có @username")}</span>}</span>
              </> },
              { key: "email", label: "Email", wide: true, cell: member => <span className="text-[var(--a-muted)]">{member.email ?? "—"}</span> },
              { key: "joined", label: t("Tham gia"), sort: "new", cell: member => dayLabel(member.joinedAt) },
              { key: "seen", label: t("Mở app"), sort: "active", cell: member => seen(member.lastActive) },
              { key: "friends", label: t("Bạn bè"), sort: "friends", align: "end", cell: member => formatNumber(member.friends) },
              { key: "devices", label: t("Push"), align: "end", wide: true, cell: member => member.pushDevices > 0
                ? <span className="inline-flex items-center gap-1 font-semibold text-[var(--ok)]"><Smartphone size={13} aria-hidden="true" />{member.pushDevices}</span>
                : <span className="text-[var(--a-muted)]">0</span> },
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
        {list.data && rows.length < list.data.total
          && <Button variant="ghost" className="mt-3" disabled={list.isFetching} onClick={() => setLimit(limit + page)}>{t("Xem thêm")}</Button>}
      </div>
    </Panel>

    {/* Floating Bulk Action Bar */}
    {selected.size > 0 && (
      <div role="region" aria-label={t("Thao tác hàng loạt")} className="admin-bulk-bar">
        <span className="px-1 font-mono text-sm font-bold">{t("Đã chọn {0}", selected.size)}</span>
        <button type="button" className="admin-bulk-btn" onClick={() => setBulkMode("notify")}><Bell size={15} aria-hidden="true" />{t("Gửi nhắc nhở")}</button>
        <button type="button" className="admin-bulk-btn" onClick={() => setBulkMode("mute")}><MicOff size={15} aria-hidden="true" />{t("Tắt tiếng")}</button>
        <button type="button" className="admin-bulk-btn" onClick={() => exportCsvRows(rows.filter(r => selected.has(r.id)), "thanh-vien-da-chon")}><Download size={15} aria-hidden="true" />CSV</button>
        <button type="button" className="admin-bulk-btn !px-2.5" aria-label={t("Bỏ chọn tất cả")} onClick={() => setSelected(new Set())}><X size={16} aria-hidden="true" /></button>
      </div>
    )}

    <DialogPanel open={bulkMode !== null} onOpenChange={v => { if (!v) setBulkMode(null); }} size="sm" busy={busy}
      title={bulkMode === "notify" ? t("Gửi nhắc nhở tới {0} thành viên", selected.size) : t("Tắt tiếng {0} thành viên ở Kênh chung", selected.size)}
      description={bulkMode === "notify" ? t("Mỗi người nhận thông báo trong hộp thư và qua thông báo đẩy (nếu bật).") : t("Các tài khoản admin sẽ tự động được bỏ qua.")}>
      <form onSubmit={submitBulk} className="grid gap-3">
        {bulkMode === "notify" ? <>
          <label className="grid gap-1 text-sm font-semibold">{t("Tiêu đề")}
            <input className="field" required minLength={2} maxLength={80} value={bulkTitle} onChange={e => setBulkTitle(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm font-semibold">{t("Nội dung")}
            <textarea className="field min-h-20" maxLength={300} value={bulkBody} onChange={e => setBulkBody(e.target.value)} />
          </label>
        </> : (
          <label className="grid gap-1 text-sm font-semibold">{t("Thời hạn")}
            <select className="field" value={bulkMinutes} onChange={e => setBulkMinutes(Number(e.target.value) as typeof bulkMinutes)}>
              <option value={60}>{t("1 giờ")}</option>
              <option value={1440}>{t("24 giờ")}</option>
              <option value={10080}>{t("7 ngày")}</option>
              <option value={43200}>{t("30 ngày")}</option>
            </select>
          </label>
        )}
        <label className="grid gap-1 text-sm font-semibold">{t("Lý do (bắt buộc, ghi vào nhật ký)")}
          <input className="field" required minLength={3} maxLength={300} value={bulkReason} onChange={e => setBulkReason(e.target.value)} />
        </label>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => setBulkMode(null)}>{t("Thôi")}</Button>
          <Button type="submit" variant={bulkMode === "mute" ? "danger" : "primary"} disabled={busy || bulkReason.trim().length < 3 || (bulkMode === "notify" && bulkTitle.trim().length < 2)}>
            {bulkMode === "notify" ? t("Gửi hàng loạt") : t("Tắt tiếng hàng loạt")}
          </Button>
        </div>
      </form>
    </DialogPanel>

    {pending && <ActionDialog target={{ id: pending.member.id, name: pending.member.name, username: pending.member.username }} pending={pending.action} onClose={() => setPending(null)} />}
  </div>;
}
