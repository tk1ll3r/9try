import { describe, expect, it } from "vitest";
import type { CardGameSeat } from "./domain/CardGame";
import { tidyRoomCode } from "./domain/Werewolf";
import {
  applyTienLenMove, canBeat, chooseTienLenBotMove, detectInstantWin, evaluateCombo, initTienLen, isChopPlay,
  type PlayingCard, validateTienLenMove,
} from "./domain/TienLen";
import { applyUnoMove, canPlayUnoCard, chooseUnoBotMove, initUno, type UnoCard, validateUnoMove } from "./domain/Uno";
import { applyMeoNoMove, bombRiskPercent, chooseMeoNoBotMove, initMeoNo, validateMeoNoMove } from "./domain/MeoNo";

const seats = (n: number): CardGameSeat[] => Array.from({ length: n }, (_, i) => ({
  seat: i + 1,
  id: i === 0 ? "human" : `bot:${i + 1}`,
  userId: i === 0 ? "human" : null,
  name: i === 0 ? "An" : `Bot ${i + 1}`,
  avatarUrl: null,
  isBot: i > 0,
}));

const c = (rank: PlayingCard["rank"], suit: PlayingCard["suit"]): PlayingCard => ({
  id: `${rank}${suit}`, rank, suit,
});

describe("board game room codes", () => {
  it("normalizes MS, TL, UN, and MN codes cleanly", () => {
    expect(tidyRoomCode("tl-k7q2px")).toBe("TL-K7Q2PX");
    expect(tidyRoomCode("un k7q2px")).toBe("UN-K7Q2PX");
    expect(tidyRoomCode("MNK7Q2PX")).toBe("MN-K7Q2PX");
    expect(tidyRoomCode("K7Q2PX")).toBe("MS-K7Q2PX");
    expect(tidyRoomCode("XX-K7Q2PX")).toBeNull();
  });
});

describe("Tiến Lên Miền Nam engine", () => {
  it("evaluates combos and cutting (chặt) rules accurately", () => {
    const twoHearts = evaluateCombo([c(15, 3)])!;
    const pairTwos = evaluateCombo([c(15, 0), c(15, 3)])!;
    const threePairs = evaluateCombo([c(3, 0), c(3, 1), c(4, 0), c(4, 1), c(5, 0), c(5, 1)])!;
    const quadSevens = evaluateCombo([c(7, 0), c(7, 1), c(7, 2), c(7, 3)])!;
    const fourPairs = evaluateCombo([c(6, 0), c(6, 1), c(7, 0), c(7, 1), c(8, 0), c(8, 1), c(9, 0), c(9, 1)])!;
    const straight5 = evaluateCombo([c(3, 0), c(4, 2), c(5, 1), c(6, 3), c(7, 0)])!;

    expect(straight5.kind).toBe("straight");
    // Straight cannot include 2
    expect(evaluateCombo([c(13, 0), c(14, 1), c(15, 2)])).toBeNull();
    // 3 đôi thông beats 1 Heo, not đôi Heo
    expect(isChopPlay(threePairs, twoHearts)).toBe(true);
    expect(canBeat(threePairs, pairTwos)).toBe(false);
    // Tứ quý beats đôi Heo & 3 đôi thông
    expect(canBeat(quadSevens, pairTwos)).toBe(true);
    expect(canBeat(quadSevens, threePairs)).toBe(true);
    // 4 đôi thông beats Tứ quý
    expect(canBeat(fourPairs, quadSevens)).toBe(true);
  });

  it("detects Tới trắng (instant win) hands", () => {
    const dragon: PlayingCard[] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14].map(r => c(r as PlayingCard["rank"], 0));
    dragon.push(c(15, 0));
    expect(detectInstantWin(dragon, true)).toBeTruthy();

    const fourTwos = [c(15, 0), c(15, 1), c(15, 2), c(15, 3), c(3, 0), c(4, 1), c(5, 2), c(6, 3), c(7, 0), c(8, 1), c(9, 2), c(10, 3), c(11, 0)];
    expect(detectInstantWin(fourTwos, false)).toBeTruthy();
  });

  it("enforces 3♠ on opening play and plays a complete 4-player bot game to finish", () => {
    let state = initTienLen(42, seats(4), { instantWin: false, requireThreeSpades: true });
    const starter = state.players[state.turnIndex];
    expect(starter.hand.some(card => card.id === "3S")).toBe(true);

    // Rejects opening play without 3♠
    const nonThree = starter.hand.find(card => card.id !== "3S")!;
    expect(validateTienLenMove(state, starter.id, { type: "play", cardIds: [nonThree.id] })).toBeTruthy();

    // Run bots to completion
    let seq = 1;
    while (!state.finished && seq < 400) {
      const current = state.players[state.turnIndex];
      const move = chooseTienLenBotMove(state, current.id);
      const next = applyTienLenMove(state, current.id, move, seq++);
      expect(next).not.toBe(state);
      state = next;
    }
    expect(state.finished).toBe(true);
    expect(state.winnerId).toBeTruthy();
    expect(state.finishOrder).toHaveLength(4);
  });

  it("lets a player concede during the hand", () => {
    let state = initTienLen(7, seats(2), { instantWin: false, requireThreeSpades: false });
    const me = state.players.find(p => p.id === "human")!;
    const other = state.players.find(p => p.id !== me.id)!;
    expect(validateTienLenMove(state, me.id, { type: "resign" })).toBeNull();
    state = applyTienLenMove(state, me.id, { type: "resign" }, 1);
    expect(state.finished).toBe(true);
    expect(state.winnerId).toBe(other.id);
    expect(state.finishOrder).toEqual([other.id, me.id]);
  });

  it("keeps a 4-player hand going after a concede, and the first to quit ranks last", () => {
    let state = initTienLen(11, seats(4), { instantWin: false, requireThreeSpades: false });
    const quitter = state.players.find(p => p.id !== state.players[state.turnIndex].id)!;
    expect(validateTienLenMove(state, quitter.id, { type: "resign" })).toBeNull();
    state = applyTienLenMove(state, quitter.id, { type: "resign" }, 1);
    expect(state.finished).toBe(false);
    expect(state.players.find(p => p.id === quitter.id)?.resigned).toBe(true);

    const leader = state.players[state.turnIndex];
    state = applyTienLenMove(state, leader.id, { type: "resign" }, 2);
    expect(state.finished).toBe(false);
    expect(state.isFirstMove).toBe(false);

    let seq = 3;
    while (!state.finished && seq < 400) {
      const current = state.players[state.turnIndex];
      expect(current.resigned).toBe(false);
      expect(current.finishRank).toBeNull();
      state = applyTienLenMove(state, current.id, chooseTienLenBotMove(state, current.id), seq++);
    }
    expect(state.finished).toBe(true);
    expect(state.finishOrder).toHaveLength(4);
    expect(state.finishOrder.at(-1)).toBe(quitter.id);
    expect(state.finishOrder.at(-2)).toBe(leader.id);
  });

  it("opens a new round after the leader concedes and everyone else passes", () => {
    let state = initTienLen(3, seats(3), { instantWin: false, requireThreeSpades: false });
    const starter = state.players[state.turnIndex];
    const card = starter.hand[0];
    state = applyTienLenMove(state, starter.id, { type: "play", cardIds: [card.id] }, 1);
    state = applyTienLenMove(state, starter.id, { type: "resign" }, 2);
    expect(state.finished).toBe(false);
    expect(state.table).not.toBeNull();
    let guard = 0;
    while (state.table && !state.finished && guard < 6) {
      const current = state.players[state.turnIndex];
      expect(current.resigned).toBe(false);
      state = applyTienLenMove(state, current.id, { type: "pass" }, 3 + guard);
      guard += 1;
    }
    expect(state.table).toBeNull();
    expect(state.finished).toBe(false);
    expect(state.players[state.turnIndex].resigned).toBe(false);
  });
});

describe("UNO engine", () => {
  it("handles color/value matching, +2 stacking, Reverse in 2-player, and UNO catch", () => {
    let state = initUno(77, seats(2), { stacking: true, unoPenalty: true });
    expect(state.players[0].hand).toHaveLength(7);

    // Force a clean known hand to test 2-player Reverse + stacking + UNO catch
    const p0 = state.players[0];
    const p1 = state.players[1];
    const revRed: UnoCard = { id: "t-rev", color: "red", value: "reverse" };
    const draw2Red: UnoCard = { id: "t-d2a", color: "red", value: "draw2" };
    const draw2Blue: UnoCard = { id: "t-d2b", color: "blue", value: "draw2" };
    const nineRed: UnoCard = { id: "t-9r", color: "red", value: "9" };
    p0.hand = [revRed, draw2Red, nineRed];
    p1.hand = [draw2Blue, { id: "t-5b", color: "blue", value: "5" }];
    state = { ...state, activeColor: "red", discardPile: [{ id: "t-top", color: "red", value: "1" }] };

    // 2-player Reverse acts as Skip -> p0 plays again!
    state = applyUnoMove(state, p0.id, { type: "play", cardId: revRed.id }, 1);
    expect(state.turnIndex).toBe(0);

    // p0 plays +2 without calling UNO (now at 1 card -> vulnerable!)
    state = applyUnoMove(state, p0.id, { type: "play", cardId: draw2Red.id, callUno: false }, 2);
    expect(state.pendingDraw).toBe(2);
    expect(state.players[0].unoVulnerable).toBe(true);

    // p1 catches p0 forgetting UNO -> p0 draws 2 penalty cards!
    state = applyUnoMove(state, p1.id, { type: "catch_uno", targetId: p0.id }, 3);
    expect(state.players[0].hand).toHaveLength(3);
    expect(state.players[0].unoVulnerable).toBe(false);

    // p1 stacks +2 onto +2 -> pendingDraw becomes 4!
    expect(canPlayUnoCard(state, draw2Blue)).toBe(true);
    state = applyUnoMove(state, p1.id, { type: "play", cardId: draw2Blue.id, callUno: true }, 4);
    expect(state.pendingDraw).toBe(4);
    expect(state.turnIndex).toBe(0);
  });

  it("plays a complete 4-player UNO bot match to winner", () => {
    let state = initUno(1234, seats(4), { stacking: true, unoPenalty: true });
    let seq = 1;
    while (!state.finished && seq < 500) {
      const current = state.players[state.turnIndex];
      const move = chooseUnoBotMove(state, current.id);
      expect(validateUnoMove(state, current.id, move)).toBeNull();
      state = applyUnoMove(state, current.id, move, seq++);
    }
    expect(state.finished).toBe(true);
    expect(state.winnerName).toBeTruthy();
  });
});

describe("Mèo Nổ (Exploding Kittens) engine", () => {
  it("handles Exploding Kitten draw, Defuse re-insertion, and Nope -> Yup chain", () => {
    let state = initMeoNo(99, seats(3), { enableNope: true });
    expect(state.players.every(p => p.hand.some(card => card.kind === "defuse"))).toBe(true);
    expect(bombRiskPercent(state)).toBeGreaterThan(0);

    // Test Nope -> Yup counterplay on Attack
    const p0 = state.players[0];
    const p1 = state.players[1];
    const p2 = state.players[2];
    p0.hand = [{ id: "a1", kind: "attack" }, { id: "n0", kind: "nope" }];
    p1.hand = [{ id: "n1", kind: "nope" }, { id: "d1", kind: "defuse" }];
    p2.hand = [{ id: "d2", kind: "defuse" }];

    state = applyMeoNoMove(state, p0.id, { type: "play_action", cardIds: ["a1"] }, 1);
    expect(state.phase).toBe("nope_window");

    // p1 plays Nope -> nopeCount = 1 (would cancel Attack)
    state = applyMeoNoMove(state, p1.id, { type: "nope", cardId: "n1" }, 2);
    expect(state.pending?.nopeCount).toBe(1);

    // p0 counters with Nope (Yup!) -> nopeCount = 2 (Attack succeeds!)
    state = applyMeoNoMove(state, p0.id, { type: "nope", cardId: "n0" }, 3);
    expect(state.pending?.nopeCount).toBe(2);

    state = applyMeoNoMove(state, p0.id, { type: "resolve_pending" }, 4);
    expect(state.phase).toBe("play");
    expect(state.turnIndex).toBe(1);
    expect(state.turnsRemaining).toBe(2);

    // Put an Exploding Kitten on top of drawPile -> p1 draws it -> enters defuse_place!
    state = { ...state, drawPile: [{ id: "boom1", kind: "exploding" }, ...state.drawPile] };
    state = applyMeoNoMove(state, p1.id, { type: "draw" }, 5);
    expect(state.phase).toBe("defuse_place");
    expect(state.defusing?.playerId).toBe(p1.id);

    // p1 reinserts bomb at depth 0 (top!) -> still has 1 remaining Attack turn!
    state = applyMeoNoMove(state, p1.id, { type: "place_bomb", depth: 0 }, 6);
    expect(state.phase).toBe("play");
    expect(state.drawPile[0].id).toBe("boom1");
    expect(state.turnIndex).toBe(1);
    expect(state.turnsRemaining).toBe(1);

    // p1 draws again with no Defuse left -> BOOM! Eliminated!
    state = applyMeoNoMove(state, p1.id, { type: "draw" }, 7);
    expect(state.players[1].alive).toBe(false);
    expect(state.turnIndex).toBe(2);
  });

  it("simulates a complete 4-player Mèo Nổ bot game to last survivor", () => {
    let state = initMeoNo(2026, seats(4), { enableNope: true });
    let seq = 1;
    while (!state.finished && seq < 600) {
      if (state.phase === "nope_window") {
        let noped = false;
        for (const p of state.players) {
          const reaction = chooseMeoNoBotMove(state, p.id);
          if (reaction && reaction.type === "nope") {
            state = applyMeoNoMove(state, p.id, reaction, seq++);
            noped = true;
            break;
          }
        }
        if (!noped) {
          const actor = state.players.find(p => p.alive)!;
          state = applyMeoNoMove(state, actor.id, { type: "resolve_pending" }, seq++);
        }
        continue;
      }
      if (state.phase === "favor_pick" && state.favorPending) {
        const move = chooseMeoNoBotMove(state, state.favorPending.targetId)!;
        state = applyMeoNoMove(state, state.favorPending.targetId, move, seq++);
        continue;
      }
      if (state.phase === "defuse_place" && state.defusing) {
        const move = chooseMeoNoBotMove(state, state.defusing.playerId)!;
        state = applyMeoNoMove(state, state.defusing.playerId, move, seq++);
        continue;
      }
      const current = state.players[state.turnIndex];
      const move = chooseMeoNoBotMove(state, current.id)!;
      expect(validateMeoNoMove(state, current.id, move)).toBeNull();
      state = applyMeoNoMove(state, current.id, move, seq++);
    }
    expect(state.finished).toBe(true);
    expect(state.players.filter(p => p.alive)).toHaveLength(1);
    expect(state.winnerName).toBeTruthy();
  });
});
