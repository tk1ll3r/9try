// Charts and tables of the CryptoTrust SOC console, drawn as plain SVG and HTML in the Tactical Slate Sharp aesthetic.
import { useState } from "react";
import { Card } from "../../../kernel/ui/Card";
import { Badge, Cell, Metric, Mono, Row, Table, number, percent, time, toneFor } from "./ui";
import type { SecurityEvent, SiemDatasetRun } from "../domain/CryptoGateway";

// High-contrast tactical palette tokens (readable on both Light Cool-Steel and Dark Obsidian Slate)
export const VIBRANT = {
  lime: "#10b981",
  limeDeep: "#047857",
  rose: "#f43f5e",
  roseDeep: "#be123c",
  cyan: "#0ea5e9",
  violet: "#8b5cf6",
  amber: "#f59e0b",
  orange: "#f97316",
} as const;

export function BarList({ items, label }: { items: { label: string; value: number }[]; label: string }) {
  const max = Math.max(1, ...items.map(item => item.value));
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const barColors = [VIBRANT.cyan, VIBRANT.lime, VIBRANT.violet, VIBRANT.rose, VIBRANT.amber];

  return (
    <div
      role="img"
      aria-label={`${label} distribution: ${items.map(item => `${item.label} (${item.value})`).join(", ")}`}
      className="space-y-2.5"
    >
      <div className="flex items-center justify-between text-xs">
        <p className="font-mono font-bold uppercase tracking-wider text-[var(--muted)]">{label}</p>
        <span className="font-mono text-xs tabular-nums text-[var(--muted)]">{items.length} routes</span>
      </div>

      {items.length ? (
        <div className="space-y-1.5">
          {items.map((item, index) => {
            const pct = Math.max(2, (item.value / max) * 100);
            const color = barColors[index % barColors.length];
            const isHovered = hoveredIdx === index;

            return (
              <div
                key={item.label}
                onMouseEnter={() => setHoveredIdx(index)}
                onMouseLeave={() => setHoveredIdx(null)}
                className={`group relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 rounded-[6px] border px-2 py-1.5 text-xs transition-colors sm:grid-cols-[minmax(7rem,1fr)_minmax(0,2fr)_auto] sm:gap-3 ${
                  isHovered ? "border-[var(--ops-line-strong)] bg-[var(--soft)]" : "border-transparent hover:bg-[var(--soft)]/60"
                }`}
                title={`${item.label}: ${number(item.value, 0)} (${Math.round((item.value / max) * 100)}%)`}
              >
                <span className="min-w-0 truncate font-mono font-medium text-[var(--muted)] group-hover:text-[var(--ink)]" title={item.label}>
                  {item.label}
                </span>

                <div className="relative h-2.5 w-full overflow-hidden rounded-[3px] border border-[var(--border)] bg-[var(--soft)] max-sm:order-3 max-sm:col-span-2">
                  <div
                    className="h-full w-full origin-left rounded-[2px] transition-transform duration-300 motion-reduce:transition-none"
                    style={{
                      transform: `scaleX(${Math.max(0, Math.min(1, pct / 100))})`,
                      backgroundColor: color,
                    }}
                  />
                </div>

                <div className="flex shrink-0 items-center justify-end gap-2 max-sm:order-2">
                  {isHovered && (
                    <span className="rounded-[4px] border border-[var(--border)] bg-[var(--surface)] px-1 py-0.5 font-mono text-xs font-bold tabular-nums text-[var(--muted)]">
                      {Math.round((item.value / max) * 100)}%
                    </span>
                  )}
                  <b className="w-10 text-right font-mono text-xs font-bold tabular-nums text-[var(--ink)]">
                    {number(item.value, 0)}
                  </b>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="rounded-[8px] border border-dashed border-[var(--border)] py-6 text-center text-xs text-[var(--muted)]">No rows.</p>
      )}
    </div>
  );
}

export function ActivityChart({ items }: { items: { day: string; total: number; allow: number; deny: number }[] }) {
  const rows = items.slice(-14);
  const max = Math.max(1, ...rows.map(item => item.total));
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (!rows.length) {
    return <p className="rounded-[8px] border border-dashed border-[var(--border)] py-10 text-center text-sm text-[var(--muted)]">No activity in this window.</p>;
  }

  const plotHeight = 144;
  const barWidth = Math.min(30, Math.max(14, 520 / rows.length - 8));
  const gap = (644 - rows.length * barWidth) / (rows.length + 1);

  const totalAllow = rows.reduce((sum, item) => sum + item.allow, 0);
  const totalDeny = rows.reduce((sum, item) => sum + item.deny, 0);
  const hovered = hoveredIdx !== null ? rows[hoveredIdx] : null;

  return (
    <div className="relative min-w-0">
      {hovered && hoveredIdx !== null && (
        <div
          role="tooltip"
          className="pointer-events-none absolute inset-x-1 top-1 z-20 mx-auto flex w-fit max-w-[calc(100%-0.5rem)] flex-col gap-1 rounded-[8px] border border-[var(--ops-line-strong)] bg-[var(--surface)] px-3 py-2 shadow-md transition-[transform,opacity] duration-150"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-mono font-bold text-[var(--ink)]">{hovered.day}</span>
            <span className="rounded-[4px] border border-[var(--border)] bg-[var(--soft)] px-1.5 py-0.5 font-mono text-xs font-bold tabular-nums text-[var(--muted)]">
              {hovered.total} events
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs tabular-nums">
            <span className="inline-flex items-center gap-1 font-bold text-[var(--ops-ok)]">
              <span className="size-2 rounded-[2px] bg-[var(--ops-ok)]" aria-hidden />
              {hovered.allow} allow ({Math.round((hovered.allow / (hovered.total || 1)) * 100)}%)
            </span>
            <span className="inline-flex items-center gap-1 font-bold text-[var(--ops-danger)]">
              <span className="size-2 rounded-[2px] bg-[var(--ops-danger)]" aria-hidden />
              {hovered.deny} deny ({Math.round((hovered.deny / (hovered.total || 1)) * 100)}%)
            </span>
          </div>
        </div>
      )}

      <div className="overflow-x-auto overscroll-x-contain">
        <svg
          role="img"
          aria-label={`Daily allow and deny security events for ${rows.length} days: ${totalAllow} allowed, ${totalDeny} denied`}
          viewBox="0 0 720 220"
          className="h-56 min-w-[32rem] w-full select-none"
        >
          {[0, 0.5, 1].map(tick => {
            const y = 24 + plotHeight * (1 - tick);
            return (
              <g key={tick}>
                <line x1="48" x2="710" y1={y} y2={y} stroke="var(--border)" strokeDasharray="3 3" strokeWidth="1" opacity="0.7" />
                <text x="42" y={y + 4} textAnchor="end" fill="var(--muted)" fontSize="12" className="font-mono font-medium tabular-nums">
                  {Math.round(max * tick)}
                </text>
              </g>
            );
          })}

          {rows.map((item, index) => {
            const x = 54 + gap * (index + 1) + barWidth * index;
            const allowHeight = (item.allow / max) * plotHeight;
            const denyHeight = (item.deny / max) * plotHeight;
            const yAllow = 24 + plotHeight - allowHeight;
            const yDeny = 24 + plotHeight - allowHeight - denyHeight;
            const isHovered = hoveredIdx === index;

            return (
              <g
                key={item.day}
                className="cursor-pointer transition-opacity"
                onMouseEnter={() => setHoveredIdx(index)}
                onMouseLeave={() => setHoveredIdx(null)}
              >
                {isHovered && (
                  <rect
                    x={x - 3}
                    y={18}
                    width={barWidth + 6}
                    height={plotHeight + 12}
                    rx="3"
                    fill="var(--soft)"
                    opacity="0.75"
                  />
                )}

                {allowHeight > 0 && (
                  <rect
                    x={x}
                    y={yAllow}
                    width={barWidth}
                    height={Math.max(2, allowHeight)}
                    rx="2"
                    fill={VIBRANT.lime}
                  >
                    <title>{`${item.day}: ${item.allow} allowed`}</title>
                  </rect>
                )}

                {denyHeight > 0 && (
                  <rect
                    x={x}
                    y={yDeny}
                    width={barWidth}
                    height={Math.max(2, denyHeight)}
                    rx="2"
                    fill={VIBRANT.rose}
                  >
                    <title>{`${item.day}: ${item.deny} denied`}</title>
                  </rect>
                )}

                <text
                  x={x + barWidth / 2}
                  y="198"
                  textAnchor="middle"
                  fill={isHovered ? "var(--ink)" : "var(--muted)"}
                  fontWeight={isHovered ? "bold" : "500"}
                  fontSize="12"
                  className="font-mono tabular-nums"
                >
                  {item.day.slice(5)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] px-2 pt-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-[color-mix(in_srgb,var(--ops-ok)_45%,transparent)] bg-[var(--ops-ok-bg)] px-2.5 py-1 font-semibold text-[var(--ops-ok)]">
            <span className="size-2 rounded-[2px] bg-[var(--ops-ok)]" aria-hidden />
            Allowed: <b className="font-mono tabular-nums">{number(totalAllow, 0)}</b>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-[color-mix(in_srgb,var(--ops-danger)_45%,transparent)] bg-[var(--ops-danger-bg)] px-2.5 py-1 font-semibold text-[var(--ops-danger)]">
            <span className="size-2 rounded-[2px] bg-[var(--ops-danger)]" aria-hidden />
            Denied: <b className="font-mono tabular-nums">{number(totalDeny, 0)}</b>
          </span>
        </div>
        <span className="font-mono text-xs tabular-nums text-[var(--muted)]">
          14-day total: <b className="text-[var(--ink)]">{number(totalAllow + totalDeny, 0)}</b>
        </span>
      </div>
    </div>
  );
}

function classColor(label: string): { bg: string; border: string; hex: string } {
  const l = label.toLowerCase();
  if (l.includes("benign")) return { bg: "bg-lime-500", border: "border-lime-400", hex: VIBRANT.lime };
  if (l.includes("dos") || l.includes("flood") || l.includes("burst")) return { bg: "bg-rose-500", border: "border-rose-400", hex: VIBRANT.rose };
  if (l.includes("inject") || l.includes("sql") || l.includes("xss")) return { bg: "bg-amber-500", border: "border-amber-400", hex: VIBRANT.amber };
  if (l.includes("priv") || l.includes("replay") || l.includes("admin")) return { bg: "bg-violet-500", border: "border-violet-400", hex: VIBRANT.violet };
  return { bg: "bg-sky-500", border: "border-sky-400", hex: VIBRANT.cyan };
}

export function ClassMix({ counts }: { counts: Record<string, number> }) {
  const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...rows.map(([, count]) => count));
  const total = rows.reduce((sum, [, count]) => sum + count, 0);
  const [hoveredLabel, setHoveredLabel] = useState<string | null>(null);

  return (
    <div
      role="img"
      aria-label={`Scenario distribution across ${rows.length} classes: ${rows.map(([label, count]) => `${label} ${count}`).join(", ")}`}
      className="space-y-2.5"
    >
      {rows.length ? (
        rows.map(([label, count]) => {
          const col = classColor(label);
          const pctOfMax = Math.max(2, (count / max) * 100);
          const pctOfTotal = total > 0 ? (count / total) * 100 : 0;
          const isHovered = hoveredLabel === label;

            return (
            <div
              key={label}
              onMouseEnter={() => setHoveredLabel(label)}
              onMouseLeave={() => setHoveredLabel(null)}
              className={`group relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 rounded-[6px] border px-2 py-1.5 text-xs transition-colors sm:grid-cols-[minmax(8.5rem,1.2fr)_minmax(0,2fr)_auto] sm:gap-3 ${
                isHovered ? "border-[var(--ops-line-strong)] bg-[var(--soft)]" : "border-transparent hover:bg-[var(--soft)]/60"
              }`}
              title={`${label}: ${number(count, 0)} events (${pctOfTotal.toFixed(1)}% of total)`}
            >
              <div className="flex min-w-0 items-center gap-1.5 truncate">
                <span className="size-2 shrink-0 rounded-[2px]" style={{ backgroundColor: col.hex }} aria-hidden />
                <span className="truncate font-mono font-medium text-[var(--muted)] group-hover:text-[var(--ink)]" title={label}>
                  {label}
                </span>
              </div>

              <div className="relative h-3 w-full overflow-hidden rounded-[3px] border border-[var(--border)] bg-[var(--soft)] max-sm:order-3 max-sm:col-span-2">
                <div
                  className="h-full w-full origin-left rounded-[2px] transition-transform duration-300 motion-reduce:transition-none"
                  style={{
                    transform: `scaleX(${Math.max(0, Math.min(1, pctOfMax / 100))})`,
                    backgroundColor: col.hex,
                  }}
                />
              </div>

              <div className="flex shrink-0 items-center justify-end gap-2 max-sm:order-2">
                <span className="font-mono text-xs tabular-nums text-[var(--muted)]">
                  {pctOfTotal.toFixed(1)}%
                </span>
                <b className="w-12 text-right font-mono text-xs font-bold tabular-nums text-[var(--ink)]">
                  {number(count, 0)}
                </b>
              </div>
            </div>
          );
        })
      ) : (
        <p className="rounded-[8px] border border-dashed border-[var(--border)] py-6 text-center text-xs text-[var(--muted)]">
          Generate a dataset to see its scenario distribution.
        </p>
      )}
    </div>
  );
}

export function ClassUtilityChart({ synthetic, reference }: { synthetic: Record<string, number>; reference: Record<string, number> }) {
  const rows = Object.entries(synthetic).sort((a, b) => a[1] - b[1]);
  const [hoveredClass, setHoveredClass] = useState<string | null>(null);

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-[color-mix(in_srgb,var(--ops-accent)_45%,transparent)] bg-[var(--ops-info-bg)] px-2.5 py-1 font-semibold text-[var(--ops-accent)]">
          <span className="size-2 rounded-[2px] bg-[var(--ops-accent)]" aria-hidden />
          TSTR · synthetic training
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-[color-mix(in_srgb,var(--ops-ok)_45%,transparent)] bg-[var(--ops-ok-bg)] px-2.5 py-1 font-semibold text-[var(--ops-ok)]">
          <span className="size-2 rounded-[2px] bg-[var(--ops-ok)]" aria-hidden />
          TRTR · reference training
        </span>
      </div>

      <div
        role="img"
        aria-label="Per-class recall comparing synthetic-trained and reference-trained classifiers"
        className="space-y-2"
      >
        {rows.map(([label, value]) => {
          const baseline = reference[label] ?? 0;
          const delta = value - baseline;
          const isHovered = hoveredClass === label;

          return (
            <div
              key={label}
              onMouseEnter={() => setHoveredClass(label)}
              onMouseLeave={() => setHoveredClass(null)}
              className={`group relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 rounded-[6px] border px-2 py-1.5 text-xs transition-colors sm:grid-cols-[minmax(9rem,1fr)_minmax(0,2fr)_auto] sm:gap-2.5 ${
                isHovered ? "border-[var(--ops-line-strong)] bg-[var(--soft)]" : "border-transparent hover:bg-[var(--soft)]/60"
              }`}
              title={`${label}: Synthetic (TSTR) ${percent(value)} vs Reference (TRTR) ${percent(baseline)} (delta: ${delta >= 0 ? "+" : ""}${percent(delta)})`}
            >
              <span className="min-w-0 truncate font-mono font-medium text-[var(--muted)] group-hover:text-[var(--ink)]" title={label}>
                {label}
              </span>

              <div className="space-y-1.5 max-sm:order-3 max-sm:col-span-2" aria-hidden="true">
                <div className="relative h-2.5 overflow-hidden rounded-[3px] border border-[var(--border)] bg-[var(--soft)]">
                  <div className="h-full w-full origin-left rounded-[2px] bg-sky-500 transition-transform duration-300 motion-reduce:transition-none" style={{ transform: `scaleX(${Math.max(0, Math.min(1, value))})` }} />
                </div>
                <div className="relative h-2.5 overflow-hidden rounded-[3px] border border-[var(--border)] bg-[var(--soft)]">
                  <div className="h-full w-full origin-left rounded-[2px] bg-emerald-500 transition-transform duration-300 motion-reduce:transition-none" style={{ transform: `scaleX(${Math.max(0, Math.min(1, baseline))})` }} />
                </div>
              </div>

              <div className="flex shrink-0 items-center justify-end gap-1.5 text-right font-mono text-xs tabular-nums max-sm:order-2">
                <span className="font-bold text-[var(--ops-accent)]" title="TSTR Synthetic">
                  {percent(value)}
                </span>
                <span className="text-[var(--muted)]">/</span>
                <span className="font-bold text-[var(--ops-ok)]" title="TRTR Reference">
                  {percent(baseline)}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function DetectionUtility({ run }: { run: SiemDatasetRun }) {
  const utility = run.utility;
  return (
    <Card
      title="Downstream detection utility"
      action={
        <Badge tone={utility?.status === "evaluated" ? "violet" : "amber"}>
          {utility?.status === "evaluated" ? "TSTR evaluated" : "mixed condition required"}
        </Badge>
      }
    >
      {utility?.status === "evaluated" && utility.synthetic_train && utility.reference_train ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Metric label="Synthetic TSTR · macro F1" value={percent(utility.synthetic_train.macro_f1)} hint={`${utility.synthetic_train_rows} synthetic training rows`} />
            <Metric label="Reference TRTR · macro F1" value={percent(utility.reference_train.macro_f1)} hint={`${utility.reference_train_rows} simulator training rows`} />
            <Metric label="Attack recall · TSTR" value={percent(utility.synthetic_train.attack_recall)} hint={`attack F1 ${percent(utility.synthetic_train.attack_f1)}`} />
            <Metric label="Benign false-positive rate" value={percent(utility.synthetic_train.attack_false_positive_rate)} hint={`${utility.test_rows} held-out test rows`} />
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(15rem,.8fr)] lg:items-start">
            <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-4">
              <h3 className="mb-2 font-mono text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Per-class recall</h3>
              <ClassUtilityChart synthetic={utility.synthetic_train.per_class_recall} reference={utility.reference_train.per_class_recall} />
            </div>
            <div className="rounded-[8px] border border-[var(--border)] bg-[var(--soft)] p-4 text-xs leading-5 text-[var(--muted)]">
              <b className="text-[var(--ink)]">TSTR / TRTR comparison</b>
              <p className="mt-1">
                The same LogisticRegression classifier trains once on generated rows and once on the simulator training partition. Both are tested on the same untouched 20% holdout. `attack_label` is excluded from inputs; event type, source, decision, decision reason, and status are withheld to reduce direct outcome leakage.
              </p>
              <p className="mt-2">
                This measures utility only against the parameterized simulator. It does not establish real-world detection performance or privacy.
              </p>
            </div>
          </div>
        </>
      ) : (
        <div className="rounded-[8px] border border-dashed border-[var(--border)] bg-[var(--soft)]/50 p-4 text-sm leading-6 text-[var(--muted)]">
          {utility?.reason ?? "This historical run predates downstream utility scoring. Generate a mixed corpus to run the comparison."}
        </div>
      )}
    </Card>
  );
}

export function TrainingLossChart({ items }: { items: { epoch: number; generator_loss: number; discriminator_loss: number }[] }) {
  if (!items.length) {
    return <p className="rounded-[8px] border border-dashed border-[var(--border)] py-8 text-center text-xs text-[var(--muted)]">No training trace was recorded for this run.</p>;
  }

  const values = items.flatMap(item => [item.generator_loss, item.discriminator_loss]);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, 1e-9);
  const x = (index: number) => 54 + (items.length < 2 ? 0 : (index / (items.length - 1)) * 600);
  const y = (value: number) => 178 - ((value - min) / span) * 140;
  const pathFor = (field: "generator_loss" | "discriminator_loss") =>
    items.map((item, index) => `${index ? "L" : "M"}${x(index)},${y(item[field])}`).join(" ");
  const last = items.at(-1)!;

  return (
    <div className="relative min-w-0">
      <div className="overflow-x-auto overscroll-x-contain">
        <svg role="img" aria-label="CTGAN generator and discriminator training losses by epoch" viewBox="0 0 680 220" className="h-56 min-w-[28rem] w-full select-none sm:min-w-0">
          {[0, 0.5, 1].map(tick => {
            const value = min + span * tick;
            const yy = y(value);
            return (
              <g key={tick}>
                <line x1="54" x2="660" y1={yy} y2={yy} stroke="var(--border)" strokeDasharray="3 3" strokeWidth="1" opacity="0.6" />
                <text x="48" y={yy + 4} textAnchor="end" fill="var(--muted)" fontSize="12" className="font-mono tabular-nums">
                  {number(value, 2)}
                </text>
              </g>
            );
          })}

          <path d={pathFor("generator_loss")} fill="none" stroke={VIBRANT.cyan} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
          <path d={pathFor("discriminator_loss")} fill="none" stroke={VIBRANT.rose} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />

          {[0, items.length - 1]
            .filter((value, index, all) => all.indexOf(value) === index)
            .map(index => (
              <text key={index} x={x(index)} y="206" textAnchor={index === 0 ? "start" : "end"} fill="var(--muted)" fontSize="12" className="font-mono tabular-nums">
                epoch {items[index].epoch}
              </text>
            ))}
        </svg>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] px-2 pt-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-[color-mix(in_srgb,var(--ops-accent)_45%,transparent)] bg-[var(--ops-info-bg)] px-2.5 py-1 font-semibold text-[var(--ops-accent)]">
            <span className="size-2 rounded-[2px] bg-[var(--ops-accent)]" aria-hidden />
            Generator: <b className="font-mono tabular-nums">{number(last.generator_loss, 3)}</b>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-[color-mix(in_srgb,var(--ops-danger)_45%,transparent)] bg-[var(--ops-danger-bg)] px-2.5 py-1 font-semibold text-[var(--ops-danger)]">
            <span className="size-2 rounded-[2px] bg-[var(--ops-danger)]" aria-hidden />
            Discriminator: <b className="font-mono tabular-nums">{number(last.discriminator_loss, 3)}</b>
          </span>
        </div>
        <span className="font-mono text-xs tabular-nums text-[var(--muted)]">{items.length} epochs recorded</span>
      </div>
    </div>
  );
}

export function EventTable({ events, empty = false }: { events: SecurityEvent[]; empty?: boolean }) {
  return (
    <Table columns={["Time", "Type", "Route", "Status", "Decision", "Latency", "Reason"]} empty={empty} scroll>
      {events.map(event => (
        <Row key={event.id}>
          <Cell>
            <span className="font-mono tabular-nums">{time(event.event_time)}</span>
          </Cell>
          <Cell>{event.event_type}</Cell>
          <Cell>
            <Mono>{event.route ?? "—"}</Mono>
          </Cell>
          <Cell>
            <span className="font-mono tabular-nums">{event.status ?? "—"}</span>
          </Cell>
          <Cell>
            <Badge tone={toneFor(event.decision)}>{event.decision}</Badge>
          </Cell>
          <Cell>
            <span className="font-mono tabular-nums">
              {event.latency_ms === null || event.latency_ms === undefined ? "—" : `${number(event.latency_ms, 1)} ms`}
            </span>
          </Cell>
          <Cell>{event.reason ?? "—"}</Cell>
        </Row>
      ))}
    </Table>
  );
}

/** Stacked columns: one column per x value, one coloured part per series with 9try 2px rounded corners and borders. */
export function StackedColumns({
  columns,
  series,
  xLabel,
  yLabel,
}: {
  columns: readonly { label: string; values: Record<string, number> }[];
  series: readonly { id: string; label: string; color: string }[];
  xLabel: string;
  yLabel: string;
}) {
  const width = 640;
  const height = 236;
  const pad = { left: 48, right: 12, top: 14, bottom: 44 };
  const total = (column: { values: Record<string, number> }) => series.reduce((sum, item) => sum + (column.values[item.id] ?? 0), 0);
  const max = Math.max(1, ...columns.map(total));
  const slot = (width - pad.left - pad.right) / Math.max(1, columns.length);
  const scale = (height - pad.top - pad.bottom) / max;
  const every = Math.ceil(columns.length / 12);
  const [hoveredCol, setHoveredCol] = useState<number | null>(null);

  return (
    <figure className="relative min-w-0">
      <div className="overflow-x-auto overscroll-x-contain">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-auto min-w-[26rem] w-full select-none sm:min-w-0"
          role="img"
          aria-label={`${yLabel} by ${xLabel}: ${columns.map(column => `${column.label} ${total(column)}`).join(", ")}`}
        >
          {[0, 0.5, 1].map(part => {
            const y = height - pad.bottom - part * max * scale;
            return (
              <g key={part}>
                <line x1={pad.left} x2={width - pad.right} y1={y} y2={y} stroke="var(--border)" strokeDasharray="3 3" strokeWidth="1" opacity={0.6} />
                <text x={pad.left - 6} y={y + 4} textAnchor="end" fontSize="12" fill="var(--muted)" className="font-mono tabular-nums">
                  {Math.round(part * max)}
                </text>
              </g>
            );
          })}
          {columns.map((column, index) => {
            let y = height - pad.bottom;
            const isHovered = hoveredCol === index;

            return (
              <g
                key={column.label}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredCol(index)}
                onMouseLeave={() => setHoveredCol(null)}
              >
                {isHovered && (
                  <rect
                    x={pad.left + index * slot + slot * 0.08}
                    y={pad.top}
                    width={slot * 0.84}
                    height={height - pad.bottom - pad.top}
                    rx="3"
                    fill="var(--soft)"
                    opacity="0.5"
                  />
                )}
                {series.map(item => {
                  const value = column.values[item.id] ?? 0;
                  if (!value) return null;
                  y -= value * scale;
                  return (
                    <rect
                      key={item.id}
                      x={pad.left + index * slot + slot * 0.12}
                      y={y}
                      width={slot * 0.76}
                      height={value * scale}
                      fill={item.color}
                      rx={2}
                      stroke="rgba(0,0,0,0.4)"
                      strokeWidth="0.75"
                    >
                      <title>{`${column.label}: ${item.label} ${value}`}</title>
                    </rect>
                  );
                })}
                {index % every === 0 && (
                  <text
                    x={pad.left + index * slot + slot / 2}
                    y={height - pad.bottom + 17}
                    textAnchor="middle"
                    fontSize="12"
                    fill={isHovered ? "var(--ink)" : "var(--muted)"}
                    fontWeight={isHovered ? "bold" : "500"}
                    className="font-mono tabular-nums"
                  >
                    {column.label}
                  </text>
                )}
              </g>
            );
          })}
          <text x={(width + pad.left) / 2} y={height - 4} textAnchor="middle" fontSize="12" fill="var(--muted)" className="font-semibold uppercase tracking-wider">
            {xLabel}
          </text>
        </svg>
      </div>
      <figcaption className="mt-3 flex flex-wrap gap-2 border-t border-[var(--border)] pt-2.5 text-xs">
        {series.map(item => (
          <span
            key={item.id}
            className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--soft)] px-2.5 py-1 font-semibold"
          >
            <span className="size-2.5 rounded-[2px]" style={{ background: item.color }} aria-hidden />
            {item.label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

/** Grouped horizontal bars: for each row, one bar per measure on a shared scale. */
export function GroupedBars({
  rows,
  measures,
  unit,
  digits = 2,
}: {
  rows: readonly { label: string; values: Record<string, number | null> }[];
  measures: readonly { id: string; label: string; color: string }[];
  unit: string;
  digits?: number;
}) {
  const max = Math.max(1e-9, ...rows.flatMap(row => measures.map(measure => row.values[measure.id] ?? 0)));
  const format = (value: number | null) => (value === null ? "—" : new Intl.NumberFormat(undefined, { maximumFractionDigits: digits }).format(value));

  return (
    <figure
      role="img"
      aria-label={`Grouped performance measures across ${rows.length} rows`}
      className="space-y-3"
    >
      <div className="space-y-2.5">
        {rows.map(row => (
          <div
            key={row.label}
            className="group rounded-[8px] border border-transparent p-2 transition-colors hover:border-[var(--border)] hover:bg-[var(--soft)]/60 sm:grid sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-center sm:gap-4"
          >
            <span className="font-mono text-xs font-bold leading-5 text-[var(--ink)]" title={row.label}>
              {row.label}
            </span>
            <div className="mt-1 space-y-1.5 sm:mt-0">
              {measures.map(measure => {
                const value = row.values[measure.id];
                const pct = value === null ? 0 : Math.max(1.5, (value / max) * 100);

                return (
                  <div key={measure.id} className="flex items-center gap-2.5" title={`${row.label} · ${measure.label}: ${format(value)} ${unit}`}>
                    <div className="relative h-2.5 min-w-0 flex-1 overflow-hidden rounded-[3px] border border-[var(--border)] bg-[var(--soft)]">
                      <div
                        className="h-full w-full origin-left rounded-[2px] transition-transform duration-300 motion-reduce:transition-none"
                        style={{ transform: `scaleX(${Math.max(0, Math.min(1, pct / 100))})`, background: measure.color }}
                      />
                    </div>
                    <span className="w-24 shrink-0 text-right font-mono text-xs font-bold tabular-nums text-[var(--ink)] sm:w-28">
                      {format(value)} <span className="font-normal text-[var(--muted)]">{value === null ? "" : unit}</span>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <figcaption className="mt-3 flex flex-wrap gap-2 border-t border-[var(--border)] pt-2.5 text-xs">
        {measures.map(measure => (
          <span
            key={measure.id}
            className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--soft)] px-2.5 py-1 font-semibold text-[var(--ink)]"
          >
            <span className="size-2.5 rounded-[2px]" style={{ background: measure.color }} aria-hidden />
            {measure.label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

export const PERCENTILE_MEASURES = [
  { id: "p50", label: "p50", color: VIBRANT.cyan },
  { id: "p95", label: "p95", color: VIBRANT.violet },
  { id: "p99", label: "p99", color: VIBRANT.rose },
] as const;
