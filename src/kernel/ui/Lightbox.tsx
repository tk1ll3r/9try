import * as Dialog from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, Minus, Plus, RotateCcw, X } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { t } from "../i18n";

export interface LightboxItem {
  src?: string;
  alt: string;
}

const minScale = 1;
const maxScale = 4;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Full-screen photo viewer with native-feel pinch-to-zoom, double-tap zoom, pan when zoomed,
 * swipe left/right between photos, swipe down to close, and safe-area controls.
 * Isolates all pointer/click events so React portal bubbling never triggers long-press menus underneath.
 */
export function Lightbox({
  src,
  alt,
  items,
  index = 0,
  onIndexChange,
  open,
  onOpenChange,
}: {
  src?: string;
  alt?: string;
  items?: readonly LightboxItem[];
  index?: number;
  onIndexChange?(next: number): void;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const list: readonly LightboxItem[] = items ?? (src ? [{ src, alt: alt ?? "" }] : []);
  const active = clamp(index, 0, Math.max(0, list.length - 1));
  const current = list[active];
  const hasPrev = active > 0;
  const hasNext = active < list.length - 1;

  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const liveRef = useRef({ scale: 1, x: 0, y: 0 });
  const rectRef = useRef<{ cx: number; cy: number; w: number; h: number }>({ cx: 0, cy: 0, w: 0, h: 0 });
  const rafRef = useRef(0);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; scale: number; midX: number; midY: number; ox: number; oy: number } | null>(null);
  const drag = useRef<{ x: number; y: number; ox: number; oy: number; moved: boolean } | null>(null);
  const lastTap = useRef<{ time: number; x: number; y: number }>({ time: 0, x: 0, y: 0 });

  const paintLive = () => {
    rafRef.current = 0;
    const img = imgRef.current;
    if (!img) return;
    const { x, y, scale: s } = liveRef.current;
    img.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${s})`;
  };

  const schedulePaint = () => {
    if (!rafRef.current) rafRef.current = requestAnimationFrame(paintLive);
  };

  const measureStage = () => {
    const el = stageRef.current;
    const rect = el?.getBoundingClientRect();
    rectRef.current = {
      cx: rect ? rect.left + rect.width / 2 : window.innerWidth / 2,
      cy: rect ? rect.top + rect.height / 2 : window.innerHeight / 2,
      w: el?.clientWidth ?? window.innerWidth,
      h: el?.clientHeight ?? window.innerHeight,
    };
  };

  useEffect(() => () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); }, []);

  // Reset zoom/pan whenever the viewer opens or switches photo.
  useEffect(() => {
    liveRef.current = { scale: 1, x: 0, y: 0 };
    setScale(1);
    setOffset({ x: 0, y: 0 });
    setDragging(false);
    pointers.current.clear();
    pinch.current = null;
    drag.current = null;
  }, [open, active]);

  const clampOffset = (x: number, y: number, s: number) => {
    if (s <= 1) return { x: 0, y: 0 };
    const { w, h } = rectRef.current.w ? rectRef.current : { w: stageRef.current?.clientWidth ?? 0, h: stageRef.current?.clientHeight ?? 0 };
    if (!w || !h) return { x: 0, y: 0 };
    const maxX = ((s - 1) * w) / 2;
    const maxY = ((s - 1) * h) / 2;
    return { x: clamp(x, -maxX, maxX), y: clamp(y, -maxY, maxY) };
  };

  const applyZoom = (nextScale: number, focusX = 0, focusY = 0) => {
    measureStage();
    const s = clamp(nextScale, minScale, maxScale);
    if (s <= 1.02) {
      liveRef.current = { scale: 1, x: 0, y: 0 };
      setScale(1);
      setOffset({ x: 0, y: 0 });
      return;
    }
    const cur = liveRef.current;
    const ratio = s / cur.scale;
    const clamped = clampOffset(cur.x * ratio - focusX * (ratio - 1), cur.y * ratio - focusY * (ratio - 1), s);
    liveRef.current = { scale: s, x: clamped.x, y: clamped.y };
    setScale(s);
    setOffset(clamped);
  };

  const stop = (event: { stopPropagation(): void }) => event.stopPropagation();

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (event.button > 0) return;
    // Let control buttons handle their own taps cleanly.
    if ((event.target as HTMLElement).closest("button")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    measureStage();

    const cur = liveRef.current;
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const { cx, cy } = rectRef.current;
      pinch.current = {
        dist: Math.max(10, dist(a, b)),
        scale: cur.scale,
        midX: (a.x + b.x) / 2 - cx,
        midY: (a.y + b.y) / 2 - cy,
        ox: cur.x,
        oy: cur.y,
      };
      drag.current = null;
      setDragging(true);
    } else if (pointers.current.size === 1) {
      drag.current = { x: event.clientX, y: event.clientY, ox: cur.x, oy: cur.y, moved: false };
      setDragging(true);
    }
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const nextScale = clamp(pinch.current.scale * (dist(a, b) / pinch.current.dist), minScale, maxScale);
      const ratio = nextScale / pinch.current.scale;
      const { cx, cy } = rectRef.current;
      const curMidX = (a.x + b.x) / 2 - cx;
      const curMidY = (a.y + b.y) / 2 - cy;
      const nx = pinch.current.ox * ratio + (curMidX - pinch.current.midX * ratio);
      const ny = pinch.current.oy * ratio + (curMidY - pinch.current.midY * ratio);
      const clamped = clampOffset(nx, ny, nextScale);
      liveRef.current = { scale: nextScale, x: clamped.x, y: clamped.y };
      schedulePaint();
      return;
    }

    if (pointers.current.size === 1 && drag.current) {
      const dx = event.clientX - drag.current.x;
      const dy = event.clientY - drag.current.y;
      if (Math.hypot(dx, dy) > 6) drag.current.moved = true;
      const curScale = liveRef.current.scale;
      if (curScale > 1.02) {
        const clamped = clampOffset(drag.current.ox + dx, drag.current.oy + dy, curScale);
        liveRef.current = { scale: curScale, x: clamped.x, y: clamped.y };
        schedulePaint();
      } else if (drag.current.moved) {
        // Subtle vertical drag feedback for swipe-to-dismiss or horizontal swipe between photos.
        liveRef.current = { scale: 1, x: list.length > 1 ? dx * 0.45 : 0, y: Math.abs(dy) > Math.abs(dx) ? dy * 0.6 : 0 };
        schedulePaint();
      }
    }
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    const wasPinch = pinch.current !== null;
    pointers.current.delete(event.pointerId);

    if (pointers.current.size < 2) pinch.current = null;
    if (pointers.current.size === 1) {
      const [only] = [...pointers.current.values()];
      const cur = liveRef.current;
      drag.current = { x: only.x, y: only.y, ox: cur.x, oy: cur.y, moved: true };
      return;
    }

    const finished = drag.current;
    drag.current = null;
    setDragging(false);

    if (wasPinch) {
      if (liveRef.current.scale < 1.08) {
        liveRef.current = { scale: 1, x: 0, y: 0 };
        setScale(1);
        setOffset({ x: 0, y: 0 });
      } else {
        setScale(liveRef.current.scale);
        setOffset({ x: liveRef.current.x, y: liveRef.current.y });
      }
      return;
    }

    if (!finished) return;
    const dx = event.clientX - finished.x;
    const dy = event.clientY - finished.y;
    const curScale = liveRef.current.scale;

    if (curScale <= 1.02) {
      // Swipe down to close.
      if (finished.moved && dy > 90 && Math.abs(dy) > Math.abs(dx) * 1.2) {
        onOpenChange(false);
        return;
      }
      // Swipe left / right between photos.
      if (finished.moved && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        if (dx < 0 && hasNext) onIndexChange?.(active + 1);
        else if (dx > 0 && hasPrev) onIndexChange?.(active - 1);
      }
      liveRef.current = { scale: 1, x: 0, y: 0 };
      setScale(1);
      setOffset({ x: 0, y: 0 });
    } else {
      setScale(curScale);
      setOffset({ x: liveRef.current.x, y: liveRef.current.y });
    }

    // Tap / Double-tap handling (only when finger did not drag).
    if (!finished.moved && event.type === "pointerup") {
      const hit = typeof document !== "undefined" ? document.elementFromPoint(event.clientX, event.clientY) : null;
      const onPhoto = hit?.tagName === "IMG" || (event.target as HTMLElement).tagName === "IMG" || !!hit?.closest("img");
      if (!onPhoto && curScale <= 1.02) {
        onOpenChange(false);
        return;
      }
      if (onPhoto) {
        const now = Date.now();
        const prev = lastTap.current;
        if (now - prev.time < 300 && Math.hypot(event.clientX - prev.x, event.clientY - prev.y) < 40) {
          lastTap.current = { time: 0, x: 0, y: 0 };
          if (curScale > 1.05) {
            liveRef.current = { scale: 1, x: 0, y: 0 };
            setScale(1);
            setOffset({ x: 0, y: 0 });
          } else {
            const { cx, cy } = rectRef.current;
            applyZoom(2.5, event.clientX - cx, event.clientY - cy);
          }
        } else {
          lastTap.current = { time: now, x: event.clientX, y: event.clientY };
        }
      }
    }
  };

  const ctrl = "grid size-11 place-items-center rounded-full border border-white/25 bg-black/70 text-white hover:bg-black/85 disabled:opacity-40";
  const edge = `absolute top-1/2 z-10 -translate-y-1/2 ${ctrl}`;

  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay fixed inset-0 z-50 bg-black/95" onPointerDown={stop} onPointerUp={stop} onClick={stop} />
      <Dialog.Content
        aria-describedby={undefined}
        className="fixed inset-0 z-50 flex flex-col outline-none select-none"
        onPointerDown={stop}
        onPointerMove={stop}
        onPointerUp={stop}
        onPointerCancel={stop}
        onClick={stop}
        onKeyDown={event => {
          if (event.key === "ArrowRight" && hasNext) onIndexChange?.(active + 1);
          if (event.key === "ArrowLeft" && hasPrev) onIndexChange?.(active - 1);
          if (event.key === "+" || event.key === "=") applyZoom(scale + 0.5);
          if (event.key === "-") applyZoom(scale - 0.5);
          if (event.key === "0") { setScale(1); setOffset({ x: 0, y: 0 }); }
        }}
      >
        <Dialog.Title className="sr-only">{current?.alt || t("Xem ảnh")}</Dialog.Title>

        {/* Top bar docked cleanly inside safe area (never behind iOS notch/battery). */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2 px-3 pb-2"
          style={{
            paddingTop: "max(.75rem, env(safe-area-inset-top, 0px))",
            paddingLeft: "max(.75rem, env(safe-area-inset-left, 0px))",
            paddingRight: "max(.75rem, env(safe-area-inset-right, 0px))",
          }}
        >
          <div className="pointer-events-auto flex items-center gap-1.5">
            {list.length > 1 && (
              <span className="inline-flex min-h-11 items-center rounded-full border border-white/20 bg-black/70 px-3.5 text-sm font-bold text-white tabular-nums">
                {active + 1} / {list.length}
              </span>
            )}
            <button type="button" aria-label={t("Thu nhỏ ảnh")} disabled={scale <= 1.02} onClick={() => applyZoom(scale - 0.75)} className={ctrl}>
              <Minus size={18} />
            </button>
            <button type="button" aria-label={t("Phóng to ảnh")} disabled={scale >= maxScale} onClick={() => applyZoom(scale + 0.75)} className={ctrl}>
              <Plus size={18} />
            </button>
            {scale > 1.02 && (
              <button type="button" aria-label={t("Đặt lại kích thước ảnh")} onClick={() => { setScale(1); setOffset({ x: 0, y: 0 }); }} className={ctrl}>
                <RotateCcw size={17} />
              </button>
            )}
          </div>
          <Dialog.Close aria-label={t("Đóng ảnh")} className={`pointer-events-auto ${ctrl}`}>
            <X size={22} />
          </Dialog.Close>
        </div>

        {/* Interactive zoom/pan stage: touch-action: none prevents iOS Safari from zooming the whole browser viewport. */}
        <div
          ref={stageRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className="relative grid flex-1 place-items-center overflow-hidden p-4 touch-none"
        >
          {current?.src && (
            <img
              ref={imgRef}
              src={current.src}
              alt={current.alt}
              fetchPriority="high"
              decoding="async"
              draggable={false}
              className="max-h-full max-w-full rounded-xl object-contain will-change-transform"
              style={{
                transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
                transition: dragging ? "none" : "transform 220ms cubic-bezier(.22, 1, .36, 1)",
              }}
            />
          )}
        </div>

        {hasPrev && (
          <button
            type="button"
            aria-label={t("Ảnh trước")}
            className={`${edge} left-[max(.75rem,env(safe-area-inset-left,0px))]`}
            onClick={() => onIndexChange?.(active - 1)}
          >
            <ChevronLeft size={24} />
          </button>
        )}
        {hasNext && (
          <button
            type="button"
            aria-label={t("Ảnh sau")}
            className={`${edge} right-[max(.75rem,env(safe-area-inset-right,0px))]`}
            onClick={() => onIndexChange?.(active + 1)}
          >
            <ChevronRight size={24} />
          </button>
        )}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
