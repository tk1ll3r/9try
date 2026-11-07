import type { ButtonHTMLAttributes } from "react";

/** A small pill that filters or chooses; pressed when it is on. */
export function Chip({ pressed, className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { pressed: boolean }) {
  return <button type="button" aria-pressed={pressed} {...props}
    className={`pressable inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold transition-colors ${pressed ? "bg-[var(--ink)] text-[var(--paper)]" : "bg-[var(--soft)] text-[var(--muted)]"} ${className}`} />;
}
