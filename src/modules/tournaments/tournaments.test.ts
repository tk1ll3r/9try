import { describe, expect, it } from "vitest";
import { tournamentCategories } from "./domain/brackets";
import { bracketLayout } from "./domain/bracketLayout";
import { downstreamMatchIds, entrantsReady, houseLiability, matchId, poolStandings, qualifiesForBetPayout, resolveEntrant, type TournamentResult } from "./domain/Tournament";

describe("Hội thao 2026 brackets", () => {
  it("limits the game's payout threshold and house exposure", () => {
    expect(qualifiesForBetPayout(5)).toBe(false);
    expect(qualifiesForBetPayout(6)).toBe(true);
    expect(houseLiability(120, 80)).toBe(40);
    expect(houseLiability(80, 120)).toBe(40);
    expect(houseLiability(50, 50)).toBe(0);
  });

  it("includes all seven published schedules and their match totals", () => {
    expect(tournamentCategories.map(item => item.id)).toEqual(["bd-ms", "bd-ws", "bd-md", "bd-wd", "bd-xd", "tt-men", "tt-women"]);
    expect(tournamentCategories.map(item => item.matches.length)).toEqual([28, 21, 18, 15, 13, 25, 14]);
    for (const category of tournamentCategories) expect(new Set(category.matches.map(match => match.number)).size).toBe(category.matches.length);
  });

  it("passes winners and losers through the published knockout branches", () => {
    const category = tournamentCategories.find(item => item.id === "bd-md")!;
    const results = new Map<string, TournamentResult>();
    const quarter = category.matches.find(match => match.number === 11)!;
    expect(resolveEntrant(quarter.a, category, results)).toBe("Thắng trận 3");
    expect(entrantsReady(quarter, category, results)).toBe(false);
    results.set(matchId(category.id, 3), { matchId: matchId(category.id, 3), score: "21-16", winner: "a", updatedAt: null, votesA: 0, votesB: 0, myVote: null });
    expect(resolveEntrant(quarter.a, category, results)).toBe("315QT");
    expect(entrantsReady(quarter, category, results)).toBe(false);

    const thirdPlace = category.matches.find(match => match.number === 17)!;
    results.set(matchId(category.id, 10), { matchId: matchId(category.id, 10), score: "2-0", winner: "a", updatedAt: null, votesA: 0, votesB: 0, myVote: null });
    results.set(matchId(category.id, 11), { matchId: matchId(category.id, 11), score: "2-0", winner: "a", updatedAt: null, votesA: 0, votesB: 0, myVote: null });
    results.set(matchId(category.id, 14), { matchId: matchId(category.id, 14), score: "2-0", winner: "b", updatedAt: null, votesA: 0, votesB: 0, myVote: null });
    results.set(matchId(category.id, 15), { matchId: matchId(category.id, 15), score: "0-2", winner: "b", updatedAt: null, votesA: 0, votesB: 0, myVote: null });
    results.set(matchId(category.id, 16), { matchId: matchId(category.id, 16), score: "2-0", winner: "a", updatedAt: null, votesA: 0, votesB: 0, myVote: null });
    expect(resolveEntrant(thirdPlace.a, category, results)).toBe("315QT");
    expect(resolveEntrant(thirdPlace.b, category, results)).toBe("Đẹp trai dai dáng");
    expect(entrantsReady(thirdPlace, category, results)).toBe(true);
  });

  it("finds all knockout and pool matches that depend on a corrected result", () => {
    const singles = tournamentCategories.find(item => item.id === "bd-ms")!;
    expect(downstreamMatchIds(singles, 1)).toEqual(["bd-ms-14", "bd-ms-22", "bd-ms-26", "bd-ms-28"]);
    const doubles = tournamentCategories.find(item => item.id === "bd-md")!;
    expect(downstreamMatchIds(doubles, 15)).toEqual(["bd-md-17", "bd-md-18"]);
    const tableTennis = tournamentCategories.find(item => item.id === "tt-men")!;
    expect(downstreamMatchIds(tableTennis, 1)).toEqual(["tt-men-19", "tt-men-21", "tt-men-23", "tt-men-24", "tt-men-25"]);
  });

  it("keeps group qualifiers unresolved until all games are recorded and a rank is clear", () => {
    const category = tournamentCategories.find(item => item.id === "tt-men")!;
    const results = new Map<string, TournamentResult>();
    const firstQuarter = category.matches.find(match => match.number === 19)!;
    expect(resolveEntrant(firstQuarter.a, category, results)).toBe("Nhất bảng A");
    for (const [number, winner] of [[1, "b"], [7, "a"], [13, "b"], [2, "a"], [8, "b"], [14, "b"]] as const) {
      const id = matchId(category.id, number);
      results.set(id, { matchId: id, score: "3-1", winner, updatedAt: null, votesA: 0, votesB: 0, myVote: null });
    }
    expect(poolStandings(category, "A", results).map(item => item.wins)).toEqual([2, 1, 0]);
    expect(resolveEntrant(firstQuarter.a, category, results)).toBe("Lê Công Phúc");
    expect(resolveEntrant(firstQuarter.b, category, results)).toBe("Huỳnh Phúc Quang Tú");
    expect(entrantsReady(firstQuarter, category, results)).toBe(true);
  });

  it("uses the published order for tied group records and keeps later knockout matches waiting", () => {
    const category = tournamentCategories.find(item => item.id === "tt-women")!;
    const results = new Map<string, TournamentResult>();
    for (const [number, winner] of [[1, "a"], [4, "a"], [7, "a"]] as const) {
      const id = matchId(category.id, number);
      results.set(id, { matchId: id, score: "", winner, updatedAt: null, votesA: 0, votesB: 0, myVote: null });
    }
    const firstSemi = category.matches.find(match => match.number === 12)!;
    expect(poolStandings(category, "A", results).map(item => item.wins)).toEqual([1, 1, 1]);
    expect(resolveEntrant(firstSemi.a, category, results)).toBe("Nguyễn Ngọc Thanh Tuyền");
    expect(entrantsReady(firstSemi, category, results)).toBe(false);
  });

  it("lays a knockout out as a tree: each match between the two it takes winners from", () => {
    const singles = tournamentCategories.find(item => item.id === "bd-xd")!;
    const layout = bracketLayout(singles);
    expect(layout.rounds.map(round => round.name)).toEqual(["Vòng 1/8", "Tứ kết", "Bán kết", "Chung kết"]);
    const at = (n: number) => layout.placed.find(item => item.match.number === n)!;
    expect(at(8).row).toBe((at(2).row + at(3).row) / 2);
    expect(at(13).column).toBe(3);
    expect(layout.links).toContainEqual({ from: 11, to: 13, loser: false });
    // No two matches of a round share a row.
    for (const round of layout.rounds) {
      const rows = layout.placed.filter(item => item.column === round.column).map(item => item.row);
      expect(new Set(rows).size).toBe(rows.length);
    }
  });
  it("leaves pool matches out of the tree", () => {
    const men = tournamentCategories.find(item => item.id === "tt-men")!;
    expect(bracketLayout(men).rounds.map(round => round.name)).toEqual(["Tứ kết", "Bán kết", "Chung kết"]);
  });
});
