import { useIsFetching } from "@tanstack/react-query";
import { Camera, Search, WifiOff } from "lucide-react";
import { Activity, lazy, startTransition, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useOutlet } from "react-router-dom";
import { preloadRoute, warmHandlers, type NavContribution } from "../kernel/module";
import { directory, primaryScreens } from "../kernel/navigation";
import { useNavigation, useRegistry } from "../kernel/session";
import { ErrorBoundary } from "../kernel/ui/ErrorBoundary";
import { AccountMenu } from "../modules/identity/presentation/AccountMenu";
import { t } from "../kernel/i18n";

// Opened rarely, so its dialog code stays out of the first download.
const SearchDialog = lazy(() => import("./SearchDialog").then(m => ({ default: m.SearchDialog })));
// Posting a photo: the form, and the pill that says how the upload goes, both load when first needed.
const loadComposer = () => import("../modules/moments/presentation/MomentComposer").then(m => ({ default: m.MomentComposer }));
const MomentComposer = lazy(loadComposer);
const MomentUploadPill = lazy(() => import("../modules/moments/presentation/UploadPill").then(m => ({ default: m.MomentUploadPill })));
/** The name of the event uploads.ts sends when a photo starts on its way (kept here so the shell does not load that file). */
const momentUploadEvent = "gnouht:moment-upload";
/** Downloads the form and starts the photo worker, so both are ready when the camera comes back. */
const warmCapture = () => {
  void loadComposer().catch(() => undefined);
  void import("../kernel/image").then(m => m.warmImageEncoder()).catch(() => undefined);
};

const isAt = (pathname: string, to: string) => to === "/" ? pathname === "/" : pathname === to || pathname.startsWith(`${to}/`);

/**
 * The screens of the bottom bar stay alive once opened (React's <Activity>): going back to one shows it
 * as it was, scrolled where it was, with no loading and no new request for what it already shows. A
 * screen under a tab's address (a conversation under /chat) is drawn in that tab's place. Mode's own
 * children (/moments, /friends) are separate screens. Hidden screens keep their state but run no effects.
 */
const keptTabOf = (pathname: string, tabs: readonly string[]) => tabs.find(to => to === "/" ? pathname === "/" : isAt(pathname, to)) ?? null;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const mobileMedia = typeof window === "undefined" ? null : window.matchMedia("(max-width: 1023px)");
const subscribeMobile = (cb: () => void) => {
  mobileMedia?.addEventListener("change", cb);
  return () => { mobileMedia?.removeEventListener("change", cb); };
};
const isMobileViewport = () => mobileMedia?.matches ?? false;

function Brand() {
  return (
    <div className="flex items-center gap-3">
      <div className="grid size-10 place-items-center rounded-2xl bg-[image:var(--accent-gradient)] font-black text-white shadow-[0_8px_20px_-6px_rgb(225_29_72/.45)]">G</div>
      <div>
        <b>Gnouht Together</b>
        <p className="text-xs text-[var(--muted)]">{t("Mình gặp nhau nhé.")}</p>
      </div>
    </div>
  );
}

/**
 * The thin bar at the top while a screen's first data is on the way. A refresh of data the screen already shows stays
 * quiet. On its own, so that each request that starts or ends draws this bar again, not the whole shell and its links.
 */
function LoadingBar() {
  const fetching = useIsFetching({ predicate: query => query.state.data === undefined });
  return fetching > 0 ? <div className="loading-bar" aria-hidden /> : null;
}

/** What a screen shows while its code is on the way. */
function PageSkeleton() {
  return <div role="status" aria-label={t("Đang tải trang")} className="space-y-5">
    <div className="skeleton h-5 w-40" /><div className="skeleton h-12 w-3/4" /><div className="skeleton h-44" /><div className="skeleton h-32" />
  </div>;
}

/**
 * Navigation comes from the modules. A phone's bar opens on Mode (the photos, then the feed under them),
 * then the calendar, chat, and the Menu. The middle control is not a screen: it opens the photo form, camera
 * or an existing picture.
 * Child tabs also stay under their parent; the bell and account screens keep their fixed buttons
 * in the top right corner.
 */
/** Fields that bring up the on-screen keyboard. */
const typedField = 'input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="url"], input[type="tel"], input[type="password"], input[type="number"], textarea, [contenteditable="true"], [contenteditable=""]';

export function AppShell() {
  const [online, setOnline] = useState(navigator.onLine);
  const [searching, setSearching] = useState(false);
  // The camera of the bottom bar: the file field is always there, so a tap can open the camera at once
  // (a page may open it only from the tap itself); the form follows with the picture.
  const cameraField = useRef<HTMLInputElement>(null);
  const [captured, setCaptured] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  useEffect(() => {
    const on = () => setUploading(true);
    window.addEventListener(momentUploadEvent, on);
    return () => window.removeEventListener(momentUploadEvent, on);
  }, []);
  const { modules, routes } = useRegistry();
  const navigation = useNavigation();
  const { pathname } = useLocation();
  const isMobile = useSyncExternalStore(subscribeMobile, isMobileViewport, () => false);
  const inChatRoom = isMobile && pathname.startsWith("/chat/") && pathname !== "/chat";

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    const key = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") { event.preventDefault(); setSearching(true); }
    };
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      window.removeEventListener("keydown", key);
    };
  }, []);

  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const shell = useRef<HTMLDivElement>(null);
  const bottomBar = useRef<HTMLElement>(null);

  // The phone's bottom bar stays docked at the bottom edge; it steps aside only while the keyboard is up.
  // Also tracks visualViewport height & offsetTop so a full-screen mobile chat stays pinned between the
  // status bar and the software keyboard on iOS Safari / PWA (no jump to top, no void above keyboard).
  useEffect(() => {
    const viewport = window.visualViewport;
    let raf = 0;
    let closeTimer = 0;

    const typing = () => window.innerWidth < 1024 && !!document.activeElement?.matches(typedField);
    const chatOpen = () => inChatRoom;
    // iOS 26 (Safari and the app on the home screen): once the keyboard has gone, the visible part of the screen can
    // stay where the keyboard left it (visualViewport.offsetTop above 0, or the whole screen still shorter), and the
    // bottom bar floats in the middle of the page until the app is closed. No scroll or listener puts it back; making
    // WebKit measure the screen again does: the shell is taken out of the layout and put back in the same task (read in
    // between, so nothing is painted without it), and the page is scrolled back to where it was. A few tries at most.
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
    let fullHeight = window.innerHeight;
    let width = window.innerWidth;
    let healedAt = 0;
    let heals = 0;
    let healTimer = 0;
    const stuck = () => !!viewport && viewport.scale <= 1.01 && !typing() && !chatOpen()
      && (viewport.offsetTop > 1 || (standalone && fullHeight - window.innerHeight > 100));
    const heal = () => {
      if (!stuck() || heals >= 3 || Date.now() - healedAt < 800) return;
      healedAt = Date.now();
      heals += 1;
      const x = window.scrollX, y = window.scrollY;
      for (const element of [shell.current, bottomBar.current]) {
        if (!element) continue;
        element.style.display = "none";
        void element.offsetHeight;
        element.style.display = "";
      }
      window.scrollTo(x, y);
      scheduleSync();
    };
    const healSoon = (delay = 150) => { window.clearTimeout(healTimer); healTimer = window.setTimeout(heal, delay); };
    const syncViewport = () => {
      raf = 0;
      const root = document.documentElement.style;
      if (viewport) {
        if (viewport.scale > 1.01) return;
        if (Math.abs(window.innerWidth - width) > 1) { width = window.innerWidth; fullHeight = window.innerHeight; heals = 0; }
        if (!typing()) fullHeight = Math.max(fullHeight, window.innerHeight);
        const covered = window.innerHeight - viewport.height;
        const shrunk = covered > 80;
        root.setProperty("--visual-viewport-height", `${Math.round(viewport.height)}px`);
        root.setProperty("--visual-viewport-top", `${Math.max(0, Math.round(viewport.offsetTop))}px`);
        if (chatOpen() && window.scrollY !== 0) window.scrollTo(0, 0);
        if (typing()) {
          window.clearTimeout(closeTimer);
          setKeyboardOpen(true);
        } else if (!shrunk) {
          // Only reveal the fixed bottom tab bar once the keyboard has actually finished dismissing,
          // preventing iOS WebKit from painting it frozen mid-screen during the dismiss animation.
          window.clearTimeout(closeTimer);
          setKeyboardOpen(false);
          // Safari can leave the page scrolled after the keyboard goes. Put it back now, not while the keyboard is up.
          if (window.scrollY !== 0 && chatOpen()) window.scrollTo(0, 0);
          if (stuck()) healSoon();
        }
      } else {
        root.setProperty("--visual-viewport-height", `${window.innerHeight}px`);
        root.setProperty("--visual-viewport-top", "0px");
        setKeyboardOpen(typing());
      }
    };
    const scheduleSync = () => {
      if (!raf) raf = window.requestAnimationFrame(syncViewport);
    };

    // Only a field that is typed into opens the keyboard. A radio, a checkbox or a date does not: hiding
    // the bars for them moved the screen under the finger, and the tap landed on something else.
    const onFocusIn = (e: FocusEvent) => {
      if (window.innerWidth < 1024 && e.target instanceof Element && e.target.matches(typedField)) {
        window.clearTimeout(closeTimer);
        window.clearTimeout(healTimer);
        heals = 0;
        setKeyboardOpen(true);
        if (chatOpen() && window.scrollY !== 0) window.scrollTo(0, 0);
        scheduleSync();
      }
    };

    // The keyboard is going. The bar comes back once it has gone: brought back while the screen is still short, iOS
    // lays it out there and leaves it floating. A browser whose visible part never gets shorter (some Android modes)
    // has it back after 320ms; one where it stays short for no reason, after 1.2s at most.
    const onFocusOut = () => {
      window.clearTimeout(closeTimer);
      const started = Date.now();
      const settle = () => {
        if (typing()) return;
        const short = !!viewport && viewport.scale <= 1.01 && window.innerHeight - viewport.height > 80;
        if (short && Date.now() - started < 1_200) { closeTimer = window.setTimeout(settle, 120); return; }
        setKeyboardOpen(false);
        scheduleSync();
        healSoon();
      };
      closeTimer = window.setTimeout(settle, 320);
    };
    const onShown = () => { if (document.visibilityState === "visible") { scheduleSync(); healSoon(300); } };

    syncViewport();
    if (viewport) {
      viewport.addEventListener("resize", scheduleSync);
      viewport.addEventListener("scroll", scheduleSync);
    }
    window.addEventListener("resize", scheduleSync);
    window.addEventListener("orientationchange", scheduleSync);
    window.addEventListener("focusin", onFocusIn);
    window.addEventListener("focusout", onFocusOut);
    document.addEventListener("visibilitychange", onShown);

    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.clearTimeout(closeTimer);
      window.clearTimeout(healTimer);
      document.removeEventListener("visibilitychange", onShown);
      if (viewport) {
        viewport.removeEventListener("resize", scheduleSync);
        viewport.removeEventListener("scroll", scheduleSync);
      }
      window.removeEventListener("resize", scheduleSync);
      window.removeEventListener("orientationchange", scheduleSync);
      window.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("focusout", onFocusOut);
    };
  }, [inChatRoom]);

  // The current screen is the one whose path is the longest prefix of the address.
  const current = navigation.filter(item => isAt(pathname, item.to)).sort((a, b) => b.to.length - a.to.length)[0];
  // A screen with a `parent` is a tab on that parent's screen, in a strip above the page.
  const parentOf = (item: NavContribution) => navigation.find(other => other.to === item.parent && other !== item);
  const section = current && (parentOf(current) ?? current);
  const family = section ? [section, ...navigation.filter(item => item !== section && parentOf(item) === section)] : [];
  const primary = primaryScreens(navigation);
  const bell = navigation.find(item => item.tab === "inbox" && !parentOf(item));
  // CryptoTrust is a separate admin workspace, so make its switch visible in the app header
  // instead of hiding it among personal account screens.
  const cryptoAdmin = navigation.find(item => item.to === "/crypto");
  const mine = navigation.filter(item => item.tab === "me" && item.to !== "/crypto");
  // The sidebar: the screens of the bottom bar, then the others that stand on their own, then the Menu.
  const others = directory(navigation).flatMap(part => part.items).filter(item => !parentOf(item) && item.primary === undefined && item.tab !== "inbox" && item.tab !== "me");
  const side = [...primary.filter(item => item.tab !== "menu"), ...others, ...primary.filter(item => item.tab === "menu")];
  // The lit tab of the bottom bar: the screen's own, or the Menu for a screen that is reached through it.
  const lit = !section || section.tab === "inbox" || section.tab === "me" ? undefined : section.primary !== undefined ? section : primary.find(item => item.tab === "menu");
  const litIndex = lit ? primary.indexOf(lit) : -1;
  const navigate = useNavigate();
  // A press on a tab: the screen it opens is kept, so the move is a transition that never shows a blank
  // page. The direction of the slide comes from where the tab stands in the bar.
  const goTab = (event: MouseEvent<HTMLAnchorElement>, to: string) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    // A press on the tab of the screen that is already open goes back to its top: the home screen is long.
    if (pathname === to) {
      window.scrollTo({ top: 0, left: 0, behavior: reducedMotion() ? "instant" : "smooth" });
      return;
    }
    startTransition(() => navigate(to));
  };

  // Kept screens: the element each bottom-bar screen showed last, by the tab's address.
  const outlet = useOutlet();
  const tabs = primary.map(item => item.to);
  const keptTab = keptTabOf(pathname, tabs);
  const kept = useRef(new Map<string, ReactNode>());
  if (keptTab && outlet) kept.current.set(keptTab, outlet);

  // Where each screen was scrolled to, so going back to a kept one lands where the person left it.
  const scrolled = useRef(new Map<string, number>());
  const place = useRef<string>(pathname);
  useEffect(() => {
    let frame = 0;
    const remember = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; scrolled.current.set(place.current, window.scrollY); });
    };
    window.addEventListener("scroll", remember, { passive: true });
    return () => { window.removeEventListener("scroll", remember); cancelAnimationFrame(frame); };
  }, [inChatRoom]);

  // A new screen comes in before it is painted: at its old place if it was kept, at its top otherwise,
  // then slides in from the side of its tab (or rises, for any other screen). Only the screen that comes
  // in moves, with transform and opacity, so a long page costs no more than a short one.
  const slot = useRef<HTMLDivElement>(null);
  const previous = useRef<{ path: string; tab: string | null }>({ path: pathname, tab: keptTab });
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = { path: pathname, tab: keptTab };
    place.current = pathname;
    if (from.path === pathname) return;
    const sameTab = !!keptTab && from.tab === keptTab;
    // Within one kept screen (a conversation opened from the list) the screen moves by itself.
    if (!sameTab) window.scrollTo({ top: keptTab && pathname === keptTab ? scrolled.current.get(pathname) ?? 0 : 0, left: 0, behavior: "instant" });
    const panel = slot.current?.querySelector<HTMLElement>(":scope > [data-page]:not([hidden])");
    if (sameTab || !panel || reducedMotion() || typeof panel.animate !== "function") return;
    const fromIndex = from.tab ? tabs.indexOf(from.tab) : -1;
    const toIndex = keptTab ? tabs.indexOf(keptTab) : -1;
    const side = fromIndex >= 0 && toIndex >= 0 ? Math.sign(toIndex - fromIndex) : 0;
    if (typeof panel.getAnimations === "function") panel.getAnimations().forEach(anim => anim.cancel());
    panel.animate(side
      ? [{ opacity: 0, transform: `translate3d(${side * 18}px, 0, 0)` }, { opacity: 1, transform: "none" }]
      : [{ opacity: 0, transform: "translate3d(0, 10px, 0)" }, { opacity: 1, transform: "none" }],
      { duration: side ? 220 : 240, easing: "cubic-bezier(.22, 1, .36, 1)" });
  }, [pathname, keptTab]);
  // Wait until the opening screen has painted and settled before gently warming other bottom-bar routes.
  // Camera/composer (`warmCapture`) already warms on pointer-down while the OS picker opens, so it stays off boot.
  useEffect(() => {
    if (typeof navigator !== "undefined") {
      const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
      if (conn?.saveData || conn?.effectiveType === "2g" || conn?.effectiveType === "slow-2g") return;
    }
    let idleId: number | undefined;
    const warm = () => {
      for (const item of primaryScreens(navigation)) {
        if (item.to !== pathname) preloadRoute(routes, item.to);
      }
    };
    const timer = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === "function") {
        idleId = window.requestIdleCallback(warm, { timeout: 3000 });
      } else {
        warm();
      }
    }, 3500);
    return () => {
      window.clearTimeout(timer);
      if (idleId !== undefined && typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(idleId);
    };
  }, [navigation, routes]);

  return (
    <>
    <div ref={shell} className="relative min-h-dvh w-full max-w-full overflow-x-clip bg-[var(--paper)] text-[var(--ink)]">
      {/* Soft radial-gradient aurora tinted by the current Mode; static on phones & weak devices. */}
      <div className="aurora" aria-hidden="true"><i /><i /><i /></div>
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[70] focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-xl focus:border focus:border-[var(--border)] focus:bg-[var(--surface)] focus:px-4 focus:text-sm focus:font-bold focus:text-[var(--ink)] focus:shadow-[var(--e2)]">
        {t("Bỏ qua tới nội dung chính")}
      </a>
      <LoadingBar />
      {!online && (
        <div style={{ paddingTop: "max(0.5rem, env(safe-area-inset-top, 0px))" }} className="animate-slide-up fixed inset-x-0 top-0 z-50 flex items-center justify-center gap-2 bg-amber-300 px-4 pb-2 text-sm font-semibold text-amber-950">
          <WifiOff size={16} aria-hidden="true" /> {t("Đang ngoại tuyến. Dữ liệu riêng tư mới sẽ không được đồng bộ cho tới khi có mạng.")}
        </div>
      )}

      <aside className="fixed inset-y-0 left-0 z-10 hidden w-64 overflow-y-auto border-r border-[var(--border)] bg-[color-mix(in_srgb,var(--surface)_88%,transparent)] p-5 backdrop-blur-md lg:block">
        <Brand />
        {cryptoAdmin && <Link to={cryptoAdmin.to} state={{ returnTo: pathname }} {...warmHandlers(routes, cryptoAdmin.to)}
          aria-label={t("Chuyển sang CryptoTrust")}
          className="mt-5 flex min-h-16 items-center gap-3 rounded-[var(--r-md)] border border-[var(--ops-line)] bg-[var(--ops-bg)] px-3 py-2.5 text-[var(--ops-ink)] shadow-[var(--e1)] transition-colors hover:bg-[var(--ops-card)]">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--ops-ok)] text-[var(--ops-bg)]"><cryptoAdmin.icon size={19} aria-hidden="true" /></span>
          <span className="min-w-0"><b className="block truncate text-sm">{t("Chuyển sang CryptoTrust")}</b><small className="block text-xs text-[var(--ops-muted)]">{t("Không gian quản trị · Topic 09")}</small></span>
        </Link>}
        <button type="button" onClick={() => setSearching(true)} className="pressable mt-6 flex min-h-11 w-full items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--soft)] px-3 text-sm text-[var(--muted)]">
          <Search size={17} aria-hidden="true" /> {t("Tìm kiếm")} <kbd className="ml-auto hidden text-xs pointer-fine:inline">Ctrl K</kbd>
        </button>
        <nav aria-label={t("Điều hướng chính")} className="mt-5 space-y-1">
          {side.map((item, index) => (
            <Link key={item.to} to={item.to} {...warmHandlers(routes, item.to)} aria-current={item === current ? "page" : item === section ? "true" : undefined}
              className={`flex min-h-12 items-center gap-3 rounded-2xl px-3 text-sm font-semibold transition-[background-color,color,transform] duration-200 ease-[var(--ease-out)] ${index === primary.length - 1 ? "mt-3" : ""} ${item === section ? "bg-[color-mix(in_srgb,var(--accent)_13%,transparent)] text-[var(--lime-strong)]" : "text-[var(--muted)] hover:translate-x-1 hover:bg-[var(--soft)]"}`}>
              <span className="relative"><item.icon size={19} aria-hidden="true" />{item.badge && <item.badge />}</span>
              {item.label}
            </Link>
          ))}
        </nav>
      </aside>

      <main id="main-content" data-keyboard={keyboardOpen ? "true" : undefined} data-chat-room={inChatRoom ? "true" : undefined} className="app-main relative z-[1] mx-auto min-h-dvh max-w-6xl lg:ml-64">
        {/* One bar for every screen size. A phone has search, the bell and the account on its first row and
            the tabs of the current screen under it. A desktop has those tabs on the left. */}
        {/* The top bar stays while someone types on a page: taking it away moved the field up under the finger as the
            keyboard came (140px on the profile). Only an open chat, which fills the screen, goes without it. */}
        <div className={`shell-top mb-4 flex flex-wrap items-center gap-x-2 gap-y-3 ${inChatRoom ? "hidden lg:flex" : ""}`}>
          <button type="button" onClick={() => setSearching(true)} aria-label={t("Tìm kiếm")} className="pressable order-1 flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 text-sm text-[var(--muted)] shadow-[var(--e1)] lg:hidden"><Search size={17} className="shrink-0" aria-hidden /> <span className="truncate">{t("Tìm kiếm")}</span></button>
          <div className="order-2 flex shrink-0 items-center gap-2 lg:order-3 lg:ml-auto">
            {cryptoAdmin && (
              <Link to={cryptoAdmin.to} state={{ returnTo: pathname }} {...warmHandlers(routes, cryptoAdmin.to)}
                aria-label={t("Chuyển sang CryptoTrust")} title={t("Không gian quản trị · Topic 09")}
                aria-current={pathname.startsWith("/crypto") ? "page" : undefined}
                className={`pressable inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-full border px-0 text-sm font-semibold shadow-[var(--e1)] transition sm:px-3.5 ${pathname.startsWith("/crypto") ? "border-[var(--ops-ok)] bg-[var(--ops-bg)] text-[var(--ops-ink)]" : "border-[var(--ops-line)] bg-[var(--ops-bg)] text-[var(--ops-ink)] hover:bg-[var(--ops-card)]"}`}>
                <cryptoAdmin.icon size={18} aria-hidden="true" />
                {/* On a phone the shield alone, so the search field keeps its width. */}
                <span className="hidden text-left leading-tight sm:block"><b className="block">CryptoTrust · Admin</b><small className="block text-xs font-medium opacity-75">Topic 09 workspace</small></span>
              </Link>
            )}
            {bell && (
              <Link to={bell.to} {...warmHandlers(routes, bell.to)} aria-label={bell.label} aria-current={section?.tab === "inbox" ? "page" : undefined}
                className={`pressable grid size-11 min-h-11 min-w-11 shrink-0 place-items-center rounded-full shadow-[var(--e1)] ${section?.tab === "inbox" ? "bg-[var(--ink)] text-[var(--paper)]" : "border border-[var(--border)] bg-[var(--surface)] text-[var(--ink)]"}`}>
                <span className="relative"><bell.icon size={20} aria-hidden="true" />{bell.badge && <bell.badge />}</span>
              </Link>
            )}
            <AccountMenu items={mine} cryptoWorkspace={cryptoAdmin} active={section?.tab === "me"} />
          </div>
          <div className="order-3 w-full empty:hidden">{modules.map(({ id, indicator: Indicator }) => Indicator && <Indicator key={id} />)}</div>
          {/* Child screens stay grouped under their parent page. */}
          {/* Not on Mode (owner, 2026-11-20): its screen links to everyone's board and to the photos itself,
              and those two lead back with "Về Mode". */}
          {family.length > 1 && section?.to !== "/" && (
            <nav aria-label={t("Trong màn này")} className="shell-tabs shell-tabs-scroll order-4 w-full max-w-full overflow-x-auto sm:w-auto lg:order-1">
              {family.map(item => (
                <Link key={item.to} to={item.to} {...warmHandlers(routes, item.to)} aria-current={item === current ? "page" : undefined}
                  onClick={event => { if (!event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) { event.preventDefault(); if (pathname !== item.to) startTransition(() => navigate(item.to)); } }}
                  className="shell-tab">
                  <span className="relative"><item.icon size={16} aria-hidden />{item !== section && item.badge && <item.badge />}</span> {item.label}
                </Link>
              ))}
            </nav>
          )}
        </div>
        {/* The shell stays while a screen's code loads. A press on its link has usually started that download already. */}
        <div ref={slot} className="page-slot">
          {[...kept.current].map(([to, element]) => (
            <div key={to} data-page={to} hidden={to !== keptTab}>
              <Activity mode={to === keptTab ? "visible" : "hidden"}>
                <ErrorBoundary compact resetKey={pathname}>
                  <Suspense fallback={<PageSkeleton />}>{element}</Suspense>
                </ErrorBoundary>
              </Activity>
            </div>
          ))}
          {!keptTab && (
            <div key={pathname.split("/")[1] || "/"} data-page="">
              <ErrorBoundary compact resetKey={pathname}>
                <Suspense fallback={<PageSkeleton />}>{outlet}</Suspense>
              </ErrorBoundary>
            </div>
          )}
        </div>
      </main>

      {searching && <Suspense fallback={null}><SearchDialog open onOpenChange={setSearching} /></Suspense>}
      <input ref={cameraField} type="file" accept="image/*" capture="environment" tabIndex={-1} aria-hidden className="sr-only"
        onChange={event => { const picked = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (picked) setCaptured(picked); }} />
      {captured && <Suspense fallback={null}><MomentComposer open file={captured} returnFocusId="nav-post-photo" onOpenChange={open => { if (!open) setCaptured(null); }} /></Suspense>}
      {uploading && <Suspense fallback={null}><MomentUploadPill /></Suspense>}
    </div>

      <nav ref={bottomBar} aria-label={t("Điều hướng chính")} style={{ gridTemplateColumns: `repeat(${primary.length + 1}, minmax(0, 1fr))` }}
        data-hidden={keyboardOpen || inChatRoom || undefined}
        className="app-mobile-nav glass-bar z-40 grid lg:hidden">
        {/* One soft pill slides under the current tab. The camera orb sits after the second tab, so the pill skips that column. */}
        <span aria-hidden className="nav-glow" style={{ width: `calc((100% - .75rem) / ${primary.length + 1})`, transform: `translateX(${(litIndex < 0 ? 0 : litIndex >= 2 ? litIndex + 1 : litIndex) * 100}%)`, opacity: litIndex < 0 ? 0 : 1 }} />
        {primary.flatMap((item, index) => {
          const active = item === lit;
          const tab = (
            <Link key={item.to} to={item.to} {...warmHandlers(routes, item.to)} onClick={event => goTab(event, item.to)} aria-current={item === current ? "page" : active ? "true" : undefined}
              data-active={active} data-dense className="nav-tab max-[359px]:text-[11px] max-[359px]:tracking-tight">
              <span className="nav-tab-icon">
                <item.icon size={22} aria-hidden="true" />{item.badge && <item.badge />}
              </span>
              <span>{item.label}</span>
            </Link>
          );
          if (index !== 2) return [tab];
          return [
            // The camera opens at once; the form follows with the picture in it.
            <button key="post-photo" id="nav-post-photo" type="button" onPointerDown={warmCapture} onClick={() => { warmCapture(); cameraField.current?.click(); }} aria-label={t("Chụp ảnh và đăng khoảnh khắc")} className="nav-tab nav-photo">
              <span className="nav-photo-block"><Camera size={24} strokeWidth={2.25} aria-hidden /></span>
            </button>,
            tab,
          ];
        })}
      </nav>
    </>
  );
}
