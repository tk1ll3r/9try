import { describe, expect, it } from "vitest";
import { tidyRoomCode, deckProblem, deckSize, eventLine, fitDeckToCount, nightCallScript, presetDeck, readableChannels, rolesFor, secondsLeft, seerInsights, speakChannel, taskOf, tally, type GameState, type Player } from "./domain/Werewolf";

const player = (id: string, role: Player["role"], alive = true): Player => ({ userId: id, name: id.toUpperCase(), avatarUrl: null, seat: 1, alive, role, diedRound: null, left: false });
const game = (change: Partial<GameState>): GameState => ({
  id: "g", title: "Ván", code: "MS-K7Q2PX", status: "night", round: 1, hostId: "a", winner: null, mode: "auto", roles: null, capacity: 16, nextGameId: null,
  moderatorId: null, moderatorName: null, isModerator: false, choices: null, phaseEndsAt: null, nightSeconds: 60, daySeconds: 180, serverNow: "2026-11-20T10:00:00Z",
  me: { role: "villager", alive: true, healUsed: false, poisonUsed: false, lastGuarded: null, actions: {} },
  players: [player("a", "wolf"), player("b", null), player("c", null), player("d", null)], pack: null, wolvesDone: null, victim: null, votes: null, events: [], messages: [],
  ...change,
});

describe("Ma sói", () => {
  it("deals the roles the server deals: more wolves as the table grows, a guard from five, a witch from six", () => {
    expect(rolesFor(4)).toEqual(["wolf", "seer", "villager", "villager"]);
    expect(rolesFor(5)).toEqual(["wolf", "seer", "guard", "villager", "villager"]);
    expect(rolesFor(6)).toEqual(["wolf", "wolf", "seer", "guard", "witch", "villager"]);
    expect(rolesFor(9).filter(role => role === "wolf")).toHaveLength(3);
    expect(rolesFor(16).filter(role => role === "wolf")).toHaveLength(4);
    expect(rolesFor(16)).toHaveLength(16);
  });

  it("asks each role for what it does at night, and everyone alive to vote by day", () => {
    const wolf = taskOf(game({ me: { role: "wolf", alive: true, healUsed: false, poisonUsed: false, lastGuarded: null, actions: { bite: "b" } } }), "a");
    expect(wolf.kind === "bite" && wolf.targets.map(target => target.userId)).toEqual(["b", "c", "d"]);
    expect(wolf.kind === "bite" && wolf.chosen).toBe("b");
    const guard = taskOf(game({ me: { role: "guard", alive: true, healUsed: false, poisonUsed: false, lastGuarded: "c", actions: {} } }), "b");
    expect(guard.kind === "guard" && guard.targets.map(target => target.userId)).toEqual(["a", "b", "d"]);
    expect(taskOf(game({}), "b").kind).toBe("sleep");
    const vote = taskOf(game({ status: "day" }), "b");
    expect(vote.kind === "vote" && vote.targets.map(target => target.userId)).toEqual(["a", "c", "d"]);
    expect(taskOf(game({ me: { role: "seer", alive: false, healUsed: false, poisonUsed: false, lastGuarded: null, actions: {} } }), "b").kind).toBe("dead");
    expect(taskOf(game({ status: "lobby" }), "b").kind).toBe("wait");
  });

  it("lets the witch save only once the wolves have chosen, and counts her done after one potion", () => {
    const before = taskOf(game({ me: { role: "witch", alive: true, healUsed: false, poisonUsed: false, lastGuarded: null, actions: {} }, wolvesDone: false }), "d");
    expect(before.kind === "witch" && before.wolvesDone).toBe(false);
    const after = taskOf(game({ me: { role: "witch", alive: true, healUsed: false, poisonUsed: false, lastGuarded: null, actions: {} }, wolvesDone: true, victim: "c" }), "d");
    expect(after.kind === "witch" && after.victim?.userId).toBe("c");
    const done = taskOf(game({ me: { role: "witch", alive: true, healUsed: true, poisonUsed: false, lastGuarded: null, actions: { heal: "c" } }, wolvesDone: true, victim: "c" }), "d");
    expect(done.kind === "witch" && done.done && !done.canPoison).toBe(true);
  });

  it("lets the village speak by day, the wolves by night, the dead among themselves", () => {
    expect(speakChannel(game({ status: "day" }))).toBe("village");
    expect(speakChannel(game({}))).toBe(null);
    expect(speakChannel(game({ me: { role: "wolf", alive: true, healUsed: false, poisonUsed: false, lastGuarded: null, actions: {} } }))).toBe("wolves");
    expect(speakChannel(game({ me: { role: "wolf", alive: false, healUsed: false, poisonUsed: false, lastGuarded: null, actions: {} } }))).toBe("dead");
    expect(speakChannel(game({ me: null, status: "lobby" }))).toBe(null);
    expect(readableChannels(game({ status: "ended" }))).toEqual(["village", "wolves", "dead"]);
    expect(readableChannels(game({}))).toEqual(["village"]);
  });

  it("counts the day's votes, nobody under an empty key", () => {
    expect([...tally([{ voter: "a", targetId: "b" }, { voter: "c", targetId: "b" }, { voter: "d", targetId: null }])]).toEqual([["b", 2], ["", 1]]);
  });

  it("counts down by the server's clock", () => {
    const state = { status: "night" as const, phaseEndsAt: "2026-11-20T10:01:00Z" };
    const phoneNow = Date.parse("2026-11-20T09:59:30Z");
    // The phone is 30 seconds behind the server: 60 seconds are left, not 90.
    expect(secondsLeft(state, phoneNow, 30_000)).toBe(60);
    expect(secondsLeft(state, phoneNow + 120_000, 30_000)).toBe(0);
    expect(secondsLeft({ status: "lobby", phaseEndsAt: null }, phoneNow, 0)).toBe(null);
  });

  it("writes the log in words, with the role of the dead", () => {
    const people = new Map([["b", player("b", null)]]);
    expect(eventLine({ id: 1, round: 2, phase: "day", kind: "lynched", payload: { user_id: "b", role: "wolf", votes: 3 }, at: "", private: false }, people))
      .toBe("Dân làng treo cổ B với 3 phiếu. Vai: Ma sói.");
    expect(eventLine({ id: 2, round: 1, phase: "night", kind: "seen", payload: { user_id: "b", wolf: false }, at: "", private: true }, people)).toBe("Bạn soi B: không phải sói.");
    expect(eventLine({ id: 3, round: 1, phase: "night", kind: "unknown", payload: {}, at: "", private: false }, people)).toBe(null);
  });

  it("checks chosen cards: a wolf and a villager at least, the server runs only its own roles, and no fewer cards than people seated", () => {
    expect(deckSize({ wolf: 2, alpha_wolf: 1, seer: 1, villager: 4 })).toEqual({ total: 8, wolves: 3, others: 5 });
    expect(deckProblem({ wolf: 1, seer: 1, hunter: 1, villager: 2 }, "moderated", 5)).toBe(null);
    expect(deckProblem({ wolf: 1, seer: 1, hunter: 1, villager: 2 }, "auto", 5)).toBe("Chỉ khi có quản trò mới dùng được các vai này.");
    expect(deckProblem({ seer: 1, villager: 4 }, "moderated", 0)).toBe("Cần ít nhất một con sói.");
    expect(deckProblem({ wolf: 1, villager: 2 }, "moderated", 0)).toBe("Cần ít nhất 4 lá bài.");
    expect(deckProblem({ wolf: 1, villager: 3 }, "moderated", 6)).toBe("Đang có 6 người ngồi, nhiều hơn số lá bài.");
  });

  it("gives the game master the whole table: no task of a role, the village to speak to, every channel to read", () => {
    const master = game({ isModerator: true, me: null });
    expect(taskOf(master, "z").kind).toBe("moderate");
    expect(speakChannel(master)).toBe("village");
    expect(readableChannels(master)).toEqual(["village", "wolves", "dead"]);
  });

  it("builds valid preset decks for both auto and moderated modes and fits custom decks to seated count", () => {
    const classic6 = presetDeck("classic", 6, "auto");
    expect(deckSize(classic6).total).toBe(6);
    expect(deckProblem(classic6, "auto", 6)).toBe(null);

    const dramatic8 = presetDeck("dramatic", 8, "moderated");
    expect(deckSize(dramatic8).total).toBe(8);
    expect(dramatic8.alpha_wolf).toBe(1);
    expect(dramatic8.hunter).toBe(1);
    expect(dramatic8.cupid).toBe(1);
    expect(deckProblem(dramatic8, "moderated", 8)).toBe(null);

    const chaos10 = presetDeck("chaos", 10, "moderated");
    expect(deckSize(chaos10).total).toBe(10);
    expect(chaos10.elder).toBe(1);
    expect(chaos10.idiot).toBe(1);
    expect(deckProblem(chaos10, "moderated", 10)).toBe(null);

    // Expanding and trimming a custom deck preserves valid wolf + village minimums.
    const expanded = fitDeckToCount({ wolf: 1, seer: 1, villager: 2 }, 7);
    expect(deckSize(expanded).total).toBe(7);
    expect(expanded.villager).toBe(5);

    const trimmed = fitDeckToCount({ wolf: 2, seer: 1, hunter: 1, villager: 4 }, 5);
    expect(deckSize(trimmed).total).toBe(5);
    expect(deckProblem(trimmed, "moderated", 5)).toBe(null);
  });

  it("extracts seer inspection insights and moderator call scripts", () => {
    const insights = seerInsights([
      { id: 1, round: 1, phase: "night", kind: "seen", payload: { user_id: "b", wolf: true }, at: "", private: true },
      { id: 2, round: 2, phase: "night", kind: "seen", payload: { user_id: "c", wolf: false }, at: "", private: true },
      { id: 3, round: 2, phase: "day", kind: "no_lynch", payload: {}, at: "", private: false },
    ]);
    expect([...insights]).toEqual([["b", true], ["c", false]]);
    expect(nightCallScript("guard").length).toBeGreaterThan(10);
    expect(nightCallScript("seer").length).toBeGreaterThan(10);
  });
  it("tidies a typed room code: case, spaces and dashes, with or without the game's letters", () => {
    expect(tidyRoomCode("ms-k7q2px")).toBe("MS-K7Q2PX");
    expect(tidyRoomCode(" k7q2px ")).toBe("MS-K7Q2PX");
    expect(tidyRoomCode("MS K7Q 2PX")).toBe("MS-K7Q2PX");
    expect(tidyRoomCode("K7Q2")).toBeNull();
    expect(tidyRoomCode("")).toBeNull();
  });
});
