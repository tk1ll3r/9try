import { useMemo } from "react";
import { t } from "../../../kernel/i18n";
import { bracketLayout } from "../domain/bracketLayout";
import { matchId, resolveEntrant, type TournamentBetMarket, type TournamentCategory, type TournamentMatch, type TournamentResult } from "../domain/Tournament";
import { matchPhase } from "./parts";

const cardWidth = 196, cardHeight = 72, columnGap = 40, rowHeight = 86, headHeight = 34;

/**
 * The knockout as a tree: one column per round, each match between the two whose winners it takes, joined by
 * lines; a finished match lights its line. Scrolls sideways on a phone, a round at a time.
 */
export function Bracket({ category, results, markets, onOpen }: {
  category: TournamentCategory; results: ReadonlyMap<string, TournamentResult>; markets: Record<string, TournamentBetMarket>; onOpen(match: TournamentMatch): void;
}) {
  const layout = useMemo(() => bracketLayout(category), [category]);
  const at = useMemo(() => new Map(layout.placed.map(item => [item.match.number, item])), [layout]);
  if (!layout.placed.length) return null;
  const x = (column: number) => column * (cardWidth + columnGap);
  const y = (row: number) => headHeight + row * rowHeight;
  const width = x(layout.rounds.length - 1) + cardWidth;
  const height = y(layout.rows - 1) + cardHeight + 8;

  return <div className="-mx-4 overflow-x-auto overscroll-x-contain px-4 pb-2 [scroll-snap-type:x_proximity] sm:mx-0 sm:px-0" role="region" aria-label={t("Sơ đồ nhánh đấu")}>
    <div className="relative" style={{ width, height }}>
      {layout.rounds.map(round => <p key={round.column} className="absolute top-0 text-xs font-bold uppercase tracking-wider text-[var(--muted)] [scroll-snap-align:start]"
        style={{ left: x(round.column), width: cardWidth }}>{round.name}</p>)}
      <svg className="pointer-events-none absolute inset-0" width={width} height={height} aria-hidden>
        {layout.links.map(link => {
          const from = at.get(link.from)!, to = at.get(link.to)!;
          const x1 = x(from.column) + cardWidth, y1 = y(from.row) + cardHeight / 2;
          const x2 = x(to.column), y2 = y(to.row) + cardHeight / 2;
          const middle = x1 + columnGap / 2;
          const done = !!results.get(matchId(category.id, link.from))?.winner;
          return <path key={`${link.from}-${link.to}`} d={`M${x1} ${y1} H${middle} V${y2} H${x2}`} fill="none"
            stroke={done ? "var(--accent)" : "var(--line)"} strokeWidth={done ? 2.5 : 1.5} strokeDasharray={link.loser ? "4 4" : undefined} strokeLinejoin="round" />;
        })}
      </svg>
      {layout.placed.map(({ match, column, row }) => {
        const id = matchId(category.id, match.number);
        const result = results.get(id);
        const phase = matchPhase(match.state, markets[id], !!result?.winner);
        const score = result?.winner ? result.score : match.liveScore;
        return <button key={match.number} type="button" onClick={() => onOpen(match)} data-phase={phase}
          aria-label={t("Trận {0}: {1} gặp {2}", match.number, resolveEntrant(match.a, category, results), resolveEntrant(match.b, category, results))}
          className={`pressable absolute flex flex-col justify-center rounded-2xl border-2 bg-[var(--surface)] px-3 text-left shadow-e1 ${phase === "live" ? "border-[var(--danger)] ring-2 ring-[var(--danger)]/35" : phase === "betting" ? "border-[var(--ok)]" : "border-[var(--border)]"}`}
          style={{ left: x(column), top: y(row), width: cardWidth, height: cardHeight }}>
          <span data-dense className="flex items-center justify-between text-[11px] font-bold text-[var(--muted)]">
            <span>{t("Trận {0}", match.number)}{match.court ? ` · ${match.court}` : ""}</span>
            {phase === "live" ? <span className="inline-flex items-center gap-1 text-[var(--danger)]"><span className="live-dot" aria-hidden />{score || t("Đang đấu")}</span>
              : phase === "betting" ? <span className="text-[var(--ok)]">{t("Mở cược")}</span>
              : score ? <span className="tabular-nums text-[var(--ink)]">{score}</span> : null}
          </span>
          <Side name={resolveEntrant(match.a, category, results)} won={result?.winner === "a"} lost={result?.winner === "b"} />
          <Side name={resolveEntrant(match.b, category, results)} won={result?.winner === "b"} lost={result?.winner === "a"} />
        </button>;
      })}
    </div>
  </div>;
}

function Side({ name, won, lost }: { name: string; won: boolean; lost: boolean }) {
  return <span className={`truncate text-[13px] leading-5 ${won ? "font-black text-[var(--ink)]" : lost ? "text-[var(--muted)] line-through decoration-1" : "font-semibold"}`}>
    {won && <span aria-hidden className="mr-1 text-[var(--warn)]">●</span>}{name}
  </span>;
}
