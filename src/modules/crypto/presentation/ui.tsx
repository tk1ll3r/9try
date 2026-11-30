// Small building blocks shared by every section of the CryptoTrust console.
import { useMutation } from "@tanstack/react-query";
import { ChevronDown, RefreshCw, TriangleAlert } from "lucide-react";
import { Children, cloneElement, createContext, isValidElement, useContext, useState, type ReactElement, type ReactNode } from "react";
import type { ChainVerification, CryptoConsoleApi } from "../domain/CryptoGateway";
import { t } from "../../../kernel/i18n";

export const key = (...parts: (string | number)[]) => ["crypto", ...parts] as const;
export const days = { "24h": 1, "7d": 7, "30d": 30 } as const;
export type Range = keyof typeof days;

export function number(value: number | null | undefined, digits = 2) {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: digits }).format(value);
}

export function percent(value: number | null | undefined) {
  if (value === null || value === undefined) return "—";
  return `${number(value * 100, 2)}%`;
}

export function short(value: string | null | undefined, length = 14) {
  if (!value) return "—";
  return value.length > length ? `${value.slice(0, length)}…` : value;
}

export function time(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === "") return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleString();
}

/** "just now", "4 min ago", "in 3 min", "2 h ago"… and the date once it is a week away. */
export function relative(value: string | number | null | undefined, now = Date.now()) {
  if (value === null || value === undefined || value === "") return "—";
  const at = new Date(value).getTime();
  if (Number.isNaN(at)) return String(value);
  const seconds = Math.round((at - now) / 1000);
  const size = Math.abs(seconds);
  const say = (amount: number, unit: string) => (seconds < 0 ? `${amount} ${unit} ago` : `in ${amount} ${unit}`);
  // Clocks of the gateway and the browser differ by a few seconds; that is still "now".
  if (size < 45) return "just now";
  if (size < 3600) return say(Math.max(1, Math.round(size / 60)), "min");
  if (size < 86_400) return say(Math.round(size / 3600), "h");
  if (size < 7 * 86_400) return say(Math.round(size / 86_400), "d");
  return new Date(at).toLocaleDateString();
}

/** A time said the short way, with the full date and time on hover and for assistive technology. */
export function When({ value, now }: { value: string | number | null | undefined; now?: number }) {
  if (value === null || value === undefined || value === "") return <>—</>;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return <>{String(value)}</>;
  return <time dateTime={date.toISOString()} title={date.toLocaleString()} className="whitespace-nowrap tabular-nums">{relative(value, now)}</time>;
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : "The request failed.";
}

/** 9try Vibrant Block Card: 2px solid border, neo-brutalist offset block shadow, rounded-2xl */
export function Card({
  title,
  action,
  children,
  className = "",
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`app-card min-w-0 rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] p-5 shadow-[3px_3px_0_var(--edge,var(--border))] transition-[transform,box-shadow,border-color] ${className}`}
    >
      {(title || action) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          {title && <h2 className="text-base font-bold tracking-tight text-[var(--ink)]">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** Modular Cyber & Cryptography Lab Container: collapsible tactical module with neon glyph frame, code badge, h2 title, and action slot */
export function LabModule({
  id,
  code,
  title,
  subtitle,
  icon,
  badge,
  action,
  defaultOpen = true,
  className = "",
  children,
}: {
  id?: string;
  code?: string;
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
  action?: ReactNode;
  defaultOpen?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section
      id={id}
      data-lab-module={code || undefined}
      data-open={open ? "true" : "false"}
      className={`ops-lab-module app-card min-w-0 overflow-hidden rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] shadow-[3px_3px_0_var(--edge,var(--border))] transition-[transform,box-shadow,border-color] ${className}`}
    >
      <div className="ops-lab-module-header flex flex-wrap items-center justify-between gap-3 bg-[var(--soft)]/65 px-4 py-3 sm:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {icon && (
            <div className="ops-glyph-box grid size-11 shrink-0 place-items-center rounded-xl border-2 border-[var(--border)] bg-[var(--paper)] text-[var(--cyan)] shadow-[2px_2px_0_var(--edge)]">
              {icon}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              {code && (
                <span className="inline-flex items-center rounded-md border border-sky-400/50 bg-sky-500/15 px-2 py-0.5 font-mono text-xs font-black uppercase tracking-wider text-sky-300">
                  {code}
                </span>
              )}
              <h2 className="text-base font-black tracking-tight text-[var(--ink)]">{title}</h2>
              {badge}
            </div>
            {subtitle && <div className="mt-0.5 text-xs leading-5 text-[var(--muted)]">{subtitle}</div>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {action}
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((prev) => !prev)}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border-2 border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-bold text-[var(--ink)] shadow-[2px_2px_0_var(--edge)] transition-[transform,background-color,border-color,color] hover:border-[var(--muted)] hover:bg-[var(--paper)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
          >
            <span>{open ? t("Thu gọn") : t("Mở module")}</span>
            <ChevronDown size={15} className={`transition-transform duration-150 ${open ? "rotate-180 text-[var(--cyan)]" : "text-[var(--muted)]"}`} aria-hidden />
          </button>
        </div>
      </div>
      {open && (
        <div className="ops-lab-module-body border-t-2 border-[var(--border)] p-4 sm:p-5">
          {children}
        </div>
      )}
    </section>
  );
}

/** 9try Vibrant Block Button: 2px border, tactile offset block shadow, springy press micro-interactions */
const buttonVariants = {
  primary:
    "border-2 border-[var(--ink)] bg-[var(--ok)] text-[var(--paper)] font-bold shadow-[2px_2px_0_var(--edge,var(--border))] hover:shadow-[3px_3px_0_var(--edge,var(--border))] hover:-translate-y-0.5 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none",
  secondary:
    "border-2 border-[var(--border)] bg-[var(--soft)] text-[var(--ink)] font-semibold shadow-[2px_2px_0_var(--edge,var(--border))] hover:border-[var(--muted)] hover:bg-[var(--surface)] hover:shadow-[3px_3px_0_var(--edge,var(--border))] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none",
  ghost:
    "border-2 border-transparent bg-transparent text-[var(--muted)] hover:border-[var(--border)] hover:bg-[var(--soft)] hover:text-[var(--ink)] active:translate-x-[1px] active:translate-y-[1px]",
  danger:
    "border-2 border-red-500 bg-red-600 text-white font-bold shadow-[2px_2px_0_var(--edge,rgba(0,0,0,0.5))] hover:bg-red-500 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none",
  white:
    "border-2 border-white bg-white text-zinc-950 font-bold shadow-[2px_2px_0_var(--edge,var(--border))] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none",
};

export function Button({
  className = "",
  variant = "primary",
  type = "button",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof buttonVariants;
}) {
  return (
    <button
      type={type}
      data-variant={variant}
      className={`app-button inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm transition-[transform,box-shadow,background-color,border-color,color,opacity] duration-150 ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] disabled:pointer-events-none disabled:opacity-50 ${buttonVariants[variant]} ${className}`}
      {...props}
    />
  );
}

export type Tone = "green" | "red" | "orange" | "amber" | "blue" | "slate" | "violet";

// 9try Vibrant Block status pills and badges: 2px bold border, bright tints, crisp contrast
export const tones: Record<Tone, string> = {
  green: "border-emerald-400 bg-emerald-500/15 text-emerald-300 shadow-[1px_1px_0_rgba(52,211,153,0.3)]",
  red: "border-rose-400 bg-rose-500/15 text-rose-300 shadow-[1px_1px_0_rgba(251,113,133,0.3)]",
  orange: "border-orange-400 bg-orange-500/15 text-orange-300 shadow-[1px_1px_0_rgba(251,146,60,0.3)]",
  amber: "border-amber-400 bg-amber-500/15 text-amber-300 shadow-[1px_1px_0_rgba(251,191,36,0.3)]",
  blue: "border-sky-400 bg-sky-500/15 text-sky-300 shadow-[1px_1px_0_rgba(56,189,248,0.3)]",
  slate: "border-[var(--border)] bg-[var(--soft)] text-[var(--ink)] shadow-[1px_1px_0_var(--edge,var(--border))]",
  violet: "border-purple-400 bg-purple-500/15 text-purple-300 shadow-[1px_1px_0_rgba(192,132,252,0.3)]",
};

export function Badge({ children, tone = "slate" }: { children: ReactNode; tone?: Tone }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-lg border-2 px-2.5 py-0.5 text-xs font-bold tracking-wide tabular-nums ${tones[tone]}`}>
      {children}
    </span>
  );
}

export function toneFor(value: string): Tone {
  const normalized = value.toLowerCase();
  if (["pass", "allow", "active", "ok", "verified", "closed"].includes(normalized)) return "green";
  if (["fail", "deny", "critical", "revoked", "broken"].includes(normalized)) return "red";
  if (normalized === "high") return "orange";
  if (["open", "pending", "medium", "warn", "warning"].includes(normalized)) return "amber";
  if (["acknowledged", "info"].includes(normalized)) return "blue";
  if (normalized === "crypto_admin") return "violet";
  return "slate";
}

/** Severity of a detection or rule: critical red, high orange, medium amber, low grey. */
export function severityTone(severity: string): Tone {
  return ({ critical: "red", high: "orange", medium: "amber", low: "slate" } as Record<string, Tone>)[severity] ?? "slate";
}

export function Metric({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="min-w-0 rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] p-4 shadow-[3px_3px_0_var(--edge,var(--border))] transition-[box-shadow,border-color] hover:shadow-[4px_4px_0_var(--edge,var(--border))]">
      <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{label}</p>
      <div className="mt-1.5 text-2xl font-black tabular-nums tracking-tight text-[var(--ink)]">{value}</div>
      {hint && <div className="mt-1 text-xs leading-5 text-[var(--muted)]">{hint}</div>}
    </div>
  );
}

/** The columns of the table a row belongs to: on a phone each cell shows its column name beside its value. */
const Columns = createContext<readonly string[]>([]);

/**
 * A table on a wide screen; under `sm` every row becomes a card of "column: value" lines, so nothing has to be
 * scrolled sideways on a phone.
 */
export function Table({
  columns,
  children,
  empty = false,
  emptyText = "No rows yet.",
  scroll = false,
}: {
  columns: string[];
  children?: ReactNode;
  empty?: boolean;
  emptyText?: ReactNode;
  scroll?: boolean;
}) {
  return (
    <div className="min-w-0 overflow-hidden rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] shadow-[3px_3px_0_var(--edge,var(--border))]">
      <div
        className={
          scroll
            ? "max-h-[32rem] overflow-auto overscroll-x-contain"
            : "overflow-x-auto overscroll-x-contain"
        }
      >
        <table className="w-full border-collapse text-left text-[13px] max-sm:block sm:min-w-[42rem]">
          <thead className="sticky top-0 z-[1] border-b-2 border-[var(--border)] bg-[var(--soft)] text-xs text-[var(--muted)] max-sm:hidden">
            <tr>
              {columns.map((column, index) => (
                <th
                  key={`${index}-${column}`}
                  scope="col"
                  className="whitespace-nowrap px-4 py-3 font-bold uppercase tracking-wider text-[var(--ink)]"
                >
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <Columns.Provider value={columns}>
            <tbody className="divide-y-2 divide-[var(--border)] max-sm:block max-sm:divide-y-0 max-sm:p-2">
              {empty ? (
                <tr className="max-sm:block">
                  <td
                    colSpan={columns.length}
                    className="px-4 py-8 text-center text-sm font-semibold text-[var(--muted)] max-sm:block"
                  >
                    {emptyText}
                  </td>
                </tr>
              ) : (
                children
              )}
            </tbody>
          </Columns.Provider>
        </table>
      </div>
    </div>
  );
}

export function Row({ children }: { children: ReactNode }) {
  const columns = useContext(Columns);
  let index = -1;
  return (
    <tr className="border-b-2 border-[var(--border)] align-top transition-colors hover:bg-[var(--soft)]/50 last:border-b-0 max-sm:block max-sm:my-2 max-sm:rounded-xl max-sm:border-2 max-sm:border-[var(--border)] max-sm:bg-[var(--surface)] max-sm:p-3 max-sm:shadow-[2px_2px_0_var(--edge,var(--border))]">
      {Children.map(children, (child) => {
        if (!isValidElement(child)) return child;
        index += 1;
        return cloneElement(child as ReactElement<{ label?: string }>, {
          label: columns[index],
        });
      })}
    </tr>
  );
}

export function Cell({
  children,
  className = "",
  label,
}: {
  children?: ReactNode;
  className?: string;
  label?: string;
}) {
  return (
    <td
      data-label={label || undefined}
      className={`px-4 py-3 tabular-nums text-[var(--ink)] max-sm:flex max-sm:min-w-0 max-sm:gap-3 max-sm:py-1.5 ${
        label
          ? "max-sm:before:w-28 max-sm:before:shrink-0 max-sm:before:text-xs max-sm:before:font-bold max-sm:before:text-[var(--muted)] max-sm:before:content-[attr(data-label)]"
          : ""
      } ${className}`}
    >
      {label ? <div className="min-w-0 flex-1">{children}</div> : children}
    </td>
  );
}

export function Mono({ children }: { children: ReactNode }) {
  return <span className="font-mono text-xs break-all tracking-tight font-medium text-[var(--ink)]">{children}</span>;
}

export function Json({ value }: { value: unknown }) {
  return (
    <pre className="max-h-40 max-w-full overflow-auto rounded-xl border-2 border-[var(--border)] bg-[var(--soft)] p-3 font-mono text-xs leading-5 text-[var(--muted)] shadow-inner">
      {JSON.stringify(value, null, 2) ?? "null"}
    </pre>
  );
}

/** Tabs inside a section. Every tab stays visible; the chosen one is pressed. */
export function Tabs<Id extends string>({
  label,
  value,
  onChange,
  tabs,
}: {
  label: string;
  value: Id;
  onChange: (id: Id) => void;
  tabs: readonly { id: Id; label: string; count?: number | null }[];
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="shell-tabs-scroll flex gap-1.5 overflow-x-auto overscroll-x-contain rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-[2px_2px_0_var(--edge,var(--border))]"
    >
      {tabs.map((tab) => {
        const active = value === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-3.5 text-xs font-bold whitespace-nowrap transition-[transform,box-shadow,background-color,border-color,color] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] ${
              active
                ? "border-2 border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)] shadow-[2px_2px_0_var(--edge,var(--border))]"
                : "border-2 border-transparent text-[var(--muted)] hover:border-[var(--border)] hover:bg-[var(--soft)] hover:text-[var(--ink)] active:translate-x-[1px] active:translate-y-[1px]"
            }`}
          >
            {tab.label}
            {tab.count ? (
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-black tabular-nums border ${
                  active
                    ? "border-[var(--paper)]/30 bg-[var(--paper)]/20 text-[var(--paper)]"
                    : "border-[var(--border)] bg-[var(--soft)] text-[var(--ink)]"
                }`}
              >
                {tab.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function Loading({ label = "Loading content…" }: { label?: string } = {}) {
  return (
    <Card>
      <div role="status" aria-label={label} className="space-y-4">
        <div className="skeleton h-5 w-48 max-w-full rounded-lg" aria-hidden="true" />
        <div className="skeleton h-24 rounded-xl" aria-hidden="true" />
        <div className="skeleton h-16 rounded-xl" aria-hidden="true" />
        <span className="sr-only">{label}</span>
      </div>
    </Card>
  );
}

export function InlineSkeleton({ lines = 3, label = "Loading…" }: { lines?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-2.5 py-2">
      {Array.from({ length: lines }, (_, index) => (
        <div
          key={index}
          aria-hidden="true"
          className={`skeleton h-4 rounded-lg ${
            index === 0 ? "w-2/5" : index === lines - 1 ? "w-3/4" : "w-full"
          }`}
        />
      ))}
      <span className="sr-only">{label}</span>
    </div>
  );
}

export function QueryError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <Card className="border-amber-400/70">
      <div role="alert" className="flex items-start gap-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-xl border-2 border-amber-500/60 bg-amber-500/10 text-amber-400">
          <TriangleAlert size={20} aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <p className="font-black text-base text-[var(--ink)]">The gateway could not answer.</p>
          <p className="mt-1 text-sm text-[var(--muted)]">{errorText(error)}</p>
          <Button className="mt-3.5" variant="secondary" onClick={retry}>
            <RefreshCw size={15} aria-hidden /> Retry
          </Button>
        </div>
      </div>
    </Card>
  );
}

export function ChainResult({ result, error, pending }: { result?: ChainVerification; error: unknown; pending: boolean }) {
  if (pending) return <p role="status" className="text-xs font-semibold text-[var(--muted)]">Checking every event hash…</p>;
  if (error) return <p role="alert" className="text-xs font-bold text-rose-400">{errorText(error)}</p>;
  if (!result) return <p role="status" className="text-xs font-semibold text-[var(--muted)]">The chain has not been checked in this view yet.</p>;
  return (
    <div
      role={result.ok ? "status" : "alert"}
      className={`rounded-xl border-2 p-3.5 text-xs shadow-[2px_2px_0_var(--edge,var(--border))] ${
        result.ok
          ? "border-emerald-400/80 bg-emerald-500/10 text-emerald-200"
          : "border-rose-400/80 bg-rose-500/10 text-rose-200"
      }`}
    >
      <p className="font-black text-sm">{result.ok ? "✓ Chain verified" : `⚠ Chain broken at event ${result.first_bad_event_id ?? "?"}`}</p>
      <p className="mt-1 font-semibold text-[var(--muted)] tabular-nums">{number(result.checked, 0)} events checked · stored head {short(result.stored_head, 18)}</p>
    </div>
  );
}

export function ChainPanel({ chain, api }: { chain: { head_event_id: number; head_hash: string; updated_at: string } | null; api: CryptoConsoleApi }) {
  const verify = useMutation({ mutationFn: () => api.verifyChain() });
  return (
    <Card
      title="Hash chain"
      action={
        <Button variant="secondary" onClick={() => verify.mutate()} disabled={verify.isPending}>
          <RefreshCw size={15} className={verify.isPending ? "animate-spin" : ""} /> Verify
        </Button>
      }
    >
      {chain ? (
        <div className="space-y-2.5 text-xs">
          <div className="flex justify-between gap-3 border-b border-[var(--border)]/50 pb-2">
            <span className="font-semibold text-[var(--muted)]">Head event</span>
            <b className="tabular-nums font-bold">#{chain.head_event_id}</b>
          </div>
          <div className="border-b border-[var(--border)]/50 pb-2">
            <span className="font-semibold text-[var(--muted)]">Head hash</span>
            <div className="mt-1">
              <Mono>{chain.head_hash}</Mono>
            </div>
          </div>
          <div className="flex justify-between gap-3">
            <span className="font-semibold text-[var(--muted)]">Updated</span>
            <span className="tabular-nums font-medium">{time(chain.updated_at)}</span>
          </div>
        </div>
      ) : (
        <p className="text-sm text-[var(--muted)]">No chain head yet.</p>
      )}
      <div className="mt-4">
        <ChainResult result={verify.data} error={verify.error} pending={verify.isPending} />
      </div>
    </Card>
  );
}
