import { t } from "../../../kernel/i18n";
import { createRng, shuffle, type CardGameMoveRecord, type CardGameSeat } from "./CardGame";

export type UnoColor = "red" | "yellow" | "green" | "blue";
export type UnoCardColor = UnoColor | "wild";
export type UnoValue = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "skip" | "reverse" | "draw2" | "wild" | "wild4";

export interface UnoCard {
  id: string;
  color: UnoCardColor;
  value: UnoValue;
}

export interface UnoOptions {
  /** Allow stacking +2 on +2 and +4 on +4. */
  stacking?: boolean;
  /** Enforce calling UNO! when down to 1 card; opponents can catch & penalize +2. */
  unoPenalty?: boolean;
}

export type UnoMove =
  | { type: "play"; cardId: string; chosenColor?: UnoColor; callUno?: boolean }
  | { type: "draw" }
  | { type: "call_uno" }
  | { type: "catch_uno"; targetId: string };

export interface UnoBanner {
  id: number;
  tone: "turn" | "reverse" | "draw" | "uno" | "win" | "wild";
  title: string;
  detail: string;
}

export interface UnoPlayerState {
  seat: number;
  id: string;
  name: string;
  avatarUrl: string | null;
  isBot: boolean;
  hand: UnoCard[];
  calledUno: boolean;
  /** True when the player dropped to 1 card without calling UNO and hasn't been caught or saved yet. */
  unoVulnerable: boolean;
}

export interface UnoState {
  seed: number;
  rngStep: number;
  options: Required<UnoOptions>;
  players: UnoPlayerState[];
  drawPile: UnoCard[];
  discardPile: UnoCard[];
  activeColor: UnoColor;
  turnIndex: number;
  direction: 1 | -1;
  pendingDraw: number;
  pendingDrawKind: "draw2" | "wild4" | null;
  finished: boolean;
  winnerId: string | null;
  winnerName: string | null;
  lastBanner: UnoBanner | null;
  log: string[];
}

export const unoColors: readonly UnoColor[] = ["red", "yellow", "green", "blue"];

export function unoColorLabel(color: UnoColor): string {
  switch (color) {
    case "red": return t("Đỏ");
    case "yellow": return t("Vàng");
    case "green": return t("Xanh lá");
    case "blue": return t("Xanh dương");
  }
}

export function unoCardLabel(card: UnoCard): string {
  const val = card.value === "skip" ? t("Cấm lượt")
    : card.value === "reverse" ? t("Đảo chiều")
    : card.value === "draw2" ? "+2"
    : card.value === "wild" ? t("Đổi màu")
    : card.value === "wild4" ? t("Đổi màu +4")
    : card.value;
  return card.color === "wild" ? val : `${val} ${unoColorLabel(card.color)}`;
}

/** Standard 108-card UNO deck. */
export function createUnoDeck(): UnoCard[] {
  const deck: UnoCard[] = [];
  let seq = 1;
  for (const color of unoColors) {
    deck.push({ id: `u${seq++}`, color, value: "0" });
    const doubled: UnoValue[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "skip", "reverse", "draw2"];
    for (const value of doubled) {
      deck.push({ id: `u${seq++}`, color, value });
      deck.push({ id: `u${seq++}`, color, value });
    }
  }
  for (let i = 0; i < 4; i++) {
    deck.push({ id: `u${seq++}`, color: "wild", value: "wild" });
    deck.push({ id: `u${seq++}`, color: "wild", value: "wild4" });
  }
  return deck;
}

function defaultUnoOptions(opts?: UnoOptions): Required<UnoOptions> {
  return {
    stacking: opts?.stacking ?? true,
    unoPenalty: opts?.unoPenalty ?? true,
  };
}

function stepTurn(current: number, dir: 1 | -1, total: number, steps = 1): number {
  return ((current + dir * steps) % total + total) % total;
}

function drawFromDeck(drawPile: UnoCard[], discardPile: UnoCard[], count: number, seed: number, rngStep: number): { drawn: UnoCard[]; drawPile: UnoCard[]; discardPile: UnoCard[]; rngStep: number } {
  let deck = [...drawPile];
  let discard = [...discardPile];
  let step = rngStep;
  const drawn: UnoCard[] = [];
  for (let i = 0; i < count; i++) {
    if (deck.length === 0) {
      if (discard.length <= 1) break;
      const top = discard[discard.length - 1];
      const recycle = discard.slice(0, -1);
      step += 1;
      deck = shuffle(recycle, createRng(seed + step * 7919));
      discard = [top];
    }
    const card = deck.pop();
    if (card) drawn.push(card);
  }
  return { drawn, drawPile: deck, discardPile: discard, rngStep: step };
}

export function initUno(seed: number, seats: readonly CardGameSeat[], opts?: UnoOptions): UnoState {
  const options = defaultUnoOptions(opts);
  const deck = shuffle(createUnoDeck(), createRng(seed));
  const ordered = [...seats].sort((a, b) => a.seat - b.seat);

  const players: UnoPlayerState[] = ordered.map(seat => ({
    seat: seat.seat,
    id: seat.id,
    name: seat.name,
    avatarUrl: seat.avatarUrl,
    isBot: seat.isBot,
    hand: deck.splice(0, 7),
    calledUno: false,
    unoVulnerable: false,
  }));

  // Pick the first non-wild card as opening discard so opening color is unambiguous.
  const firstColorIdx = deck.findIndex(c => c.color !== "wild");
  const starterCard = firstColorIdx >= 0 ? deck.splice(firstColorIdx, 1)[0] : deck.pop()!;
  const activeColor: UnoColor = starterCard.color === "wild" ? "red" : starterCard.color;

  return {
    seed,
    rngStep: 1,
    options,
    players,
    drawPile: deck,
    discardPile: [starterCard],
    activeColor,
    turnIndex: 0,
    direction: 1,
    pendingDraw: 0,
    pendingDrawKind: null,
    finished: false,
    winnerId: null,
    winnerName: null,
    lastBanner: players[0]
      ? { id: 1, tone: "turn", title: t("UNO bắt đầu!"), detail: t("{0} đánh trước · Màu {1}", players[0].name, unoColorLabel(activeColor)) }
      : null,
    log: [t("Lá mở bàn: {0}. {1} đi trước.", unoCardLabel(starterCard), players[0]?.name ?? "")],
  };
}

export function canPlayUnoCard(state: UnoState, card: UnoCard): boolean {
  const top = state.discardPile[state.discardPile.length - 1];
  if (state.pendingDraw > 0) {
    if (!state.options.stacking) return false;
    if (state.pendingDrawKind === "draw2") return card.value === "draw2" || card.value === "wild4";
    if (state.pendingDrawKind === "wild4") return card.value === "wild4";
    return false;
  }
  if (card.color === "wild") return true;
  return card.color === state.activeColor || (top && card.value === top.value);
}

export function validateUnoMove(state: UnoState, actorId: string, move: UnoMove): string | null {
  if (state.finished) return t("Ván UNO đã kết thúc.");
  const actorIndex = state.players.findIndex(p => p.id === actorId);
  if (actorIndex < 0) return t("Bạn không ngồi trong bàn này.");
  const actor = state.players[actorIndex];

  if (move.type === "call_uno") {
    if (actor.hand.length > 2) return t("Chỉ hô UNO khi còn 1–2 lá.");
    return null;
  }
  if (move.type === "catch_uno") {
    const target = state.players.find(p => p.id === move.targetId);
    if (!target || !target.unoVulnerable || target.id === actorId) return t("Không có lỗi UNO để bắt.");
    return null;
  }

  if (actorIndex !== state.turnIndex) return t("Chưa tới lượt bạn.");
  if (move.type === "draw") return null;

  const card = actor.hand.find(c => c.id === move.cardId);
  if (!card) return t("Lá bài không có trên tay bạn.");
  if (!canPlayUnoCard(state, card)) {
    return state.pendingDraw > 0
      ? t("Đang phải bốc +{0} lá! Hãy chồng lá rút hoặc bấm Bốc bài.", state.pendingDraw)
      : t("Lá bài không cùng màu hoặc cùng ký hiệu với bàn.");
  }
  if (card.color === "wild" && (!move.chosenColor || !unoColors.includes(move.chosenColor))) {
    return t("Hãy chọn màu cho lá Đổi màu.");
  }
  return null;
}

export function applyUnoMove(prev: UnoState, actorId: string, move: UnoMove, seq = 1): UnoState {
  if (validateUnoMove(prev, actorId, move) !== null) return prev;

  const players = prev.players.map(p => ({ ...p, hand: [...p.hand] }));
  const actorIndex = players.findIndex(p => p.id === actorId);
  const actor = players[actorIndex];
  let drawPile = [...prev.drawPile];
  let discardPile = [...prev.discardPile];
  let rngStep = prev.rngStep;
  let activeColor = prev.activeColor;
  let direction = prev.direction;
  let pendingDraw = prev.pendingDraw;
  let pendingDrawKind = prev.pendingDrawKind;
  let turnIndex = prev.turnIndex;
  let banner = prev.lastBanner;
  const log = [...prev.log];

  if (move.type === "call_uno") {
    actor.calledUno = true;
    actor.unoVulnerable = false;
    banner = { id: seq + 10, tone: "uno", title: t("UNO! 📣"), detail: t("{0} hô UNO!", actor.name) };
    log.push(t("📣 {0} hô UNO!", actor.name));
    return { ...prev, players, lastBanner: banner, log: log.slice(-40) };
  }

  if (move.type === "catch_uno") {
    const target = players.find(p => p.id === move.targetId)!;
    const drew = drawFromDeck(drawPile, discardPile, 2, prev.seed, rngStep);
    drawPile = drew.drawPile;
    discardPile = drew.discardPile;
    rngStep = drew.rngStep;
    target.hand.push(...drew.drawn);
    target.unoVulnerable = false;
    target.calledUno = false;
    banner = { id: seq + 10, tone: "draw", title: t("Bắt lỗi UNO! +2"), detail: t("{0} bắt lỗi {1} quên hô UNO", actor.name, target.name) };
    log.push(t("🚨 {0} bắt lỗi {1} quên hô UNO (+2 lá)!", actor.name, target.name));
    return { ...prev, players, drawPile, discardPile, rngStep, lastBanner: banner, log: log.slice(-40) };
  }

  // Once the next player acts, any previous UNO vulnerability window closes.
  for (const p of players) {
    if (p.id !== actorId) p.unoVulnerable = false;
  }

  if (move.type === "draw") {
    const count = pendingDraw > 0 ? pendingDraw : 1;
    const drew = drawFromDeck(drawPile, discardPile, count, prev.seed, rngStep);
    drawPile = drew.drawPile;
    discardPile = drew.discardPile;
    rngStep = drew.rngStep;
    actor.hand.push(...drew.drawn);
    actor.calledUno = false;
    actor.unoVulnerable = false;
    pendingDraw = 0;
    pendingDrawKind = null;
    turnIndex = stepTurn(actorIndex, direction, players.length, 1);
    banner = count > 1
      ? { id: seq + 10, tone: "draw", title: t("{0} bốc +{1} lá!", actor.name, count), detail: t("Tới lượt {0}", players[turnIndex].name) }
      : { id: seq + 10, tone: "turn", title: t("{0} bốc 1 lá", actor.name), detail: t("Tới lượt {0}", players[turnIndex].name) };
    log.push(t("{0} bốc {1} lá.", actor.name, count));
    return {
      ...prev,
      players,
      drawPile,
      discardPile,
      rngStep,
      pendingDraw,
      pendingDrawKind,
      turnIndex,
      lastBanner: banner,
      log: log.slice(-40),
    };
  }

  // Play card
  const cardIdx = actor.hand.findIndex(c => c.id === move.cardId);
  const [card] = actor.hand.splice(cardIdx, 1);
  discardPile.push(card);
  activeColor = card.color === "wild" ? move.chosenColor! : card.color;

  if (move.callUno) actor.calledUno = true;

  // Winner check!
  if (actor.hand.length === 0) {
    banner = { id: seq + 10, tone: "win", title: t("🏆 {0} thắng UNO!", actor.name), detail: t("Hết sạch bài trên tay!") };
    log.push(t("🏆 {0} đánh {1} và chiến thắng!", actor.name, unoCardLabel(card)));
    return {
      ...prev,
      players,
      drawPile,
      discardPile,
      activeColor,
      finished: true,
      winnerId: actor.id,
      winnerName: actor.name,
      pendingDraw: 0,
      pendingDrawKind: null,
      lastBanner: banner,
      log: log.slice(-40),
    };
  }

  // Handle UNO vulnerability when dropping to 1 card.
  if (actor.hand.length === 1 && prev.options.unoPenalty) {
    if (!actor.calledUno) actor.unoVulnerable = true;
  } else {
    actor.calledUno = false;
    actor.unoVulnerable = false;
  }

  // Apply special effects
  let advance = 1;
  if (card.value === "reverse") {
    if (players.length === 2) {
      advance = 2;
      banner = { id: seq + 10, tone: "reverse", title: t("Đảo chiều · Đi tiếp!"), detail: t("{0} tiếp tục đánh", actor.name) };
    } else {
      direction = (direction === 1 ? -1 : 1);
      const next = stepTurn(actorIndex, direction, players.length, 1);
      banner = { id: seq + 10, tone: "reverse", title: t("ĐẢO CHIỀU ↺"), detail: t("Tới lượt {0}", players[next].name) };
    }
    log.push(t("↺ {0} đánh {1}.", actor.name, unoCardLabel(card)));
  } else if (card.value === "skip") {
    const skipped = players[stepTurn(actorIndex, direction, players.length, 1)];
    advance = 2;
    const next = stepTurn(actorIndex, direction, players.length, 2);
    banner = { id: seq + 10, tone: "draw", title: t("Cấm lượt {0}!", skipped.name), detail: t("Tới lượt {0}", players[next].name) };
    log.push(t("🚫 {0} cấm lượt {1}!", actor.name, skipped.name));
  } else if (card.value === "draw2") {
    if (prev.options.stacking) {
      pendingDraw += 2;
      pendingDrawKind = "draw2";
      const next = stepTurn(actorIndex, direction, players.length, 1);
      banner = { id: seq + 10, tone: "draw", title: t("CỘNG DỒN +{0}!", pendingDraw), detail: t("{0} chồng bài hoặc bốc {1} lá", players[next].name, pendingDraw) };
      log.push(t("💥 {0} đánh +2 (tổng +{1}).", actor.name, pendingDraw));
    } else {
      const victimIdx = stepTurn(actorIndex, direction, players.length, 1);
      const drew = drawFromDeck(drawPile, discardPile, 2, prev.seed, rngStep);
      drawPile = drew.drawPile; discardPile = drew.discardPile; rngStep = drew.rngStep;
      players[victimIdx].hand.push(...drew.drawn);
      advance = 2;
      const next = stepTurn(actorIndex, direction, players.length, 2);
      banner = { id: seq + 10, tone: "draw", title: t("{0} bốc 2 lá!", players[victimIdx].name), detail: t("Tới lượt {0}", players[next].name) };
      log.push(t("💥 {0} đánh +2 khiến {1} bốc 2 lá.", actor.name, players[victimIdx].name));
    }
  } else if (card.value === "wild4") {
    if (prev.options.stacking) {
      pendingDraw += 4;
      pendingDrawKind = "wild4";
      const next = stepTurn(actorIndex, direction, players.length, 1);
      banner = { id: seq + 10, tone: "wild", title: t("ĐỔI MÀU {0} · +{1}!", unoColorLabel(activeColor), pendingDraw), detail: t("{0} chồng +4 hoặc bốc {1} lá", players[next].name, pendingDraw) };
      log.push(t("🌈 {0} đánh +4, chọn màu {1} (tổng +{2}).", actor.name, unoColorLabel(activeColor), pendingDraw));
    } else {
      const victimIdx = stepTurn(actorIndex, direction, players.length, 1);
      const drew = drawFromDeck(drawPile, discardPile, 4, prev.seed, rngStep);
      drawPile = drew.drawPile; discardPile = drew.discardPile; rngStep = drew.rngStep;
      players[victimIdx].hand.push(...drew.drawn);
      advance = 2;
      const next = stepTurn(actorIndex, direction, players.length, 2);
      banner = { id: seq + 10, tone: "wild", title: t("Màu {0} · {1} bốc 4!", unoColorLabel(activeColor), players[victimIdx].name), detail: t("Tới lượt {0}", players[next].name) };
      log.push(t("🌈 {0} đánh +4, chọn màu {1} ({2} bốc 4 lá).", actor.name, unoColorLabel(activeColor), players[victimIdx].name));
    }
  } else if (card.value === "wild") {
    const next = stepTurn(actorIndex, direction, players.length, 1);
    banner = { id: seq + 10, tone: "wild", title: t("Đổi sang màu {0}!", unoColorLabel(activeColor)), detail: t("Tới lượt {0}", players[next].name) };
    log.push(t("🌈 {0} đổi bàn sang màu {1}.", actor.name, unoColorLabel(activeColor)));
  } else {
    const next = stepTurn(actorIndex, direction, players.length, 1);
    banner = actor.hand.length === 1 && actor.calledUno
      ? { id: seq + 10, tone: "uno", title: t("UNO! {0} còn 1 lá!", actor.name), detail: t("Tới lượt {0}", players[next].name) }
      : { id: seq + 10, tone: "turn", title: t("{0} đánh {1}", actor.name, unoCardLabel(card)), detail: t("Tới lượt {0}", players[next].name) };
    log.push(t("{0} đánh {1}.", actor.name, unoCardLabel(card)));
  }

  turnIndex = stepTurn(actorIndex, direction, players.length, advance);

  return {
    ...prev,
    players,
    drawPile,
    discardPile,
    rngStep,
    activeColor,
    direction,
    pendingDraw,
    pendingDrawKind,
    turnIndex,
    lastBanner: banner,
    log: log.slice(-40),
  };
}

export function replayUno(seed: number, seats: readonly CardGameSeat[], opts: UnoOptions | undefined, moves: readonly CardGameMoveRecord<UnoMove>[]): UnoState {
  let state = initUno(seed, seats, opts);
  for (const record of moves) {
    state = applyUnoMove(state, record.actorId, record.move, record.seq);
  }
  return state;
}

/** Smart UNO Bot AI: picks best color, uses action cards strategically, shouts UNO (or occasionally forgets!). */
export function chooseUnoBotMove(state: UnoState, botId: string): UnoMove {
  const bot = state.players.find(p => p.id === botId)!;
  const playable = bot.hand.filter(card => canPlayUnoCard(state, card));
  if (playable.length === 0) return { type: "draw" };

  // Choose dominant color in remaining hand for wild cards.
  const counts: Record<UnoColor, number> = { red: 0, yellow: 0, green: 0, blue: 0 };
  for (const c of bot.hand) if (c.color !== "wild") counts[c.color] += 1;
  const bestColor = [...unoColors].sort((a, b) => counts[b] - counts[a])[0];

  const nextPlayer = state.players[stepTurn(state.turnIndex, state.direction, state.players.length, 1)];
  const nextLow = nextPlayer.hand.length <= 2;

  // Prefer action cards if next player is close to winning, otherwise save Wilds for last.
  const scored = playable.map(card => {
    let score = 10;
    if (card.color === "wild") score -= 8;
    if (card.value === "wild4") score -= 4;
    if (nextLow && (card.value === "draw2" || card.value === "wild4" || card.value === "skip" || card.value === "reverse")) score += 18;
    if (card.color === state.activeColor && card.value !== "wild") score += 4;
    return { card, score };
  }).sort((a, b) => b.score - a.score);

  const chosen = scored[0].card;
  // Deterministic small chance (1 in 6) the bot forgets to shout UNO so humans get to catch them!
  const willCallUno = bot.hand.length === 2 && ((state.seed + state.discardPile.length + bot.seat) % 6 !== 0);
  return {
    type: "play",
    cardId: chosen.id,
    chosenColor: chosen.color === "wild" ? bestColor : undefined,
    callUno: willCallUno,
  };
}
