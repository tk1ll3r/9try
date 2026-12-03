import * as Dialog from "@radix-ui/react-dialog";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Lock, RefreshCw, Search, ShieldCheck, ShieldAlert, SunMoon, UserRound, X } from "lucide-react";
import { useDeferredValue, useEffect, useState, type ComponentType } from "react";
import { t } from "../../../../kernel/i18n";
import { theme } from "../../../../kernel/theme";
import { Avatar } from "../../../../kernel/ui/Avatar";
import { adminKey, useAdmin } from "../parts";

export interface NavItem {
  path: string;
  label: string;
  group: string;
  Icon: ComponentType<{ size?: number; "aria-hidden"?: boolean }>;
}

/** Quick Ctrl+K Command Palette: jump to any admin section, member segment, member profile, or workspace action. */
export function CommandPalette({ open, onClose, items, hasCrypto, onNavigate, onOpenMember, onRefresh }: {
  open: boolean;
  onClose(): void;
  items: readonly NavItem[];
  hasCrypto?: boolean;
  onNavigate(path: string): void;
  onOpenMember(userId: string): void;
  onRefresh(): void;
}) {
  const admin = useAdmin();
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const needle = useDeferredValue(query.trim());

  useEffect(() => {
    if (open) { setQuery(""); setCursor(0); }
  }, [open]);

  const members = useQuery({
    queryKey: [...adminKey, "cmdk-members", needle],
    queryFn: () => admin.members(needle, "all", "active", 6),
    enabled: open && needle.length >= 2,
    staleTime: 30_000,
  });

  const q = needle.toLowerCase();
  const matchedNav = items.filter(item => !q || item.label.toLowerCase().includes(q) || item.group.toLowerCase().includes(q) || item.path.includes(q));
  const matchedMembers = needle.length >= 2 ? (members.data?.members ?? []) : [];

  type QuickCommand = { id: string; label: string; badge: string; keywords: string; Icon: NavItem["Icon"]; run: () => void };
  const quickCommands: QuickCommand[] = [
    { id: "admins", label: t("Lọc thành viên: Quản trị viên"), badge: t("Lọc nhanh"), keywords: "admin role quan tri", Icon: ShieldCheck, run: () => onNavigate("/admin/members?filter=admins") },
    { id: "suspended", label: t("Lọc thành viên: Đang khóa"), badge: t("Lọc nhanh"), keywords: "suspended ban khoa", Icon: ShieldAlert, run: () => onNavigate("/admin/members?filter=suspended") },
    ...(hasCrypto ? [{ id: "crypto", label: t("Mở CryptoTrust SOC"), badge: "SOC", keywords: "crypto soc hacker dpop siem", Icon: Lock, run: () => onNavigate("/crypto") }] : []),
    { id: "user-mode", label: t("Chuyển về vai trò User"), badge: "User", keywords: "user app thoat ve", Icon: ArrowLeft, run: () => onNavigate("/") },
    { id: "theme", label: t("Đổi giao diện Sáng / Tối"), badge: t("Giao diện"), keywords: "theme dark light sang toi", Icon: SunMoon, run: () => theme.set(theme.look() === "dark" ? "light" : "dark") },
    { id: "refresh", label: t("Tải lại toàn bộ dữ liệu quản trị"), badge: t("Thao tác"), keywords: `${t("Tải lại").toLowerCase()} refresh reload`, Icon: RefreshCw, run: onRefresh },
  ].filter(cmd => !q || cmd.label.toLowerCase().includes(q) || cmd.keywords.includes(q));

  type Entry =
    | { kind: "member"; key: string; id: string; name: string; username: string | null; avatarUrl: string | null }
    | { kind: "nav"; key: string; item: NavItem }
    | { kind: "cmd"; key: string; cmd: QuickCommand };

  const entries: Entry[] = [
    ...matchedMembers.map(m => ({ kind: "member" as const, key: `m:${m.id}`, id: m.id, name: m.name || m.username || t("Thành viên"), username: m.username, avatarUrl: m.avatarUrl })),
    ...matchedNav.map(item => ({ kind: "nav" as const, key: `n:${item.path}`, item })),
    ...quickCommands.map(cmd => ({ kind: "cmd" as const, key: `c:${cmd.id}`, cmd })),
  ];

  const runEntry = (entry: Entry | undefined) => {
    if (!entry) return;
    onClose();
    if (entry.kind === "nav") onNavigate(entry.item.path);
    else if (entry.kind === "member") onOpenMember(entry.id);
    else entry.cmd.run();
  };

  return <Dialog.Root open={open} onOpenChange={v => { if (!v) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="admin-drawer-overlay" />
      <Dialog.Content className="admin-cmdk" data-surface="admin"
        onKeyDown={e => {
          if (e.key === "ArrowDown") { e.preventDefault(); setCursor(c => Math.min(entries.length - 1, c + 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setCursor(c => Math.max(0, c - 1)); }
          else if (e.key === "Enter" && entries.length > 0) { e.preventDefault(); runEntry(entries[Math.min(cursor, entries.length - 1)]); }
        }}>
        <Dialog.Title className="sr-only">{t("Tìm nhanh trong Quản trị")}</Dialog.Title>
        <Dialog.Description className="sr-only">{t("Nhập tên mục, tên thành viên hoặc @username để mở nhanh.")}</Dialog.Description>
        <div className="flex items-center gap-2 border-b border-[var(--a-line)] px-3.5 py-2.5">
          <Search size={18} aria-hidden="true" className="shrink-0 text-[var(--a-muted)]" />
          <input
            autoFocus
            type="search"
            value={query}
            onChange={e => { setQuery(e.target.value); setCursor(0); }}
            placeholder={t("Tìm mục quản trị hoặc gõ tên / @username thành viên…")}
            className="min-h-11 flex-1 bg-transparent text-sm font-medium outline-none placeholder:text-[var(--a-muted)]"
          />
          <Dialog.Close aria-label={t("Đóng")} className="admin-icon-button !size-11"><X size={17} aria-hidden="true" /></Dialog.Close>
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {entries.length === 0 ? (
            <p className="p-6 text-center text-sm text-[var(--a-muted)]">{t("Không tìm thấy mục nào khớp.")}</p>
          ) : (
            <ul role="listbox" aria-label={t("Kết quả tìm nhanh")} className="grid gap-1">
              {entries.map((entry, idx) => {
                const active = idx === Math.min(cursor, entries.length - 1);
                if (entry.kind === "member") {
                  return <li key={entry.key} role="presentation">
                    <button type="button" role="option" aria-selected={active} className="admin-cmdk-item" data-active={active ? "true" : undefined} onMouseEnter={() => setCursor(idx)} onClick={() => runEntry(entry)}>
                      <Avatar name={entry.name} src={entry.avatarUrl} className="size-7 shrink-0 bg-[var(--a-ink)] text-xs font-black text-[var(--a-panel)]" />
                      <span className="min-w-0 flex-1 truncate">{entry.name}{entry.username ? <span className="ml-1.5 font-normal text-[var(--a-muted)]">@{entry.username}</span> : null}</span>
                      <span className="admin-badge"><UserRound size={12} aria-hidden="true" />{t("Hồ sơ")}</span>
                    </button>
                  </li>;
                }
                if (entry.kind === "nav") {
                  const Icon = entry.item.Icon;
                  return <li key={entry.key} role="presentation">
                    <button type="button" role="option" aria-selected={active} className="admin-cmdk-item" data-active={active ? "true" : undefined} onMouseEnter={() => setCursor(idx)} onClick={() => runEntry(entry)}>
                      <Icon size={17} aria-hidden={true} />
                      <span className="min-w-0 flex-1 truncate">{entry.item.label}</span>
                      <span className="text-xs text-[var(--a-muted)]">{entry.item.group}</span>
                      <ArrowRight size={14} aria-hidden="true" className="opacity-60" />
                    </button>
                  </li>;
                }
                const Icon = entry.cmd.Icon;
                return <li key={entry.key} role="presentation">
                  <button type="button" role="option" aria-selected={active} className="admin-cmdk-item" data-active={active ? "true" : undefined} onMouseEnter={() => setCursor(idx)} onClick={() => runEntry(entry)}>
                    <Icon size={16} aria-hidden={true} />
                    <span className="min-w-0 flex-1 truncate">{entry.cmd.label}</span>
                    <span className="admin-badge">{entry.cmd.badge}</span>
                  </button>
                </li>;
              })}
            </ul>
          )}
        </div>
        <div className="flex items-center justify-between border-t border-[var(--a-line)] bg-[var(--a-soft)] px-3.5 py-2 text-xs text-[var(--a-muted)]">
          <span>↑↓ {t("chọn")} · Enter {t("mở")} · Esc {t("đóng")}</span>
          <span className="font-mono">Ctrl K</span>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
