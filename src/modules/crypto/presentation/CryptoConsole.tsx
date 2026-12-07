import * as Dialog from "@radix-ui/react-dialog";
import "../../../kernel/ui/console.css";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check, Lock, Menu, Moon, PanelLeftClose, PanelLeftOpen, PlayCircle,
  RotateCcw, Search, ShieldCheck, Sun, X,
} from "lucide-react";
import { Suspense, use, useEffect, useState, useSyncExternalStore } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useFeatures } from "../../../kernel/features";
import { t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { theme } from "../../../kernel/theme";
import { RoleSwitch, useAdminRoleAccess } from "../../../kernel/ui/RoleSwitch";
import { SurfaceProvider } from "../../../kernel/ui/SurfaceContext";
import { DEMO_STEPS, loadProgress, resetDemo, subscribeDemo } from "../application/demoProgress";
import { cryptoModule } from "../crypto.module";
import { CryptoCommandPalette } from "./CryptoCommandPalette";
import { SectionGlyph } from "./CryptoGlyphs";
import { refreshAfterSweep, SocOrgContext, useNow } from "./live";
import { aliasOf, groups, pathOf, sectionAt, sections } from "./sections";
import { key, Loading, relative } from "./ui";
import "./ops.css";

const SIDEBAR_STORAGE_KEY = "crypto.soc.sidebar.collapsed";
const ORG_STORAGE_KEY = "crypto.soc.org";

function readString(storageKey: string, fallback: string): string {
  try {
    return window.localStorage.getItem(storageKey) || fallback;
  } catch {
    return fallback;
  }
}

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

function DemoDrawer({ open, onOpenChange }: { open: boolean; onOpenChange: (next: boolean) => void }) {
  const progress = useSyncExternalStore(subscribeDemo, loadProgress, loadProgress);
  const doneCount = DEMO_STEPS.filter(step => Boolean(progress[step.id])).length;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="ops-drawer-overlay" />
        <Dialog.Content className="ops-side-drawer" data-surface="ops">
          <div className="ops-sidebar-head">
            <div className="min-w-0">
              <Dialog.Title className="truncate text-sm font-semibold text-[var(--q-ink)]">
                {t("Trình diễn kiểm chứng (7 bước)")}
              </Dialog.Title>
              <Dialog.Description className="mt-0.5 font-mono text-xs text-[var(--q-muted)]">
                {t("{0}/{1} bước đã hoàn thành", doneCount, DEMO_STEPS.length)}
              </Dialog.Description>
            </div>
            <div className="flex items-center gap-1">
              {doneCount > 0 && (
                <button
                  type="button"
                  onClick={() => resetDemo()}
                  className="ops-icon-button !min-w-11 !px-2 !text-xs"
                  title={t("Đặt lại")}
                >
                  <RotateCcw size={14} aria-hidden="true" />
                  <span className="sr-only">{t("Đặt lại")}</span>
                </button>
              )}
              <Dialog.Close aria-label={t("Đóng")} className="ops-icon-button !min-w-11 !px-0 !border-transparent">
                <X size={18} aria-hidden="true" />
              </Dialog.Close>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3">
            <ol className="space-y-2">
              {DEMO_STEPS.map(step => {
                const done = Boolean(progress[step.id]);
                return (
                  <li key={step.id}>
                    <Link
                      to={step.to}
                      onClick={() => onOpenChange(false)}
                      className="flex items-start gap-2.5 rounded-[8px] border border-[var(--q-line)] bg-[var(--q-soft)] p-3 transition-colors hover:border-[var(--q-line-strong)] hover:bg-[var(--q-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--q-ink)]"
                    >
                      <span
                        className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-[5px] border font-mono text-xs font-semibold ${
                          done
                            ? "border-[var(--q-ink)] bg-[var(--q-ink)] text-[var(--q-on-ink)]"
                            : "border-[var(--q-line-strong)] bg-[var(--q-panel)] text-[var(--q-muted)]"
                        }`}
                        aria-hidden="true"
                      >
                        {done ? <Check size={12} /> : "○"}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-semibold text-[var(--q-ink)]">{step.title}</span>
                        <span className="mt-0.5 block text-xs leading-5 text-[var(--q-muted)]">{step.body}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ol>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * CryptoTrust SOC — Quiet Signal security operations console.
 * 8 workspaces across 3 groups; 1-screen Command Center on /crypto.
 */
export function CryptoConsole() {
  const api = use(useModule(cryptoModule).load());
  const features = useFeatures();
  const { hasAppAdmin } = useAdminRoleAccess();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const now = useNow(5000);

  const [collapsed, setCollapsed] = useState(() => readFlag(SIDEBAR_STORAGE_KEY, false));
  const [selectedOrg, setSelectedOrg] = useState(() => readString(ORG_STORAGE_KEY, "9try"));
  const [mobileNav, setMobileNav] = useState(false);
  const [cmdkOpen, setCmdkOpen] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);

  const admin = features.ready && features.has("crypto_admin");
  const moved = aliasOf(pathname, search);
  const current = sectionAt(pathname);
  const isCommandCenter = current.id === "overview";

  const socOrgs = useQuery({
    queryKey: key("soc-orgs"),
    queryFn: () => api.socOrgs!(),
    enabled: admin && Boolean(api.socOrgs),
    staleTime: 60_000,
    retry: false,
  });
  const orgList = socOrgs.data?.items ?? [];
  const activeOrg = orgList.length === 0 || orgList.some(item => item.slug === selectedOrg)
    ? selectedOrg
    : orgList[0].slug;
  const setOrg = (slug: string) => {
    setSelectedOrg(slug);
    try { window.localStorage.setItem(ORG_STORAGE_KEY, slug); } catch { /* ignore */ }
    void client.invalidateQueries({ queryKey: key("soc-jobs") });
  };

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

  const overview = useQuery({
    queryKey: key("overview"),
    queryFn: () => api.overview(),
    enabled: admin,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    staleTime: 25_000,
  });
  const sweepNow = useMutation({
    mutationFn: () => (api.runSocHunts ? api.runSocHunts(activeOrg) : api.sweepDetections()),
    onSuccess: result => {
      client.setQueryData(key("sweep"), result);
      refreshAfterSweep(client, result);
    },
  });

  if (features.ready && !features.has("crypto_admin")) return <Navigate to="/" replace />;
  if (pathname === "/crypto/accounts" || pathname.startsWith("/crypto/accounts/")) {
    if (!features.ready) return <Loading />;
    return <Navigate to={hasAppAdmin ? "/admin/members" : "/crypto"} replace />;
  }
  if (moved) return <Navigate to={moved} replace />;

  const openDetections = overview.data ? (overview.data.detections?.open ?? overview.data.open_detections) : null;
  const criticalDetections = overview.data?.detections?.critical_open ?? 0;
  const reviewPending = (overview.data?.approvals?.pending ?? 0) + (overview.data?.reviews?.suspicious ?? 0);
  const reviewUrgent = (overview.data?.approvals?.overdue ?? 0) > 0 || (overview.data?.reviews?.suspicious ?? 0) > 0;

  const refreshAll = () => {
    void client.invalidateQueries({ queryKey: ["crypto"] });
  };

  const renderBadge = (id: string) => {
    if (id === "detections" && (openDetections ?? 0) > 0) {
      return <span className="ops-count" data-tone={criticalDetections > 0 ? "critical" : "alert"}>{openDetections}</span>;
    }
    if (id === "review" && reviewPending > 0) {
      return <span className="ops-count" data-tone={reviewUrgent ? "alert" : "quiet"}>{reviewPending}</span>;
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
    <SurfaceProvider value="ops">
      <SocOrgContext.Provider value={{ org: activeOrg, orgs: orgList, setOrg }}>
      <div
        data-surface="ops"
        data-command-center={isCommandCenter ? "true" : undefined}
        className="ops-workspace"
      >
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[70] focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-md focus:border focus:border-[var(--q-ink)] focus:bg-[var(--q-panel)] focus:px-4 focus:text-sm focus:font-semibold focus:text-[var(--q-ink)]"
        >
          {t("Bỏ qua tới nội dung chính")}
        </a>

        {/* Desktop Sidebar (8 workspaces across 3 groups) */}
        <aside className="ops-sidebar" data-collapsed={collapsed ? "true" : undefined} aria-label={t("Điều hướng CryptoTrust")}>
          <div className="ops-sidebar-head">
            <Link to="/crypto" className="ops-brand" title="CryptoTrust SOC">
              <span className="ops-brand-mark" aria-hidden="true"><Lock size={16} /></span>
              {!collapsed && (
                <span className="min-w-0 truncate">
                  <span className="block truncate text-sm leading-tight">CryptoTrust</span>
                  <span className="block font-mono text-xs font-medium text-[var(--q-muted)]">SOC</span>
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

          <nav aria-label={t("Các mục CryptoTrust")} className="flex flex-1 flex-col overflow-hidden">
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
                <span className="ops-brand"><span className="ops-brand-mark" aria-hidden="true"><Lock size={16} /></span><span>CryptoTrust SOC</span></span>
                <Dialog.Close aria-label={t("Đóng")} className="ops-icon-button !min-w-11 !px-0 !border-transparent"><X size={18} aria-hidden="true" /></Dialog.Close>
              </div>
              <nav aria-label={t("Các mục CryptoTrust (di động)")} className="flex flex-1 flex-col overflow-hidden">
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
              <h1 className="ops-title truncate">
                <span>CryptoTrust SOC</span>
                <span aria-hidden="true" className="font-normal text-[var(--q-muted)]">/</span>
                <span className="truncate font-medium text-[var(--q-muted)]">{current.label}</span>
              </h1>
            </div>

            <div className="ops-tools">
              {orgList.length > 0 && (
                <select
                  aria-label={t("Tổ chức SOC")}
                  value={activeOrg}
                  onChange={event => setOrg(event.target.value)}
                  className="min-h-11 max-w-[10rem] cursor-pointer rounded-[8px] border border-[var(--q-line)] bg-[var(--q-panel)] px-2.5 text-xs font-semibold text-[var(--q-ink)] transition-colors hover:border-[var(--q-line-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--q-ink)]"
                >
                  {orgList.map(item => (
                    <option key={item.slug} value={item.slug}>
                      {item.name}{item.enabled ? "" : ` (${t("tạm dừng")})`}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={refreshAll}
                className="ops-live-btn"
                data-offline={overview.isError ? "true" : undefined}
                title={t("Tải lại")}
                aria-label={overview.isError ? t("Mất kết nối — bấm để tải lại") : t("Trực tiếp — bấm để tải lại")}
              >
                {overview.isError ? (
                  <>
                    <span aria-hidden="true">▲</span>
                    <span>{t("Mất kết nối")}</span>
                  </>
                ) : (
                  <>
                    <span className="size-2 rounded-full bg-[var(--q-ink)]" aria-hidden="true" />
                    <span>{t("Trực tiếp")}</span>
                    <span className="hidden text-[var(--q-muted)] xl:inline">
                      · {overview.dataUpdatedAt ? t("cập nhật {0}", relative(overview.dataUpdatedAt, now)) : t("đang kết nối")}
                    </span>
                  </>
                )}
              </button>

              <button type="button" className="ops-cmd-trigger" onClick={() => setCmdkOpen(true)}>
                <Search size={15} aria-hidden="true" />
                <span className="sr-only md:not-sr-only">{t("Tìm nhanh")}</span>
                <kbd className="ops-kbd hidden sm:inline-flex" aria-hidden="true">Ctrl K</kbd>
              </button>

              <button type="button" onClick={() => setDemoOpen(true)} className="ops-icon-button">
                <PlayCircle size={15} aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">{t("Trình diễn")}</span>
              </button>

              <RoleSwitch active="crypto" surface="crypto" layout="inline" className="hidden sm:inline-flex lg:hidden" />
              <CryptoThemeToggle />
            </div>
          </header>

          <main
            id="main-content"
            data-command-center={isCommandCenter ? "true" : undefined}
            className={isCommandCenter ? "ops-main" : "ops-main space-y-4"}
          >
            {!features.ready ? <Loading /> : isCommandCenter ? (
              <Suspense fallback={<Loading />}><current.Component key={current.id} api={api} /></Suspense>
            ) : (
              <section className="min-w-0 space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--q-line)] pb-3">
                  <div className="min-w-0">
                    <h2 className="text-lg font-semibold tracking-tight text-[var(--q-ink)]">{current.label}</h2>
                    <p className="mt-0.5 text-xs leading-5 text-[var(--q-muted)]">{current.summary}</p>
                  </div>
                </div>
                <Suspense fallback={<Loading />}><current.Component key={current.id} api={api} /></Suspense>
              </section>
            )}
          </main>
        </div>

        <DemoDrawer open={demoOpen} onOpenChange={setDemoOpen} />

        <CryptoCommandPalette
          open={cmdkOpen}
          onClose={() => setCmdkOpen(false)}
          hasAppAdmin={hasAppAdmin}
          onNavigate={path => navigate(path)}
          onSweep={() => sweepNow.mutate()}
          onRefresh={refreshAll}
          onOpenDemo={() => setDemoOpen(true)}
        />
      </div>
      </SocOrgContext.Provider>
    </SurfaceProvider>
  );
}
