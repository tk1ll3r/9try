import type { ButtonHTMLAttributes } from "react";

/** A small pill that filters or chooses; pressed when it is on. */
export function Chip({ pressed, className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { pressed: boolean }) {
  return <button type="button" aria-pressed={pressed} {...props}
    className={`pressable inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors ${pressed ? "border-transparent bg-[var(--ink)] text-[var(--paper)] shadow-[var(--e1)]" : "border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:bg-[var(--soft)]"} ${className}`} />;
}
