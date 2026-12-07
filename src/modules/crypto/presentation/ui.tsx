// Quiet Signal primitives shared by every section of the CryptoTrust SOC console.
import { useMutation } from "@tanstack/react-query";
import { CheckCircle2, ChevronDown, RefreshCw, TriangleAlert, X } from "lucide-react";
import { Children, cloneElement, createContext, isValidElement, useContext, useId, useRef, useState, type ReactElement, type ReactNode } from "react";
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

/** Localized relative time ("vừa xong", "4 phút trước", "còn 3 phút"…), or local date once a week away. */
export function relative(value: string | number | null | undefined, now = Date.now()) {
  if (value === null || value === undefined || value === "") return "—";
  const at = new Date(value).getTime();
  if (Number.isNaN(at)) return String(value);
  const seconds = Math.round((at - now) / 1000);
  const size = Math.abs(seconds);
  if (size < 45) return t("vừa xong");
  if (size < 3600) {
    const mins = Math.max(1, Math.round(size / 60));
    return seconds < 0 ? t("{0} phút trước", mins) : t("còn {0} phút", mins);
  }
  if (size < 86_400) {
    const hours = Math.round(size / 3600);
    return seconds < 0 ? t("{0} giờ trước", hours) : t("còn {0} giờ", hours);
  }
  if (size < 7 * 86_400) {
    const daysCount = Math.round(size / 86_400);
    return seconds < 0 ? t("{0} ngày trước", daysCount) : t("còn {0} ngày", daysCount);
  }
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
  return error instanceof Error ? error.message : t("Yêu cầu thất bại.");
}

/** Tracks heading depth so Cards nested inside a LabModule render <h3> under the module's <h2>. */
const HeadingDepth = createContext<2 | 3>(2);

/** Sharp Quiet Signal Panel Card (1px machined hairline, 10px cut, crisp surface). */
export function Card({
  title,
  action,
  headingLevel,
  children,
  className = "",
}: {
  title?: ReactNode;
  action?: ReactNode;
  headingLevel?: 2 | 3;
  children: ReactNode;
  className?: string;
}) {
  const inherited = useContext(HeadingDepth);
  const level = headingLevel ?? inherited;
  const Heading = level === 3 ? "h3" : "h2";

  return (
    <section
      className={`ops-card min-w-0 rounded-[14px] border border-[var(--q-line)] bg-[var(--q-panel)] p-4 ${className}`}
    >
      {(title || action) && (
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2.5">
          {title && <Heading className="text-sm font-semibold tracking-tight text-[var(--q-ink)]">{title}</Heading>}
          {action}
        </div>
      )}
      <HeadingDepth.Provider value={3}>{children}</HeadingDepth.Provider>
    </section>
  );
}

/** Collapsible Quiet Signal Module Container with unique accessible collapse label & h2 → h3 depth. */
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
  const titleText = typeof title === "string" ? title : (code ?? "");
  const toggleAria = titleText
    ? (open ? t("Thu gọn {0}", titleText) : t("Mở rộng {0}", titleText))
    : (open ? t("Thu gọn") : t("Mở rộng"));

  return (
    <section
      id={id}
      data-lab-module={code || undefined}
      data-open={open ? "true" : "false"}
      className={`ops-lab-module min-w-0 overflow-hidden rounded-[10px] border border-[var(--q-line)] bg-[var(--q-panel)] ${className}`}
    >
      <div className="ops-lab-module-header flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {icon && (
            <div className="ops-glyph-box grid size-10 shrink-0 place-items-center text-[var(--q-ink)]">
              {icon}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              {code && (
                <span className="inline-flex items-center rounded border border-[var(--q-line-strong)] bg-[var(--q-panel)] px-1.5 py-0.5 font-mono text-xs font-bold uppercase tracking-wider text-[var(--q-ink)]">
                  {code}
                </span>
              )}
              <h2 className="text-sm font-semibold tracking-tight text-[var(--q-ink)]">{title}</h2>
              {badge}
            </div>
            {subtitle && <div className="mt-0.5 text-xs leading-5 text-[var(--q-muted)]">{subtitle}</div>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {action}
          <button
            type="button"
            aria-expanded={open}
            aria-label={toggleAria}
            onClick={() => setOpen(prev => !prev)}
            className="ops-icon-button !text-xs"
          >
            <span>{open ? t("Thu gọn") : t("Mở rộng")}</span>
            <ChevronDown size={14} className={`transition-transform duration-150 ${open ? "rotate-180 text-[var(--q-ink)]" : "text-[var(--q-muted)]"}`} aria-hidden="true" />
          </button>
        </div>
      </div>
      {open && (
        <div className="ops-lab-module-body border-t border-[var(--q-line)] p-4">
          <HeadingDepth.Provider value={3}>{children}</HeadingDepth.Provider>
        </div>
      )}
    </section>
  );
}

const buttonVariants = {
  primary: "bg-[var(--q-ink)] text-[var(--q-on-ink)] border-[var(--q-ink)]",
  secondary: "bg-[var(--q-soft)] text-[var(--q-ink)] border-[var(--q-line-strong)]",
  ghost: "bg-transparent text-[var(--q-ink)] border-[var(--q-line)]",
  danger: "bg-[var(--q-sig)] text-[var(--q-on-sig)] border-[var(--q-sig)]",
  white: "bg-[var(--q-panel)] text-[var(--q-ink)] border-[var(--q-line-strong)]",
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
      className={`app-button inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-[10px] border px-3.5 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--q-info)] disabled:pointer-events-none disabled:opacity-50 ${buttonVariants[variant]} ${className}`}
      {...props}
    />
  );
}

/** Refined Quiet SOC semantic tones: calm slate baseline + 4 restrained SOC signals (Emerald, Sky, Amber, Rose). */
export type Tone = "critical" | "alert" | "warn" | "info" | "ok" | "ink" | "quiet";

export const tones: Record<Tone, string> = {
  critical: "border-[var(--q-sig)] bg-[var(--q-sig)] text-[var(--q-on-sig)]",
  alert: "border-[color-mix(in_srgb,var(--q-sig)_38%,transparent)] bg-[var(--q-sig-soft)] text-[var(--q-sig-ink)]",
  warn: "border-[color-mix(in_srgb,var(--q-warn)_42%,transparent)] bg-[var(--q-warn-soft)] text-[var(--q-warn-ink)]",
  info: "border-[color-mix(in_srgb,var(--q-info)_38%,transparent)] bg-[var(--q-info-soft)] text-[var(--q-info-ink)]",
  ok: "border-[color-mix(in_srgb,var(--q-ok)_38%,transparent)] bg-[var(--q-ok-soft)] text-[var(--q-ok-ink)]",
  ink: "border-[var(--q-line-strong)] bg-[var(--q-panel)] text-[var(--q-ink)]",
  quiet: "border-[var(--q-line)] bg-[var(--q-soft)] text-[var(--q-muted)]",
};

export const TONE_MARK: Record<Tone, string> = {
  critical: "■",
  alert: "▲",
  warn: "▲",
  info: "●",
  ok: "✓",
  ink: "◆",
  quiet: "○",
};

export function Badge({ children, tone = "quiet", mark }: { children: ReactNode; tone?: Tone; mark?: string | boolean }) {
  const glyph = mark === true ? TONE_MARK[tone] : typeof mark === "string" ? mark : null;
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold tabular-nums ${tones[tone]}`}>
      {glyph && <span aria-hidden="true">{glyph}</span>}
      {children}
    </span>
  );
}

export function FeedbackBanner({
  tone = "ok",
  message,
  onDismiss,
}: {
  tone?: "ok" | "alert";
  message: string | null;
  onDismiss?: () => void;
}) {
  if (!message) return null;
  const isError = tone === "alert";
  return (
    <div
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      className={`flex items-center justify-between gap-2.5 rounded-[12px] border px-3.5 py-2.5 text-xs font-semibold ${
        isError
          ? "border-[color-mix(in_srgb,var(--q-sig)_45%,transparent)] bg-[var(--q-sig-soft)] text-[var(--q-sig-ink)]"
          : "border-[color-mix(in_srgb,var(--q-ok)_40%,transparent)] bg-[var(--q-ok-soft)] text-[var(--q-ok-ink)]"
      }`}
    >
      <span className="flex min-w-0 items-center gap-2">
        {isError ? <TriangleAlert size={15} className="shrink-0" aria-hidden="true" /> : <CheckCircle2 size={15} className="shrink-0" aria-hidden="true" />}
        <span className="break-words">{message}</span>
      </span>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={t("Đóng thông báo")}
          className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-[8px] opacity-80 transition-opacity hover:opacity-100"
        >
          <X size={14} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

const PASS_VALUES = new Set(["pass", "allow", "active", "ok", "verified", "enforced", "resolved", "executed"]);

export function toneFor(value: string): Tone {
  const normalized = value.toLowerCase();
  if (PASS_VALUES.has(normalized)) return "ok";
  if (normalized === "closed") return "quiet";
  if (["critical", "broken", "tampered"].includes(normalized)) return "critical";
  if (["fail", "deny", "revoked", "suspicious", "overdue", "rejected"].includes(normalized)) return "alert";
  if (["high", "warn", "warning", "pending", "verify", "off"].includes(normalized)) return "warn";
  if (["open", "medium", "acknowledged", "triaged", "investigating", "contained"].includes(normalized)) return "info";
  return "quiet";
}

export function isPassValue(value: string): boolean {
  return PASS_VALUES.has(value.toLowerCase());
}

export function severityTone(severity: string): Tone {
  return ({ critical: "critical", high: "warn", medium: "info", low: "quiet" } as Record<string, Tone>)[severity.toLowerCase()] ?? "quiet";
}

export function severityLabel(severity: string): string {
  switch (severity.toLowerCase()) {
    case "critical": return t("Nghiêm trọng");
    case "high": return t("Cao");
    case "medium": return t("Trung bình");
    case "low": return t("Thấp");
    default: return severity;
  }
}

export function severityMark(severity: string): string {
  return TONE_MARK[severityTone(severity)];
}

export function Metric({ label, value, hint, rail }: { label: string; value: ReactNode; hint?: ReactNode; rail?: "danger" | "neutral" }) {
  return (
    <div className="ops-kpi" data-rail={rail === "danger" ? "danger" : undefined}>
      <p className="font-mono text-xs font-semibold uppercase tracking-wider text-[var(--q-muted)]">{label}</p>
      <div className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums tracking-tight ${rail === "danger" ? "text-[var(--q-sig-ink)]" : "text-[var(--q-ink)]"}`}>{value}</div>
      {hint && <div className="mt-1 text-xs leading-5 text-[var(--q-muted)]">{hint}</div>}
    </div>
  );
}

const Columns = createContext<readonly string[]>([]);

export function Table({
  columns,
  children,
  empty = false,
  emptyText,
  scroll = false,
}: {
  columns: string[];
  children?: ReactNode;
  empty?: boolean;
  emptyText?: ReactNode;
  scroll?: boolean;
}) {
  return (
    <div className="min-w-0 overflow-hidden rounded-[8px] border border-[var(--q-line)] bg-[var(--q-panel)]">
      <div className={scroll ? "max-h-[32rem] overflow-auto overscroll-x-contain" : "overflow-x-auto overscroll-x-contain"}>
        <table className="w-full border-collapse text-left text-[13px] max-sm:block sm:min-w-[42rem]">
          <thead className="sticky top-0 z-[1] border-b border-[var(--q-line)] bg-[var(--q-soft)] font-mono text-xs text-[var(--q-muted)] max-sm:hidden">
            <tr>
              {columns.map((column, index) => (
                <th key={`${index}-${column}`} scope="col" className="whitespace-nowrap px-3.5 py-2.5 font-bold uppercase tracking-wider text-[var(--q-muted)]">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <Columns.Provider value={columns}>
            <tbody className="divide-y divide-[var(--q-line)] max-sm:block max-sm:divide-y-0 max-sm:p-2">
              {empty ? (
                <tr className="max-sm:block">
                  <td colSpan={columns.length} className="px-4 py-8 text-center text-sm font-semibold text-[var(--q-muted)] max-sm:block">
                    {emptyText ?? t("Chưa có dữ liệu.")}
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
    <tr className="border-b border-[var(--q-line)] align-top transition-colors hover:bg-[var(--q-hover)]/60 last:border-b-0 max-sm:block max-sm:my-2 max-sm:rounded-[8px] max-sm:border max-sm:border-[var(--q-line)] max-sm:bg-[var(--q-panel)] max-sm:p-3">
      {Children.map(children, child => {
        if (!isValidElement(child)) return child;
        index += 1;
        return cloneElement(child as ReactElement<{ label?: string }>, { label: columns[index] });
      })}
    </tr>
  );
}

export function Cell({ children, className = "", label }: { children?: ReactNode; className?: string; label?: string }) {
  return (
    <td
      data-label={label || undefined}
      className={`px-3.5 py-2.5 tabular-nums text-[var(--q-ink)] max-sm:flex max-sm:min-w-0 max-sm:gap-3 max-sm:py-1.5 ${
        label
          ? "max-sm:before:w-28 max-sm:before:shrink-0 max-sm:before:font-mono max-sm:before:text-xs max-sm:before:font-bold max-sm:before:text-[var(--q-muted)] max-sm:before:content-[attr(data-label)]"
          : ""
      } ${className}`}
    >
      {label ? <div className="min-w-0 flex-1">{children}</div> : children}
    </td>
  );
}

export function Mono({ children }: { children: ReactNode }) {
  return <span className="font-mono text-xs break-all font-medium tracking-tight text-[var(--q-ink)]">{children}</span>;
}

export function Json({ value }: { value: unknown }) {
  return (
    <pre className="max-h-40 max-w-full overflow-auto rounded-[7px] border border-[var(--q-line)] bg-[var(--q-soft)] p-3 font-mono text-xs leading-5 text-[var(--q-ink)]">
      {JSON.stringify(value, null, 2) ?? "null"}
    </pre>
  );
}

/**
 * WAI-ARIA Tabs: role="tablist" + role="tab" with aria-controls, roving tabIndex,
 * ArrowLeft / ArrowRight / Home / End keyboard navigation, and optional role="tabpanel" wrapper.
 */
export function Tabs<Id extends string>({
  label,
  value,
  onChange,
  tabs,
  panelId,
  children,
}: {
  label: string;
  value: Id;
  onChange: (id: Id) => void;
  tabs: readonly { id: Id; label: string; count?: number | null }[];
  panelId?: string;
  children?: ReactNode;
}) {
  const baseId = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const activeTabId = `${baseId}-tab-${value}`;
  const resolvedPanelId = panelId ?? (children !== undefined ? `${baseId}-panel-${value}` : undefined);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!tabs.length) return;
    const currentIndex = Math.max(0, tabs.findIndex(item => item.id === value));
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % tabs.length;
    else if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = tabs.length - 1;
    if (nextIndex !== null) {
      event.preventDefault();
      const target = tabs[nextIndex];
      onChange(target.id);
      refs.current[nextIndex]?.focus();
    }
  };

  const tablist = (
    <div
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className="shell-tabs-scroll flex gap-1 overflow-x-auto overscroll-x-contain rounded-[12px] border border-[var(--q-line)] bg-[var(--q-soft)] p-1"
    >
      {tabs.map((tab, index) => {
        const active = value === tab.id;
        return (
          <button
            key={tab.id}
            ref={el => { refs.current[index] = el; }}
            id={`${baseId}-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={resolvedPanelId}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(tab.id)}
            className={`inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-[9px] px-3.5 text-xs font-semibold whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--q-info)] ${
              active
                ? "bg-[var(--q-panel)] text-[var(--q-ink)] shadow-xs"
                : "text-[var(--q-muted)] hover:bg-[var(--q-hover)] hover:text-[var(--q-ink)]"
            }`}
          >
            {tab.label}
            {tab.count ? (
              <span className={`rounded-full px-2 py-0.5 font-mono text-xs font-semibold tabular-nums ${
                active
                  ? "bg-[var(--q-soft)] text-[var(--q-ink)] border border-[var(--q-line)]"
                  : "bg-[var(--q-panel)] text-[var(--q-muted)] border border-[var(--q-line)]"
              }`}>
                {tab.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );

  if (children === undefined) return tablist;
  return (
    <div className="space-y-4">
      {tablist}
      <div role="tabpanel" id={resolvedPanelId} aria-labelledby={activeTabId} tabIndex={0} className="focus-visible:outline-none">
        {children}
      </div>
    </div>
  );
}

export function Loading({ label }: { label?: string } = {}) {
  const text = label ?? t("Đang tải nội dung…");
  return (
    <Card>
      <div role="status" aria-label={text} className="space-y-3.5">
        <div className="skeleton h-5 w-48 max-w-full rounded" aria-hidden="true" />
        <div className="skeleton h-24 rounded" aria-hidden="true" />
        <div className="skeleton h-16 rounded" aria-hidden="true" />
        <span className="sr-only">{text}</span>
      </div>
    </Card>
  );
}

export function InlineSkeleton({ lines = 3, label }: { lines?: number; label?: string }) {
  const text = label ?? t("Đang tải…");
  return (
    <div role="status" aria-label={text} className="space-y-2 py-2">
      {Array.from({ length: lines }, (_, index) => (
        <div key={index} aria-hidden="true" className={`skeleton h-4 rounded ${index === 0 ? "w-2/5" : index === lines - 1 ? "w-3/4" : "w-full"}`} />
      ))}
      <span className="sr-only">{text}</span>
    </div>
  );
}

export function QueryError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <Card className="border-[var(--q-sig-ink)]">
      <div role="alert" className="flex items-start gap-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-[7px] border border-[color-mix(in_srgb,var(--q-sig-ink)_50%,transparent)] bg-[var(--q-sig-soft)] text-[var(--q-sig-ink)]">
          <TriangleAlert size={19} aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-[var(--q-ink)]">{t("Cổng bảo mật không phản hồi.")}</p>
          <p className="mt-1 text-xs text-[var(--q-muted)]">{errorText(error)}</p>
          <Button className="mt-3" variant="secondary" onClick={retry}>
            <RefreshCw size={14} aria-hidden="true" /> {t("Thử lại")}
          </Button>
        </div>
      </div>
    </Card>
  );
}

export function ChainResult({ result, error, pending }: { result?: ChainVerification; error: unknown; pending: boolean }) {
  if (pending) return <p role="status" className="text-xs font-semibold text-[var(--q-muted)]">{t("Đang kiểm tra từng mã băm sự kiện…")}</p>;
  if (error) return <p role="alert" className="text-xs font-bold text-[var(--q-sig-ink)]">{errorText(error)}</p>;
  if (!result) return <p role="status" className="text-xs font-semibold text-[var(--q-muted)]">{t("Chuỗi chưa được xác minh trong phiên xem này.")}</p>;
  return (
    <div
      role={result.ok ? "status" : "alert"}
      className={`rounded-[12px] border p-3.5 text-xs ${
        result.ok
          ? "border-[color-mix(in_srgb,var(--q-ok)_40%,transparent)] bg-[var(--q-ok-soft)] text-[var(--q-ok-ink)]"
          : "border-[color-mix(in_srgb,var(--q-sig)_45%,transparent)] bg-[var(--q-sig-soft)] text-[var(--q-sig-ink)]"
      }`}
    >
      <p className="font-mono text-sm font-bold">
        {result.ok
          ? t("✓ Chuỗi toàn vẹn")
          : result.problem === "head_mismatch"
            ? t("⚠ Chuỗi bị cắt đuôi (đầu chuỗi tính lại không khớp)")
            : result.problem === "leaf_gap"
              ? t("⚠ Lỗ hổng chỉ số lá tại sự kiện #{0}", result.first_bad_event_id ?? "?")
              : t("⚠ Chuỗi đứt tại sự kiện #{0}", result.first_bad_event_id ?? "?")}
      </p>
      <p className="mt-1 font-mono text-xs text-[var(--q-ink)] tabular-nums">
        {t("Đã kiểm tra {0} sự kiện · đầu chuỗi {1}", number(result.checked, 0), short(result.stored_head, 18))}
        {result.redacted_metadata ? ` · ${t("{0} dòng ẩn danh metadata", number(result.redacted_metadata, 0))}` : ""}
      </p>
    </div>
  );
}

export function ChainPanel({ chain, api }: { chain: { head_event_id: number; head_hash: string; updated_at: string } | null; api: CryptoConsoleApi }) {
  const verify = useMutation({ mutationFn: () => api.verifyChain() });
  return (
    <Card
      title={t("Chuỗi băm SHA-256")}
      action={
        <Button variant="secondary" onClick={() => verify.mutate()} disabled={verify.isPending}>
          <RefreshCw size={14} className={verify.isPending ? "animate-spin" : ""} aria-hidden="true" /> {t("Kiểm chứng")}
        </Button>
      }
    >
      {chain ? (
        <div className="space-y-2 text-xs">
          <div className="flex justify-between gap-3 border-b border-[var(--q-line)] pb-2">
            <span className="font-semibold text-[var(--q-muted)]">{t("Sự kiện đầu chuỗi")}</span>
            <b className="font-mono font-bold tabular-nums">#{chain.head_event_id}</b>
          </div>
          <div className="border-b border-[var(--q-line)] pb-2">
            <span className="font-semibold text-[var(--q-muted)]">{t("Mã băm đầu chuỗi")}</span>
            <div className="mt-1"><Mono>{chain.head_hash}</Mono></div>
          </div>
          <div className="flex justify-between gap-3">
            <span className="font-semibold text-[var(--q-muted)]">{t("Cập nhật lúc")}</span>
            <span className="font-mono font-medium tabular-nums">{time(chain.updated_at)}</span>
          </div>
        </div>
      ) : (
        <p className="text-sm text-[var(--q-muted)]">{t("Chưa có sự kiện đầu chuỗi.")}</p>
      )}
      <div className="mt-3">
        <ChainResult result={verify.data} error={verify.error} pending={verify.isPending} />
      </div>
    </Card>
  );
}
