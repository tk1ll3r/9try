import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { locale, t } from "../../../../kernel/i18n";
import { shadeOf, ticks } from "../../domain/Admin";

// The admin's charts, drawn in SVG by hand (design-system/9try/pages/admin.md, the dataviz method): one axis, thin
// marks, a recessive grid, a crosshair or a per-mark readout on hover, a legend and direct labels for two series, none
// for one (the title names it), and a table with the same numbers for a screen reader. Colours are tokens of
// admin.css: --chart-1 (rose) and --chart-2 (blue), validated for both themes; --seq-0…6 for magnitude.

export const shortDay = (day: string) => new Date(`${day.slice(0, 10)}T00:00:00`).toLocaleDateString(locale, { day: "numeric", month: "numeric" });
const longDay = (day: string) => new Date(`${day.slice(0, 10)}T00:00:00`).toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "numeric" });
export const formatNumber = (value: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value);

/** The width of a box, followed as it changes. */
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

export interface Series { name: string; values: (number | null)[]; tone: 1 | 2; bold?: boolean }

interface Frame { width: number; height: number; left: number; right: number; top: number; bottom: number }

/** The axes both charts share: gridlines with their numbers, and a few days along the bottom. */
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
    {days.map((day, index) => (index % every === 0 || index === days.length - 1) && (index === days.length - 1 || days.length - 1 - index >= every * 0.6)
      ? <text key={day} x={x(index)} y={height - 6} className="admin-tick" textAnchor={index === 0 ? "start" : index === days.length - 1 ? "end" : "middle"}>{shortDay(day)}</text>
      : null)}
  </g>;
}

function Tooltip({ x, width, title, lines }: { x: number; width: number; title: string; lines: { tone?: 1 | 2; text: string }[] }) {
  const left = Math.min(Math.max(x - 90, 0), Math.max(0, width - 180));
  return <div className="admin-tooltip" style={{ left }} aria-hidden="true">
    <b>{title}</b>
    {lines.map((line, index) => <span key={index}>{line.tone && <i data-tone={line.tone} />}{line.text}</span>)}
  </div>;
}

/** Numbers by day as lines: up to two series on one axis (never two axes). */
export function LineChart({ label, days, series, height = 240, format = formatNumber }: {
  label: string; days: string[]; series: Series[]; height?: number; format?: (value: number) => string;
}) {
  const [box, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const labelled = series.length > 1;
  const frame: Frame = { width, height, left: 40, right: labelled ? 76 : 14, top: 12, bottom: 26 };
  const known = series.flatMap(item => item.values).filter((value): value is number => value !== null);
  const steps = ticks(Math.max(1, ...known));
  const top0 = steps.at(-1)!;
  const room = width - frame.left - frame.right;
  const inner = height - frame.top - frame.bottom;
  const x = (index: number) => frame.left + (days.length <= 1 ? room / 2 : (index / (days.length - 1)) * room);
  const y = (value: number) => frame.top + inner - (value / top0) * inner;
  const path = (values: (number | null)[]) => {
    let line = "", drawing = false;
    values.forEach((value, index) => {
      if (value === null) { drawing = false; return; }
      line += `${drawing ? "L" : "M"}${x(index).toFixed(1)},${y(value).toFixed(1)}`;
      drawing = true;
    });
    return line;
  };
  // Direct labels at each line's last known point, pushed apart when they would touch.
  const ends = series.map(item => {
    const index = item.values.reduce<number>((last, value, at) => value === null ? last : at, -1);
    return { item, at: index < 0 ? null : y(item.values[index]!) };
  });
  if (ends.length === 2 && ends[0]!.at !== null && ends[1]!.at !== null && Math.abs(ends[0]!.at - ends[1]!.at) < 14) {
    const [upper, lower] = ends[0]!.at <= ends[1]!.at ? [ends[0]!, ends[1]!] : [ends[1]!, ends[0]!];
    upper.at = upper.at! - 7;
    lower.at = lower.at! + 7;
  }
  const move = (event: ReactPointerEvent<SVGRectElement>) => {
    const area = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - area.left) / Math.max(1, area.width)));
    setHover(Math.round(ratio * Math.max(0, days.length - 1)));
  };

  return <figure className="admin-chart" aria-label={label}>
    {labelled && <div className="admin-legend" aria-hidden="true">{series.map(item => <span key={item.name}><i data-tone={item.tone} data-bold={item.bold || undefined} />{item.name}</span>)}</div>}
    <div ref={box} className="relative">
      <svg width={width} height={height} aria-hidden="true" className="block">
        <Axes frame={frame} steps={steps} days={days} format={format} />
        {series.map(item => <path key={item.name} d={path(item.values)} className="admin-line" data-tone={item.tone} data-bold={item.bold || undefined} />)}
        {labelled && ends.map(({ item, at }) => at !== null && <text key={item.name} x={width - frame.right + 8} y={at} className="admin-direct" dominantBaseline="middle">{item.name}</text>)}
        {hover !== null && <g>
          <line x1={x(hover)} x2={x(hover)} y1={frame.top} y2={frame.top + inner} className="admin-crosshair" />
          {series.map(item => item.values[hover] !== null && item.values[hover] !== undefined
            && <circle key={item.name} cx={x(hover)} cy={y(item.values[hover]!)} r={4.5} className="admin-dot" data-tone={item.tone} />)}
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

/** A number a day as bars, with the period's average as a dashed line when asked. */
export function BarChart({ label, days, values, height = 200, format = formatNumber, average = false, compact = false }: {
  label: string; days: string[]; values: (number | null)[]; height?: number; format?: (value: number) => string; average?: boolean; compact?: boolean;
}) {
  const [box, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const frame: Frame = { width, height, left: compact ? 30 : 40, right: average ? 34 : 8, top: 10, bottom: 24 };
  const known = values.filter((value): value is number => value !== null);
  const steps = ticks(Math.max(1, ...known), compact ? 2 : 4);
  const top0 = steps.at(-1)!;
  const room = width - frame.left - frame.right;
  const inner = height - frame.top - frame.bottom;
  const slot = room / Math.max(1, days.length);
  const bar = Math.max(1, Math.min(28, slot - 2));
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
        <Axes frame={{ ...frame, left: frame.left, right: frame.right }} steps={steps} days={days.length > 1 ? days : days} format={format} />
        {values.map((value, index) => value !== null && value > 0
          && <path key={days[index]} d={shape(index, value)} className="admin-bar" data-active={hover === index || undefined} data-dim={hover !== null && hover !== index || undefined} />)}
        {average && mean !== null && <g>
          <line x1={frame.left} x2={width - frame.right} y1={y(mean)} y2={y(mean)} className="admin-average" />
          <text x={width - frame.right + 4} y={y(mean)} className="admin-tick" dominantBaseline="middle">{t("TB")}</text>
        </g>}
        {values.map((_, index) => <rect key={index} x={frame.left + index * slot} y={frame.top} width={slot} height={inner} fill="transparent"
          onPointerEnter={() => setHover(index)} onPointerDown={() => setHover(index)} onPointerLeave={() => setHover(null)} />)}
      </svg>
      {hover !== null && days[hover] && <Tooltip x={center(hover)} width={width} title={longDay(days[hover]!)}
        lines={[{ text: values[hover] === null ? t("chưa đo") : format(values[hover]!) }]} />}
    </div>
    <table className="sr-only">
      <caption>{label}</caption>
      <tbody>{days.map((day, index) => <tr key={day}><th scope="row">{shortDay(day)}</th><td>{values[index] === null ? "—" : format(values[index]!)}</td></tr>)}</tbody>
    </table>
  </figure>;
}

/** Horizontal bars, one per row, each with its number and a note (a share, a drop). */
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

/** Weekday by hour, darker for busier: when people use the app (Vietnam's time). */
export function Heatmap({ label, cells }: { label: string; cells: { dow: number; hour: number; n: number }[] }) {
  const [focus, setFocus] = useState<{ dow: number; hour: number } | null>(null);
  const grid = Array.from({ length: 7 }, (_, dow) => Array.from({ length: 24 }, (_, hour) => cells.find(cell => cell.dow === dow + 1 && cell.hour === hour)?.n ?? 0));
  const max = Math.max(0, ...grid.flat());
  const names = weekdays();
  const slot = (hour: number) => t("{0}h–{1}h", hour, (hour + 1) % 24);
  const shown = focus ? t("{0}, {1}: {2} hành động", names[focus.dow]!, slot(focus.hour), formatNumber(grid[focus.dow]![focus.hour]!)) : t("Rê chuột hoặc chạm vào một ô để xem số.");
  return <figure className="admin-chart" aria-label={label}>
    <p aria-live="polite" className="mb-2 text-sm font-semibold text-[var(--a-muted)]">{shown}</p>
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

/** Weekly newcomers and the share of them who opened the app each week after: a table shaded by that share. */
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

/** A small line of a number over the days, beside a big number that says it in words. */
export function Sparkline({ values }: { values: (number | null)[] }) {
  const known = values.filter((value): value is number => value !== null);
  if (known.length < 2) return null;
  const width = 112, height = 30, max = Math.max(...known), min = Math.min(...known);
  const span = max - min || 1;
  const x = (index: number) => (index / Math.max(1, values.length - 1)) * width;
  const y = (value: number) => height - 3 - ((value - min) / span) * (height - 6);
  let line = "", drawing = false;
  values.forEach((value, index) => {
    if (value === null) { drawing = false; return; }
    line += `${drawing ? "L" : "M"}${x(index).toFixed(1)},${y(value).toFixed(1)}`;
    drawing = true;
  });
  return <svg width={width} height={height} aria-hidden="true" className="admin-spark"><path d={line} /></svg>;
}
