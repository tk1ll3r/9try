import { useQuery } from "@tanstack/react-query";
import "@fontsource/fira-sans/400.css";
import "@fontsource/fira-sans/500.css";
import "@fontsource/fira-sans/600.css";
import "@fontsource/fira-sans/700.css";
import "@fontsource/fira-code/400.css";
import "./ops.css";
import { ChevronDown, FilePlus2, FlaskConical, KeyRound, Lock, ScrollText, Shield, ShieldCheck, Sparkles, Zap } from "lucide-react";
import { lazy, Suspense, use, useCallback, useState } from "react";
import { Link, Navigate, NavLink, useLocation, useNavigate } from "react-router-dom";
import { useFeatures } from "../../../kernel/features";
import { useModule, useRegistry } from "../../../kernel/session";
import { useProfile } from "../../identity";
import { cryptoModule } from "../crypto.module";
import { SectionGlyph } from "./CryptoGlyphs";
import { useSweep } from "./live";
import { aliasOf, groups, pathOf, sectionAt, sections, type GroupId } from "./sections";
import { StatusBar } from "./StatusBar";
import { key, Loading } from "./ui";

const GraphidyCanvas = lazy(() => import("./GraphidyCanvas"));

// The frame of the CryptoTrust console: the title and live status, the modular Cyber Lab navigation
// built from the 4 module blocks (Demo, Monitor, Control, Report), and the active section workspace.

const MODULE_META: Record<GroupId, { code: string; title: string }> = {
  demo: { code: "MOD 01", title: "Demo & Sandbox" },
  monitor: { code: "MOD 02", title: "Monitor & SIEM" },
  control: { code: "MOD 03", title: "Control Vault" },
  report: { code: "MOD 04", title: "Report & Evidence" },
};

const tabClass = (active: boolean) =>
  `inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 text-xs font-bold transition-[transform,box-shadow,background-color,border-color,color] duration-150 ${
    active
      ? "border-2 border-[var(--edge)] bg-[var(--brand)] text-[var(--on-brand)] shadow-[3px_3px_0_var(--edge)] -translate-x-0.5 -translate-y-0.5"
      : "border-2 border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:border-[var(--muted)] hover:text-[var(--ink)] hover:shadow-[2px_2px_0_var(--edge)] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0 active:translate-y-0 active:shadow-none"
  }`;

const groupTabClass = (active: boolean) =>
  `inline-flex min-h-[3.25rem] min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2 py-1.5 text-xs font-bold transition-[transform,box-shadow,background-color,border-color,color] duration-150 min-[360px]:flex-col min-[360px]:gap-1 min-[360px]:px-1 sm:min-h-11 sm:flex-row sm:gap-1.5 sm:px-2.5 ${
    active
      ? "border-2 border-[var(--edge)] bg-[var(--brand)] text-[var(--on-brand)] shadow-[3px_3px_0_var(--edge)] -translate-x-0.5 -translate-y-0.5"
      : "border-2 border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:border-[var(--muted)] hover:text-[var(--ink)] hover:shadow-[2px_2px_0_var(--edge)] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0 active:translate-y-0 active:shadow-none"
  }`;

function Count({ value, tone }: { value: number | undefined; tone: "red" | "amber" }) {
  if (!value) return null;
  return (
    <span
      data-dense
      className={`min-w-5 rounded-full border border-[var(--edge)] px-1.5 text-center text-xs font-black leading-5 shadow-[1px_1px_0_var(--edge)] ${
        tone === "red" ? "bg-red-700 text-white" : "bg-amber-400 text-slate-950"
      }`}
      aria-label={`${value} need attention`}
    >
      {value}
    </span>
  );
}

const NODE_SECTIONS: Record<string, string> = {
  gateway: "/crypto/telemetry",
  policy: "/crypto/guard",
  dpop: "/crypto/access",
  siem: "/crypto/detections",
  ed25519: "/crypto/keys",
  audit: "/crypto/audit",
  vector: "/crypto/experiments",
};

const SECTION_NODES: Record<string, string> = {
  telemetry: "gateway",
  guard: "policy",
  access: "dpop",
  detections: "siem",
  keys: "ed25519",
  audit: "audit",
  experiments: "vector",
};

const SHOW_GRAPH_KEY = "cryptotrust:showGraph";

export function CryptoConsole() {
  // The client's code arrives with the console; the route's Suspense shows the loading state meanwhile.
  const api = use(useModule(cryptoModule).load());
  const features = useFeatures();
  const { pathname, state } = useLocation();
  const navigate = useNavigate();
  const registry = useRegistry();
  const profile = useProfile();
  const admin = features.ready && features.has("crypto_admin");
  const current = sectionAt(pathname);
  const requestedReturn = (state as { returnTo?: unknown } | null)?.returnTo;
  const returnTo = typeof requestedReturn === "string" && !requestedReturn.startsWith("/crypto")
    ? registry.safePath(requestedReturn)
    : "/";
  const adminName = profile.data?.username || "admin";
  const [showGraph, setShowGraph] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(SHOW_GRAPH_KEY) === "true";
    } catch {
      return false;
    }
  });

  // All 4 Cyber Lab Module groups default to open so all 15 NavLinks are rendered & accessible on load.
  const [openGroups, setOpenGroups] = useState<Record<GroupId, boolean>>({
    demo: true,
    monitor: true,
    control: true,
    report: true,
  });

  const toggleGroup = (id: GroupId) => {
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleGraph = () => {
    setShowGraph(prev => {
      const next = !prev;
      try {
        sessionStorage.setItem(SHOW_GRAPH_KEY, String(next));
      } catch {
        // Ignore sessionStorage restrictions
      }
      return next;
    });
  };

  const handleSelectNode = useCallback((nodeId: string | null) => {
    if (nodeId && NODE_SECTIONS[nodeId]) {
      navigate(NODE_SECTIONS[nodeId]);
    }
  }, [navigate]);

  // Shared with the status bar and the sections through the query cache.
  const overview = useQuery({ queryKey: key("overview"), queryFn: () => api.overview(), enabled: admin });
  const guard = useQuery({ queryKey: key("guard"), queryFn: () => api.guard(), enabled: admin });
  useSweep(api, admin);
  const openDetections = overview.data?.detections?.open ?? overview.data?.open_detections;
  const counts: Record<string, { value: number | undefined; tone: "red" | "amber" }> = {
    detections: { value: openDetections, tone: overview.data?.detections?.critical_open ? "red" : "amber" },
    guard: { value: guard.data?.items.length, tone: "amber" },
  };

  // The console does not exist for an account without the admin role: the address leads home. The
  // gateway and the database refuse such an account anyway; this only keeps the page out of sight.
  if (features.ready && !features.has("crypto_admin")) return <Navigate to="/" replace />;
  const moved = aliasOf(pathname);
  if (moved) return <Navigate to={moved} replace />;

  const currentModule = MODULE_META[current.group];

  // The ops look (design-system/9try/pages/crypto-console.md): always dark, its own tokens and fonts.
  return <main data-surface="ops" data-theme="dark" className="min-h-dvh bg-[var(--paper)] px-4 py-5 text-[var(--ink)] sm:px-6 sm:py-7 lg:px-8">
    <div className="mx-auto w-full max-w-7xl space-y-5">
    <header className="relative rounded-2xl border-2 border-[var(--border)] bg-[var(--console-header)] p-4 text-[var(--ink)] shadow-[4px_4px_0_var(--edge)] sm:p-5">
      <div className="relative flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="ops-avatar-ring grid size-12 shrink-0 place-items-center rounded-2xl border-2 border-[var(--edge)] bg-[var(--paper)] text-[var(--ok)] shadow-[3px_3px_0_var(--edge)]">
            <SectionGlyph id="overview" size={26} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--edge)] bg-[var(--surface)] px-2.5 py-0.5 text-xs font-bold text-[var(--ink)] shadow-[1px_1px_0_var(--edge)]">
                <span className="size-2 rounded-full bg-[var(--ok)]" aria-hidden />
                admin @{adminName}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--muted)]">
                <ShieldCheck size={14} className="text-[var(--ok)]" aria-hidden />
                <span>Zero-Trust Cyber Lab</span>
              </span>
            </div>
            <h1 className="mt-1 text-xl font-black tracking-tight sm:text-2xl">CryptoTrust Gateway</h1>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/crypto/evidence?tab=record"
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border-2 border-[var(--edge)] bg-[var(--ok)] px-3.5 text-xs font-bold text-[var(--on-ok)] shadow-[2px_2px_0_var(--edge)] transition-[transform,box-shadow,background-color] hover:shadow-[3px_3px_0_var(--edge)] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0 active:translate-y-0 active:shadow-none"
          >
            <FilePlus2 size={14} aria-hidden />
            <span>Log evidence</span>
          </Link>
          <button
            type="button"
            onClick={toggleGraph}
            aria-expanded={showGraph}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border-2 border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-bold text-[var(--ink)] shadow-[2px_2px_0_var(--edge)] transition-[transform,box-shadow,border-color] hover:border-[var(--muted)] hover:shadow-[3px_3px_0_var(--edge)] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0 active:translate-y-0 active:shadow-none"
          >
            <Sparkles size={14} className={showGraph ? "text-[var(--cyan)]" : "text-[var(--muted)]"} aria-hidden />
            <span>{showGraph ? "Hide map" : "Trust map"}</span>
          </button>
          <Link to={returnTo} className="inline-flex min-h-11 items-center justify-center rounded-xl border-2 border-[var(--border)] bg-[var(--surface)] px-3.5 text-sm font-bold text-[var(--ink)] shadow-[2px_2px_0_var(--edge)] transition-[transform,box-shadow,border-color] hover:border-[var(--muted)] hover:shadow-[3px_3px_0_var(--edge)] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0 active:translate-y-0 active:shadow-none">Back to app</Link>
        </div>
      </div>
      {admin && <StatusBar api={api} />}
    </header>

    {/* Graphidy Stage: Lazy-loaded interactive Cryptographic Trust Mesh with live gateway telemetry */}
    {admin && showGraph && (
      <section aria-label="Graphidy interactive cryptographic trust simulation" className="ops-graphidy-stage relative overflow-hidden rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] p-3 shadow-[4px_4px_0_var(--edge)] sm:p-4">
        <Suspense fallback={<Loading />}>
          <GraphidyCanvas
            height={310}
            interactive
            showControls
            activeNodeId={SECTION_NODES[current.id] || null}
            onSelectNode={handleSelectNode}
            gatewayOk={!overview.isError}
            openDetections={openDetections ?? 0}
            pendingAudit={overview.data?.audit?.pending_events ?? 0}
            blockedCount={guard.data?.items.length ?? 0}
            sealedBatches={overview.data?.audit?.batches ?? 0}
            attestation={overview.data?.attestation ?? "enforced"}
            events24h={overview.data?.events_last_24h ?? 0}
            deny24h={overview.data?.deny_last_24h ?? 0}
          />
        </Suspense>
        {/* Interactive Command & Node Sync Bar */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 border-t-2 border-[var(--border)] pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-black uppercase tracking-wider text-[var(--muted)]">Mesh Nodes:</span>
            {[
              { id: "gateway", label: "Gateway", Icon: Shield, path: "/crypto/telemetry" },
              { id: "dpop", label: "DPoP", Icon: KeyRound, path: "/crypto/access" },
              { id: "policy", label: "Policy", Icon: Lock, path: "/crypto/guard" },
              { id: "siem", label: "SIEM", Icon: Zap, path: "/crypto/detections" },
              { id: "ed25519", label: "Ed25519", Icon: KeyRound, path: "/crypto/keys" },
              { id: "audit", label: "Audit", Icon: ScrollText, path: "/crypto/audit" },
              { id: "vector", label: "Vector", Icon: FlaskConical, path: "/crypto/experiments" },
            ].map(node => (
              <Link
                key={node.id}
                to={node.path}
                className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl border-2 px-3 py-2 text-xs font-bold transition-[transform,box-shadow,background-color,border-color,color] ${
                  SECTION_NODES[current.id] === node.id
                    ? "border-[var(--edge)] bg-[var(--brand)] text-[var(--on-brand)] shadow-[2px_2px_0_var(--edge)] -translate-y-0.5"
                    : "border-[var(--border)] bg-[var(--soft)] text-[var(--muted)] hover:border-[var(--muted)] hover:text-[var(--ink)]"
                }`}
              >
                <node.Icon size={14} aria-hidden />
                <span>{node.label}</span>
              </Link>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/crypto/access"
              className="ops-quick-btn inline-flex min-h-11 items-center gap-1.5 rounded-xl border-2 border-[var(--border)] bg-[var(--soft)] px-3 py-2.5 text-xs font-bold text-[var(--ink)] shadow-[2px_2px_0_var(--edge)] transition-[transform,box-shadow,border-color] hover:border-[var(--muted)] active:translate-y-0.5 active:shadow-none"
            >
              <KeyRound size={14} className="text-amber-400" aria-hidden />
              <span>DPoP Proof</span>
            </Link>
            <Link
              to="/crypto/requests"
              className="ops-quick-btn inline-flex min-h-11 items-center gap-1.5 rounded-xl border-2 border-[var(--border)] bg-[var(--soft)] px-3 py-2.5 text-xs font-bold text-[var(--ink)] shadow-[2px_2px_0_var(--edge)] transition-[transform,box-shadow,border-color] hover:border-[var(--muted)] active:translate-y-0.5 active:shadow-none"
            >
              <Zap size={14} className="text-sky-400" aria-hidden />
              <span>Request Studio</span>
            </Link>
            <Link
              to="/crypto/audit"
              className="ops-quick-btn inline-flex min-h-11 items-center gap-1.5 rounded-xl border-2 border-[var(--border)] bg-[var(--soft)] px-3 py-2.5 text-xs font-bold text-[var(--ink)] shadow-[2px_2px_0_var(--edge)] transition-[transform,box-shadow,border-color] hover:border-[var(--muted)] active:translate-y-0.5 active:shadow-none"
            >
              <ScrollText size={14} className="text-emerald-400" aria-hidden />
              <span>Merkle Chain</span>
            </Link>
          </div>
        </div>
      </section>
    )}

    {!features.ready ? <Loading /> : <>
      <div className="grid min-w-0 gap-4 lg:grid-cols-[15.5rem_minmax(0,1fr)] lg:gap-6">
        {/* Phones: the four groups (fully legible at 320px-390px without truncation), then the sections of the open group. */}
        <div className="space-y-2 lg:hidden min-w-0 max-w-full">
          <nav aria-label="CryptoTrust groups" className="grid grid-cols-2 gap-1.5 rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-[3px_3px_0_var(--edge)] min-w-0 max-w-full min-[360px]:grid-cols-4">
            {groups.map(group => {
              const first = sections.find(item => item.group === group.id)!;
              return (
                <Link key={group.id} to={pathOf(first)} aria-current={current.group === group.id ? "true" : undefined} className={groupTabClass(current.group === group.id)}>
                  <SectionGlyph id={group.id} size={15} />
                  <span>{group.label}</span>
                </Link>
              );
            })}
          </nav>
          <nav aria-label="CryptoTrust sections" className="shell-tabs-scroll flex min-w-0 max-w-full gap-1.5 overflow-x-auto overscroll-x-contain rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-[3px_3px_0_var(--edge)]">
            {sections.filter(item => item.group === current.group).map(item => (
              <NavLink key={item.id} to={pathOf(item)} end className={({ isActive }) => tabClass(isActive)}>
                <SectionGlyph id={item.id} size={15} />
                <span>{item.label}</span>
                <Count {...(counts[item.id] ?? { value: 0, tone: "amber" })} />
              </NavLink>
            ))}
          </nav>
        </div>

        {/* Desktop Modular Cyber Lab Sidebar: 4 collapsible module blocks (default open) with custom vector glyphs */}
        <aside className="hidden self-start rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] p-3 shadow-[4px_4px_0_var(--edge)] lg:sticky lg:top-5 lg:block">
          <nav aria-label="CryptoTrust sections" className="space-y-3">
            {groups.map(group => {
              const meta = MODULE_META[group.id];
              const isOpen = openGroups[group.id];
              const groupItems = sections.filter(item => item.group === group.id);
              return (
                <div key={group.id} className="ops-sidebar-module p-2">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => toggleGroup(group.id)}
                    className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-[var(--border)]/70 bg-[var(--soft)]/80 px-2.5 py-1.5 text-left transition-colors hover:border-[var(--muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <SectionGlyph id={group.id} size={17} />
                      <span className="min-w-0">
                        <span className="block font-mono text-xs font-black uppercase tracking-wider text-sky-300">
                          {meta.code}
                        </span>
                        <span className="block truncate text-xs font-bold text-[var(--ink)]">
                          {meta.title}
                        </span>
                      </span>
                    </span>
                    <ChevronDown
                      size={14}
                      className={`shrink-0 text-[var(--muted)] transition-transform duration-150 ${isOpen ? "rotate-180 text-[var(--cyan)]" : ""}`}
                      aria-hidden
                    />
                  </button>
                  {isOpen && (
                    <div className="mt-2 space-y-1.5">
                      {groupItems.map(item => (
                        <NavLink
                          key={item.id}
                          to={pathOf(item)}
                          end
                          className={({ isActive }) =>
                            `flex min-h-11 items-center justify-between gap-2 rounded-xl px-2.5 text-xs font-bold transition-[transform,box-shadow,background-color,border-color,color] duration-150 ${
                              isActive
                                ? "border-2 border-[var(--edge)] bg-[var(--brand)] text-[var(--on-brand)] shadow-[3px_3px_0_var(--edge)] -translate-x-0.5 -translate-y-0.5"
                                : "border-2 border-transparent text-[var(--muted)] hover:border-[var(--border)] hover:bg-[var(--soft)] hover:text-[var(--ink)] hover:shadow-[2px_2px_0_var(--edge)] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0 active:translate-y-0 active:shadow-none"
                            }`
                          }
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <SectionGlyph id={item.id} size={16} />
                            <span className="truncate">{item.label}</span>
                          </span>
                          <Count {...(counts[item.id] ?? { value: 0, tone: "amber" })} />
                        </NavLink>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        </aside>

        <section className="min-w-0 space-y-5">
          <div className="ops-lab-module-header flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 shadow-[3px_3px_0_var(--edge)] sm:px-5">
            <div className="flex min-w-0 items-center gap-3.5">
              <div className="ops-glyph-box grid size-12 shrink-0 place-items-center rounded-2xl border-2 border-[var(--border)] bg-[var(--paper)] shadow-[2px_2px_0_var(--edge)]">
                <SectionGlyph id={current.id} size={26} />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center rounded-md border border-sky-400/50 bg-sky-500/15 px-2 py-0.5 font-mono text-xs font-black uppercase tracking-wider text-sky-300">
                    LAB · {current.group.toUpperCase()} · {currentModule.code}
                  </span>
                  <span className="text-xs font-semibold text-[var(--muted)]">{currentModule.title}</span>
                </div>
                <h2 className="mt-0.5 text-xl font-black tracking-tight text-[var(--ink)]">{current.label}</h2>
                <p className="mt-0.5 text-sm text-[var(--muted)]">{current.summary}</p>
              </div>
            </div>
          </div>

          <Suspense fallback={<Loading />}><current.Component key={current.id} api={api} /></Suspense>

          <footer className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-xs text-[var(--muted)] shadow-[3px_3px_0_var(--edge)]">
            <span className="inline-flex items-center gap-1.5 font-semibold"><ShieldCheck size={16} className="text-[var(--ok)]" /> The gateway and the database decide; this console only asks and shows.</span>
            <span className="font-mono text-xs">Topic 09 · SIEM & Cryptographic Trust</span>
          </footer>
        </section>
      </div>
    </>}
    </div>
  </main>;
}
