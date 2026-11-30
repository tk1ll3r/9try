import { useQueryClient } from "@tanstack/react-query";
import { Bell, Flag, LayoutDashboard, RefreshCw, ScrollText, Server, ShieldCheck, Trophy, Users } from "lucide-react";
import { lazy, Suspense } from "react";
import { Navigate, NavLink, Route, Routes } from "react-router-dom";
import { useFeatures } from "../../../kernel/features";
import { t } from "../../../kernel/i18n";
import { Button } from "../../../kernel/ui/Button";
import { Card } from "../../../kernel/ui/Card";
import { adminKey, Loading } from "./parts";
import "./admin.css";

const Overview = lazy(() => import("./sections/Overview"));
const Members = lazy(() => import("./sections/Members"));
const Content = lazy(() => import("./sections/Content"));
const Push = lazy(() => import("./sections/Push"));
const Challenge = lazy(() => import("./sections/Challenge"));
const System = lazy(() => import("./sections/System"));
const Log = lazy(() => import("./sections/Log"));

const tabs = [
  { path: "", label: t("Tổng quan"), Icon: LayoutDashboard },
  { path: "members", label: t("Thành viên"), Icon: Users },
  { path: "content", label: t("Nội dung"), Icon: Flag },
  { path: "push", label: t("Thông báo"), Icon: Bell },
  { path: "challenge", label: t("Thử thách"), Icon: Trophy },
  { path: "system", label: t("Hệ thống"), Icon: Server },
  { path: "log", label: t("Nhật ký"), Icon: ScrollText },
] as const;

/**
 * The app admin's pages (/admin/…): how the app is doing, its members, what is written where everyone reads, push,
 * the challenge, the system, and a log of what admins did. Each tab loads on its own. The server refuses every part of
 * it to anyone but an app admin, so the Menu entry and this check only save others a tap. Changes to an account itself
 * (suspending it, signing it out, editing its profile) stay in the CryptoTrust console, which keeps their audit chain.
 */
export function AdminPage() {
  const features = useFeatures();
  const queries = useQueryClient();
  const allowed = features.has("app_admin");
  if (features.ready && !allowed) return <Card title={t("Quản trị")}><p className="text-sm text-[var(--muted)]">{t("Trang này chỉ dành cho quản trị viên.")}</p></Card>;

  return <div className="mx-auto max-w-6xl space-y-4">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-sm font-semibold text-[var(--muted)]">{t("Chỉ quản trị viên thấy trang này")}</p>
        <h1 className="mt-1 flex items-center gap-2 text-4xl font-black tracking-[-.045em]"><ShieldCheck size={30} aria-hidden="true" /> {t("Quản trị")}</h1>
      </div>
      <Button variant="ghost" onClick={() => void queries.invalidateQueries({ queryKey: adminKey })}><RefreshCw size={16} aria-hidden="true" /> {t("Tải lại")}</Button>
    </header>
    <nav aria-label={t("Các mục quản trị")} className="admin-tabs">
      {tabs.map(({ path, label, Icon }) => <NavLink key={path} end={path === ""} to={path ? `/admin/${path}` : "/admin"} className="admin-tab">
        <Icon size={16} aria-hidden="true" />{label}
      </NavLink>)}
    </nav>
    {!features.ready ? <Loading className="h-40" /> : <Suspense fallback={<Loading className="h-40" />}>
      <Routes>
        <Route index element={<Overview />} />
        <Route path="members" element={<Members />} />
        <Route path="content" element={<Content />} />
        <Route path="push" element={<Push />} />
        <Route path="challenge" element={<Challenge />} />
        <Route path="system" element={<System />} />
        <Route path="log" element={<Log />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
    </Suspense>}
  </div>;
}
