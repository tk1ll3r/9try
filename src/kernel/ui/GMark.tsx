import { useId } from "react";
import { gMark } from "../brand";

/**
 * The app's mark, drawn inline so that it is sharp at any size and needs no file. Decorative unless given a `label`.
 */
export function GMark({ className, label }: { className?: string; label?: string }) {
  // An id fit for url(#…): React's own may hold characters a reference would have to escape.
  const fill = `gmark${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return <svg viewBox={`0 0 ${gMark.size} ${gMark.size}`} className={className} {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}>
    <defs>
      <linearGradient id={fill} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={gMark.from} /><stop offset="1" stopColor={gMark.to} /></linearGradient>
    </defs>
    <rect width={gMark.size} height={gMark.size} rx={gMark.radius} fill={`url(#${fill})`} />
    <path d={gMark.glyph} fill={gMark.glyphColor} />
    <circle cx={gMark.dot.x} cy={gMark.dot.y} r={gMark.dot.r} fill={gMark.dot.color} />
  </svg>;
}
