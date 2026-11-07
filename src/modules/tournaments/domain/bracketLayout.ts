import type { Entrant, TournamentCategory, TournamentMatch } from "./Tournament";

export interface PlacedMatch { match: TournamentMatch; column: number; row: number }
export interface BracketLink { from: number; to: number; loser: boolean }
export interface BracketLayout { rounds: { name: string; column: number }[]; placed: PlacedMatch[]; links: BracketLink[]; rows: number }

const feeder = (entrant: Entrant) => entrant.kind === "winner" || entrant.kind === "loser" ? entrant.match : null;

/**
 * Where each knockout match sits in a bracket: one column per round, and each match halfway between the matches
 * whose winners it takes (so the lines of the tree meet in the middle). A match whose sides are both players
 * takes the next free row of its column. Pool matches are not part of the tree.
 */
export function bracketLayout(category: TournamentCategory): BracketLayout {
  const knockout = category.matches.filter(match => !match.pool);
  const orders = [...new Set(knockout.map(match => match.roundOrder))].sort((a, b) => a - b);
  const rounds = orders.map((order, column) => ({ name: knockout.find(match => match.roundOrder === order)!.round, column }));
  const row = new Map<number, number>();
  const placed: PlacedMatch[] = [];
  for (const [column, order] of orders.entries()) {
    const matches = knockout.filter(match => match.roundOrder === order).sort((a, b) => a.number - b.number);
    // A match with feeders wants the middle of them; one without takes the next free row. Nothing may overlap.
    let free = 0;
    const sorted = matches.map(match => {
      const feeders = [feeder(match.a), feeder(match.b)].filter((n): n is number => n !== null && row.has(n)).map(n => row.get(n)!);
      return { match, row: feeders.length ? feeders.reduce((sum, value) => sum + value, 0) / feeders.length : free++ };
    }).sort((a, b) => a.row - b.row || a.match.number - b.match.number);
    let last = -Infinity;
    for (const entry of sorted) {
      const at = Math.max(entry.row, last + 1);
      last = at;
      row.set(entry.match.number, at);
      placed.push({ match: entry.match, column, row: at });
    }
  }
  const links: BracketLink[] = knockout.flatMap(match => [match.a, match.b]
    .filter(entrant => entrant.kind === "winner" || entrant.kind === "loser")
    .map(entrant => ({ from: (entrant as { match: number }).match, to: match.number, loser: entrant.kind === "loser" }))
    .filter(link => row.has(link.from)));
  return { rounds, placed, links, rows: placed.length ? Math.max(...placed.map(item => item.row)) + 1 : 0 };
}
