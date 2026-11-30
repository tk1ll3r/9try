import { t } from "../../../kernel/i18n";
import { createRng, shuffle, type CardGameMoveRecord, type CardGameSeat } from "./CardGame";

export type MeoNoCardKind =
  | "exploding"
  | "defuse"
  | "attack"
  | "skip"
  | "see_future"
  | "shuffle"
  | "favor"
  | "nope"
  | "cat_taco"
  | "cat_melon"
  | "cat_potato"
  | "cat_beard"
  | "cat_rainbow";

export const catKinds: readonly MeoNoCardKind[] = ["cat_taco", "cat_melon", "cat_potato", "cat_beard", "cat_rainbow"];
export const isCatCard = (kind: MeoNoCardKind): boolean => catKinds.includes(kind);

export interface MeoNoCard {
  id: string;
  kind: MeoNoCardKind;
}

export interface MeoNoCardMeta {
  kind: MeoNoCardKind;
  name: string;
  shortDesc: string;
  tone: "bomb" | "defuse" | "attack" | "skip" | "future" | "shuffle" | "favor" | "nope" | "cat";
}

export function meoNoCardMeta(kind: MeoNoCardKind): MeoNoCardMeta {
  switch (kind) {
    case "exploding": return { kind, name: t("Mèo Nổ"), shortDesc: t("Bốc trúng sẽ NỔ ngay nếu không có Gỡ Bom!"), tone: "bomb" };
    case "defuse": return { kind, name: t("Gỡ Bom"), shortDesc: t("Vô hiệu hóa Mèo Nổ và giấu lại vào xấp bài."), tone: "defuse" };
    case "attack": return { kind, name: t("Tấn Công"), shortDesc: t("Không phải bốc, dồn +2 lượt cho người kế tiếp."), tone: "attack" };
    case "skip": return { kind, name: t("Bỏ Lượt"), shortDesc: t("Kết thúc 1 lượt ngay mà không cần bốc bài."), tone: "skip" };
    case "see_future": return { kind, name: t("Xem Tương Lai"), shortDesc: t("Xem bí mật 3 lá trên cùng của xấp bài."), tone: "future" };
    case "shuffle": return { kind, name: t("Xào Bài"), shortDesc: t("Trộn ngẫu nhiên toàn bộ xấp bài rút."), tone: "shuffle" };
    case "favor": return { kind, name: t("Đòi Bài"), shortDesc: t("Buộc 1 đối thủ tự chọn 1 lá đưa cho bạn."), tone: "favor" };
    case "nope": return { kind, name: t("KHÔNG! (Nope)"), shortDesc: t("Chặn đứng hành động vừa đánh (kể cả ngoài lượt)."), tone: "nope" };
    case "cat_taco": return { kind, name: t("Mèo Taco"), shortDesc: t("Đánh cặp 2 lá để cướp ngẫu nhiên, 3 lá để gọi tên cướp."), tone: "cat" };
    case "cat_melon": return { kind, name: t("Mèo Dưa Hấu"), shortDesc: t("Đánh cặp 2 lá để cướp ngẫu nhiên, 3 lá để gọi tên cướp."), tone: "cat" };
    case "cat_potato": return { kind, name: t("Mèo Khoai Tây"), shortDesc: t("Đánh cặp 2 lá để cướp ngẫu nhiên, 3 lá để gọi tên cướp."), tone: "cat" };
    case "cat_beard": return { kind, name: t("Mèo Râu"), shortDesc: t("Đánh cặp 2 lá để cướp ngẫu nhiên, 3 lá để gọi tên cướp."), tone: "cat" };
    case "cat_rainbow": return { kind, name: t("Mèo Cầu Vồng"), shortDesc: t("Đánh cặp 2 lá để cướp ngẫu nhiên, 3 lá để gọi tên cướp."), tone: "cat" };
  }
}

export interface MeoNoOptions {
  /** Include Nope counterplay window (recommended!). */
  enableNope?: boolean;
}

export type PendingAction =
  | { kind: "attack"; actorId: string; cardIds: string[]; nopeCount: number; passedIds: string[] }
  | { kind: "skip"; actorId: string; cardIds: string[]; nopeCount: number; passedIds: string[] }
  | { kind: "see_future"; actorId: string; cardIds: string[]; nopeCount: number; passedIds: string[] }
  | { kind: "shuffle"; actorId: string; cardIds: string[]; nopeCount: number; passedIds: string[] }
  | { kind: "favor"; actorId: string; targetId: string; cardIds: string[]; nopeCount: number; passedIds: string[] }
  | { kind: "combo2"; actorId: string; targetId: string; cardIds: string[]; nopeCount: number; passedIds: string[] }
  | { kind: "combo3"; actorId: string; targetId: string; wantedKind: MeoNoCardKind; cardIds: string[]; nopeCount: number; passedIds: string[] };

export type MeoNoMove =
  | { type: "play_action"; cardIds: string[]; targetId?: string; wantedKind?: MeoNoCardKind }
  | { type: "nope"; cardId: string }
  | { type: "resolve_pending" }
  | { type: "favor_give"; cardId: string }
  | { type: "draw" }
  | { type: "place_bomb"; depth: number }; // 0 = top of deck, deck.length = bottom

export interface MeoNoBanner {
  id: number;
  tone: "turn" | "bomb" | "defuse" | "nope" | "action" | "win";
  title: string;
  detail: string;
}

export interface MeoNoPlayerState {
  seat: number;
  id: string;
  name: string;
  avatarUrl: string | null;
  isBot: boolean;
  alive: boolean;
  hand: MeoNoCard[];
}

export interface MeoNoState {
  seed: number;
  rngStep: number;
  options: Required<MeoNoOptions>;
  players: MeoNoPlayerState[];
  /** Draw pile where index 0 is the TOP card drawn next! */
  drawPile: MeoNoCard[];
  discardPile: MeoNoCard[];
  turnIndex: number;
  /** Number of turns the current player must still take (1 normally, 2/4/6 when Attacked). */
  turnsRemaining: number;
  phase: "play" | "nope_window" | "favor_pick" | "defuse_place" | "ended";
  pending: PendingAction | null;
  favorPending: { requesterId: string; targetId: string } | null;
  /** The bomb card currently held by the defusing player waiting to be reinserted. */
  defusing: { playerId: string; bomb: MeoNoCard } | null;
  /** Private peek for the player who last played See the Future (cleared on deck change or turn end). */
  futurePeek: { viewerId: string; cards: MeoNoCard[] } | null;
  finished: boolean;
  winnerId: string | null;
  winnerName: string | null;
  lastBanner: MeoNoBanner | null;
  log: string[];
}

function defaultMeoNoOptions(opts?: MeoNoOptions): Required<MeoNoOptions> {
  return { enableNope: opts?.enableNope ?? true };
}

function nextAliveIndex(players: readonly MeoNoPlayerState[], from: number): number {
  const n = players.length;
  for (let step = 1; step <= n; step++) {
    const idx = (from + step) % n;
    if (players[idx].alive) return idx;
  }
  return from;
}

/** Probability (0–100) that the very next card drawn is an Exploding Kitten. */
export function bombRiskPercent(state: Pick<MeoNoState, "drawPile">): number {
  if (state.drawPile.length === 0) return 0;
  const bombs = state.drawPile.filter(c => c.kind === "exploding").length;
  return Math.round((bombs / state.drawPile.length) * 100);
}

/** Builds and deals a balanced Mèo Nổ deck for 2–5 players. */
export function initMeoNo(seed: number, seats: readonly CardGameSeat[], opts?: MeoNoOptions): MeoNoState {
  const options = defaultMeoNoOptions(opts);
  const ordered = [...seats].sort((a, b) => a.seat - b.seat);
  const n = ordered.length;
  const rng = createRng(seed);

  let seq = 1;
  const make = (kind: MeoNoCardKind, count: number): MeoNoCard[] =>
    Array.from({ length: count }, () => ({ id: `m${seq++}`, kind }));

  // Base non-bomb, non-defuse deck
  const baseCards: MeoNoCard[] = [
    ...make("attack", 4),
    ...make("skip", 4),
    ...make("see_future", 5),
    ...make("shuffle", 4),
    ...make("favor", 4),
    ...(options.enableNope ? make("nope", 5) : []),
    ...make("cat_taco", 4),
    ...make("cat_melon", 4),
    ...make("cat_potato", 4),
    ...make("cat_beard", 4),
    ...make("cat_rainbow", 4),
  ];

  const shuffledBase = shuffle(baseCards, rng);
  // Each player receives 1 Defuse + 5 cards from the base deck (6 cards total — brisk & punchy!).
  const players: MeoNoPlayerState[] = ordered.map(seat => ({
    seat: seat.seat,
    id: seat.id,
    name: seat.name,
    avatarUrl: seat.avatarUrl,
    isBot: seat.isBot,
    alive: true,
    hand: [{ id: `m${seq++}`, kind: "defuse" }, ...shuffledBase.splice(0, 5)],
  }));

  // Remaining base cards + extra Defuses (1 for 2-3p, 2 for 4-5p) + (n - 1) Exploding Kittens.
  const extraDefuses = n <= 3 ? 1 : 2;
  const drawPile = shuffle(
    [...shuffledBase, ...make("defuse", extraDefuses), ...make("exploding", Math.max(1, n - 1))],
    createRng(seed + 997),
  );

  return {
    seed,
    rngStep: 1,
    options,
    players,
    drawPile,
    discardPile: [],
    turnIndex: 0,
    turnsRemaining: 1,
    phase: "play",
    pending: null,
    favorPending: null,
    defusing: null,
    futurePeek: null,
    finished: false,
    winnerId: null,
    winnerName: null,
    lastBanner: players[0]
      ? { id: 1, tone: "turn", title: t("Mèo Nổ bắt đầu!"), detail: t("{0} đi trước · Có {1} bom trong xấp bài", players[0].name, Math.max(1, n - 1)) }
      : null,
    log: [t("Mỗi người nhận 1 Gỡ Bom và 5 lá. {0} mở lượt!", players[0]?.name ?? "")],
  };
}

function someoneCanNope(state: Pick<MeoNoState, "players" | "options">, excludeId: string): boolean {
  if (!state.options.enableNope) return false;
  return state.players.some(p => p.alive && p.id !== excludeId && p.hand.some(c => c.kind === "nope"));
}

export function validateMeoNoMove(state: MeoNoState, actorId: string, move: MeoNoMove): string | null {
  if (state.finished || state.phase === "ended") return t("Ván Mèo Nổ đã kết thúc.");
  const actorIndex = state.players.findIndex(p => p.id === actorId);
  if (actorIndex < 0) return t("Bạn không ngồi trong bàn này.");
  const actor = state.players[actorIndex];
  if (!actor.alive) return t("Bạn đã nổ rồi, hãy theo dõi các người chơi còn lại.");

  if (move.type === "nope") {
    if (state.phase !== "nope_window" || !state.pending) return t("Không có hành động nào để chặn.");
    if (!actor.hand.some(c => c.id === move.cardId && c.kind === "nope")) return t("Bạn không có lá KHÔNG! (Nope).");
    return null;
  }

  if (move.type === "resolve_pending") {
    if (state.phase !== "nope_window" || !state.pending) return t("Không có hành động nào đang chờ.");
    return null;
  }

  if (move.type === "favor_give") {
    if (state.phase !== "favor_pick" || !state.favorPending || state.favorPending.targetId !== actorId) {
      return t("Không phải lúc chọn lá đưa cho đối thủ.");
    }
    if (!actor.hand.some(c => c.id === move.cardId)) return t("Lá bài không có trên tay bạn.");
    return null;
  }

  if (move.type === "place_bomb") {
    if (state.phase !== "defuse_place" || !state.defusing || state.defusing.playerId !== actorId) {
      return t("Không phải lúc đặt lại Mèo Nổ.");
    }
    if (move.depth < 0 || move.depth > state.drawPile.length) return t("Vị trí đặt bom không hợp lệ.");
    return null;
  }

  if (state.phase !== "play") return t("Hãy hoàn tất hành động đang diễn ra trước.");
  if (actorIndex !== state.turnIndex) return t("Chưa tới lượt bạn.");

  if (move.type === "draw") {
    if (state.drawPile.length === 0) return t("Xấp bài đã hết.");
    return null;
  }

  // play_action
  const cards = move.cardIds.map(id => actor.hand.find(c => c.id === id)).filter((c): c is MeoNoCard => !!c);
  if (cards.length !== move.cardIds.length || cards.length === 0) return t("Lá bài không hợp lệ.");

  if (cards.length === 1) {
    const k = cards[0].kind;
    if (k === "attack" || k === "skip" || k === "see_future" || k === "shuffle") return null;
    if (k === "favor") {
      const target = state.players.find(p => p.id === move.targetId && p.alive && p.id !== actorId && p.hand.length > 0);
      if (!target) return t("Hãy chọn một đối thủ còn bài để đòi.");
      return null;
    }
    return t("Lá này không thể đánh lẻ. Mèo thường cần đánh cặp 2 hoặc 3 lá giống nhau.");
  }

  if (cards.length === 2 && isCatCard(cards[0].kind) && cards[1].kind === cards[0].kind) {
    const target = state.players.find(p => p.id === move.targetId && p.alive && p.id !== actorId && p.hand.length > 0);
    if (!target) return t("Hãy chọn đối thủ còn bài để cướp ngẫu nhiên.");
    return null;
  }

  if (cards.length === 3 && isCatCard(cards[0].kind) && cards.every(c => c.kind === cards[0].kind)) {
    const target = state.players.find(p => p.id === move.targetId && p.alive && p.id !== actorId && p.hand.length > 0);
    if (!target) return t("Hãy chọn đối thủ để gọi tên cướp bài.");
    if (!move.wantedKind || move.wantedKind === "exploding") return t("Hãy chọn loại lá muốn cướp.");
    return null;
  }

  return t("Tổ hợp lá không hợp lệ.");
}

function resolvePendingAction(state: MeoNoState, seq: number): MeoNoState {
  const pending = state.pending;
  if (!pending) return { ...state, phase: "play" };

  const players = state.players.map(p => ({ ...p, hand: [...p.hand] }));
  const actorIdx = players.findIndex(p => p.id === pending.actorId);
  const actor = players[actorIdx];
  const log = [...state.log];
  let drawPile = [...state.drawPile];
  let rngStep = state.rngStep;
  let turnIndex = state.turnIndex;
  let turnsRemaining = state.turnsRemaining;
  let phase: MeoNoState["phase"] = "play";
  let favorPending = state.favorPending;
  let futurePeek = state.futurePeek;
  let banner: MeoNoBanner | null = state.lastBanner;

  // Odd number of Nopes cancels the action!
  if (pending.nopeCount % 2 === 1) {
    banner = { id: seq + 10, tone: "nope", title: t("BỊ CHẶN BỞI NOPE!"), detail: t("Hành động của {0} bị hủy bỏ", actor.name) };
    log.push(t("Hành động của {0} bị vô hiệu hóa bởi NOPE!", actor.name));
    return { ...state, players, phase: "play", pending: null, lastBanner: banner, log: log.slice(-40) };
  }

  switch (pending.kind) {
    case "skip": {
      turnsRemaining -= 1;
      if (turnsRemaining <= 0) {
        turnIndex = nextAliveIndex(players, actorIdx);
        turnsRemaining = 1;
        futurePeek = null;
      }
      banner = { id: seq + 10, tone: "action", title: t("{0} Bỏ Lượt!", actor.name), detail: t("Tới lượt {0}", players[turnIndex].name) };
      log.push(t("{0} dùng Bỏ Lượt.", actor.name));
      break;
    }
    case "attack": {
      const bonus = turnsRemaining > 1 ? turnsRemaining + 2 : 2;
      turnIndex = nextAliveIndex(players, actorIdx);
      turnsRemaining = bonus;
      futurePeek = null;
      banner = { id: seq + 10, tone: "action", title: t("TẤN CÔNG x{0}!", bonus), detail: t("{0} phải đi {1} lượt liên tiếp!", players[turnIndex].name, bonus) };
      log.push(t("{0} tấn công {1} (phải đi {2} lượt)!", actor.name, players[turnIndex].name, bonus));
      break;
    }
    case "shuffle": {
      rngStep += 1;
      drawPile = shuffle(drawPile, createRng(state.seed + rngStep * 6151));
      futurePeek = null;
      banner = { id: seq + 10, tone: "action", title: t("{0} đã xào bài!", actor.name), detail: t("Thứ tự xấp bài đã thay đổi") };
      log.push(t("{0} xào lại toàn bộ xấp bài.", actor.name));
      break;
    }
    case "see_future": {
      const top3 = drawPile.slice(0, 3);
      futurePeek = { viewerId: actor.id, cards: top3 };
      banner = { id: seq + 10, tone: "action", title: t("{0} Xem Tương Lai", actor.name), detail: t("Đã soi 3 lá trên cùng") };
      log.push(t("{0} vừa xem trước 3 lá trên cùng.", actor.name));
      break;
    }
    case "favor": {
      const target = players.find(p => p.id === pending.targetId);
      if (target && target.alive && target.hand.length > 0) {
        phase = "favor_pick";
        favorPending = { requesterId: actor.id, targetId: target.id };
        banner = { id: seq + 10, tone: "action", title: t("{0} đòi bài {1}!", actor.name, target.name), detail: t("Chờ {0} chọn 1 lá đưa sang", target.name) };
        log.push(t("{0} dùng Đòi Bài lên {1}.", actor.name, target.name));
      }
      break;
    }
    case "combo2": {
      const target = players.find(p => p.id === pending.targetId);
      if (target && target.alive && target.hand.length > 0) {
        rngStep += 1;
        const pickIdx = Math.floor(createRng(state.seed + rngStep * 3571)() * target.hand.length);
        const [stolen] = target.hand.splice(pickIdx, 1);
        actor.hand.push(stolen);
        banner = { id: seq + 10, tone: "action", title: t("Combo 2 Mèo!"), detail: t("{0} cướp 1 lá bí mật từ {1}", actor.name, target.name) };
        log.push(t("{0} đánh cặp 2 Mèo, cướp 1 lá từ {1}!", actor.name, target.name));
      }
      break;
    }
    case "combo3": {
      const target = players.find(p => p.id === pending.targetId);
      if (target && target.alive) {
        const foundIdx = target.hand.findIndex(c => c.kind === pending.wantedKind);
        const wantedName = meoNoCardMeta(pending.wantedKind).name;
        if (foundIdx >= 0) {
          const [stolen] = target.hand.splice(foundIdx, 1);
          actor.hand.push(stolen);
          banner = { id: seq + 10, tone: "action", title: t("Combo 3 Mèo thành công!"), detail: t("{0} lấy được {1} từ {2}", actor.name, wantedName, target.name) };
          log.push(t("{0} gọi tên và cướp được {1} từ {2}!", actor.name, wantedName, target.name));
        } else {
          banner = { id: seq + 10, tone: "action", title: t("Combo 3 Mèo hụt!"), detail: t("{0} không có lá {1}", target.name, wantedName) };
          log.push(t("{0} đòi {1} từ {2} nhưng không có.", actor.name, wantedName, target.name));
        }
      }
      break;
    }
  }

  return {
    ...state,
    players,
    drawPile,
    rngStep,
    turnIndex,
    turnsRemaining,
    phase,
    pending: null,
    favorPending,
    futurePeek,
    lastBanner: banner,
    log: log.slice(-40),
  };
}

export function applyMeoNoMove(prev: MeoNoState, actorId: string, move: MeoNoMove, seq = 1): MeoNoState {
  if (validateMeoNoMove(prev, actorId, move) !== null) return prev;

  const players = prev.players.map(p => ({ ...p, hand: [...p.hand] }));
  const actorIndex = players.findIndex(p => p.id === actorId);
  const actor = players[actorIndex];
  const discardPile = [...prev.discardPile];
  const drawPile = [...prev.drawPile];
  const log = [...prev.log];

  if (move.type === "nope") {
    const idx = actor.hand.findIndex(c => c.id === move.cardId);
    const [card] = actor.hand.splice(idx, 1);
    discardPile.push(card);
    const nextCount = (prev.pending?.nopeCount ?? 0) + 1;
    const isYup = nextCount % 2 === 0;
    const pending: PendingAction = { ...prev.pending!, nopeCount: nextCount, passedIds: [] };
    const banner: MeoNoBanner = {
      id: seq + 10,
      tone: "nope",
      title: isYup ? t("YUP! Phản đòn Nope!") : t("NOPE!"),
      detail: isYup ? t("{0} chồng Nope — hành động chạy lại!", actor.name) : t("{0} chặn hành động!", actor.name),
    };
    log.push(isYup ? t("{0} đánh Nope chồng — phản chặn (YUP)!", actor.name) : t("{0} tung lá NOPE!", actor.name));
    return { ...prev, players, discardPile, pending, lastBanner: banner, log: log.slice(-40) };
  }

  if (move.type === "resolve_pending") {
    return resolvePendingAction(prev, seq);
  }

  if (move.type === "favor_give") {
    const req = players.find(p => p.id === prev.favorPending!.requesterId)!;
    const idx = actor.hand.findIndex(c => c.id === move.cardId);
    const [given] = actor.hand.splice(idx, 1);
    req.hand.push(given);
    log.push(t("{0} đã đưa 1 lá bài cho {1}.", actor.name, req.name));
    return {
      ...prev,
      players,
      phase: "play",
      favorPending: null,
      lastBanner: { id: seq + 10, tone: "action", title: t("Đã nhận bài Đòi!"), detail: t("{0} tiếp tục lượt", req.name) },
      log: log.slice(-40),
    };
  }

  if (move.type === "place_bomb") {
    const bomb = prev.defusing!.bomb;
    const depth = Math.max(0, Math.min(drawPile.length, Math.round(move.depth)));
    drawPile.splice(depth, 0, bomb);
    let turnsRemaining = prev.turnsRemaining - 1;
    let turnIndex = prev.turnIndex;
    if (turnsRemaining <= 0) {
      turnIndex = nextAliveIndex(players, actorIndex);
      turnsRemaining = 1;
    }
    log.push(t("{0} đã gỡ Mèo Nổ và giấu bí mật lại vào xấp bài!", actor.name));
    return {
      ...prev,
      players,
      drawPile,
      phase: "play",
      defusing: null,
      futurePeek: null,
      turnIndex,
      turnsRemaining,
      lastBanner: { id: seq + 10, tone: "defuse", title: t("GỠ BOM THÀNH CÔNG!"), detail: t("Tới lượt {0}", players[turnIndex].name) },
      log: log.slice(-40),
    };
  }

  if (move.type === "draw") {
    const drawn = drawPile.shift()!;
    if (drawn.kind === "exploding") {
      const defuseIdx = actor.hand.findIndex(c => c.kind === "defuse");
      if (defuseIdx >= 0) {
        const [defuseCard] = actor.hand.splice(defuseIdx, 1);
        discardPile.push(defuseCard);
        log.push(t("{0} bốc trúng MÈO NỔ nhưng có Gỡ Bom!", actor.name));
        return {
          ...prev,
          players,
          drawPile,
          discardPile,
          phase: "defuse_place",
          defusing: { playerId: actor.id, bomb: drawn },
          futurePeek: null,
          lastBanner: { id: seq + 10, tone: "bomb", title: t("BỐC TRÚNG MÈO NỔ!"), detail: t("{0} dùng Gỡ Bom — chọn chỗ giấu bom!", actor.name) },
          log: log.slice(-40),
        };
      }

      // BOOM! Player eliminated.
      actor.alive = false;
      discardPile.push(drawn, ...actor.hand);
      actor.hand = [];
      log.push(t("BÙM! {0} nổ tung vì hết Gỡ Bom!", actor.name));

      const survivors = players.filter(p => p.alive);
      if (survivors.length <= 1) {
        const champ = survivors[0] ?? actor;
        return {
          ...prev,
          players,
          drawPile,
          discardPile,
          phase: "ended",
          finished: true,
          winnerId: champ.id,
          winnerName: champ.name,
          futurePeek: null,
          lastBanner: { id: seq + 10, tone: "win", title: t("{0} sống sót cuối cùng!", champ.name), detail: t("Chiến thắng Mèo Nổ!") },
          log: log.slice(-40),
        };
      }

      const nextIdx = nextAliveIndex(players, actorIndex);
      return {
        ...prev,
        players,
        drawPile,
        discardPile,
        phase: "play",
        turnIndex: nextIdx,
        turnsRemaining: 1,
        futurePeek: null,
        lastBanner: { id: seq + 10, tone: "bomb", title: t("BÙM! {0} ĐÃ NỔ!", actor.name), detail: t("Tới lượt {0}", players[nextIdx].name) },
        log: log.slice(-40),
      };
    }

    // Safe draw!
    actor.hand.push(drawn);
    let turnsRemaining = prev.turnsRemaining - 1;
    let turnIndex = prev.turnIndex;
    if (turnsRemaining <= 0) {
      turnIndex = nextAliveIndex(players, actorIndex);
      turnsRemaining = 1;
    }
    log.push(t("{0} bốc 1 lá an toàn.", actor.name));
    return {
      ...prev,
      players,
      drawPile,
      turnIndex,
      turnsRemaining,
      futurePeek: null,
      lastBanner: { id: seq + 10, tone: "turn", title: t("{0} bốc an toàn", actor.name), detail: t("Tới lượt {0}", players[turnIndex].name) },
      log: log.slice(-40),
    };
  }

  // play_action
  const idSet = new Set(move.cardIds);
  const played = actor.hand.filter(c => idSet.has(c.id));
  actor.hand = actor.hand.filter(c => !idSet.has(c.id));
  discardPile.push(...played);

  let pending: PendingAction;
  if (played.length === 2) {
    pending = { kind: "combo2", actorId: actor.id, targetId: move.targetId!, cardIds: move.cardIds, nopeCount: 0, passedIds: [] };
  } else if (played.length === 3) {
    pending = { kind: "combo3", actorId: actor.id, targetId: move.targetId!, wantedKind: move.wantedKind!, cardIds: move.cardIds, nopeCount: 0, passedIds: [] };
  } else {
    const k = played[0].kind;
    if (k === "favor") pending = { kind: "favor", actorId: actor.id, targetId: move.targetId!, cardIds: move.cardIds, nopeCount: 0, passedIds: [] };
    else pending = { kind: k as "attack" | "skip" | "see_future" | "shuffle", actorId: actor.id, cardIds: move.cardIds, nopeCount: 0, passedIds: [] };
  }

  const intermediate: MeoNoState = {
    ...prev,
    players,
    discardPile,
    phase: "nope_window",
    pending,
    lastBanner: {
      id: seq + 10,
      tone: "action",
      title: played.length >= 2 ? t("{0} tung Combo {1} Mèo!", actor.name, played.length) : t("{0} đánh {1}!", actor.name, meoNoCardMeta(played[0].kind).name),
      detail: someoneCanNope({ players, options: prev.options }, actor.id) ? t("Cơ hội tung NOPE! trong 4 giây…") : t("Đang xử lý…"),
    },
    log: log.slice(-40),
  };

  // If nobody else holds a Nope card (or Nope is disabled), resolve immediately for snappy zero-wait UX!
  if (!someoneCanNope({ players, options: prev.options }, actor.id)) {
    return resolvePendingAction(intermediate, seq);
  }
  return intermediate;
}

export function replayMeoNo(seed: number, seats: readonly CardGameSeat[], opts: MeoNoOptions | undefined, moves: readonly CardGameMoveRecord<MeoNoMove>[]): MeoNoState {
  let state = initMeoNo(seed, seats, opts);
  for (const record of moves) {
    state = applyMeoNoMove(state, record.actorId, record.move, record.seq);
  }
  return state;
}

/** Smart Mèo Nổ Bot AI covering play, defuse placement, favor giving, and Nope reactions. */
export function chooseMeoNoBotMove(state: MeoNoState, botId: string): MeoNoMove | null {
  const bot = state.players.find(p => p.id === botId);
  if (!bot || !bot.alive) return null;

  if (state.phase === "favor_pick" && state.favorPending?.targetId === botId) {
    // Give least valuable card: cat card -> shuffle -> skip -> future -> favor -> nope -> attack -> defuse.
    const priority: MeoNoCardKind[] = ["cat_taco", "cat_melon", "cat_potato", "cat_beard", "cat_rainbow", "shuffle", "see_future", "favor", "skip", "nope", "attack", "defuse"];
    const chosen = [...bot.hand].sort((a, b) => priority.indexOf(a.kind) - priority.indexOf(b.kind))[0];
    return chosen ? { type: "favor_give", cardId: chosen.id } : null;
  }

  if (state.phase === "defuse_place" && state.defusing?.playerId === botId) {
    // Trap the next player near the top (depth 0 or 1) if deck has >= 4 cards, otherwise random.
    const depth = state.drawPile.length >= 2 ? ((state.seed + state.rngStep) % 2) : 0;
    return { type: "place_bomb", depth };
  }

  if (state.phase === "nope_window" && state.pending) {
    const nopeCard = bot.hand.find(c => c.kind === "nope");
    if (!nopeCard || state.pending.actorId === botId) return null;
    // Bot nopes if it's the direct target of a Favor/Combo or the next victim of an Attack!
    const nextIdx = nextAliveIndex(state.players, state.turnIndex);
    const targeted =
      ("targetId" in state.pending && state.pending.targetId === botId)
      || (state.pending.kind === "attack" && state.players[nextIdx]?.id === botId);
    if (targeted && state.pending.nopeCount % 2 === 0) {
      return { type: "nope", cardId: nopeCard.id };
    }
    return null;
  }

  if (state.phase !== "play" || state.players[state.turnIndex]?.id !== botId) return null;

  const risk = bombRiskPercent(state);
  const peekedTopIsBomb = state.futurePeek?.viewerId === botId && state.futurePeek.cards[0]?.kind === "exploding";
  const peekedTopSafe = state.futurePeek?.viewerId === botId && state.futurePeek.cards.length > 0 && state.futurePeek.cards[0]?.kind !== "exploding";
  const hasDefuse = bot.hand.some(c => c.kind === "defuse");
  const rivals = state.players.filter(p => p.alive && p.id !== botId && p.hand.length > 0);
  const richestRival = [...rivals].sort((a, b) => b.hand.length - a.hand.length)[0];

  // If peeked and top card is SAFE, draw right away!
  if (peekedTopSafe) return { type: "draw" };

  // If peeked and top is a BOMB, dodge it immediately!
  if (peekedTopIsBomb) {
    const attack = bot.hand.find(c => c.kind === "attack");
    if (attack) return { type: "play_action", cardIds: [attack.id] };
    const skip = bot.hand.find(c => c.kind === "skip");
    if (skip) return { type: "play_action", cardIds: [skip.id] };
    const shuf = bot.hand.find(c => c.kind === "shuffle");
    if (shuf) return { type: "play_action", cardIds: [shuf.id] };
  }

  // Play Cat Combo 2 if we have a pair and a rival has cards!
  if (richestRival) {
    for (const ck of catKinds) {
      const pair = bot.hand.filter(c => c.kind === ck);
      if (pair.length >= 2) {
        return { type: "play_action", cardIds: [pair[0].id, pair[1].id], targetId: richestRival.id };
      }
    }
    const favor = bot.hand.find(c => c.kind === "favor");
    if (favor && (!hasDefuse || bot.hand.length <= 4)) {
      return { type: "play_action", cardIds: [favor.id], targetId: richestRival.id };
    }
  }

  // When risk is elevated (>= 22%) or under Attack (>1 turn left), use Future / Attack / Skip.
  if (risk >= 22 || state.turnsRemaining > 1 || !hasDefuse) {
    const future = bot.hand.find(c => c.kind === "see_future");
    if (future && !state.futurePeek) return { type: "play_action", cardIds: [future.id] };
    if (risk >= 35 || state.turnsRemaining > 1) {
      const attack = bot.hand.find(c => c.kind === "attack");
      if (attack) return { type: "play_action", cardIds: [attack.id] };
      const skip = bot.hand.find(c => c.kind === "skip");
      if (skip) return { type: "play_action", cardIds: [skip.id] };
    }
  }

  return { type: "draw" };
}
