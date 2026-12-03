import { AlertTriangle } from "lucide-react";
import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { locale, t } from "../../../../kernel/i18n";
import { shadeOf, ticks } from "../../domain/Admin";

export const shortDay = (day: string) => new Date(`${day.slice(0, 10)}T00:00:00`).toLocaleDateString(locale, { day: "numeric", month: "numeric" });
const longDay = (day: string) => new Date(`${day.slice(0, 10)}T00:00:00`).toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "numeric" });
export const formatNumber = (value: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value);

function useWidth<Element extends HTMLElement>(fallback = 600) {
  const ref = useRef<Element>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => setWidth(Math.max(160, Math.round(node.clientWidth)));
    measure();
    if (!("ResizeObserver" in window)) return;
    const watcher = new ResizeObserver(measure);
    watcher.observe(node);
    return () => watcher.disconnect();
  }, []);
  return [ref, width] as const;
}

export type ChartTone = 1 | 2 | 3 | 4 | 5;
export interface Series { name: string; values: (number | null)[]; tone: ChartTone; bold?: boolean; dashed?: boolean; area?: boolean }
interface Frame { width: number; height: number; left: number; right: number; top: number; bottom: number }

const toneVar = (tone: ChartTone) => `var(--chart-${tone})`;

function Axes({ frame, steps, days, format }: { frame: Frame; steps: number[]; days: string[]; format: (value: number) => string }) {
  const { width, height, left, right, top, bottom } = frame;
  const top0 = steps.at(-1) ?? 1;
  const inner = height - top - bottom;
  const y = (value: number) => top + inner - (value / top0) * inner;
  const room = width - left - right;
  const every = Math.max(1, Math.ceil(days.length / Math.max(2, Math.floor(room / 64))));
  const x = (index: number) => left + (days.length <= 1 ? room / 2 : (index / (days.length - 1)) * room);
  return <g>
    {steps.map(value => <g key={value}>
      <line x1={left} x2={width - right} y1={y(value)} y2={y(value)} className={value === 0 ? "admin-baseline" : "admin-gridline"} />
      <text x={left - 6} y={y(value)} className="admin-tick" textAnchor="end" dominantBaseline="middle">{format(value)}</text>
    </g>)}
    {days.map((day, index) => (index % every === 0 || index === days.length - 1) && (index === days.length - 1 || x(days.length - 1) - x(index) >= 58)
      ? <text key={day} x={x(index)} y={height - 6} className="admin-tick" textAnchor={index === 0 ? "start" : index === days.length - 1 ? "end" : "middle"}>{shortDay(day)}</text>
      : null)}
  </g>;
}

function Tooltip({ x, width, title, lines }: { x: number; width: number; title: string; lines: { tone?: ChartTone; text: string }[] }) {
  const left = Math.min(Math.max(x - 98, 0), Math.max(0, width - 196));
  return <div className="admin-tooltip" style={{ left }} aria-hidden="true">
    <b>{title}</b>
    {lines.map((line, index) => <span key={index}>{line.tone && <i data-tone={line.tone} />}{line.text}</span>)}
  </div>;
}

/** Multi-series Line + Gradient Area chart with distinct line styles, crosshair, and screen-reader table. */
export function LineChart({ label, days, series, height = 250, format = formatNumber }: {
  label: string; days: string[]; series: Series[]; height?: number; format?: (value: number) => string;
}) {
  const gradId = useId();
  const [box, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const labelled = series.length > 1;
  const frame: Frame = { width, height, left: 42, right: 16, top: 14, bottom: 26 };
  const known = series.flatMap(item => item.values).filter((value): value is number => value !== null);
  const steps = ticks(Math.max(1, ...known));
  const top0 = steps.at(-1)!;
  const room = width - frame.left - frame.right;
  const inner = height - frame.top - frame.bottom;
  const baseY = frame.top + inner;
  const x = (index: number) => frame.left + (days.length <= 1 ? room / 2 : (index / (days.length - 1)) * room);
  const y = (value: number) => frame.top + inner - (value / top0) * inner;

  const linePath = (values: (number | null)[]) => {
    let d = "", drawing = false;
    values.forEach((value, index) => {
      if (value === null) { drawing = false; return; }
      d += `${drawing ? "L" : "M"}${x(index).toFixed(1)},${y(value).toFixed(1)}`;
      drawing = true;
    });
    return d;
  };
  const areaPath = (values: (number | null)[]) => {
    let d = "", startIdx = -1, lastIdx = -1;
    const flush = () => {
      if (startIdx >= 0 && lastIdx >= startIdx) {
        d += `L${x(lastIdx).toFixed(1)},${baseY.toFixed(1)}L${x(startIdx).toFixed(1)},${baseY.toFixed(1)}Z`;
      }
      startIdx = -1; lastIdx = -1;
    };
    values.forEach((value, index) => {
      if (value === null) { flush(); return; }
      if (startIdx < 0) { startIdx = index; d += `M${x(index).toFixed(1)},${y(value).toFixed(1)}`; }
      else d += `L${x(index).toFixed(1)},${y(value).toFixed(1)}`;
      lastIdx = index;
    });
    flush();
    return d;
  };

  const move = (event: ReactPointerEvent<SVGRectElement>) => {
    const area = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - area.left) / Math.max(1, area.width)));
    setHover(Math.round(ratio * Math.max(0, days.length - 1)));
  };

  return <figure className="admin-chart" aria-label={label}>
    {labelled && <div className="admin-legend" aria-hidden="true">
      {series.map(item => <span key={item.name}><i data-tone={item.tone} data-bold={item.bold || undefined} />{item.name}</span>)}
    </div>}
    <div ref={box} className="relative">
      <svg width={width} height={height} aria-hidden="true" className="block">
        <defs>
          {series.map((item, idx) => (item.area || item.bold) && (
            <linearGradient key={item.name} id={`${gradId}-${idx}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={toneVar(item.tone)} stopOpacity={0.22} />
              <stop offset="100%" stopColor={toneVar(item.tone)} stopOpacity={0.0} />
            </linearGradient>
          ))}
        </defs>
        <Axes frame={frame} steps={steps} days={days} format={format} />
        {series.map((item, idx) => (item.area || item.bold) && <path key={`a-${item.name}`} d={areaPath(item.values)} fill={`url(#${gradId}-${idx})`} />)}
        {series.map(item => <path key={item.name} d={linePath(item.values)} className="admin-line" data-tone={item.tone} data-bold={item.bold || undefined} data-dashed={item.dashed ? "true" : undefined} />)}
        {hover !== null && <g>
          <line x1={x(hover)} x2={x(hover)} y1={frame.top} y2={baseY} className="admin-crosshair" />
          {series.map(item => item.values[hover] !== null && item.values[hover] !== undefined && (
            <g key={item.name}>
              <circle cx={x(hover)} cy={y(item.values[hover]!)} r={8} fill={toneVar(item.tone)} opacity={0.18} />
              <circle cx={x(hover)} cy={y(item.values[hover]!)} r={4.2} className="admin-dot" data-tone={item.tone} />
            </g>
          ))}
        </g>}
        <rect x={frame.left} y={frame.top} width={Math.max(0, room)} height={inner} fill="transparent" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)} />
      </svg>
      {hover !== null && days[hover] && <Tooltip x={x(hover)} width={width} title={longDay(days[hover]!)}
        lines={series.map(item => ({ tone: labelled ? item.tone : undefined, text: `${labelled ? `${item.name}: ` : ""}${item.values[hover] === null ? t("chưa đo") : format(item.values[hover]!)}` }))} />}
    </div>
    <table className="sr-only">
      <caption>{label}</caption>
      <thead><tr><th scope="col">{t("Ngày")}</th>{series.map(item => <th key={item.name} scope="col">{item.name}</th>)}</tr></thead>
      <tbody>{days.map((day, index) => <tr key={day}><th scope="row">{shortDay(day)}</th>{series.map(item => <td key={item.name}>{item.values[index] === null ? "—" : format(item.values[index]!)}</td>)}</tr>)}</tbody>
    </table>
  </figure>;
}

/** Bar chart with rounded tops, dashed average line, hover readout, and selectable tone. */
export function BarChart({ label, days, values, height = 200, format = formatNumber, average = false, compact = false, tone = 1 }: {
  label: string; days: string[]; values: (number | null)[]; height?: number; format?: (value: number) => string; average?: boolean; compact?: boolean; tone?: ChartTone;
}) {
  const [box, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const frame: Frame = { width, height, left: compact ? 32 : 42, right: average ? 34 : 10, top: 10, bottom: 24 };
  const known = values.filter((value): value is number => value !== null);
  const steps = ticks(Math.max(1, ...known), compact ? 2 : 4);
  const top0 = steps.at(-1)!;
  const room = width - frame.left - frame.right;
  const inner = height - frame.top - frame.bottom;
  const slot = room / Math.max(1, days.length);
  const bar = Math.max(2, Math.min(28, slot - 3));
  const y = (value: number) => frame.top + inner - (value / top0) * inner;
  const mean = known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null;
  const shape = (index: number, value: number) => {
    const left = frame.left + index * slot + (slot - bar) / 2;
    const tip = y(value);
    const base = frame.top + inner;
    const radius = Math.min(4, bar / 2, base - tip);
    return `M${left},${base}V${tip + radius}Q${left},${tip} ${left + radius},${tip}H${left + bar - radius}Q${left + bar},${tip} ${left + bar},${tip + radius}V${base}Z`;
  };
  const center = (index: number) => frame.left + index * slot + slot / 2;

  return <figure className="admin-chart" aria-label={label}>
    <div ref={box} className="relative">
      <svg width={width} height={height} aria-hidden="true" className="block">
        <Axes frame={frame} steps={steps} days={days} format={format} />
        {values.map((value, index) => value !== null && value > 0
          && <path key={days[index]} d={shape(index, value)} className="admin-bar" data-tone={tone} data-active={hover === index || undefined} data-dim={hover !== null && hover !== index || undefined} />)}
        {average && mean !== null && <g>
          <line x1={frame.left} x2={width - frame.right} y1={y(mean)} y2={y(mean)} className="admin-average" />
          <text x={width - frame.right + 4} y={y(mean)} className="admin-tick" dominantBaseline="middle">{t("TB")}</text>
        </g>}
        {values.map((_, index) => <rect key={index} x={frame.left + index * slot} y={frame.top} width={slot} height={inner} fill="transparent"
          onPointerEnter={() => setHover(index)} onPointerDown={() => setHover(index)} onPointerLeave={() => setHover(null)} />)}
      </svg>
      {hover !== null && days[hover] && <Tooltip x={center(hover)} width={width} title={longDay(days[hover]!)}
        lines={[{ tone, text: values[hover] === null ? t("chưa đo") : format(values[hover]!) }]} />}
    </div>
    <table className="sr-only">
      <caption>{label}</caption>
      <tbody>{days.map((day, index) => <tr key={day}><th scope="row">{shortDay(day)}</th><td>{values[index] === null ? "—" : format(values[index]!)}</td></tr>)}</tbody>
    </table>
  </figure>;
}

/** Stacked multi-channel content bar chart with interactive category toggles and composition share bar. */
export interface ContentChannel { key: string; label: string; tone: ChartTone; values: number[]; total: number }

export function StackedContentChart({ label, days, channels }: { label: string; days: string[]; channels: ContentChannel[] }) {
  const [box, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [enabled, setEnabled] = useState<Set<string>>(() => new Set(channels.map(c => c.key)));
  const active = channels.filter(c => enabled.has(c.key));
  const toggle = (key: string) => setEnabled(prev => {
    const next = new Set(prev);
    if (next.has(key) && next.size > 1) next.delete(key);
    else next.add(key);
    return next;
  });

  const totals = days.map((_, i) => active.reduce((sum, ch) => sum + (ch.values[i] ?? 0), 0));
  const grandTotal = active.reduce((sum, ch) => sum + ch.total, 0);
  const height = 220;
  const frame: Frame = { width, height, left: 42, right: 12, top: 10, bottom: 24 };
  const steps = ticks(Math.max(1, ...totals));
  const top0 = steps.at(-1)!;
  const room = width - frame.left - frame.right;
  const inner = height - frame.top - frame.bottom;
  const slot = room / Math.max(1, days.length);
  const bar = Math.max(2, Math.min(26, slot - 3));
  const y = (value: number) => frame.top + inner - (value / top0) * inner;
  const center = (index: number) => frame.left + index * slot + slot / 2;

  return <figure className="admin-chart space-y-3" aria-label={label}>
    <div className="flex flex-wrap gap-2">
      {channels.map(ch => {
        const on = enabled.has(ch.key);
        const pct = grandTotal > 0 && on ? Math.round((ch.total / grandTotal) * 100) : 0;
        return <button key={ch.key} type="button" aria-pressed={on} onClick={() => toggle(ch.key)}
          className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-3 text-xs font-bold transition ${on ? "border-[var(--a-line-strong)] bg-[var(--a-soft)] text-[var(--a-ink)]" : "border-transparent bg-transparent text-[var(--a-muted)] opacity-55"}`}>
          <span aria-hidden="true" className="size-2.5 rounded-full" style={{ background: toneVar(ch.tone) }} />
          <span>{ch.label}</span>
          <span className="font-mono text-[var(--a-muted)]">{formatNumber(ch.total)}{on && grandTotal > 0 ? ` · ${pct}%` : ""}</span>
        </button>;
      })}
    </div>

    {grandTotal > 0 && <div className="admin-sharebar" aria-hidden="true">
      {active.filter(c => c.total > 0).map(ch => (
        <span key={ch.key} style={{ flex: ch.total, background: toneVar(ch.tone) }} title={`${ch.label}: ${formatNumber(ch.total)}`} />
      ))}
    </div>}

    <div ref={box} className="relative">
      <svg width={width} height={height} aria-hidden="true" className="block">
        <Axes frame={frame} steps={steps} days={days} format={formatNumber} />
        {days.map((day, idx) => {
          let acc = 0;
          const left = frame.left + idx * slot + (slot - bar) / 2;
          return <g key={day} opacity={hover !== null && hover !== idx ? 0.38 : 1}>
            {active.map(ch => {
              const val = ch.values[idx] ?? 0;
              if (val <= 0) return null;
              const yBottom = y(acc);
              acc += val;
              const yTop = y(acc);
              return <rect key={ch.key} x={left} y={yTop} width={bar} height={Math.max(1, yBottom - yTop)} rx={1.5} fill={toneVar(ch.tone)} />;
            })}
          </g>;
        })}
        {days.map((_, idx) => <rect key={idx} x={frame.left + idx * slot} y={frame.top} width={slot} height={inner} fill="transparent"
          onPointerEnter={() => setHover(idx)} onPointerDown={() => setHover(idx)} onPointerLeave={() => setHover(null)} />)}
      </svg>
      {hover !== null && days[hover] && <Tooltip x={center(hover)} width={width} title={`${longDay(days[hover]!)} · ${formatNumber(totals[hover] ?? 0)}`}
        lines={active.filter(c => (c.values[hover] ?? 0) > 0).map(ch => ({ tone: ch.tone, text: `${ch.label}: ${formatNumber(ch.values[hover] ?? 0)}` }))} />}
    </div>
    <table className="sr-only">
      <caption>{label}</caption>
      <thead><tr><th scope="col">{t("Ngày")}</th>{channels.map(ch => <th key={ch.key} scope="col">{ch.label}</th>)}</tr></thead>
      <tbody>{days.map((day, i) => <tr key={day}><th scope="row">{shortDay(day)}</th>{channels.map(ch => <td key={ch.key}>{ch.values[i] ?? 0}</td>)}</tr>)}</tbody>
    </table>
  </figure>;
}

/** Conversion funnel with step-to-step conversion % and automatic biggest drop-off highlight. */
export function FunnelChart({ label, steps }: { label: string; steps: { key: string; label: string; value: number }[] }) {
  const top = Math.max(1, steps[0]?.value ?? 1);
  let worstIdx = -1, worstDrop = 0;
  for (let i = 1; i < steps.length; i++) {
    const prev = steps[i - 1]!.value;
    const curr = steps[i]!.value;
    if (prev > 0) {
      const drop = (prev - curr) / prev;
      if (drop > worstDrop) { worstDrop = drop; worstIdx = i; }
    }
  }
  return <ol className="admin-funnel" aria-label={label}>
    {steps.map((step, i) => {
      const overallPct = Math.round((step.value / top) * 100);
      const prev = i > 0 ? steps[i - 1]!.value : step.value;
      const stepPct = i > 0 && prev > 0 ? Math.round((step.value / prev) * 100) : null;
      const isWorst = i === worstIdx && worstDrop >= 0.15;
      return <li key={step.key} className="admin-funnel-step" data-drop={isWorst ? "true" : undefined}>
        <div className="min-w-0">
          <span className="block truncate text-sm font-bold">{step.label}</span>
          {stepPct !== null && <span className={`inline-flex items-center gap-1 text-xs font-semibold ${isWorst ? "text-[var(--danger)]" : "text-[var(--a-muted)]"}`}>
            {isWorst && <AlertTriangle size={12} aria-hidden="true" />}
            {isWorst ? t("Rớt mạnh nhất · giữ {0}%", stepPct) : t("giữ {0}% từ bước trước", stepPct)}
          </span>}
        </div>
        <div className="admin-funnel-bar-wrap" aria-hidden="true">
          <div className="admin-funnel-bar" style={{ width: `${step.value > 0 ? Math.max(3, overallPct) : 0}%` }} />
        </div>
        <div className="text-right font-mono text-sm">
          <b>{formatNumber(step.value)}</b>
          <span className="ml-1.5 text-xs text-[var(--a-muted)]">{overallPct}%</span>
        </div>
      </li>;
    })}
  </ol>;
}

/** Donut ring chart with center total and labeled legend. */
export function DonutChart({ label, items, centerLabel }: {
  label: string;
  items: { key: string; label: string; value: number; tone: ChartTone }[];
  centerLabel: string;
}) {
  const total = items.reduce((sum, item) => sum + item.value, 0);
  const size = 148, stroke = 20, radius = (size - stroke) / 2;
  const circ = 2 * Math.PI * radius;
  let offset = 0;
  return <figure className="admin-donut-wrap" aria-label={label}>
    <div className="relative grid place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--a-soft)" strokeWidth={stroke} />
        {total > 0 && items.filter(i => i.value > 0).map(item => {
          const dash = (item.value / total) * circ;
          const node = <circle key={item.key} cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={toneVar(item.tone)}
            strokeWidth={stroke} strokeDasharray={`${Math.max(1, dash - 2)} ${circ}`} strokeDashoffset={-offset} />;
          offset += dash;
          return node;
        })}
      </svg>
      <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
        <b className="font-mono text-2xl font-black leading-none">{formatNumber(total)}</b>
        <span className="mt-1 text-[11px] font-semibold text-[var(--a-muted)]">{centerLabel}</span>
      </div>
    </div>
    <ul className="admin-donut-legend">
      {items.map(item => <li key={item.key}>
        <span className="flex min-w-0 items-center gap-2"><i aria-hidden="true" className="admin-donut-swatch" style={{ background: toneVar(item.tone) }} /><span className="truncate font-semibold">{item.label}</span></span>
        <span className="shrink-0 font-mono font-bold">{formatNumber(item.value)} <small className="font-normal text-[var(--a-muted)]">({total > 0 ? Math.round((item.value / total) * 100) : 0}%)</small></span>
      </li>)}
    </ul>
  </figure>;
}

/** Compact Bullet/Quota Gauge comparing actual value against a ceiling or target threshold. */
export function QuotaBullet({ label, value, max, displayValue, targetPct, note, tone = "brand" }: {
  label: string; value: number; max: number; displayValue: string; targetPct?: number; note?: string; tone?: "ok" | "warn" | "danger" | "brand";
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return <div className="admin-bullet">
    <div className="flex items-baseline justify-between gap-2 text-xs">
      <span className="font-bold text-[var(--a-ink)]">{label}</span>
      <span className="font-mono font-bold text-[var(--a-ink)]">{displayValue}</span>
    </div>
    <div className="admin-bullet-track" role="progressbar" aria-label={label} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <div className="admin-bullet-fill" data-tone={tone} style={{ width: `${pct}%` }} />
      {targetPct !== undefined && <span className="admin-bullet-target" style={{ left: `${targetPct}%` }} aria-hidden="true" />}
    </div>
    {note && <p className="text-xs text-[var(--a-muted)]">{note}</p>}
  </div>;
}

/** Horizontal bars for distribution lists. */
export function HBars({ label, rows, max }: { label: string; rows: { key: string; label: string; value: number; note?: string }[]; max?: number }) {
  const top = Math.max(1, max ?? Math.max(...rows.map(row => row.value)));
  return <ol className="admin-hbars" aria-label={label}>
    {rows.map(row => <li key={row.key}>
      <span className="admin-hbars-label">{row.label}</span>
      <span className="admin-hbars-track" aria-hidden="true"><span style={{ width: `${row.value > 0 ? Math.max(2, (row.value / top) * 100) : 0}%` }} /></span>
      <span className="admin-hbars-value"><b>{formatNumber(row.value)}</b>{row.note && <small>{row.note}</small>}</span>
    </li>)}
  </ol>;
}

const weekdays = () => Array.from({ length: 7 }, (_, index) => new Date(2026, 10, 30 + index).toLocaleDateString(locale, { weekday: "short" }));
const steps = 7;

/** 7×24 Weekday × Hour Heatmap with automatic peak-slot summary. */
export function Heatmap({ label, cells }: { label: string; cells: { dow: number; hour: number; n: number }[] }) {
  const [focus, setFocus] = useState<{ dow: number; hour: number } | null>(null);
  const grid = Array.from({ length: 7 }, (_, dow) => Array.from({ length: 24 }, (_, hour) => cells.find(cell => cell.dow === dow + 1 && cell.hour === hour)?.n ?? 0));
  const max = Math.max(0, ...grid.flat());
  const names = weekdays();
  let peakDow = 0, peakHour = 0;
  if (max > 0) {
    outer: for (let d = 0; d < 7; d++) for (let h = 0; h < 24; h++) if (grid[d]![h] === max) { peakDow = d; peakHour = h; break outer; }
  }
  const slot = (hour: number) => t("{0}h–{1}h", hour, (hour + 1) % 24);
  const shown = focus
    ? t("{0}, {1}: {2} hành động", names[focus.dow]!, slot(focus.hour), formatNumber(grid[focus.dow]![focus.hour]!))
    : max > 0 ? t("Đỉnh: {0}, {1} ({2} hành động) · rê hoặc chạm để xem ô khác", names[peakDow]!, slot(peakHour), formatNumber(max))
    : t("Rê chuột hoặc chạm vào một ô để xem số.");
  return <figure className="admin-chart" aria-label={label}>
    <p aria-live="polite" className="mb-2 text-xs font-semibold text-[var(--a-muted)]">{shown}</p>
    <div className="admin-heat" aria-hidden="true" onPointerLeave={() => setFocus(null)}>
      <span />
      {Array.from({ length: 24 }, (_, hour) => <span key={hour} className="admin-heat-hour">{hour % 3 === 0 ? hour : ""}</span>)}
      {grid.map((row, dow) => [
        <span key={`d${dow}`} className="admin-heat-day">{names[dow]}</span>,
        ...row.map((value, hour) => <span key={`${dow}-${hour}`} className="admin-heat-cell" data-shade={shadeOf(value, max, steps) ?? 0}
          data-active={focus?.dow === dow && focus.hour === hour || undefined}
          onPointerEnter={() => setFocus({ dow, hour })} onPointerDown={() => setFocus({ dow, hour })} />),
      ])}
    </div>
    <div className="admin-scale" aria-hidden="true"><span>{t("Ít")}</span>{Array.from({ length: steps }, (_, shade) => <i key={shade} data-shade={shade} />)}<span>{t("Nhiều")}</span></div>
    <table className="sr-only">
      <caption>{label}</caption>
      <thead><tr><th scope="col">{t("Thứ")}</th>{Array.from({ length: 24 }, (_, hour) => <th key={hour} scope="col">{slot(hour)}</th>)}</tr></thead>
      <tbody>{grid.map((row, dow) => <tr key={dow}><th scope="row">{names[dow]}</th>{row.map((value, hour) => <td key={hour}>{value}</td>)}</tr>)}</tbody>
    </table>
  </figure>;
}

/** Weekly cohort retention table. */
export function CohortTable({ label, cohorts }: { label: string; cohorts: { start: string; size: number; weeks: (number | null)[] }[] }) {
  const id = useId();
  const columns = Math.max(0, ...cohorts.map(cohort => cohort.weeks.length));
  return <div className="admin-scroll">
    <table className="admin-cohorts" aria-describedby={id}>
      <caption id={id} className="sr-only">{label}</caption>
      <thead><tr>
        <th scope="col">{t("Tuần tham gia")}</th>
        <th scope="col" className="num">{t("Người mới")}</th>
        {Array.from({ length: columns }, (_, week) => <th key={week} scope="col" className="num">{week === 0 ? t("Tuần đầu") : t("Tuần {0}", week)}</th>)}
      </tr></thead>
      <tbody>{cohorts.map(cohort => <tr key={cohort.start}>
        <th scope="row">{shortDay(cohort.start)}</th>
        <td className="num">{cohort.size}</td>
        {Array.from({ length: columns }, (_, week) => {
          const count = cohort.weeks[week];
          if (count === null || count === undefined || cohort.size === 0) return <td key={week} className="num admin-cohort-empty">—</td>;
          const share = (count / cohort.size) * 100;
          return <td key={week} className="num admin-cohort-cell" data-shade={shadeOf(share, 100, steps) ?? 0} title={t("{0} trên {1} người", count, cohort.size)}>
            {Math.round(share)}%
          </td>;
        })}
      </tr>)}</tbody>
    </table>
  </div>;
}

/** Smooth area-filled Sparkline with end-point dot. */
export function Sparkline({ values }: { values: (number | null)[] }) {
  const id = useId();
  const known = values.filter((value): value is number => value !== null);
  if (known.length < 2) return null;
  const width = 104, height = 34, max = Math.max(...known), min = Math.min(...known);
  const span = max - min || 1;
  const x = (index: number) => (index / Math.max(1, values.length - 1)) * (width - 6) + 3;
  const y = (value: number) => height - 4 - ((value - min) / span) * (height - 8);
  let line = "", area = "", drawing = false, firstX = 0, lastX = 0, lastY = 0;
  values.forEach((value, index) => {
    if (value === null) { drawing = false; return; }
    const px = x(index), py = y(value);
    if (!drawing) {
      if (!area) firstX = px;
      line += `M${px.toFixed(1)},${py.toFixed(1)}`;
      area += `${area ? "L" : "M"}${px.toFixed(1)},${py.toFixed(1)}`;
    } else {
      line += `L${px.toFixed(1)},${py.toFixed(1)}`;
      area += `L${px.toFixed(1)},${py.toFixed(1)}`;
    }
    lastX = px; lastY = py;
    drawing = true;
  });
  const closedArea = `${area}L${lastX.toFixed(1)},${height}L${firstX.toFixed(1)},${height}Z`;
  return <svg width={width} height={height} aria-hidden="true" className="admin-spark">
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="var(--kpi-accent, var(--chart-1))" stopOpacity={0.28} />
        <stop offset="100%" stopColor="var(--kpi-accent, var(--chart-1))" stopOpacity={0} />
      </linearGradient>
    </defs>
    <path d={closedArea} fill={`url(#${id})`} />
    <path d={line} className="spark-line" />
    <circle cx={lastX} cy={lastY} r={2.8} className="spark-dot" />
  </svg>;
}
