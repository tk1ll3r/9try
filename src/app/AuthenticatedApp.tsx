import { lazy, Suspense } from "react";
import { useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "../kernel/auth";
import { isInstalled } from "../kernel/install";
import { isPlainPath } from "../kernel/module";
import { t } from "../kernel/i18n";

function lazyWithRetry<T extends React.ComponentType<any>>(importer: () => Promise<{ default: T }>) {
  return lazy(async () => {
    try {
      return await importer();
    } catch {
      await new Promise(resolve => setTimeout(resolve, 150));
      return await importer();
    }
  });
}

// The sign-in screen and landing page stay out of a returning signed-in user's download.
const AuthPage = lazyWithRetry(() => import("../modules/identity/presentation/AuthPage").then(m => ({ default: m.AuthPage })));
const SignedInApp = lazyWithRetry(() => import("./SignedInApp"));
const LandingPage = lazyWithRetry(() => import("./landing/LandingPage"));
const LegalPage = lazyWithRetry(() => import("./landing/LegalPage"));

export default function AuthenticatedApp() { return <AuthProvider><AppRoutes /></AuthProvider>; }
function AppRoutes() {
  const { user, loading, failed } = useAuth();
  const { pathname, state } = useLocation();
  const waiting = <div role="status" className="grid min-h-dvh place-items-center">{t("Đang kiểm tra đăng nhập…")}</div>;
  // The privacy policy and the terms are for anyone, signed in or not, and do not wait for sign-in.
  if (pathname === "/privacy" || pathname === "/terms") return <Suspense fallback={waiting}><LegalPage page={pathname === "/privacy" ? "privacy" : "terms"} /></Suspense>;
  if (loading) return waiting;
  if (!user) {
    // The path goes into the emailed link, so only a plain in-app path is passed on. Whether it is a real
    // route is checked after sign-in, when the modules are loaded. The landing page hands on the path it
    // was shown at when its sign-in button is pressed.
    const from = pathname === "/login" ? (state as { from?: unknown } | null)?.from : pathname;
    const returnPath = typeof from === "string" && from !== "/login" && isPlainPath(from) ? from : "/";
    // A visitor is first told what the app is, whatever address brought them: an invitation's link is
    // where a newcomer most often arrives. Sign-in is one press away, at /login. Whoever opens the
    // installed app, or comes back from a sign-in that did not work, already knows the app and goes
    // straight to sign-in, where the failure is explained.
    if (pathname !== "/login" && !pathname.startsWith("/crypto") && !isInstalled() && !failed) return <Suspense fallback={waiting}><LandingPage /></Suspense>;
    return <Suspense fallback={waiting}><AuthPage returnPath={returnPath} /></Suspense>;
  }
  return <Suspense fallback={waiting}><SignedInApp userId={user.id} /></Suspense>;
}
