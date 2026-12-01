import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BarChart3, Bell, Flag, LayoutDashboard, RefreshCw, ScrollText, Server, ShieldCheck, Trophy, Users } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { Navigate, NavLink, Route, Routes, useLocation, useSearchParams } from "react-router-dom";
import { useFeatures } from "../../../kernel/features";
import { locale, t } from "../../../kernel/i18n";
import { Card } from "../../../kernel/ui/Card";
import { Segmented } from "../../../kernel/ui/Segmented";
import { periodOf, periods, type Period } from "../domain/Admin";
import { adminKey, Loading, useAdmin } from "./parts";
import { ToastProvider } from "./ui/Toast";
import "./admin.css";

const Overview = lazy(() => import("./sections/Overview"));
const Analytics = lazy(() => import("./sections/Analytics"));
const Members = lazy(() => import("./sections/Members"));
const Moderation = lazy(() => import("./sections/Moderation"));
const Push = lazy(() => import("./sections/Push"));
const Challenge = lazy(() => import("./sections/Challenge"));
const System = lazy(() => import("./sections/System"));
const Log = lazy(() => import("./sections/Log"));
const MemberDrawer = lazy(() => import("./sections/MemberDrawer"));

const tabs = [
  { path: "", label: t("Tổng quan"), Icon: LayoutDashboard },
  { path: "analytics", label: t("Phân tích"), Icon: BarChart3 },
  { path: "members", label: t("Thành viên"), Icon: Users },
  { path: "moderation", label: t("Kiểm duyệt"), Icon: Flag },
  { path: "push", label: t("Thông báo"), Icon: Bell },
  { path: "challenge", label: t("Thử thách"), Icon: Trophy },
  { path: "system", label: t("Hệ thống"), Icon: Server },
  { path: "log", label: t("Nhật ký"), Icon: ScrollText },
] as const;

/**
 * The app admin's pages (/admin/…): a dashboard for a period, a deeper analysis, the members and what can be done to
 * their accounts, moderation, push, the challenge, the system, and a log of every admin action. Each tab loads on its
 * own; a member opens over any of them (?user=). The server refuses every part of it to anyone but an app admin.
 */
export function AdminPage() {
  const features = useFeatures();
  const allowed = features.has("app_admin");
  if (features.ready && !allowed) return <Card title={t("Quản trị")}><p className="text-sm text-[var(--muted)]">{t("Trang này chỉ dành cho quản trị viên.")}</p></Card>;
  return <ToastProvider><Shell ready={features.ready} /></ToastProvider>;
}

function Shell({ ready }: { ready: boolean }) {
  const admin = useAdmin();
  const queries = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { pathname } = useLocation();
  const days = periodOf(params.get("days"));
  const member = params.get("user");
  const [readAt, setReadAt] = useState(() => new Date());
  const counts = useQuery({ queryKey: [...adminKey, "health"], queryFn: () => admin.health(), enabled: ready, staleTime: 60_000 });
  const tab = pathname.replace(/^\/admin\/?/, "").split("/")[0] ?? "";
  const periodic = tab === "" || tab === "analytics";
  const setDays = (value: Period) => setParams(current => { const next = new URLSearchParams(current); next.set("days", String(value)); return next; });
  const closeMember = () => setParams(current => { const next = new URLSearchParams(current); next.delete("user"); return next; });
  const badge = (path: string) => path === "moderation" ? counts.data?.openReports : path === "system" ? counts.data?.errorKinds24h : undefined;

  return <div data-surface="admin" className="admin-shell">
    <header className="admin-head">
      <div>
        <h1 className="admin-title"><span className="admin-title-mark" aria-hidden="true"><ShieldCheck size={20} /></span>{t("Quản trị")}</h1>
        <p className="admin-sub">{t("Cập nhật lúc {0} · ngày theo giờ Việt Nam · không tính tài khoản thử và crowd", readAt.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }))}</p>
      </div>
      <div className="admin-tools">
        {periodic && <Segmented label={t("Khoảng thời gian")} value={String(days) as `${Period}`} onChange={value => setDays(Number(value) as Period)}
          options={periods.map(value => ({ value: String(value) as `${Period}`, label: t("{0} ngày", value) }))} className="min-w-[15rem]" />}
        <button type="button" className="admin-icon-button" onClick={() => { setReadAt(new Date()); void queries.invalidateQueries({ queryKey: adminKey }); }}>
          <RefreshCw size={16} aria-hidden="true" />{t("Tải lại")}
        </button>
      </div>
    </header>
    <nav aria-label={t("Các mục quản trị")} className="admin-tabs">
      {tabs.map(({ path, label, Icon }) => {
        const pending = badge(path);
        return <NavLink key={path} end={path === ""} to={{ pathname: path ? `/admin/${path}` : "/admin", search: periodic || path === "" || path === "analytics" ? `?days=${days}` : "" }} className="admin-tab">
          <Icon size={16} aria-hidden="true" />{label}
          {pending ? <span className="admin-count" aria-label={t("{0} đang chờ", pending)}>{pending}</span> : null}
        </NavLink>;
      })}
    </nav>
    {!ready ? <Loading className="mt-4 h-40" /> : <Suspense fallback={<Loading className="mt-4 h-40" />}>
      <Routes>
        <Route index element={<Overview days={days} />} />
        <Route path="analytics" element={<Analytics days={days} />} />
        <Route path="members" element={<Members />} />
        <Route path="moderation" element={<Moderation />} />
        <Route path="content" element={<Navigate to="/admin/moderation" replace />} />
        <Route path="push" element={<Push />} />
        <Route path="challenge" element={<Challenge />} />
        <Route path="system" element={<System />} />
        <Route path="log" element={<Log />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
      {member && <MemberDrawer id={member} onClose={closeMember} />}
    </Suspense>}
  </div>;
}
