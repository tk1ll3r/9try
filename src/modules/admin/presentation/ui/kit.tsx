import { ArrowDownRight, ArrowUpRight, Download, Minus } from "lucide-react";
import { useId, type ReactNode } from "react";
import { locale, t } from "../../../../kernel/i18n";
import { change, toCsv } from "../../domain/Admin";
import { formatNumber, Sparkline } from "./charts";

export type KpiAccent = "rose" | "blue" | "emerald" | "amber" | "violet";

/** A titled Bento panel with hint, optional action controls, and clean elevation. */
export function Panel({ title, hint, actions, children, className = "" }: { title: string; hint?: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  const id = useId();
  return <section aria-labelledby={id} className={`admin-panel ${className}`}>
    <header className="admin-panel-head">
      <div className="min-w-0">
        <h2 id={id} className="admin-panel-title">{title}</h2>
        {hint && <p className="admin-panel-hint">{hint}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap justify-end gap-1.5">{actions}</div>}
    </header>
    {children}
  </section>;
}

/** Saves rows as a UTF-8 BOM CSV file that Excel opens cleanly in Vietnamese. */
export function downloadCsv(name: string, rows: readonly (readonly (string | number | null | undefined)[])[]) {
  const blob = new Blob(["\uFEFF", toCsv(rows)], { type: "text/csv;charset=utf-8" });
  const address = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: address, download: `${name}.csv` });
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(address), 10_000);
}

export function CsvButton({ name, what, rows }: { name: string; what: string; rows: () => (string | number | null | undefined)[][] }) {
  return <button type="button" className="admin-icon-button" aria-label={t("Tải CSV: {0}", what)} title={t("Tải CSV")} onClick={() => downloadCsv(name, rows())}>
    <Download size={16} aria-hidden="true" /><span className="hidden sm:inline">CSV</span>
  </button>;
}

/**
 * Executive KPI card (hero or compact target-bar variant): icon badge, tabular Fira Code value,
 * area sparkline, pill delta badge (color + arrow + text), and optional progress bar.
 */
export function KpiCard({ label, value, current, previous, points = false, goodWhenDown = false, spark, note, icon, accent = "rose", variant = "hero", progressPct }: {
  label: string; value: string; current: number | null; previous: number | null; points?: boolean; goodWhenDown?: boolean;
  spark?: (number | null)[]; note?: string; icon?: ReactNode; accent?: KpiAccent; variant?: "hero" | "compact"; progressPct?: number | null;
}) {
  const moved = change(current, previous, points);
  const good = moved.direction === "flat" ? null : (moved.direction === "up") !== goodWhenDown;
  const amount = moved.value === null ? null : `${moved.value > 0 ? "+" : ""}${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(moved.value)}${points ? "" : "%"}`;
  const words = moved.value === null ? t("chưa có kỳ trước để so")
    : moved.direction === "flat" ? t("không đổi so với kỳ trước")
    : points ? t("{0} điểm so với kỳ trước", amount!) : t("{0} so với kỳ trước", amount!);
  const Icon = moved.direction === "up" ? ArrowUpRight : moved.direction === "down" ? ArrowDownRight : Minus;

  if (variant === "compact") {
    const compactLabel = moved.value === null ? "—" : moved.direction === "flat" ? "±0" : amount!;
    return <div className="admin-kpi-compact" data-accent={accent}>
      <div className="flex items-baseline justify-between gap-2">
        <p className="admin-kpi-label truncate">{label}</p>
        <p className="admin-kpi-delta !mt-0 !px-2 !py-0.5" data-good={good === null ? undefined : String(good)}>
          {moved.direction !== "flat" && <Icon size={12} aria-hidden="true" />}<span>{compactLabel}</span>
        </p>
      </div>
      <p className="admin-kpi-value">{value}</p>
      {progressPct !== undefined && progressPct !== null && (
        <div className="admin-mini-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, Math.max(2, progressPct))}%` }} /></div>
      )}
      {note && <p className="admin-kpi-note">{note}</p>}
    </div>;
  }

  return <div className="admin-kpi" data-accent={accent}>
    <div className="admin-kpi-top">
      <p className="admin-kpi-label">{label}</p>
      {icon && <span className="admin-kpi-icon" aria-hidden="true">{icon}</span>}
    </div>
    <div className="mt-1 flex items-end justify-between gap-2">
      <p className="admin-kpi-value">{value}</p>
      {spark && <Sparkline values={spark} />}
    </div>
    <p className="admin-kpi-delta" data-good={good === null ? undefined : String(good)}>
      <Icon size={14} aria-hidden="true" /><span>{words}</span>
    </p>
    {note && <p className="admin-kpi-note">{note}</p>}
  </div>;
}

export function Badge({ tone, children }: { tone?: "danger" | "warn" | "ok" | "info"; children: ReactNode }) {
  return <span className="admin-badge" data-tone={tone}>{children}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="admin-empty">{children}</p>;
}

export const count = (value: number | null) => value === null ? "—" : formatNumber(value);
