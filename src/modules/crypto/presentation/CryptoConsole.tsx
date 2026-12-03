import * as Dialog from "@radix-ui/react-dialog";
import "@fontsource/fira-sans/400.css";
import "@fontsource/fira-sans/500.css";
import "@fontsource/fira-sans/600.css";
import "@fontsource/fira-sans/700.css";
import "@fontsource/fira-code/400.css";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  FilePlus2, FlaskConical, KeyRound, Lock, Menu, Moon, PanelLeftClose, PanelLeftOpen,
  RefreshCw, ScrollText, Search, Shield, ShieldCheck, Sparkles, Sun, X, Zap,
} from "lucide-react";
import { lazy, Suspense, use, useEffect, useState, useSyncExternalStore } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useFeatures } from "../../../kernel/features";
import { t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { theme } from "../../../kernel/theme";
import { RoleSwitch, useAdminRoleAccess } from "../../../kernel/ui/RoleSwitch";
import { useProfile } from "../../identity";
import { cryptoModule } from "../crypto.module";
import { CryptoCommandPalette } from "./CryptoCommandPalette";
import { SectionGlyph } from "./CryptoGlyphs";
import { StatusBar } from "./StatusBar";
import { refreshAfterSweep, useSweep } from "./live";
import { aliasOf, groups, pathOf, sectionAt, sections } from "./sections";
import { key, Loading } from "./ui";
import "./ops.css";

const GraphidyCanvas = lazy(() => import("./GraphidyCanvas").then(m => ({ default: m.GraphidyCanvas })));

const SECTION_NODES: Record<string, string> = {
  overview: "gateway",
  requests: "gateway",
  telemetry: "gateway",
  detections: "siem",
  keys: "ed25519",
  audit: "audit",
  verify: "vector",
};

const NODE_SECTIONS: Record<string, string> = {
  gateway: "/crypto/telemetry",
  dpop: "/crypto/keys?tab=sessions",
  ed25519: "/crypto/keys",
  policy: "/crypto/detections?tab=guard",
  siem: "/crypto/detections",
  audit: "/crypto/audit",
  vector: "/crypto/verify",
};

const GRAPH_STORAGE_KEY = "crypto.graphidy.open";
const SIDEBAR_STORAGE_KEY = "crypto.soc.sidebar.collapsed";

function readFlag(storageKey: string, fallback = false): boolean {
  try {
    const raw = window.localStorage.getItem(storageKey);
    return raw === null ? fallback : raw === "1";
  } catch {
    return fallback;
  }
}

function CryptoThemeToggle() {
  const mode = useSyncExternalStore(theme.subscribe, theme.get, theme.get);
  const dark = mode === "dark" || (mode === "system" && typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  const label = dark ? t("Chuyển sang giao diện Sáng") : t("Chuyển sang giao diện Tối");
  return (
    <button
      type="button"
      onClick={() => theme.set(dark ? "light" : "dark")}
      aria-label={label}
      title={label}
      className="ops-icon-button !min-w-11 !px-0"
    >
      {dark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
    </button>
  );
}

/**
 * CryptoTrust SOC — Standalone Tactical Slate Sharp security operations & live Zero-Trust showcase.
 * 7 cohesive operational workspaces across 3 security pillars; /crypto/accounts redirects to /admin/members.
 */
export function CryptoConsole() {
  const api = use(useModule(cryptoModule).load());
  const profile = useProfile();
  const features = useFeatures();
  const { hasAppAdmin } = useAdminRoleAccess();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();

  const [collapsed, setCollapsed] = useState(() => readFlag(SIDEBAR_STORAGE_KEY, false));
  const [mobileNav, setMobileNav] = useState(false);
  const [cmdkOpen, setCmdkOpen] = useState(false);
  const [showGraph, setShowGraph] = useState(() => readFlag(GRAPH_STORAGE_KEY, false));

  const admin = features.ready && features.has("crypto_admin");
  const moved = aliasOf(pathname, search);
  const current = sectionAt(pathname);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCmdkOpen(value => !value);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => { setMobileNav(false); }, [pathname, search]);

  const toggleSidebar = () => {
    setCollapsed(prev => {
      const next = !prev;
      try { window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0"); } catch { /* ignore */ }
      return next;
    });
  };

  const toggleGraph = () => {
    setShowGraph(prev => {
      const next = !prev;
      try { window.localStorage.setItem(GRAPH_STORAGE_KEY, next ? "1" : "0"); } catch { /* ignore */ }
      return next;
    });
  };

  useSweep(api, admin);
  const overview = useQuery({ queryKey: key("overview"), queryFn: () => api.overview(), enabled: admin, refetchInterval: 30_000, refetchIntervalInBackground: false, staleTime: 25_000 });
  const guard = useQuery({ queryKey: key("guard"), queryFn: () => api.guard(), enabled: admin, refetchInterval: 20_000, refetchIntervalInBackground: false, staleTime: 15_000 });
  const sweepNow = useMutation({
    mutationFn: () => api.sweepDetections(),
    onSuccess: result => {
      client.setQueryData(key("sweep"), result);
      refreshAfterSweep(client, result);
    },
  });

  if (features.ready && !features.has("crypto_admin")) return <Navigate to="/" replace />;
  // Account management moved exclusively to /admin/members.
  if (pathname === "/crypto/accounts" || pathname.startsWith("/crypto/accounts/")) {
    return <Navigate to={hasAppAdmin ? "/admin/members" : "/crypto"} replace />;
  }
  if (moved) return <Navigate to={moved} replace />;

  const openDetections = overview.data ? (overview.data.detections?.open ?? overview.data.open_detections) : null;
  const criticalDetections = overview.data?.detections?.critical_open ?? 0;
  const blockedCount = guard.data?.items.length ?? 0;
  const adminName = profile.data?.username ?? profile.data?.displayName ?? "operator";

  const handleSelectNode = (nodeId: string | null) => {
    if (!nodeId) return;
    const dest = NODE_SECTIONS[nodeId];
    if (dest) navigate(dest);
  };

  const refreshAll = () => {
    void client.invalidateQueries({ queryKey: ["crypto"] });
  };

  const renderBadge = (id: string) => {
    if (id === "detections" && (openDetections ?? 0) > 0) {
      return <span className="ops-count" data-tone={criticalDetections > 0 ? "red" : "amber"}>{openDetections}</span>;
    }
    return null;
  };

  const navContent = (onPick?: () => void) => (
    <div className="ops-sidebar-scroll">
      {groups.map(group => {
        const items = sections.filter(item => item.group === group.id);
        return (
          <div key={group.id}>
            <p className="ops-nav-group-label">{group.label}</p>
            <ul className="ops-nav-list">
              {items.map(item => (
                <li key={item.id}>
                  <Link
                    to={pathOf(item)}
                    aria-current={item.id === current.id ? "page" : undefined}
                    title={collapsed && !onPick ? item.label : undefined}
                    className="ops-nav-item"
                    onClick={onPick}
                  >
                    <SectionGlyph id={item.id} size={17} className="shrink-0" />
                    <span className="ops-nav-text min-w-0 truncate">{item.label}</span>
                    {!collapsed && renderBadge(item.id)}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );

  return (
    <div data-surface="ops" className="ops-workspace">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[70] focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-md focus:border focus:border-[var(--ops-accent)] focus:bg-[var(--ops-panel)] focus:px-4 focus:text-sm focus:font-bold focus:text-[var(--ops-ink)]">
        {t("Bỏ qua tới nội dung chính")}
      </a>

      {/* Desktop Collapsible Tactical Sidebar (7 clear workspaces, zero scroll clutter) */}
      <aside className="ops-sidebar" data-collapsed={collapsed ? "true" : undefined} aria-label={t("Điều hướng CryptoTrust")}>
        <div className="ops-sidebar-head">
          <Link to="/crypto" className="ops-brand" title="CryptoTrust SOC">
            <span className="ops-brand-mark" aria-hidden="true"><Lock size={17} /></span>
            {!collapsed && (
              <span className="min-w-0 truncate">
                <span className="block truncate text-sm leading-tight">CryptoTrust</span>
                <span className="block font-mono text-xs font-semibold text-[var(--ops-muted)]">ZERO-TRUST SOC</span>
              </span>
            )}
          </Link>
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={collapsed ? t("Mở rộng thanh bên") : t("Thu gọn thanh bên")}
            title={collapsed ? t("Mở rộng thanh bên") : t("Thu gọn thanh bên")}
            className="ops-icon-button !min-w-11 !px-0 !border-transparent"
          >
            {collapsed ? <PanelLeftOpen size={17} aria-hidden="true" /> : <PanelLeftClose size={17} aria-hidden="true" />}
          </button>
        </div>

        <nav aria-label="CryptoTrust sections" className="flex flex-1 flex-col overflow-hidden">
          {navContent()}
        </nav>

        <div className="ops-sidebar-foot">
          {!collapsed ? (
            <RoleSwitch active="crypto" surface="crypto" layout="full" />
          ) : (
            <RoleSwitch active="crypto" surface="crypto" layout="compact" />
          )}
          {hasAppAdmin && (
            <Link to="/admin" className="ops-nav-item" title={t("Quản trị ứng dụng (/admin)")}>
              <ShieldCheck size={16} aria-hidden="true" className="shrink-0" />
              <span className="ops-nav-text truncate">{t("Quản trị (/admin)")}</span>
            </Link>
          )}
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      <Dialog.Root open={mobileNav} onOpenChange={setMobileNav}>
        <Dialog.Portal>
          <Dialog.Overlay className="ops-drawer-overlay" />
          <Dialog.Content className="ops-mobile-drawer" data-surface="ops">
            <Dialog.Title className="sr-only">CryptoTrust SOC</Dialog.Title>
            <Dialog.Description className="sr-only">{t("Chọn bảng giám sát bảo mật CryptoTrust.")}</Dialog.Description>
            <div className="ops-sidebar-head">
              <span className="ops-brand"><span className="ops-brand-mark" aria-hidden="true"><Lock size={17} /></span><span>CryptoTrust SOC</span></span>
              <Dialog.Close aria-label={t("Đóng")} className="ops-icon-button !min-w-11 !px-0 !border-transparent"><X size={18} aria-hidden="true" /></Dialog.Close>
            </div>
            <nav aria-label="CryptoTrust sections (mobile)" className="flex flex-1 flex-col overflow-hidden">
              {navContent(() => setMobileNav(false))}
            </nav>
            <div className="ops-sidebar-foot">
              <RoleSwitch active="crypto" surface="crypto" layout="full" onSwitch={() => setMobileNav(false)} />
              {hasAppAdmin && (
                <Link to="/admin" className="ops-nav-item" onClick={() => setMobileNav(false)}>
                  <ShieldCheck size={16} aria-hidden="true" /><span>{t("Quản trị (/admin)")}</span>
                </Link>
              )}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Main Column */}
      <div className="ops-main-wrap">
        <header className="ops-topbar">
          <div className="flex min-w-0 items-center gap-2.5">
            <button type="button" className="ops-icon-button ops-mobile-only !min-w-11 !px-0" aria-label={t("Mở menu CryptoTrust")} onClick={() => setMobileNav(true)}>
              <Menu size={19} aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <h1 className="ops-title truncate">
                <span>CryptoTrust Gateway</span>
                <span aria-hidden="true" className="font-normal text-[var(--ops-muted)]">/</span>
                <span className="truncate text-[var(--ops-accent)]">{current.label}</span>
              </h1>
              <p className="ops-sub hidden items-center gap-2 sm:flex">
                <span className="inline-block size-2 rounded-full bg-[var(--ops-ok)]" aria-hidden="true" />
                <span>@{adminName} · Zero-Trust PEP · DPoP · Merkle</span>
              </p>
            </div>
          </div>

          <div className="ops-tools">
            <button type="button" className="ops-cmd-trigger" onClick={() => setCmdkOpen(true)}>
              <Search size={15} aria-hidden="true" />
              <span className="sr-only md:not-sr-only">{t("Tìm nhanh…")}</span>
              <kbd className="ops-kbd hidden sm:inline-flex" aria-hidden="true">Ctrl K</kbd>
            </button>
            <Link to="/crypto/verify?tab=record" className="ops-icon-button !border-[var(--ops-accent)] !bg-[var(--ops-accent)] !text-[var(--ops-on-accent)]">
              <FilePlus2 size={14} aria-hidden="true" />
              <span className="sr-only md:not-sr-only">{t("Ghi bằng chứng")}</span>
            </Link>
            <button type="button" onClick={toggleGraph} aria-expanded={showGraph} className="ops-icon-button">
              <Sparkles size={14} aria-hidden="true" className={showGraph ? "text-[var(--ops-accent)]" : "text-[var(--ops-muted)]"} />
              <span className="sr-only sm:not-sr-only">{showGraph ? t("Ẩn bản đồ") : t("Bản đồ tin cậy")}</span>
            </button>
            <button type="button" onClick={refreshAll} className="ops-icon-button !min-w-11 !px-0" aria-label={t("Tải lại")} title={t("Tải lại")}>
              <RefreshCw size={15} aria-hidden="true" />
            </button>
            <RoleSwitch active="crypto" surface="crypto" layout="inline" className="hidden sm:inline-flex lg:hidden" />
            <CryptoThemeToggle />
          </div>
        </header>

        <main id="main-content" className="ops-main space-y-4">
          {admin && <StatusBar api={api} />}

          {/* Lazy interactive Trust Mesh when toggled */}
          {admin && showGraph && (
            <section aria-label="Cryptographic Trust Mesh" className="ops-graphidy-stage p-3 sm:p-4">
              <Suspense fallback={<Loading />}>
                <GraphidyCanvas
                  height={300}
                  interactive
                  showControls
                  activeNodeId={SECTION_NODES[current.id] || null}
                  onSelectNode={handleSelectNode}
                  gatewayOk={!overview.isError}
                  openDetections={openDetections ?? 0}
                  pendingAudit={overview.data?.audit?.pending_events ?? 0}
                  blockedCount={blockedCount}
                  sealedBatches={overview.data?.audit?.batches ?? 0}
                  attestation={overview.data?.attestation ?? "enforced"}
                  events24h={overview.data?.events_last_24h ?? 0}
                />
              </Suspense>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-700/80 pt-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 font-mono text-xs font-bold uppercase tracking-wider text-slate-400">{t("Nút tin cậy:")}</span>
                  {[
                    { id: "gateway", label: "Gateway", Icon: Shield, path: "/crypto/telemetry" },
                    { id: "dpop", label: "DPoP", Icon: KeyRound, path: "/crypto/keys?tab=sessions" },
                    { id: "policy", label: "Guard", Icon: Lock, path: "/crypto/detections?tab=guard" },
                    { id: "siem", label: "H1–H13", Icon: Zap, path: "/crypto/detections" },
                    { id: "ed25519", label: "Ed25519", Icon: KeyRound, path: "/crypto/keys" },
                    { id: "audit", label: "Merkle", Icon: ScrollText, path: "/crypto/audit" },
                    { id: "vector", label: t("Kiểm chứng"), Icon: FlaskConical, path: "/crypto/verify" },
                  ].map(node => (
                    <Link key={node.id} to={node.path}
                      className={`inline-flex min-h-11 items-center gap-1.5 rounded-md border px-2.5 text-xs font-bold transition-colors ${
                        SECTION_NODES[current.id] === node.id
                          ? "border-sky-400 bg-sky-500/20 text-sky-200"
                          : "border-slate-700 bg-slate-900/70 text-slate-300 hover:border-slate-500 hover:text-white"
                      }`}>
                      <node.Icon size={13} aria-hidden="true" />
                      <span>{node.label}</span>
                    </Link>
                  ))}
                </div>
              </div>
            </section>
          )}

          {!features.ready ? <Loading /> : (
            <section className="min-w-0 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[var(--ops-line)] bg-[var(--ops-panel)] px-4 py-3 shadow-[var(--ops-shadow)]">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="ops-glyph-box grid size-10 shrink-0 place-items-center">
                    <SectionGlyph id={current.id} size={22} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded border border-[var(--ops-line-strong)] bg-[var(--ops-soft)] px-1.5 py-0.5 font-mono text-xs font-bold uppercase tracking-wider text-[var(--ops-accent)]">
                        {current.group === "defense" ? "SOC · LIVE" : current.group === "infra" ? "CRYPTO · CORE" : "ZERO-TRUST · VERIFY"}
                      </span>
                      <h2 className="text-lg font-black tracking-tight text-[var(--ops-ink)]">{current.label}</h2>
                    </div>
                    <p className="mt-0.5 text-xs leading-5 text-[var(--ops-muted)]">{current.summary}</p>
                  </div>
                </div>
              </div>

              <Suspense fallback={<Loading />}><current.Component key={current.id} api={api} /></Suspense>

              <footer className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--ops-line)] bg-[var(--ops-panel)] px-4 py-2.5 text-xs text-[var(--ops-muted)]">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <ShieldCheck size={15} className="text-[var(--ops-ok)]" aria-hidden="true" />
                  {t("Gateway và PostgreSQL kiểm chứng độc lập từng chữ ký; bảng điều khiển chỉ giám sát và phản ứng.")}
                </span>
                <span className="font-mono text-xs">CryptoTrust SOC · Zero-Trust Gateway</span>
              </footer>
            </section>
          )}
        </main>
      </div>

      <CryptoCommandPalette
        open={cmdkOpen}
        onClose={() => setCmdkOpen(false)}
        hasAppAdmin={hasAppAdmin}
        onNavigate={path => navigate(path)}
        onSweep={() => sweepNow.mutate()}
        onRefresh={refreshAll}
        onToggleGraph={toggleGraph}
      />
    </div>
  );
}
