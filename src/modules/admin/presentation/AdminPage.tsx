import * as Dialog from "@radix-ui/react-dialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft, BarChart3, Bell, Flag, Inbox, LayoutDashboard, Lock, Menu, Moon, PanelLeftClose, PanelLeftOpen, Radio, RefreshCw,
  ScrollText, Search, Server, ShieldCheck, SlidersHorizontal, Sun, Trophy, Users, UsersRound, X,
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useFeatures } from "../../../kernel/features";
import { locale, t } from "../../../kernel/i18n";
import { theme } from "../../../kernel/theme";
import { RoleSwitch } from "../../../kernel/ui/RoleSwitch";
import { Segmented } from "../../../kernel/ui/Segmented";
import { SurfaceProvider } from "../../../kernel/ui/SurfaceContext";
import "../../../kernel/ui/console.css";
import { periodOf, periods, type Period } from "../domain/Admin";
import { adminKey, Loading, useAdmin } from "./parts";
import { CommandPalette, type NavItem } from "./ui/CommandPalette";
import { ToastProvider } from "./ui/Toast";
import "./admin.css";

const Overview = lazy(() => import("./sections/Overview"));
const Analytics = lazy(() => import("./sections/Analytics"));
const Members = lazy(() => import("./sections/Members"));
const Moderation = lazy(() => import("./sections/Moderation"));
const FeedbackInbox = lazy(() => import("./sections/FeedbackInbox"));
const Community = lazy(() => import("./sections/Community"));
const Push = lazy(() => import("./sections/Push"));
const Challenge = lazy(() => import("./sections/Challenge"));
const Controls = lazy(() => import("./sections/Controls"));
const System = lazy(() => import("./sections/System"));
const Log = lazy(() => import("./sections/Log"));
const MemberDrawer = lazy(() => import("./sections/MemberDrawer"));

const navItems: readonly NavItem[] = [
  { path: "", label: t("Tổng quan"), group: t("Giám sát"), Icon: LayoutDashboard },
  { path: "analytics", label: t("Phân tích"), group: t("Giám sát"), Icon: BarChart3 },
  { path: "members", label: t("Thành viên"), group: t("Cộng đồng"), Icon: Users },
  { path: "moderation", label: t("Kiểm duyệt"), group: t("Cộng đồng"), Icon: Flag },
  { path: "feedback", label: t("Góp ý"), group: t("Cộng đồng"), Icon: Inbox },
  { path: "community", label: t("Nhóm & Ghim"), group: t("Cộng đồng"), Icon: UsersRound },
  { path: "push", label: t("Thông báo"), group: t("Vận hành"), Icon: Bell },
  { path: "challenge", label: t("Thử thách"), group: t("Vận hành"), Icon: Trophy },
  { path: "controls", label: t("Điều khiển"), group: t("Vận hành"), Icon: SlidersHorizontal },
  { path: "system", label: t("Hệ thống"), group: t("Vận hành"), Icon: Server },
  { path: "log", label: t("Nhật ký"), group: t("Vận hành"), Icon: ScrollText },
];

const groups = [t("Giám sát"), t("Cộng đồng"), t("Vận hành")] as const;

/** Standalone Admin Command Center (/admin/*). Refused by the server for anyone without `app_admin`. */
export function AdminPage() {
  const features = useFeatures();
  const allowed = features.has("app_admin");
  if (features.ready && !allowed) {
    return <div data-surface="admin" className="admin-workspace grid place-items-center p-6">
      <main id="main-content" className="admin-panel max-w-md space-y-3 text-center">
        <span className="admin-brand-mark mx-auto" aria-hidden="true"><ShieldCheck size={20} /></span>
        <h1 className="text-xl font-black">{t("Quản trị")}</h1>
        <p className="text-sm text-[var(--a-muted)]">{t("Trang này chỉ dành cho quản trị viên.")}</p>
        <Link to="/" className="admin-action justify-center"><ArrowLeft size={16} aria-hidden="true" />{t("Về ứng dụng")}</Link>
      </main>
    </div>;
  }
  return <SurfaceProvider value="admin"><ToastProvider><Shell ready={features.ready} hasCrypto={features.has("crypto_admin")} /></ToastProvider></SurfaceProvider>;
}

function Shell({ ready, hasCrypto }: { ready: boolean; hasCrypto: boolean }) {
  const admin = useAdmin();
  const queries = useQueryClient();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { pathname } = useLocation();
  const days = periodOf(params.get("days"));
  const member = params.get("user");
  const [readAt, setReadAt] = useState(() => new Date());
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [cmdkOpen, setCmdkOpen] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);

  const counts = useQuery({ queryKey: [...adminKey, "health"], queryFn: () => admin.health(), enabled: ready, staleTime: 60_000 });
  const tab = pathname.replace(/^\/admin\/?/, "").split("/")[0] ?? "";
  const periodic = tab === "" || tab === "analytics";
  const currentItem = navItems.find(item => item.path === tab) ?? navItems[0]!;

  const setDays = (value: Period) => setParams(current => { const next = new URLSearchParams(current); next.set("days", String(value)); return next; });
  const openMember = (id: string) => setParams(current => { const next = new URLSearchParams(current); next.set("user", id); return next; });
  const closeMember = () => setParams(current => { const next = new URLSearchParams(current); next.delete("user"); return next; });
  const refresh = useCallback(() => {
    setReadAt(new Date());
    void queries.invalidateQueries({ queryKey: adminKey });
  }, [queries]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 60_000);
    return () => window.clearInterval(id);
  }, [autoRefresh, refresh]);

  const badge = (path: string) =>
    path === "moderation" ? counts.data?.openReports
    : path === "feedback" ? counts.data?.unreadFeedback
    : path === "system" ? counts.data?.errorKinds24h
    : undefined;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdkOpen(v => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const navContent = (onPick?: () => void) => (
    <div className="admin-sidebar-scroll">
      {groups.map(group => (
        <div key={group}>
          <p className="admin-nav-group-label">{group}</p>
          <div className="admin-nav-list">
            {navItems.filter(item => item.group === group).map(({ path, label, Icon }) => {
              const pending = badge(path);
              const search = path === "" || path === "analytics" ? `?days=${days}` : "";
              return <NavLink key={path} end={path === ""} to={{ pathname: path ? `/admin/${path}` : "/admin", search }}
                className="admin-nav-item" title={collapsed ? label : undefined} onClick={onPick}>
                <Icon size={17} aria-hidden={true} />
                <span className="admin-nav-text truncate">{label}</span>
                {pending ? <span className="admin-count" aria-label={t("{0} đang chờ", pending)}>{pending}</span> : null}
              </NavLink>;
            })}
          </div>
        </div>
      ))}
    </div>
  );

  return <div data-surface="admin" className="admin-workspace">
    <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[70] focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-xl focus:border focus:border-[var(--a-line-strong)] focus:bg-[var(--a-panel)] focus:px-4 focus:text-sm focus:font-bold">
      {t("Bỏ qua tới nội dung chính")}
    </a>

    {/* Desktop Collapsible Sidebar */}
    <aside className="admin-sidebar" data-collapsed={collapsed ? "true" : undefined} aria-label={t("Điều hướng quản trị")}>
      <div className="admin-sidebar-head">
        <Link to={`/admin?days=${days}`} className="admin-brand">
          <span className="admin-brand-mark" aria-hidden="true"><ShieldCheck size={19} /></span>
          {!collapsed && <span className="truncate text-sm font-black">Gnouht Admin</span>}
        </Link>
        <button type="button" className="admin-icon-button !min-w-11 !px-0" aria-label={collapsed ? t("Mở rộng thanh bên") : t("Thu gọn thanh bên")}
          onClick={() => setCollapsed(v => !v)}>
          {collapsed ? <PanelLeftOpen size={17} aria-hidden="true" /> : <PanelLeftClose size={17} aria-hidden="true" />}
        </button>
      </div>
      <nav aria-label={t("Các mục quản trị")} className="flex flex-1 flex-col overflow-hidden">
        {navContent()}
      </nav>
      <div className="admin-sidebar-foot">
        {!collapsed && <RoleSwitch active="admin" surface="admin" layout="full" />}
        {hasCrypto && (
          <Link to="/crypto" className="admin-nav-item" title={collapsed ? "CryptoTrust SOC" : undefined}>
            <Lock size={16} aria-hidden="true" /><span className="admin-nav-text truncate">CryptoTrust SOC</span>
          </Link>
        )}
        {collapsed && (
          <Link to="/" className="admin-nav-item" title={t("Chuyển về vai trò User")}>
            <ArrowLeft size={16} aria-hidden="true" /><span className="admin-nav-text truncate">{t("Về ứng dụng")}</span>
          </Link>
        )}
      </div>
    </aside>

    {/* Mobile Slide-out Drawer */}
    <Dialog.Root open={mobileNav} onOpenChange={setMobileNav}>
      <Dialog.Portal>
        <Dialog.Overlay className="admin-drawer-overlay lg:hidden" />
        <Dialog.Content className="admin-mobile-drawer lg:hidden" data-surface="admin">
          <Dialog.Title className="sr-only">{t("Các mục quản trị")}</Dialog.Title>
          <Dialog.Description className="sr-only">{t("Chọn mục quản trị để mở.")}</Dialog.Description>
          <div className="admin-sidebar-head">
            <span className="admin-brand"><span className="admin-brand-mark" aria-hidden="true"><ShieldCheck size={19} /></span><span>Gnouht Admin</span></span>
            <Dialog.Close aria-label={t("Đóng")} className="admin-icon-button !min-w-11 !px-0"><X size={18} aria-hidden="true" /></Dialog.Close>
          </div>
          <nav aria-label={t("Các mục quản trị (di động)")} className="flex flex-1 flex-col overflow-hidden">
            {navContent(() => setMobileNav(false))}
          </nav>
          <div className="admin-sidebar-foot">
            <RoleSwitch active="admin" surface="admin" layout="full" onSwitch={() => setMobileNav(false)} />
            {hasCrypto && <Link to="/crypto" className="admin-nav-item" onClick={() => setMobileNav(false)}><Lock size={16} aria-hidden="true" /><span>CryptoTrust SOC</span></Link>}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>

    {/* Main Column */}
    <div className="admin-main-wrap">
      <header className="admin-topbar">
        <div className="flex min-w-0 items-center gap-2.5">
          <button type="button" className="admin-icon-button admin-mobile-only !min-w-11 !px-0" aria-label={t("Mở menu quản trị")} onClick={() => setMobileNav(true)}>
            <Menu size={19} aria-hidden="true" />
          </button>
          <div className="min-w-0">
            <h1 className="admin-title truncate">
              <span>{t("Quản trị")}</span>
              <span aria-hidden="true" className="font-normal text-[var(--a-muted)]">/</span>
              <span className="truncate text-[var(--a-ink)]">{currentItem.label}</span>
            </h1>
            <p className="admin-sub hidden items-center gap-1.5 sm:flex">
              <span className="admin-live-dot" aria-hidden="true" />
              {t("Cập nhật lúc {0} · giờ Việt Nam · loại tài khoản thử & crowd", readAt.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }))}
            </p>
          </div>
        </div>

        <div className="admin-tools">
          <button type="button" className="admin-cmd-trigger" onClick={() => setCmdkOpen(true)}>
            <Search size={15} aria-hidden="true" />
            <span className="sr-only md:not-sr-only">{t("Tìm nhanh…")}</span>
            <kbd className="admin-kbd hidden sm:inline-flex" aria-hidden="true">Ctrl K</kbd>
          </button>
          {periodic && <Segmented label={t("Khoảng thời gian")} value={String(days) as `${Period}`} onChange={value => setDays(Number(value) as Period)}
            options={periods.map(value => ({ value: String(value) as `${Period}`, label: t("{0} ngày", value) }))} className="min-w-[13.5rem]" />}
          <button type="button" className="admin-icon-button" aria-pressed={autoRefresh}
            title={autoRefresh ? t("Đang tự làm mới mỗi 60 giây") : t("Bật tự làm mới mỗi 60 giây")}
            onClick={() => setAutoRefresh(v => !v)}>
            <Radio size={15} aria-hidden="true" className={autoRefresh ? "text-[var(--a-ink)]" : ""} />
            <span className="sr-only xl:not-sr-only">{autoRefresh ? t("Tự cập nhật") : t("60s")}</span>
          </button>
          <button type="button" className="admin-icon-button" onClick={refresh} aria-label={t("Tải lại")}>
            <RefreshCw size={16} aria-hidden="true" /><span className="hidden sm:inline">{t("Tải lại")}</span>
          </button>
          {hasCrypto && (
            <Link to="/crypto" className="admin-icon-button hidden border-[var(--a-line)] bg-[var(--a-soft)] text-[var(--a-ink)] md:inline-flex" title={t("Mở CryptoTrust SOC")}>
              <Lock size={15} aria-hidden="true" className="text-[var(--a-ink)]" />
              <span>CryptoTrust</span>
            </Link>
          )}
          <RoleSwitch active="admin" surface="admin" layout="inline" className="hidden sm:inline-flex" />
          <AdminThemeToggle />
        </div>
      </header>

      <main id="main-content" className="admin-main">
        {!ready ? <Loading className="h-48" /> : <Suspense fallback={<Loading className="h-48" />}>
          <Routes>
            <Route index element={<Overview days={days} health={counts.data} hasCrypto={hasCrypto} />} />
            <Route path="analytics" element={<Analytics days={days} />} />
            <Route path="members" element={<Members />} />
            <Route path="moderation" element={<Moderation />} />
            <Route path="feedback" element={<FeedbackInbox />} />
            <Route path="community" element={<Community />} />
            <Route path="content" element={<Navigate to="/admin/moderation" replace />} />
            <Route path="push" element={<Push />} />
            <Route path="challenge" element={<Challenge />} />
            <Route path="controls" element={<Controls />} />
            <Route path="system" element={<System />} />
            <Route path="log" element={<Log />} />
            <Route path="*" element={<Navigate to="/admin" replace />} />
          </Routes>
          {member && <MemberDrawer id={member} onClose={closeMember} hasCryptoAdmin={hasCrypto} />}
        </Suspense>}
      </main>
    </div>

    <CommandPalette
      open={cmdkOpen}
      onClose={() => setCmdkOpen(false)}
      items={navItems}
      hasCrypto={hasCrypto}
      onNavigate={path => navigate(path.startsWith("/") ? path : path ? `/admin/${path}` : `/admin?days=${days}`)}
      onOpenMember={openMember}
      onRefresh={refresh}
    />
  </div>;
}

function AdminThemeToggle() {
  const current = useSyncExternalStore(theme.subscribe, theme.look);
  const dark = current === "dark";
  return <button
    type="button"
    className="admin-icon-button !min-w-11 !px-0"
    aria-label={dark ? t("Chuyển sang giao diện Sáng") : t("Chuyển sang giao diện Tối")}
    title={dark ? t("Chuyển sang giao diện Sáng") : t("Chuyển sang giao diện Tối")}
    onClick={() => theme.set(dark ? "light" : "dark")}
  >
    {dark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
  </button>;
}
