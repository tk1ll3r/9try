import { t } from "../../../kernel/i18n";

export type Entrant =
  | { kind: "player"; name: string }
  | { kind: "winner" | "loser"; match: number }
  | { kind: "pool"; pool: string; place: number };

export type MatchState = "scheduled" | "live" | "finished";
export type CategoryStatus = "coming_soon" | "scheduled" | "live" | "finished" | "hidden";

export interface TournamentMatch {
  number: number;
  round: string;
  roundOrder: number;
  a: Entrant;
  b: Entrant;
  pool?: string;
  /** Set by the admin: when and where; the state of play and the score while it is played. */
  scheduledAt?: string | null;
  court?: string | null;
  state?: MatchState;
  liveScore?: string;
}

export interface TournamentPool {
  id: string;
  entrants: string[];
}

export interface TournamentCategory {
  id: string;
  name: string;
  sport?: string;
  status?: CategoryStatus;
  /** The day it is played, "2026-11-08". */
  playDate?: string | null;
  format: string;
  matches: TournamentMatch[];
  pools?: TournamentPool[];
}

export interface TournamentResult {
  matchId: string;
  score: string;
  winner: "a" | "b" | null;
  updatedAt: string | null;
  votesA: number;
  votesB: number;
  myVote: "a" | "b" | null;
}

export type BetSide = "a" | "b";
export type BetMarketStatus = "open" | "locked" | "settled" | "refunded" | "cancelled";

export interface TournamentBetMarket {
  status: BetMarketStatus;
  participants: number;
  totalA: number;
  totalB: number;
  mySide: BetSide | null;
  myStake: number;
  winningSide: BetSide | null;
}

export interface TournamentCoinRequest {
  id: string;
  userId: string;
  name: string;
  username: string | null;
  amount: number;
  createdAt: string;
}

export interface TournamentGameState {
  balance: number;
  isAdmin: boolean;
  treasuryBalance: number | null;
  reservedLiability: number | null;
  markets: Record<string, TournamentBetMarket>;
  requests: TournamentCoinRequest[];
  pendingRequestAmount: number | null;
}

export interface TournamentRepository {
  state(): Promise<TournamentResult[]>;
  gameState(): Promise<TournamentGameState>;
  /** Attested admin game state (includes treasury balance, liability, and pending top-up requests via CryptoTrust). */
  adminGameState(): Promise<TournamentGameState>;
  setResult(matchId: string, score: string, winner: "a" | "b" | null, invalidatedMatchIds: string[]): Promise<void>;
  vote(matchId: string, pick: "a" | "b"): Promise<void>;
  /** The contents, their pools and matches, from the database. */
  structure(): Promise<TournamentCategory[]>;
  /** Once per match; it cannot be changed or taken back. */
  placeBet(matchId: string, side: BetSide, stake: number): Promise<void>;
  startMatch(matchId: string): Promise<void>;
  unstartMatch(matchId: string): Promise<void>;
  setLiveScore(matchId: string, score: string): Promise<void>;
  coinBoard(): Promise<CoinBoardRow[]>;
  transfers(): Promise<CoinTransfer[]>;
  sendCoins(to: string, amount: number, note: string): Promise<void>;
  askCoins(from: string, amount: number, note: string): Promise<void>;
  answerAsk(id: string, accept: boolean): Promise<void>;
  cancelAsk(id: string): Promise<void>;
  adminWallets(): Promise<AdminWallet[]>;
  adminLedger(userId: string): Promise<LedgerLine[]>;
  adjustCoins(userId: string, delta: number, note: string): Promise<void>;
  updateCategory(id: string, name: string, status: CategoryStatus, playDate: string | null, sort: number): Promise<void>;
  addCategory(id: string, name: string, sport: string): Promise<void>;
  deleteCategory(id: string): Promise<void>;
  renameEntrant(categoryId: string, oldName: string, newName: string): Promise<void>;
  setMatch(matchId: string, scheduledAt: string | null, court: string, sideA: string, sideB: string): Promise<void>;
  lockMarket(matchId: string): Promise<void>;
  openMarket(matchId: string): Promise<void>;
  cancelMarket(matchId: string): Promise<void>;
  requestTopup(amount: number): Promise<void>;
  decideTopup(requestId: string, approve: boolean): Promise<void>;
  subscribe(onUpdate: () => void): () => void;
}

export interface CoinBoardRow { rank: number; userId: string; name: string; avatarUrl: string | null; balance: number; inPlay: number; isMe: boolean }
export interface CoinTransfer {
  id: string; kind: "gift" | "ask"; status: "pending" | "done" | "declined" | "cancelled"; amount: number; note: string | null;
  createdAt: string;
  /** For a gift: the coins came to me. For an ask: I asked (the coins would come to me). */
  incoming: boolean;
  otherId: string; otherName: string;
}
export interface AdminWallet { userId: string; name: string; username: string | null; balance: number; hasWallet: boolean; inPlay: number; lastActivity: string | null }
export interface LedgerLine { delta: number; reason: string; matchId: string | null; note: string | null; createdAt: string }

export function matchId(categoryId: string, number: number): string {
  return `${categoryId}-${number}`;
}

/** With a 2x gross payout, the house can lose only the difference between the two sides' stakes. */
export function houseLiability(stakeA: number, stakeB: number): number {
  return Math.abs(stakeA - stakeB);
}

export function qualifiesForBetPayout(participants: number): boolean {
  return participants > 5;
}

/** Later results and predictions depend on this match, directly or through the bracket. */
export function downstreamMatchIds(category: TournamentCategory, number: number): string[] {
  const changed = new Set([number]);
  const downstream = new Set<number>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const match of category.matches) {
      if (changed.has(match.number)) continue;
      const dependsOnChangedMatch = [match.a, match.b].some(entrant => {
        if (entrant.kind === "winner" || entrant.kind === "loser") return changed.has(entrant.match);
        if (entrant.kind === "pool") return category.matches.some(source => source.pool === entrant.pool && changed.has(source.number));
        return false;
      });
      if (!dependsOnChangedMatch) continue;
      downstream.add(match.number);
      changed.add(match.number);
      grew = true;
    }
  }
  return [...downstream].sort((a, b) => a - b).map(matchNumber => matchId(category.id, matchNumber));
}

export interface PoolStanding {
  name: string;
  played: number;
  wins: number;
}

export function poolStandings(category: TournamentCategory, poolId: string, results: ReadonlyMap<string, TournamentResult>): PoolStanding[] {
  const pool = category.pools?.find(item => item.id === poolId);
  if (!pool) return [];
  const standing = new Map(pool.entrants.map(name => [name, { name, played: 0, wins: 0 }]));
  for (const match of category.matches.filter(item => item.pool === poolId)) {
    const result = results.get(matchId(category.id, match.number));
    if (!result?.winner || match.a.kind !== "player" || match.b.kind !== "player") continue;
    const a = standing.get(match.a.name), b = standing.get(match.b.name);
    if (!a || !b) continue;
    a.played++;
    b.played++;
    (result.winner === "a" ? a : b).wins++;
  }
  // Stable sorting keeps the published schedule order when entrants have the same number of wins.
  return [...standing.values()].sort((a, b) => b.wins - a.wins);
}

function poolPlace(category: TournamentCategory, poolId: string, place: number, results: ReadonlyMap<string, TournamentResult>): string | null {
  const pool = category.pools?.find(item => item.id === poolId);
  if (!pool) return null;
  const games = category.matches.filter(item => item.pool === poolId);
  if (games.some(item => !results.get(matchId(category.id, item.number))?.winner)) return null;
  const standings = poolStandings(category, poolId, results);
  const item = standings[place - 1];
  return item?.name ?? null;
}

export function resolveEntrant(entrant: Entrant, category: TournamentCategory, results: ReadonlyMap<string, TournamentResult>): string {
  if (entrant.kind === "player") return entrant.name;
  if (entrant.kind === "pool") return poolPlace(category, entrant.pool, entrant.place, results)
    ?? (entrant.place === 1 ? t("Nhất bảng {0}", entrant.pool) : entrant.place === 2 ? t("Nhì bảng {0}", entrant.pool) : t("Hạng {0} bảng {1}", entrant.place, entrant.pool));
  const source = category.matches.find(item => item.number === entrant.match);
  const result = results.get(matchId(category.id, entrant.match));
  if (!source || !result?.winner) return entrant.kind === "winner" ? t("Thắng trận {0}", entrant.match) : t("Thua trận {0}", entrant.match);
  const side = entrant.kind === "winner" ? result.winner : result.winner === "a" ? "b" : "a";
  return resolveEntrant(side === "a" ? source.a : source.b, category, results);
}

export function entrantsReady(match: TournamentMatch, category: TournamentCategory, results: ReadonlyMap<string, TournamentResult>): boolean {
  return entrantIsResolved(match.a, category, results) && entrantIsResolved(match.b, category, results);
}

function entrantIsResolved(entrant: Entrant, category: TournamentCategory, results: ReadonlyMap<string, TournamentResult>): boolean {
  if (entrant.kind === "player") return true;
  if (entrant.kind === "pool") return poolPlace(category, entrant.pool, entrant.place, results) !== null;
  const source = category.matches.find(item => item.number === entrant.match);
  const result = results.get(matchId(category.id, entrant.match));
  if (!source || !result?.winner) return false;
  const side = entrant.kind === "winner" ? result.winner : result.winner === "a" ? "b" : "a";
  return entrantIsResolved(side === "a" ? source.a : source.b, category, results);
}
