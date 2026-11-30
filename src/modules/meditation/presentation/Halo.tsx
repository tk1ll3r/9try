import { forwardRef, memo, useId, type CSSProperties } from "react";

const rays = Array.from({ length: 24 }, (_, index) => index * 15);
const seat = [-3, -2, -1, 0, 1, 2, 3];

/**
 * The Buddha seated on a lotus, in the light of the room. --glow (0.1–1) is how bright the light is, from the
 * time of everyone sitting in the room; --breath (0–1) swells it a little with the breath. With `live`, the
 * breath is set from outside every frame (`ref.style.setProperty`), so React leaves it alone.
 */
export const Halo = memo(forwardRef<SVGSVGElement, { glow: number; breath?: number; live?: boolean; label: string; className?: string }>(
  function Halo({ glow, breath = 0, live = false, label, className = "" }, ref) {
    const uid = useId();
    const auraId = `${uid}-aura`;
    const headId = `${uid}-head`;
    const rayId = `${uid}-ray`;
    const bodyId = `${uid}-body`;
    const vars: Record<string, string | number> = live ? { "--glow": glow.toFixed(3) } : { "--glow": glow.toFixed(3), "--breath": breath };
    const style = vars as CSSProperties;
    return <svg ref={ref} viewBox="0 0 240 240" role="img" aria-label={label} className={`halo ${live ? "halo-live" : ""} ${className}`} style={style}>
      <defs>
        <radialGradient id={auraId}>
          <stop offset="0" stopColor="#fef3c7" stopOpacity=".95" />
          <stop offset=".45" stopColor="#fbbf24" stopOpacity=".38" />
          <stop offset="1" stopColor="#f59e0b" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={headId}>
          <stop offset="0" stopColor="#fffbeb" />
          <stop offset=".6" stopColor="#fcd34d" stopOpacity=".85" />
          <stop offset="1" stopColor="#f59e0b" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={rayId} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#fde68a" stopOpacity=".9" />
          <stop offset="1" stopColor="#fde68a" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={bodyId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fde68a" />
          <stop offset="1" stopColor="#d97706" />
        </linearGradient>
      </defs>
      <circle className="halo-aura" cx="120" cy="112" r="112" fill={`url(#${auraId})`} />
      <g className="halo-rays">{rays.map(angle => <path key={angle} d="M120 112 L115.5 4 L124.5 4 Z" fill={`url(#${rayId})`} transform={`rotate(${angle} 120 112)`} />)}</g>
      <ellipse className="halo-mandorla" cx="120" cy="134" rx="66" ry="86" />
      <circle className="halo-head" cx="120" cy="72" r="34" fill={`url(#${headId})`} />
      <circle className="halo-ring" cx="120" cy="72" r="34" />
      <g className="halo-buddha" fill={`url(#${bodyId})`}>
        {seat.map(k => <path key={k} className="halo-seat" d="M120 204 C107 196 105 183 120 172 C135 183 133 196 120 204 Z" transform={`rotate(${k * 21} 120 204)`} />)}
        <path d="M60 186 C64 163 91 154 120 154 C149 154 176 163 180 186 C161 197 141 199 120 199 C99 199 79 197 60 186 Z" />
        <path d="M120 90 C101 90 89 95 84 106 C79 122 79 144 83 164 L157 164 C161 144 161 122 156 106 C151 95 139 90 120 90 Z" />
        <path className="halo-robe" d="M92 104 C107 121 128 141 154 156" fill="none" />
        <path className="halo-robe" d="M84 128 C96 140 108 150 104 162" fill="none" />
        <ellipse className="halo-hands" cx="120" cy="161" rx="17" ry="5" />
        <rect x="114" y="84" width="12" height="11" rx="4" />
        <ellipse cx="103" cy="74" rx="3.5" ry="9.5" />
        <ellipse cx="137" cy="74" rx="3.5" ry="9.5" />
        <circle cx="120" cy="72" r="16" />
        <circle cx="120" cy="53.5" r="7.5" />
      </g>
    </svg>;
  }));
