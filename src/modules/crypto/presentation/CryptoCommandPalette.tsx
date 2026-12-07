import * as Dialog from "@radix-ui/react-dialog";
import {
  ArrowLeft, ArrowRight, FilePlus2, Flame, KeyRound, Lock, PlayCircle, RefreshCw,
  ScanSearch, Search, ShieldCheck, SunMoon, X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { t } from "../../../kernel/i18n";
import { theme } from "../../../kernel/theme";
import { SectionGlyph } from "./CryptoGlyphs";
import { groups, pathOf, sections } from "./sections";

/** Ctrl+K Command Palette for CryptoTrust SOC: jump to any of the 8 modules or run quick commands. */
export function CryptoCommandPalette({
  open,
  onClose,
  hasAppAdmin,
  onNavigate,
  onSweep,
  onRefresh,
  onOpenDemo,
}: {
  open: boolean;
  onClose(): void;
  hasAppAdmin: boolean;
  onNavigate(path: string): void;
  onSweep(): void;
  onRefresh(): void;
  onOpenDemo(): void;
}) {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);

  useEffect(() => {
    if (open) { setQuery(""); setCursor(0); }
  }, [open]);

  const q = query.trim().toLowerCase();
  const groupName = (id: string) => groups.find(g => g.id === id)?.label ?? id;

  const matchedSections = sections.filter(s =>
    !q || s.label.toLowerCase().includes(q) || s.id.includes(q) || s.summary.toLowerCase().includes(q) || groupName(s.group).toLowerCase().includes(q),
  );

  const quickActions = [
    { id: "sweep", label: t("Quét H1–H14 phát hiện xâm nhập ngay"), badge: "SIEM", keywords: "sweep scan quet h1 h14 hacker", Icon: ScanSearch, run: onSweep },
    { id: "seal", label: t("Niêm phong lô Merkle & kiểm chứng chuỗi"), badge: "Audit", keywords: "seal merkle verify chain chuoi audit", Icon: Lock, run: () => onNavigate("/crypto/audit") },
    { id: "record", label: t("Ghi bằng chứng SHA-256"), badge: t("Bằng chứng"), keywords: "record evidence sha256 ghi bang chung", Icon: FilePlus2, run: () => onNavigate("/crypto/verify?tab=record") },
    { id: "demo", label: t("Mở lộ trình Trình diễn (7 bước)"), badge: t("Trình diễn"), keywords: "demo trinh dien showcase 7 buoc", Icon: PlayCircle, run: onOpenDemo },
    { id: "map", label: t("Mở Bản đồ tin cậy (Trust Mesh)"), badge: "Mesh", keywords: "map graph mesh ban do tin cay", Icon: ShieldCheck, run: () => onNavigate("/crypto/verify?tab=architecture&map=1") },
    { id: "replay", label: t("Thử tấn công phát lại DPoP (401)"), badge: "PEP", keywords: "replay dpop attack thu tan cong", Icon: Flame, run: () => onNavigate("/crypto/requests?preset=proof.replay") },
    { id: "ddos", label: t("Mở mô phỏng chặn tràn DDoS"), badge: "Guard", keywords: "ddos flood shield tran", Icon: Flame, run: () => onNavigate("/crypto/requests?tab=ddos") },
    { id: "sessions", label: t("Kiểm tra phiên DPoP & DB HMAC"), badge: "DPoP", keywords: "session phien hmac attestation", Icon: KeyRound, run: () => onNavigate("/crypto/keys?tab=sessions") },
    ...(hasAppAdmin ? [{ id: "admin", label: t("Mở trang Quản trị (/admin)"), badge: "Admin", keywords: "admin quan tri member user", Icon: ShieldCheck, run: () => onNavigate("/admin") }] : []),
    { id: "user", label: t("Chuyển về vai trò User"), badge: "User", keywords: "user app thoat back", Icon: ArrowLeft, run: () => onNavigate("/") },
    { id: "theme", label: t("Đổi giao diện Sáng / Tối"), badge: t("Giao diện"), keywords: "theme dark light sang toi", Icon: SunMoon, run: () => theme.set(theme.look() === "dark" ? "light" : "dark") },
    { id: "refresh", label: t("Tải lại dữ liệu SOC"), badge: t("Làm mới"), keywords: "refresh reload tai lai", Icon: RefreshCw, run: onRefresh },
  ].filter(item => !q || item.label.toLowerCase().includes(q) || item.keywords.includes(q));

  type Entry =
    | { kind: "section"; key: string; id: string; label: string; group: string; to: string }
    | { kind: "action"; key: string; label: string; badge: string; Icon: typeof RefreshCw; run: () => void };

  const entries: Entry[] = [
    ...matchedSections.map(s => ({ kind: "section" as const, key: `s:${s.id}`, id: s.id, label: s.label, group: groupName(s.group), to: pathOf(s) })),
    ...quickActions.map(a => ({ kind: "action" as const, key: `a:${a.id}`, label: a.label, badge: a.badge, Icon: a.Icon, run: a.run })),
  ];

  const execute = (entry: Entry | undefined) => {
    if (!entry) return;
    onClose();
    if (entry.kind === "section") onNavigate(entry.to);
    else entry.run();
  };

  const activeIdx = entries.length > 0 ? Math.min(cursor, entries.length - 1) : -1;
  const activeOptionId = activeIdx >= 0 ? `soc-cmdk-opt-${activeIdx}` : undefined;

  return (
    <Dialog.Root open={open} onOpenChange={v => { if (!v) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="ops-drawer-overlay" />
        <Dialog.Content
          className="ops-cmdk"
          data-surface="ops"
          onKeyDown={e => {
            if (e.key === "ArrowDown") { e.preventDefault(); setCursor(c => Math.min(Math.max(entries.length - 1, 0), c + 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setCursor(c => Math.max(0, c - 1)); }
            else if (e.key === "Home") { e.preventDefault(); setCursor(0); }
            else if (e.key === "End" && entries.length > 0) { e.preventDefault(); setCursor(entries.length - 1); }
            else if (e.key === "Enter" && entries.length > 0) { e.preventDefault(); execute(entries[activeIdx]); }
          }}
        >
          <Dialog.Title className="sr-only">{t("Tìm nhanh trong CryptoTrust SOC")}</Dialog.Title>
          <Dialog.Description className="sr-only">{t("Nhập tên bảng giám sát hoặc lệnh phản ứng nhanh.")}</Dialog.Description>
          <div className="flex items-center gap-2 border-b border-[var(--q-line)] px-3.5 py-2.5">
            <Search size={17} aria-hidden="true" className="shrink-0 text-[var(--q-muted)]" />
            <input
              autoFocus
              type="search"
              role="combobox"
              aria-expanded={true}
              aria-controls="soc-cmdk-listbox"
              aria-activedescendant={activeOptionId}
              aria-autocomplete="list"
              aria-label={t("Tìm nhanh trong CryptoTrust SOC")}
              value={query}
              onChange={e => { setQuery(e.target.value); setCursor(0); }}
              placeholder={t("Tìm bảng SOC, kịch bản tấn công, quy tắc H1–H14…")}
              className="min-h-11 flex-1 bg-transparent text-sm font-medium outline-none placeholder:text-[var(--q-muted)]"
            />
            <Dialog.Close aria-label={t("Đóng")} className="ops-icon-button !size-11 !border-transparent">
              <X size={17} aria-hidden="true" />
            </Dialog.Close>
          </div>
          <div className="flex-1 overflow-y-auto p-2">
            {entries.length === 0 ? (
              <p className="p-6 text-center text-sm text-[var(--q-muted)]">{t("Không tìm thấy mục nào khớp.")}</p>
            ) : (
              <ul id="soc-cmdk-listbox" role="listbox" aria-label={t("Kết quả tìm nhanh SOC")} className="grid gap-1">
                {entries.map((entry, idx) => {
                  const active = idx === activeIdx;
                  const optId = `soc-cmdk-opt-${idx}`;
                  if (entry.kind === "section") {
                    return (
                      <li key={entry.key} role="presentation">
                        <button
                          id={optId}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className="ops-cmdk-item"
                          data-active={active ? "true" : undefined}
                          onMouseEnter={() => setCursor(idx)}
                          onClick={() => execute(entry)}
                        >
                          <SectionGlyph id={entry.id} size={16} />
                          <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                          <span className="font-mono text-xs text-[var(--q-muted)]">{entry.group}</span>
                          <ArrowRight size={14} aria-hidden="true" className="opacity-60" />
                        </button>
                      </li>
                    );
                  }
                  return (
                    <li key={entry.key} role="presentation">
                      <button
                        id={optId}
                        type="button"
                        role="option"
                        aria-selected={active}
                        className="ops-cmdk-item"
                        data-active={active ? "true" : undefined}
                        onMouseEnter={() => setCursor(idx)}
                        onClick={() => execute(entry)}
                      >
                        <entry.Icon size={16} aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                        <span className="rounded border border-[var(--q-line)] bg-[var(--q-soft)] px-1.5 py-0.5 font-mono text-xs text-[var(--q-muted)]">{entry.badge}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <div className="flex items-center justify-between border-t border-[var(--q-line)] bg-[var(--q-soft)] px-3.5 py-2 text-xs text-[var(--q-muted)]">
            <span>↑↓ {t("chọn")} · Enter {t("mở")} · Esc {t("đóng")}</span>
            <span className="font-mono">Ctrl K</span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
