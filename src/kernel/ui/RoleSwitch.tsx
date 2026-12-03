import { ShieldCheck, UserRound } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { useFeatures } from "../features";
import { t } from "../i18n";
import { warmHandlers } from "../module";
import { useRegistry } from "../session";

const RETURN_KEY = "gnouht:roleReturnTo";

function readReturnTo(state: unknown, safePath: (path: string) => string): string {
  const fromState = (state as { returnTo?: unknown } | null)?.returnTo;
  if (typeof fromState === "string" && !fromState.startsWith("/admin") && !fromState.startsWith("/crypto")) {
    return safePath(fromState);
  }
  try {
    const saved = sessionStorage.getItem(RETURN_KEY);
    if (saved && !saved.startsWith("/admin") && !saved.startsWith("/crypto")) {
      return safePath(saved);
    }
  } catch {
    // Ignore restricted sessionStorage environments.
  }
  return "/";
}

export function rememberUserReturnPath(pathname: string) {
  if (pathname.startsWith("/admin") || pathname.startsWith("/crypto")) return;
  try {
    sessionStorage.setItem(RETURN_KEY, pathname || "/");
  } catch {
    // Ignore restricted sessionStorage environments.
  }
}

export function useAdminRoleAccess() {
  const features = useFeatures();
  const hasAppAdmin = features.has("app_admin");
  const hasCryptoAdmin = features.has("crypto_admin");
  return {
    ready: features.ready,
    isAdmin: hasAppAdmin || hasCryptoAdmin,
    hasAppAdmin,
    hasCryptoAdmin,
    adminHome: hasAppAdmin ? "/admin" : "/crypto",
  };
}

export interface RoleSwitchProps {
  /** Which workspace is currently active. */
  active: "user" | "admin" | "crypto";
  /** Visual surface styling: consumer app shell, /admin glass bar, or /crypto sharp SOC bar. */
  surface?: "app" | "admin" | "crypto";
  /** Full-width stacked toggle (for desktop sidebar & account menu) vs compact inline pill (for topbar). */
  layout?: "inline" | "full" | "compact";
  /** Optional callback invoked right before navigation (e.g. closing a menu/drawer). */
  onSwitch?: () => void;
  className?: string;
}

/**
 * Unified User / Admin role switcher. Rendered ONLY when the server granted `app_admin` or `crypto_admin`.
 * In User mode, the consumer app stays a clean regular-user experience; switching to Admin enters `/admin`
 * (or `/crypto` if the account holds only `crypto_admin`) and remembers the previous screen to return to.
 */
export function RoleSwitch({ active, surface = "app", layout = "inline", onSwitch, className = "" }: RoleSwitchProps) {
  const { isAdmin, adminHome } = useAdminRoleAccess();
  const { routes, safePath } = useRegistry();
  const { pathname, state } = useLocation();
  const navigate = useNavigate();

  if (!isAdmin) return null;

  const userActive = active === "user";
  const adminActive = active === "admin" || active === "crypto";
  const userTarget = readReturnTo(state, safePath);

  const goUser = () => {
    onSwitch?.();
    if (!userActive) navigate(userTarget);
  };

  const goAdmin = () => {
    rememberUserReturnPath(pathname);
    onSwitch?.();
    if (active === "user") {
      navigate(adminHome, { state: { returnTo: pathname } });
    } else if (active === "crypto" && adminHome === "/admin") {
      navigate("/admin", { state: { returnTo: userTarget } });
    }
  };

  const adminWarm = warmHandlers(routes, adminHome);
  const userWarm = warmHandlers(routes, userTarget);

  if (layout === "compact") {
    const targetLabel = userActive ? t("Chuyển vai trò sang Admin") : t("Chuyển vai trò sang User");
    return (
      <button
        type="button"
        onClick={userActive ? goAdmin : goUser}
        {...(userActive ? adminWarm : userWarm)}
        aria-label={targetLabel}
        title={targetLabel}
        className={`pressable inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-bold text-[var(--ink)] shadow-[var(--e1)] transition-colors hover:bg-[var(--soft)] ${className}`}
      >
        <ShieldCheck size={16} aria-hidden="true" className="text-[var(--accent)]" />
        <span>{userActive ? "Admin" : "User"}</span>
      </button>
    );
  }

  const shellTone =
    surface === "crypto"
      ? "rounded-[8px] border border-[var(--ops-line-strong,var(--border))] bg-[var(--ops-soft,var(--soft))] p-0.5"
      : surface === "admin"
        ? "rounded-[12px] border border-[var(--a-line)] bg-[var(--a-soft)] p-0.5"
        : "rounded-full border border-[var(--border)] bg-[var(--soft)] p-0.5 shadow-[var(--e1)]";

  const pillRadius = surface === "crypto" ? "rounded-[6px]" : surface === "admin" ? "rounded-[9px]" : "rounded-full";
  const activeLook =
    surface === "crypto"
      ? "bg-[var(--ops-accent,#0369a1)] text-[var(--ops-on-accent,#ffffff)] shadow-xs"
      : surface === "admin"
        ? "bg-[var(--a-ink)] text-[var(--a-panel)] shadow-xs"
        : "bg-[var(--ink)] text-[var(--paper)] shadow-xs";
  const idleLook =
    surface === "crypto"
      ? "text-[var(--ops-muted,var(--muted))] hover:text-[var(--ops-ink,var(--ink))]"
      : surface === "admin"
        ? "text-[var(--a-muted)] hover:text-[var(--a-ink)]"
        : "text-[var(--muted)] hover:text-[var(--ink)]";

  const buttonBase = `inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 px-3 text-xs font-bold transition-[background-color,color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] ${pillRadius} ${layout === "full" ? "flex-1" : ""}`;

  return (
    <div
      role="group"
      aria-label={t("Chuyển vai trò")}
      className={`inline-flex items-center gap-0.5 ${shellTone} ${layout === "full" ? "flex w-full" : ""} ${className}`}
    >
      <button
        type="button"
        aria-pressed={userActive}
        onClick={goUser}
        {...userWarm}
        className={`${buttonBase} ${userActive ? activeLook : idleLook}`}
      >
        <UserRound size={14} aria-hidden="true" />
        <span>User</span>
      </button>
      <button
        type="button"
        aria-pressed={adminActive}
        onClick={goAdmin}
        {...adminWarm}
        className={`${buttonBase} ${adminActive ? activeLook : idleLook}`}
      >
        <ShieldCheck size={14} aria-hidden="true" />
        <span>Admin</span>
      </button>
    </div>
  );
}
