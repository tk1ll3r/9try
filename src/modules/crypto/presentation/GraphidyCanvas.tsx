import { Activity, Pause, Play, RotateCcw, ShieldCheck, Sparkles } from "lucide-react";
import React, { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { t } from "../../../kernel/i18n";

export interface GraphidyCanvasProps {
  className?: string;
  height?: number | string;
  interactive?: boolean;
  compact?: boolean;
  showControls?: boolean;
  title?: string;
  activeNodeId?: string | null;
  onSelectNode?: (nodeId: string | null) => void;
  gatewayOk?: boolean;
  openDetections?: number;
  blockedCount?: number;
  sealedBatches?: number;
  pendingAudit?: number;
  attestation?: "off" | "dual" | "enforced";
  events24h?: number;
  deny24h?: number;
}

interface MeshNode {
  id: string;
  label: string;
  code: string;
  role: string;
  radius: number;
  homeX: number;
  homeY: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  pulse: number;
}

interface MeshEdge {
  source: string;
  target: string;
  label: string;
}

interface MeshPacket {
  sourceId: string;
  targetId: string;
  t: number;
  speed: number;
}

interface Palette {
  panel: string;
  soft: string;
  ink: string;
  muted: string;
  line: string;
  lineStrong: string;
  series: string;
  sig: string;
  sigInk: string;
  sigSoft: string;
}

const BASE_NODES: Omit<MeshNode, "x" | "y" | "vx" | "vy" | "pulse">[] = [
  { id: "gateway", label: "Gateway Core", code: "GW-CORE", role: "Ingress DPoP & Policy Verification", radius: 30, homeX: 0.5, homeY: 0.48 },
  { id: "policy", label: "Guard & Policy", code: "POL-GUARD", role: "Early Blocklist & Rate Guard", radius: 24, homeX: 0.5, homeY: 0.17 },
  { id: "dpop", label: "DPoP Access", code: "DPOP-JWK", role: "RFC 9449 Sender-Constrained Proof", radius: 24, homeX: 0.2, homeY: 0.28 },
  { id: "siem", label: "SIEM Detections", code: "SIEM-DET", role: "Anomaly Sweep & Alert Triage", radius: 25, homeX: 0.8, homeY: 0.28 },
  { id: "ed25519", label: "Signing Keys", code: "KEY-RING", role: "Ed25519 / ES256 Overlap Keyring", radius: 24, homeX: 0.18, homeY: 0.74 },
  { id: "audit", label: "Merkle Audit", code: "AUD-CHAIN", role: "SHA-256 Hash Chain & Signed Batches", radius: 26, homeX: 0.5, homeY: 0.82 },
  { id: "vector", label: "Crypto Lab", code: "EXP-BENCH", role: "WebCrypto Benchmarks & Tamper Checks", radius: 24, homeX: 0.82, homeY: 0.74 },
];

const EDGES: MeshEdge[] = [
  { source: "gateway", target: "policy", label: "Guard" },
  { source: "gateway", target: "dpop", label: "DPoP JKT" },
  { source: "gateway", target: "siem", label: "Telemetry" },
  { source: "gateway", target: "audit", label: "Event Hash" },
  { source: "gateway", target: "vector", label: "Bench" },
  { source: "dpop", target: "ed25519", label: "Verify" },
  { source: "ed25519", target: "audit", label: "Root Sign" },
  { source: "siem", target: "audit", label: "Evidence" },
];

function readPalette(el: HTMLElement | null): Palette {
  const style = el ? getComputedStyle(el) : null;
  const pick = (name: string, fallback: string) => style?.getPropertyValue(name).trim() || fallback;
  return {
    panel: pick("--q-panel", "#FFFFFF"),
    soft: pick("--q-soft", "#FAFAFA"),
    ink: pick("--q-ink", "#09090B"),
    muted: pick("--q-muted", "#52525B"),
    line: pick("--q-line", "#E4E4E7"),
    lineStrong: pick("--q-line-strong", "#D4D4D8"),
    series: pick("--q-series", "#3F3F46"),
    sig: pick("--q-sig", "#DC2626"),
    sigInk: pick("--q-sig-ink", "#B91C1C"),
    sigSoft: pick("--q-sig-soft", "#FEF2F2"),
  };
}

function computeInsets(w: number, h: number) {
  const padX = w < 440 ? Math.min(Math.max(54, w * 0.19), 64) : Math.min(w * 0.12, 76);
  const padTop = 36;
  const padBottom = w < 520 ? 44 : 52;
  return { padX, padTop, padBottom, spanX: Math.max(1, w - padX * 2), spanY: Math.max(1, h - padTop - padBottom) };
}

function homeCoords(node: { homeX: number; homeY: number }, w: number, h: number) {
  const { padX, padTop, spanX, spanY } = computeInsets(w, h);
  const normX = Math.max(0, Math.min(1, (node.homeX - 0.18) / (0.82 - 0.18)));
  const normY = Math.max(0, Math.min(1, (node.homeY - 0.17) / (0.82 - 0.17)));
  return { x: padX + normX * spanX, y: padTop + normY * spanY };
}

function isReducedMotionNow() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function isLitePerfNow() {
  return typeof document !== "undefined" && document.documentElement.dataset.perf === "lite";
}

export const GraphidyCanvas = memo(function GraphidyCanvas({
  className = "",
  height = 310,
  interactive = true,
  showControls = true,
  title = "Cryptographic Trust Mesh",
  activeNodeId,
  onSelectNode,
  gatewayOk = true,
  openDetections = 0,
  blockedCount = 0,
  sealedBatches = 0,
  pendingAudit = 0,
  attestation = "enforced",
  events24h = 0,
  deny24h = 0,
}: GraphidyCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();

  const [reducedMotion, setReducedMotion] = useState(isReducedMotionNow);
  const [litePerf, setLitePerf] = useState(isLitePerfNow);
  const [isPlaying, setIsPlaying] = useState(() => !isReducedMotionNow() && !isLitePerfNow());
  const [selectedId, setSelectedId] = useState<string | null>(activeNodeId ?? "gateway");
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [themeTick, setThemeTick] = useState(0);

  const inViewRef = useRef(true);
  const docVisibleRef = useRef(typeof document === "undefined" ? true : !document.hidden);
  const sizeRef = useRef({ w: 800, h: typeof height === "number" ? height : 310 });
  const dragNodeRef = useRef<string | null>(null);
  const dragPointerIdRef = useRef<number | null>(null);
  const hoveredRef = useRef<string | null>(null);
  const selectedRef = useRef<string | null>(activeNodeId ?? "gateway");

  const nodesRef = useRef<MeshNode[]>(
    BASE_NODES.map(n => {
      const pos = homeCoords(n, 800, typeof height === "number" ? height : 310);
      return { ...n, x: pos.x, y: pos.y, vx: 0, vy: 0, pulse: 0 };
    }),
  );
  const nodeMapRef = useRef<Map<string, MeshNode>>(new Map(nodesRef.current.map(n => [n.id, n])));

  const packetsRef = useRef<MeshPacket[]>(
    EDGES.map((e, i) => ({
      sourceId: e.source,
      targetId: e.target,
      t: (i * 0.17) % 1,
      speed: 0.004 + (i % 3) * 0.0015,
    })),
  );

  useEffect(() => {
    if (activeNodeId !== undefined) {
      setSelectedId(activeNodeId);
      selectedRef.current = activeNodeId;
    }
  }, [activeNodeId]);

  const anomalousNodes = useMemo(() => {
    const flagged = new Set<string>();
    if (!gatewayOk) flagged.add("gateway");
    if (openDetections > 0) flagged.add("siem");
    if (blockedCount > 0) flagged.add("policy");
    if (attestation !== "enforced") flagged.add("dpop");
    if (pendingAudit >= 200) flagged.add("audit");
    return flagged;
  }, [attestation, blockedCount, gatewayOk, openDetections, pendingAudit]);

  const anomalousRef = useRef(anomalousNodes);
  anomalousRef.current = anomalousNodes;

  const liveStats = useMemo<Record<string, { badge: string; detail: string }>>(
    () => ({
      gateway: {
        badge: gatewayOk ? `${events24h} ev/24h · ${deny24h} deny` : "Gateway offline",
        detail: attestation === "enforced" ? "TLS 1.3 · DB attestation enforced" : "TLS 1.3 · Direct DB calls allowed",
      },
      policy: {
        badge: blockedCount > 0 ? `${blockedCount} blocked` : "0 blocked · Clean",
        detail: "KV blocklist checked before signature work",
      },
      dpop: {
        badge: attestation === "enforced" ? "RFC 9449 · Enforced" : "RFC 9449 · Active",
        detail: "Sender-constrained JKT proof binding",
      },
      siem: {
        badge: openDetections > 0 ? `${openDetections} open alerts` : "0 open alerts",
        detail: "Idempotent rule sweep & anomaly correlation",
      },
      ed25519: {
        badge: "Ed25519 · Active",
        detail: "Zero-downtime key rotation with verify overlap",
      },
      audit: {
        badge: `${sealedBatches} sealed · ${pendingAudit} pending`,
        detail: "Tamper-evident SHA-256 chain & Merkle batches",
      },
      vector: {
        badge: "WebCrypto · Ready",
        detail: "In-browser cryptographic latency & vector lab",
      },
    }),
    [attestation, blockedCount, deny24h, events24h, gatewayOk, openDetections, pendingAudit, sealedBatches],
  );

  const liveStatsRef = useRef(liveStats);
  liveStatsRef.current = liveStats;

  const staticMode = reducedMotion || litePerf;

  const drawFrame = useCallback((advance: boolean, dt = 1) => {
    const ctx = ctxRef.current;
    if (!ctx) return;

    const palette = readPalette(containerRef.current);
    const flagged = anomalousRef.current;
    const { w, h } = sizeRef.current;
    const nodes = nodesRef.current;
    const byId = nodeMapRef.current;
    const stats = liveStatsRef.current;
    const radiusScale = w < 420 ? 0.84 : 1;

    if (advance) {
      const damping = Math.pow(0.82, dt);
      const spring = 0.045 * dt;
      const pulseDecay = Math.pow(0.92, dt);
      for (const node of nodes) {
        if (dragNodeRef.current === node.id) continue;
        const target = homeCoords(node, w, h);
        node.vx = (node.vx + (target.x - node.x) * spring) * damping;
        node.vy = (node.vy + (target.y - node.y) * spring) * damping;
        node.x += node.vx * dt;
        node.y += node.vy * dt;
        if (node.pulse > 0.01) node.pulse *= pulseDecay;
        else node.pulse = 0;
      }
      for (const pkt of packetsRef.current) {
        pkt.t += pkt.speed * dt;
        if (pkt.t >= 1) pkt.t -= Math.floor(pkt.t);
      }
    }

    ctx.clearRect(0, 0, w, h);

    // Draw edges
    for (const edge of EDGES) {
      const s = byId.get(edge.source);
      const tgt = byId.get(edge.target);
      if (!s || !tgt) continue;
      const highlighted =
        selectedRef.current === s.id ||
        selectedRef.current === tgt.id ||
        hoveredRef.current === s.id ||
        hoveredRef.current === tgt.id;
      const edgeAlert = flagged.has(s.id) || flagged.has(tgt.id);

      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(tgt.x, tgt.y);
      ctx.strokeStyle = edgeAlert && highlighted
        ? palette.sig
        : highlighted
          ? palette.ink
          : palette.lineStrong;
      ctx.lineWidth = highlighted ? 2 : 1.2;
      ctx.stroke();
    }

    // Draw packets on edges during active motion
    if (advance) {
      for (const pkt of packetsRef.current) {
        const s = byId.get(pkt.sourceId);
        const tgt = byId.get(pkt.targetId);
        if (!s || !tgt) continue;
        const px = s.x + (tgt.x - s.x) * pkt.t;
        const py = s.y + (tgt.y - s.y) * pkt.t;
        const isAlert = flagged.has(pkt.sourceId) || flagged.has(pkt.targetId);
        ctx.beginPath();
        ctx.arc(px, py, 3, 0, Math.PI * 2);
        ctx.fillStyle = isAlert ? palette.sig : palette.series;
        ctx.fill();
      }
    }

    // Draw nodes (monochrome by default; red only when anomalous)
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const node of nodes) {
      const isSelected = selectedRef.current === node.id;
      const isHovered = hoveredRef.current === node.id;
      const isAlert = flagged.has(node.id);
      const stroke = isAlert ? palette.sig : isSelected ? palette.ink : palette.series;
      const r = node.radius * radiusScale + (isSelected ? 3 : isHovered ? 1.5 : 0);

      if (node.pulse > 0.05 || isSelected) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, r + 5 + node.pulse * 7, 0, Math.PI * 2);
        ctx.strokeStyle = stroke;
        ctx.globalAlpha = isSelected ? 0.3 : node.pulse * 0.45;
        ctx.lineWidth = 1.75;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      ctx.beginPath();
      ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
      ctx.fillStyle = isAlert ? palette.sigSoft : palette.panel;
      ctx.fill();
      ctx.lineWidth = isSelected || isAlert ? 2.5 : 1.75;
      ctx.strokeStyle = stroke;
      ctx.stroke();

      ctx.fillStyle = isAlert ? palette.sigInk : palette.ink;
      ctx.font = "600 12px 'Fira Code', monospace";
      ctx.fillText(node.code.split("-")[0], node.x, node.y);

      const badgeText = stats[node.id]?.badge ?? "";
      ctx.font = "600 12px 'Be Vietnam Pro', sans-serif";
      ctx.fillStyle = isAlert ? palette.sigInk : palette.ink;
      ctx.fillText(node.label, node.x, node.y + r + 14);

      if (badgeText && w >= 520) {
        ctx.font = "500 11px 'Fira Code', monospace";
        ctx.fillStyle = isAlert ? palette.sigInk : palette.muted;
        ctx.fillText(badgeText, node.x, node.y + r + 29);
      }
    }
  }, []);

  // Track prefers-reduced-motion, data-perf="lite", and data-theme switches
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onMotion = (e: MediaQueryListEvent) => {
      setReducedMotion(e.matches);
      if (e.matches) setIsPlaying(false);
    };
    media.addEventListener("change", onMotion);

    const observer = new MutationObserver(() => {
      const lite = isLitePerfNow();
      setLitePerf(lite);
      if (lite) setIsPlaying(false);
      setThemeTick(v => v + 1);
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-perf", "data-theme"] });

    return () => {
      media.removeEventListener("change", onMotion);
      observer.disconnect();
    };
  }, []);

  // Size canvas and cache 2D rendering context once per resize/mount
  useEffect(() => {
    const el = containerRef.current;
    const canvas = canvasRef.current;
    if (!el || !canvas) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const dpr = isLitePerfNow() ? 1 : Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(rect.width));
      const h = typeof height === "number" ? height : 310;
      sizeRef.current = { w, h };
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      const ctx = ctxRef.current ?? canvas.getContext("2d");
      ctxRef.current = ctx;
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (const n of nodesRef.current) {
        const pos = homeCoords(n, w, h);
        n.x = pos.x;
        n.y = pos.y;
      }
      drawFrame(false);
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => {
      ro.disconnect();
      ctxRef.current = null;
    };
  }, [drawFrame, height]);

  // Redraw immediately on telemetry, selection, anomaly, or theme changes
  useEffect(() => {
    drawFrame(false);
  }, [drawFrame, isPlaying, liveStats, selectedId, staticMode, themeTick, anomalousNodes]);

  // Physics rAF loop
  useEffect(() => {
    if (!isPlaying || staticMode) {
      drawFrame(false);
      return;
    }
    const el = containerRef.current;
    let rafId = 0;
    let running = false;
    let lastTs = 0;

    const tick = (ts: number) => {
      if (!docVisibleRef.current || !inViewRef.current) {
        running = false;
        rafId = 0;
        lastTs = 0;
        return;
      }
      const dt = lastTs ? Math.min((ts - lastTs) / 16.667, 2) : 1;
      lastTs = ts;
      drawFrame(true, dt);
      rafId = requestAnimationFrame(tick);
    };

    const start = () => {
      if (!running && docVisibleRef.current && inViewRef.current) {
        running = true;
        lastTs = 0;
        rafId = requestAnimationFrame(tick);
      }
    };

    const stop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      running = false;
      lastTs = 0;
    };

    let io: IntersectionObserver | null = null;
    if (el && "IntersectionObserver" in window) {
      io = new IntersectionObserver(
        entries => {
          inViewRef.current = entries[0]?.isIntersecting ?? true;
          if (inViewRef.current) start();
          else stop();
        },
        { threshold: 0.05 },
      );
      io.observe(el);
    }

    const onVis = () => {
      docVisibleRef.current = !document.hidden;
      if (docVisibleRef.current) start();
      else stop();
    };
    document.addEventListener("visibilitychange", onVis);

    start();

    return () => {
      stop();
      io?.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [drawFrame, isPlaying, staticMode]);

  const findNodeAt = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const radiusScale = sizeRef.current.w < 420 ? 0.84 : 1;
    for (const node of nodesRef.current) {
      if (Math.hypot(x - node.x, y - node.y) <= node.radius * radiusScale + 12) return node;
    }
    return null;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!interactive) return;
    const canvas = canvasRef.current;
    if (dragNodeRef.current && canvas) {
      const rect = canvas.getBoundingClientRect();
      const node = nodeMapRef.current.get(dragNodeRef.current);
      if (node) {
        const { w, h } = sizeRef.current;
        const { padX, padTop, padBottom } = computeInsets(w, h);
        node.x = Math.max(padX * 0.65, Math.min(w - padX * 0.65, e.clientX - rect.left));
        node.y = Math.max(padTop, Math.min(h - padBottom, e.clientY - rect.top));
        node.vx = 0;
        node.vy = 0;
        if (!isPlaying || staticMode) drawFrame(false);
      }
      return;
    }
    const hit = findNodeAt(e.clientX, e.clientY);
    const nextId = hit?.id ?? null;
    if (hoveredRef.current !== nextId) {
      hoveredRef.current = nextId;
      setHoveredId(nextId);
      if (!isPlaying || staticMode) drawFrame(false);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!interactive) return;
    const hit = findNodeAt(e.clientX, e.clientY);
    if (hit) {
      dragNodeRef.current = hit.id;
      dragPointerIdRef.current = e.pointerId;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic pointer events without an active pointer
      }
      hit.pulse = staticMode ? 0 : 1;
      selectedRef.current = hit.id;
      setSelectedId(hit.id);
      onSelectNode?.(hit.id);
      if (!isPlaying || staticMode) drawFrame(false);
    }
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragPointerIdRef.current !== null && e.pointerId === dragPointerIdRef.current) {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore capture release errors
      }
      dragPointerIdRef.current = null;
    }
    dragNodeRef.current = null;
  };

  const handlePointerLeave = () => {
    if (dragNodeRef.current) return;
    if (hoveredRef.current !== null) {
      hoveredRef.current = null;
      setHoveredId(null);
      if (!isPlaying || staticMode) drawFrame(false);
    }
  };

  const triggerPulse = () => {
    for (const n of nodesRef.current) n.pulse = staticMode ? 0.45 : 1;
    drawFrame(false);
  };

  const resetNodes = () => {
    const { w, h } = sizeRef.current;
    for (const n of nodesRef.current) {
      const pos = homeCoords(n, w, h);
      n.x = pos.x;
      n.y = pos.y;
      n.vx = 0;
      n.vy = 0;
      n.pulse = staticMode ? 0 : 0.8;
    }
    drawFrame(false);
  };

  const activeNode = BASE_NODES.find(n => n.id === (hoveredId ?? selectedId)) ?? BASE_NODES[0];
  const activeStat = liveStats[activeNode.id];
  const activeAlert = anomalousNodes.has(activeNode.id);

  return (
    <div ref={containerRef} className={`relative min-w-0 select-none ${className}`}>
      {showControls && (
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span id={titleId} className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--q-ink)]">
              <Activity size={14} className="text-[var(--q-muted)]" aria-hidden="true" />
              {title}
            </span>
            <span
              className={`inline-flex max-w-full items-center gap-1.5 truncate rounded-[6px] border px-2.5 py-1 font-mono text-xs font-medium ${
                activeAlert
                  ? "border-[var(--q-sig-ink)] bg-[var(--q-sig-soft)] text-[var(--q-sig-ink)]"
                  : "border-[var(--q-line)] bg-[var(--q-soft)] text-[var(--q-ink)]"
              }`}
            >
              <ShieldCheck size={13} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{activeNode.label}: {activeStat?.badge}</span>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" onClick={triggerPulse} className="ops-icon-button !text-xs">
              <Sparkles size={13} aria-hidden="true" />
              <span>Pulse</span>
            </button>
            <button
              type="button"
              onClick={() => setIsPlaying(p => !p)}
              disabled={staticMode}
              aria-pressed={!staticMode && isPlaying}
              title={reducedMotion ? "Paused for reduced motion" : litePerf ? "Paused in lite performance mode" : undefined}
              className="ops-icon-button !text-xs disabled:opacity-50"
            >
              {!staticMode && isPlaying ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
              <span>{staticMode ? "Static" : isPlaying ? t("Dừng") : t("Chạy")}</span>
            </button>
            <button type="button" onClick={resetNodes} aria-label="Reset mesh layout" className="ops-icon-button !text-xs">
              <RotateCcw size={13} aria-hidden="true" />
              <span>{t("Đặt lại")}</span>
            </button>
          </div>
        </div>
      )}

      <canvas
        ref={canvasRef}
        role="img"
        aria-labelledby={titleId}
        style={{ height: typeof height === "number" ? `${height}px` : height }}
        className="w-full touch-none cursor-grab rounded-[8px] border border-[var(--q-line)] bg-[var(--q-soft)] active:cursor-grabbing"
        onPointerMove={handlePointerMove}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onPointerLeave={handlePointerLeave}
      />

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--q-line)] bg-[var(--q-soft)] px-3 py-2 text-xs text-[var(--q-muted)]">
        <span className="min-w-0">
          <strong className="font-semibold text-[var(--q-ink)]">{activeNode.label}</strong> ({activeNode.code}) — {activeStat?.detail}
        </span>
        <span className="font-mono text-xs text-[var(--q-muted)]">{t("Bấm nút bất kỳ để mở mục tương ứng")}</span>
      </div>
    </div>
  );
});

export default GraphidyCanvas;
