import type { ReactNode } from "react";

/** A titled panel that uses the same soft surface, hairline border, and whisper elevation across themes. */
export function Card({ title, action, children, className = "" }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`app-card min-w-0 rounded-[var(--r-lg)] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--e1)] ${className}`}>
    {(title || action) && <div className="mb-4 flex items-center justify-between gap-3">{title && <h2 className="font-bold">{title}</h2>}{action}</div>}
    {children}
  </section>;
}
