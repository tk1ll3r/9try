import { forwardRef, memo, useId, type CSSProperties } from "react";

const outer = [-3, -2, -1, 0, 1, 2, 3];
const inner = [-2, -1, 0, 1, 2];

/**
 * A lotus drawn in SVG. How open it is comes from the CSS variable --open (0 a bud, 1 open), so a breath can
 * drive it every frame without React drawing again; --bloom (0–1) is how far the sit has come and makes it glow.
 * `folded` closes and greys it while the person is away.
 */
export const Lotus = memo(forwardRef<SVGSVGElement, { open?: number; bloom?: number; folded?: boolean; className?: string; label?: string }>(
  function Lotus({ open = 0.5, bloom = 0, folded = false, className = "", label }, ref) {
    const uid = useId();
    const petalId = `${uid}-petal`;
    const glowId = `${uid}-glow`;
    const style = { "--open": folded ? 0 : open, "--bloom": bloom } as CSSProperties;
    return <svg ref={ref} viewBox="0 0 200 200" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}
      className={`lotus ${folded ? "lotus-folded" : ""} ${className}`} style={style}>
      <defs>
        <linearGradient id={petalId} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="var(--lotus-base, #f9a8d4)" />
          <stop offset="1" stopColor="var(--lotus-tip, #fdf2f8)" />
        </linearGradient>
        <radialGradient id={glowId}><stop offset="0" stopColor="var(--lotus-glow, #f472b6)" stopOpacity=".55" /><stop offset="1" stopColor="var(--lotus-glow, #f472b6)" stopOpacity="0" /></radialGradient>
      </defs>
      <circle className="lotus-glow" cx="100" cy="118" r="90" fill={`url(#${glowId})`} />
      <path d="M38 150 C70 162 130 162 162 150" className="lotus-water" fill="none" strokeWidth="3" strokeLinecap="round" />
      {outer.map(k => <path key={`o${k}`} className="lotus-petal" style={{ "--k": k } as CSSProperties}
        d="M100 140 C84 112 86 78 100 52 C114 78 116 112 100 140 Z" fill={`url(#${petalId})`} />)}
      {inner.map(k => <path key={`i${k}`} className="lotus-petal lotus-inner" style={{ "--k": k } as CSSProperties}
        d="M100 140 C90 118 91 96 100 78 C109 96 110 118 100 140 Z" fill={`url(#${petalId})`} />)}
      <circle cx="100" cy="128" r="7" className="lotus-heart" />
    </svg>;
  }));
