import { t } from "../../../kernel/i18n";
import { createRng, shuffle, type CardGameMoveRecord, type CardGameSeat } from "./CardGame";

/** Suit order in Tiến Lên Miền Nam: ♠ (0) < ♣ (1) < ♦ (2) < ♥ (3). */
export type Suit = 0 | 1 | 2 | 3;
/** Rank order: 3..10, J=11, Q=12, K=13, A=14, 2=15. */
export type Rank = 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15;

export interface PlayingCard {
  /** Compact id such as "3S", "10H", "2H". */
  id: string;
  rank: Rank;
  suit: Suit;
}

export type ComboKind = "single" | "pair" | "triple" | "straight" | "pair_run" | "quad";

export interface EvaluatedCombo {
  kind: ComboKind;
  cards: PlayingCard[];
  /** Highest card power (rank * 4 + suit) in the combo. */
  topPower: number;
  length: number;
}

export interface TienLenOptions {
  /** Allow instant-win hands (Tới trắng: sảnh rồng, 6 đôi, 5 đôi thông, tứ quý 2, tứ quý 3). */
  instantWin?: boolean;
  /** Allow 4 đôi thông (or 3 đôi thông if configured) to chop even after passing the round. */
  cutWithoutRound?: boolean;
  /** True on the opening game of a session: holder of 3♠ must start and include 3♠. */
  requireThreeSpades?: boolean;
}

export type TienLenMove =
  | { type: "play"; cardIds: string[] }
  | { type: "pass" }
  | { type: "resign" };

export interface TienLenBanner {
  id: number;
  tone: "turn" | "chop" | "pass" | "win" | "instant";
  title: string;
  detail: string;
}

export interface TienLenPlayerState {
  seat: number;
  id: string;
  name: string;
  avatarUrl: string | null;
  isBot: boolean;
  hand: PlayingCard[];
  passed: boolean;
  playedCount: number;
  /** Left the hand. Ranked after everyone who kept playing. */
  resigned: boolean;
  finishRank: number | null;
  /** Penalties evaluated at end of game (thối 2, thối hàng, cóng). */
  penalties: string[];
}

export interface TienLenState {
  seed: number;
  options: Required<TienLenOptions>;
  players: TienLenPlayerState[];
  turnIndex: number;
  /** The current combo on the table to beat, or null on a free lead. */
  table: { byId: string; byName: string; combo: EvaluatedCombo } | null;
  /** Previous plays kept briefly for visual stacking on the table. */
  tableHistory: { byId: string; byName: string; combo: EvaluatedCombo }[];
  /** Very first play of the match (enforces 3♠ when requireThreeSpades is true). */
  isFirstMove: boolean;
  starterId: string;
  finishOrder: string[];
  /** Players who conceded, earliest first. */
  resignOrder: string[];
  finished: boolean;
  winnerId: string | null;
  winnerName: string | null;
  instantWinReason: string | null;
  chopCount: number;
  lastBanner: TienLenBanner | null;
  log: string[];
}

export const suitSymbols: readonly string[] = ["♠", "♣", "♦", "♥"];
const suitCodes = ["S", "C", "D", "H"] as const;
const rankLabels: Record<Rank, string> = {
  3: "3", 4: "4", 5: "5", 6: "6", 7: "7", 8: "8", 9: "9", 10: "10",
  11: "J", 12: "Q", 13: "K", 14: "A", 15: "2",
};

export const cardLabel = (card: PlayingCard): string => `${rankLabels[card.rank]}${suitSymbols[card.suit]}`;
export const cardPower = (card: PlayingCard): number => card.rank * 4 + card.suit;
export const isRedSuit = (suit: Suit): boolean => suit === 2 || suit === 3;
export const rankText = (rank: Rank): string => rankLabels[rank];

export function sortCards(cards: readonly PlayingCard[]): PlayingCard[] {
  return [...cards].sort((a, b) => cardPower(a) - cardPower(b));
}

export function createDeck(): PlayingCard[] {
  const deck: PlayingCard[] = [];
  for (let r = 3; r <= 15; r++) {
    for (let s = 0; s < 4; s++) {
      const rank = r as Rank;
      const suit = s as Suit;
      deck.push({ id: `${rankLabels[rank]}${suitCodes[suit]}`, rank, suit });
    }
  }
  return deck;
}

/** Classifies a selected set of cards into a valid Tiến Lên Miền Nam combination, or null if illegal. */
export function evaluateCombo(raw: readonly PlayingCard[]): EvaluatedCombo | null {
  if (raw.length === 0) return null;
  const cards = sortCards(raw);
  const n = cards.length;
  const topPower = cardPower(cards[n - 1]);

  if (n === 1) return { kind: "single", cards, topPower, length: 1 };
  if (n === 2) {
    return cards[0].rank === cards[1].rank ? { kind: "pair", cards, topPower, length: 2 } : null;
  }
  if (n === 3) {
    if (cards[0].rank === cards[1].rank && cards[1].rank === cards[2].rank) {
      return { kind: "triple", cards, topPower, length: 3 };
    }
  }
  if (n === 4 && cards.every(c => c.rank === cards[0].rank)) {
    return { kind: "quad", cards, topPower, length: 4 };
  }

  // Straight (Sảnh): >= 3 cards, consecutive ranks, never contains 2 (rank 15).
  if (n >= 3 && cards[n - 1].rank < 15) {
    let consecutive = true;
    for (let i = 1; i < n; i++) {
      if (cards[i].rank !== cards[i - 1].rank + 1) { consecutive = false; break; }
    }
    if (consecutive) return { kind: "straight", cards, topPower, length: n };
  }

  // Consecutive pairs (Đôi thông): >= 3 consecutive pairs (6, 8, 10, 12 cards), never contains 2.
  if (n >= 6 && n % 2 === 0 && cards[n - 1].rank < 15) {
    let validPairs = true;
    for (let i = 0; i < n; i += 2) {
      if (cards[i].rank !== cards[i + 1].rank) { validPairs = false; break; }
      if (i > 0 && cards[i].rank !== cards[i - 2].rank + 1) { validPairs = false; break; }
    }
    if (validPairs) return { kind: "pair_run", cards, topPower, length: n };
  }

  return null;
}

export function comboTitle(combo: EvaluatedCombo): string {
  switch (combo.kind) {
    case "single": return combo.cards[0].rank === 15 ? t("Heo {0}", cardLabel(combo.cards[0])) : t("Lá {0}", cardLabel(combo.cards[0]));
    case "pair": return combo.cards[0].rank === 15 ? t("Đôi Heo") : t("Đôi {0}", rankText(combo.cards[0].rank));
    case "triple": return t("Sám cô {0}", rankText(combo.cards[0].rank));
    case "straight": return t("Sảnh {0} lá", combo.length);
    case "quad": return t("Tứ quý {0}", rankText(combo.cards[0].rank));
    case "pair_run": return t("{0} đôi thông", combo.length / 2);
  }
}

/** True when `next` is a special cutting play (chặt) against `prev`. */
export function isChopPlay(next: EvaluatedCombo, prev: EvaluatedCombo): boolean {
  const prevSingleTwo = prev.kind === "single" && prev.cards[0].rank === 15;
  const prevPairTwo = prev.kind === "pair" && prev.cards[0].rank === 15;
  const prevThreePairs = prev.kind === "pair_run" && prev.length === 6;
  const prevQuad = prev.kind === "quad";
  const prevFourPairs = prev.kind === "pair_run" && prev.length === 8;

  if (next.kind === "pair_run" && next.length === 6) return prevSingleTwo || (prevThreePairs && next.topPower > prev.topPower);
  if (next.kind === "quad") return prevSingleTwo || prevPairTwo || prevThreePairs || (prevQuad && next.topPower > prev.topPower);
  if (next.kind === "pair_run" && next.length >= 8) {
    return prevSingleTwo || prevPairTwo || prevThreePairs || prevQuad || (prevFourPairs && next.topPower > prev.topPower);
  }
  return false;
}

/** Checks if `next` legally beats `prev` under Tiến Lên Miền Nam rules. */
export function canBeat(next: EvaluatedCombo, prev: EvaluatedCombo | null): boolean {
  if (!prev) return true;
  if (isChopPlay(next, prev)) return true;
  return next.kind === prev.kind && next.length === prev.length && next.topPower > prev.topPower;
}

/** Detects classic Tiến Lên Miền Nam instant-win hands (Tới trắng). */
export function detectInstantWin(hand: readonly PlayingCard[], openingGame: boolean): string | null {
  if (hand.length !== 13) return null;
  const sorted = sortCards(hand);
  const counts = new Map<Rank, number>();
  for (const c of sorted) counts.set(c.rank, (counts.get(c.rank) ?? 0) + 1);

  if (counts.get(15) === 4) return t("Tới trắng · Tứ quý Heo!");
  if (openingGame && counts.get(3) === 4) return t("Tới trắng · Tứ quý 3!");

  // Sảnh rồng (3 through A — all 12 non-2 ranks present).
  let hasDragon = true;
  for (let r = 3; r <= 14; r++) {
    if (!counts.has(r as Rank)) { hasDragon = false; break; }
  }
  if (hasDragon) return t("Tới trắng · Sảnh rồng!");

  // 5 đôi thông.
  let run = 0, maxRun = 0;
  for (let r = 3; r <= 14; r++) {
    if ((counts.get(r as Rank) ?? 0) >= 2) { run++; maxRun = Math.max(maxRun, run); }
    else run = 0;
  }
  if (maxRun >= 5) return t("Tới trắng · 5 đôi thông!");

  // 6 đôi (including 4-of-a-kind counting as 2 pairs).
  let pairs = 0;
  for (const count of counts.values()) pairs += Math.floor(count / 2);
  if (pairs >= 6) return t("Tới trắng · 6 đôi!");

  return null;
}

function defaultOptions(opts?: TienLenOptions): Required<TienLenOptions> {
  return {
    instantWin: opts?.instantWin ?? true,
    cutWithoutRound: opts?.cutWithoutRound ?? true,
    requireThreeSpades: opts?.requireThreeSpades ?? true,
  };
}

/** Creates the initial dealt table state from a deterministic seed and seated players. */
export function initTienLen(seed: number, seats: readonly CardGameSeat[], opts?: TienLenOptions): TienLenState {
  const options = defaultOptions(opts);
  const rng = createRng(seed);
  const deck = shuffle(createDeck(), rng);
  const ordered = [...seats].sort((a, b) => a.seat - b.seat);

  const players: TienLenPlayerState[] = ordered.map((seat, index) => ({
    seat: seat.seat,
    id: seat.id,
    name: seat.name,
    avatarUrl: seat.avatarUrl,
    isBot: seat.isBot,
    hand: sortCards(deck.slice(index * 13, index * 13 + 13)),
    passed: false,
    playedCount: 0,
    resigned: false,
    finishRank: null,
    penalties: [],
  }));

  // Whoever holds the lowest card (3♠ in a 4-player game, or lowest dealt card in 2–3 player games) starts.
  let starterIndex = 0;
  let lowest = Infinity;
  players.forEach((p, idx) => {
    const minCard = p.hand[0] ? cardPower(p.hand[0]) : Infinity;
    if (minCard < lowest) { lowest = minCard; starterIndex = idx; }
  });
  const hasThreeSpades = players[starterIndex]?.hand.some(c => c.id === "3S") ?? false;

  const state: TienLenState = {
    seed,
    options: { ...options, requireThreeSpades: options.requireThreeSpades && hasThreeSpades },
    players,
    turnIndex: starterIndex,
    table: null,
    tableHistory: [],
    isFirstMove: true,
    starterId: players[starterIndex]?.id ?? "",
    finishOrder: [],
    resignOrder: [],
    finished: false,
    winnerId: null,
    winnerName: null,
    instantWinReason: null,
    chopCount: 0,
    lastBanner: players[starterIndex]
      ? { id: 1, tone: "turn", title: t("Bắt đầu ván mới!"), detail: t("{0} đi trước", players[starterIndex].name) }
      : null,
    log: [t("Đã chia 13 lá cho mỗi người. {0} đánh trước.", players[starterIndex]?.name ?? "")],
  };

  // Check instant win starting from the starter clockwise.
  if (options.instantWin) {
    for (let offset = 0; offset < players.length; offset++) {
      const idx = (starterIndex + offset) % players.length;
      const reason = detectInstantWin(players[idx].hand, options.requireThreeSpades);
      if (reason) {
        state.finished = true;
        state.winnerId = players[idx].id;
        state.winnerName = players[idx].name;
        state.instantWinReason = reason;
        state.finishOrder = [players[idx].id, ...players.filter(p => p.id !== players[idx].id).map(p => p.id)];
        players[idx].finishRank = 1;
        state.lastBanner = { id: 2, tone: "instant", title: reason, detail: t("{0} thắng ngay!", players[idx].name) };
        state.log.push(t("{0} — {1}", players[idx].name, reason));
        break;
      }
    }
  }

  return state;
}

function nextActiveIndex(players: readonly TienLenPlayerState[], from: number, ignorePassed = false): number {
  const n = players.length;
  for (let step = 1; step <= n; step++) {
    const idx = (from + step) % n;
    const p = players[idx];
    if (p.finishRank === null && !p.resigned && (ignorePassed || !p.passed)) return idx;
  }
  return from;
}

function evaluateEndPenalties(player: TienLenPlayerState): string[] {
  if (player.finishRank === 1 || player.hand.length === 0) return [];
  const penalties: string[] = [];
  if (player.playedCount === 0 && player.hand.length === 13) penalties.push(t("Cóng"));
  const twos = player.hand.filter(c => c.rank === 15).length;
  if (twos > 0) penalties.push(t("Thối {0} Heo", twos));
  const byRank = new Map<Rank, number>();
  for (const c of player.hand) byRank.set(c.rank, (byRank.get(c.rank) ?? 0) + 1);
  for (const [rank, count] of byRank) {
    if (count === 4 && rank < 15) penalties.push(t("Thối Tứ quý {0}", rankText(rank)));
  }
  return penalties;
}

function stillPlaying(player: TienLenPlayerState): boolean {
  return player.finishRank === null && !player.resigned;
}

/** Last person still in takes the next rank. People who conceded fill the places after them, earliest concede last. */
function sealMatch(
  prev: TienLenState,
  players: TienLenPlayerState[],
  finishOrder: string[],
  resignOrder: string[],
  turnIndex: number,
  table: TienLenState["table"],
  tableHistory: TienLenState["tableHistory"],
  chopCount: number,
  seq: number,
  log: string[],
  isFirstMove: boolean,
): TienLenState {
  const active = players.filter(stillPlaying);
  if (active.length === 1) {
    finishOrder.push(active[0].id);
    active[0].finishRank = finishOrder.length;
  }
  for (const id of [...resignOrder].reverse()) {
    const player = players.find(item => item.id === id);
    if (!player || player.finishRank !== null) continue;
    finishOrder.push(player.id);
    player.finishRank = finishOrder.length;
  }
  for (const player of players) {
    if (player.finishRank !== null) continue;
    finishOrder.push(player.id);
    player.finishRank = finishOrder.length;
  }
  for (const player of players) player.penalties = evaluateEndPenalties(player);
  const champ = players.find(player => player.id === finishOrder[0]);
  return {
    ...prev,
    players,
    turnIndex,
    table,
    tableHistory,
    isFirstMove,
    finishOrder,
    resignOrder,
    finished: true,
    winnerId: champ?.id ?? null,
    winnerName: champ?.name ?? null,
    chopCount,
    lastBanner: { id: seq + 10, tone: "win", title: t("{0} Về Nhất!", champ?.name ?? ""), detail: t("Ván bài đã kết thúc") },
    log: log.slice(-40),
  };
}

/** Validates whether `actorId` can legally apply `move` right now; returns error reason or null when valid. */
export function validateTienLenMove(state: TienLenState, actorId: string, move: TienLenMove): string | null {
  if (state.finished) return t("Ván bài đã kết thúc.");
  const actorIndex = state.players.findIndex(p => p.id === actorId);
  if (actorIndex < 0) return t("Bạn không ngồi trong bàn này.");
  const player = state.players[actorIndex];
  if (player.finishRank !== null) return t("Bạn đã về đích rồi.");
  if (player.resigned) return t("Bạn đã chịu thua.");

  if (move.type === "resign") {
    const others = state.players.some(p => p.id !== actorId && stillPlaying(p));
    if (!others) return t("Ván bài đã kết thúc.");
    return null;
  }

  if (move.type === "pass") {
    if (actorIndex !== state.turnIndex) return t("Chưa tới lượt bạn.");
    if (!state.table) return t("Bạn đang cầm cái, không thể bỏ lượt.");
    return null;
  }

  const uniqueIds = new Set(move.cardIds);
  if (uniqueIds.size !== move.cardIds.length || move.cardIds.length === 0) return t("Hãy chọn bài hợp lệ.");
  const selected = move.cardIds.map(id => player.hand.find(c => c.id === id)).filter((c): c is PlayingCard => !!c);
  if (selected.length !== move.cardIds.length) return t("Lá bài không có trên tay bạn.");

  const combo = evaluateCombo(selected);
  if (!combo) return t("Tổ hợp bài không hợp lệ.");

  // Allow cutting without turn only for 4 đôi thông when cutWithoutRound is enabled.
  const outOfTurnChop = actorIndex !== state.turnIndex
    && state.options.cutWithoutRound
    && !!state.table
    && state.table.byId !== actorId
    && combo.kind === "pair_run" && combo.length >= 8
    && isChopPlay(combo, state.table.combo);

  if (actorIndex !== state.turnIndex && !outOfTurnChop) return t("Chưa tới lượt bạn.");

  if (state.isFirstMove && state.options.requireThreeSpades && !selected.some(c => c.id === "3S")) {
    return t("Lượt đầu tiên phải kẹp lá 3♠.");
  }

  if (!canBeat(combo, state.table?.combo ?? null)) {
    return t("Bài chưa lớn hơn bộ đang có trên bàn.");
  }

  return null;
}

/** Pure reducer applying one Tiến Lên move. Invalid moves are ignored safely. */
export function applyTienLenMove(prev: TienLenState, actorId: string, move: TienLenMove, seq = 1): TienLenState {
  if (validateTienLenMove(prev, actorId, move) !== null) return prev;

  const players = prev.players.map(p => ({ ...p, hand: [...p.hand], penalties: [...p.penalties] }));
  const actorIndex = players.findIndex(p => p.id === actorId);
  const actor = players[actorIndex];
  const log = [...prev.log];
  let table = prev.table;
  let tableHistory = [...prev.tableHistory];
  let finishOrder = [...prev.finishOrder];
  let chopCount = prev.chopCount;
  let banner: TienLenBanner | null = prev.lastBanner;
  let turnIndex = prev.turnIndex;

  if (move.type === "resign") {
    actor.resigned = true;
    actor.passed = true;
    const resignOrder = [...prev.resignOrder, actor.id];
    log.push(t("{0} chịu thua.", actor.name));

    const active = players.filter(stillPlaying);
    if (active.length <= 1) {
      const winnerIdx = active[0] ? players.findIndex(p => p.id === active[0].id) : actorIndex;
      return sealMatch(prev, players, finishOrder, resignOrder, winnerIdx >= 0 ? winnerIdx : actorIndex, table, tableHistory, chopCount, seq, log, prev.isFirstMove);
    }

    const holderStillActive = table ? players.some(p => p.id === table!.byId && stillPlaying(p)) : false;
    const yetToAnswer = players.filter(p => stillPlaying(p) && !p.passed);
    if (!holderStillActive && yetToAnswer.length <= 1) {
      for (const p of players) p.passed = false;
      table = null;
      tableHistory = [];
      turnIndex = yetToAnswer.length === 1
        ? players.findIndex(p => p.id === yetToAnswer[0].id)
        : nextActiveIndex(players, actorIndex, true);
    } else if (actorIndex === prev.turnIndex || !stillPlaying(players[prev.turnIndex])) {
      turnIndex = nextActiveIndex(players, actorIndex);
    }

    return {
      ...prev,
      players,
      turnIndex,
      table,
      tableHistory,
      resignOrder,
      isFirstMove: prev.isFirstMove && actorIndex !== prev.turnIndex,
      lastBanner: { id: seq + 10, tone: "pass", title: t("{0} chịu thua", actor.name), detail: t("Tới lượt {0}", players[turnIndex].name) },
      log: log.slice(-40),
    };
  }

  if (move.type === "pass") {
    actor.passed = true;
    log.push(t("{0} bỏ lượt.", actor.name));

    const remainingInTrick = players.filter(p => stillPlaying(p) && !p.passed);
    const holderStillActive = table ? players.some(p => p.id === table!.byId && stillPlaying(p)) : false;

    if (remainingInTrick.length <= 1) {
      const winnerIdx = table && holderStillActive
        ? players.findIndex(p => p.id === table!.byId)
        : players.findIndex(p => p.id === remainingInTrick[0]?.id);
      for (const p of players) p.passed = false;
      table = null;
      tableHistory = [];
      turnIndex = winnerIdx >= 0 ? winnerIdx : nextActiveIndex(players, actorIndex, true);
      banner = { id: seq + 10, tone: "turn", title: t("Vòng mới!"), detail: t("{0} được đánh tự do", players[turnIndex].name) };
    } else {
      turnIndex = nextActiveIndex(players, actorIndex);
      banner = { id: seq + 10, tone: "pass", title: t("{0} bỏ lượt", actor.name), detail: t("Tới lượt {0}", players[turnIndex].name) };
    }

    return {
      ...prev,
      players,
      turnIndex,
      table,
      tableHistory,
      lastBanner: banner,
      log: log.slice(-40),
    };
  }

  // Play cards
  const idSet = new Set(move.cardIds);
  const playedCards = sortCards(actor.hand.filter(c => idSet.has(c.id)));
  const combo = evaluateCombo(playedCards)!;
  const chopped = !!table && isChopPlay(combo, table.combo);

  actor.hand = actor.hand.filter(c => !idSet.has(c.id));
  actor.playedCount += 1;
  actor.passed = false;

  const entry = { byId: actor.id, byName: actor.name, combo };
  table = entry;
  tableHistory = [...tableHistory.slice(-2), entry];

  if (chopped) {
    chopCount += 1;
    log.push(t("{0} CHẶT bằng {1}!", actor.name, comboTitle(combo)));
  } else {
    log.push(t("{0} đánh {1}.", actor.name, comboTitle(combo)));
  }

  // Check if player just shed their last card!
  if (actor.hand.length === 0) {
    finishOrder.push(actor.id);
    actor.finishRank = finishOrder.length;
    log.push(t("{0} về hạng {1}!", actor.name, actor.finishRank));
  }

  const activePlayers = players.filter(stillPlaying);
  if (activePlayers.length <= 1) {
    return sealMatch(prev, players, finishOrder, prev.resignOrder, actorIndex, table, tableHistory, chopCount, seq, log, false);
  }

  // If the player who just finished had everyone else passed, clear table for next active player (hưởng sái).
  const contenders = players.filter(p => stillPlaying(p) && !p.passed);
  if (actor.finishRank !== null && contenders.length === 0) {
    for (const p of players) p.passed = false;
    table = null;
    tableHistory = [];
    turnIndex = nextActiveIndex(players, actorIndex, true);
  } else {
    turnIndex = nextActiveIndex(players, actorIndex);
  }

  banner = chopped
    ? { id: seq + 10, tone: "chop", title: t("CHẶT! {0}", comboTitle(combo)), detail: t("Tới lượt {0}", players[turnIndex].name) }
    : actor.finishRank !== null
      ? { id: seq + 10, tone: "win", title: t("{0} về hạng {1}!", actor.name, actor.finishRank), detail: t("Tới lượt {0}", players[turnIndex].name) }
      : { id: seq + 10, tone: "turn", title: t("{0}: {1}", actor.name, comboTitle(combo)), detail: t("Tới lượt {0}", players[turnIndex].name) };

  return {
    ...prev,
    players,
    turnIndex,
    table,
    tableHistory,
    isFirstMove: false,
    finishOrder,
    chopCount,
    lastBanner: banner,
    log: log.slice(-40),
  };
}

export function replayTienLen(seed: number, seats: readonly CardGameSeat[], opts: TienLenOptions | undefined, moves: readonly CardGameMoveRecord<TienLenMove>[]): TienLenState {
  let state = initTienLen(seed, seats, opts);
  for (const record of moves) {
    state = applyTienLenMove(state, record.actorId, record.move, record.seq);
  }
  return state;
}

/** Generates all distinct legal combos a player can play right now, ordered smallest-first. */
export function findLegalTienLenPlays(state: TienLenState, playerId: string): EvaluatedCombo[] {
  if (state.finished) return [];
  const p = state.players.find(item => item.id === playerId);
  if (!p || p.finishRank !== null || p.resigned) return [];
  const hand = sortCards(p.hand);
  const byRank = new Map<Rank, PlayingCard[]>();
  for (const card of hand) {
    const list = byRank.get(card.rank) ?? [];
    list.push(card);
    byRank.set(card.rank, list);
  }

  const candidates: PlayingCard[][] = [];
  // Singles
  for (const c of hand) candidates.push([c]);
  // Pairs, Triples, Quads
  for (const list of byRank.values()) {
    if (list.length >= 2) {
      candidates.push([list[0], list[1]]);
      if (list.length >= 3) candidates.push([list[list.length - 2], list[list.length - 1]]);
    }
    if (list.length >= 3) candidates.push([list[0], list[1], list[2]]);
    if (list.length === 4) candidates.push([...list]);
  }
  // Straights (length 3..12, no 2s)
  const nonTwoRanks = [...byRank.keys()].filter(r => r < 15).sort((a, b) => a - b);
  for (let start = 0; start < nonTwoRanks.length; start++) {
    const chain: PlayingCard[] = [byRank.get(nonTwoRanks[start])![0]];
    for (let next = start + 1; next < nonTwoRanks.length; next++) {
      if (nonTwoRanks[next] !== nonTwoRanks[next - 1] + 1) break;
      // Pick strongest card for the top of the straight when beating a table straight of same top rank.
      const bucket = byRank.get(nonTwoRanks[next])!;
      const lowChain = [...chain, bucket[0]];
      if (lowChain.length >= 3) candidates.push(lowChain);
      if (bucket.length > 1 && lowChain.length >= 3) {
        candidates.push([...chain, bucket[bucket.length - 1]]);
      }
      chain.push(bucket[0]);
    }
  }
  // Consecutive pairs (3 or 4 pairs, no 2s)
  const pairRanks = nonTwoRanks.filter(r => (byRank.get(r)?.length ?? 0) >= 2);
  for (let start = 0; start < pairRanks.length; start++) {
    const chain: PlayingCard[] = [...byRank.get(pairRanks[start])!.slice(0, 2)];
    for (let next = start + 1; next < pairRanks.length; next++) {
      if (pairRanks[next] !== pairRanks[next - 1] + 1) break;
      const bucket = byRank.get(pairRanks[next])!;
      chain.push(bucket[bucket.length - 2], bucket[bucket.length - 1]);
      if (chain.length >= 6) candidates.push([...chain]);
    }
  }

  const seen = new Set<string>();
  const legal: EvaluatedCombo[] = [];
  for (const cards of candidates) {
    const ids = cards.map(c => c.id);
    const key = ids.join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    if (validateTienLenMove(state, playerId, { type: "play", cardIds: ids }) === null) {
      const evaluated = evaluateCombo(cards);
      if (evaluated) legal.push(evaluated);
    }
  }
  return legal.sort((a, b) => a.topPower - b.topPower || b.length - a.length);
}

/** Smart Tiến Lên Bot AI: sheds low multi-card combos first, conserves 2s, chops aggressively when threatened. */
export function chooseTienLenBotMove(state: TienLenState, botId: string): TienLenMove {
  const legal = findLegalTienLenPlays(state, botId);
  if (legal.length === 0) return { type: "pass" };

  const bot = state.players.find(p => p.id === botId)!;
  const urgent = state.players.some(p => p.id !== botId && p.finishRank === null && p.hand.length <= 3);

  // Instant win play if any single move empties the hand!
  const winningPlay = legal.find(c => c.length === bot.hand.length);
  if (winningPlay) return { type: "play", cardIds: winningPlay.cards.map(c => c.id) };

  // Free lead: prefer shedding longest low straight / pair / triple without burning a 2.
  if (!state.table) {
    const safe = legal.filter(c => c.cards.every(card => card.rank < 15) && c.kind !== "quad");
    const pool = safe.length > 0 ? safe : legal;
    const best = [...pool].sort((a, b) => {
      const scoreA = a.length * 18 - a.topPower * 0.45;
      const scoreB = b.length * 18 - b.topPower * 0.45;
      return scoreB - scoreA;
    })[0];
    return { type: "play", cardIds: best.cards.map(c => c.id) };
  }

  // Always chop a 2 when holding a valid chop!
  const chop = legal.find(c => isChopPlay(c, state.table!.combo));
  if (chop) return { type: "play", cardIds: chop.cards.map(c => c.id) };

  // Otherwise prefer lowest valid beat; avoid spending a 2 early unless urgent or hand <= 5 cards.
  const nonTwo = legal.find(c => c.cards.every(card => card.rank < 15));
  if (nonTwo) return { type: "play", cardIds: nonTwo.cards.map(c => c.id) };

  if (urgent || bot.hand.length <= 5 || state.table.combo.cards[0].rank >= 13) {
    return { type: "play", cardIds: legal[0].cards.map(c => c.id) };
  }
  return { type: "pass" };
}
