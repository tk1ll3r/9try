import { describe, expect, it, vi } from "vitest";
import { SitController } from "./application/SitController";
import { missionStatusOf, rankPrivilegeHint, ribbonMeta, ticketLabel, treeGrowthProgress, treeStageOf } from "./domain/BodhiTree";
import { arrangeSanctuarySeats, centerArrange, malaProgress, seatTierOf, sutraById, sutras, type SanctuarySeat } from "./domain/Chanting";
import { dharmaNameProblem, toDharmaName } from "./domain/dharmaNames";
import { breathAt, breathPatterns, clock, haloGlow, levelOf, levels, liveSeconds, meditationName, nameLevel, rankLive, toNextLevel, type Level, type MeditationRepository } from "./domain/Meditation";

function fakePage() {
  let visible = true; const listeners = new Set<() => void>();
  return { visible: () => visible, onChange(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); },
    set(value: boolean) { visible = value; listeners.forEach(listener => listener()); } };
}

function setup() {
  let now = 1_000_000; let tick: (() => void) | null = null;
  const repository = {
    start: vi.fn(async () => ({ sessionId: "s1", startedAt: "", serverNow: "" })),
    beat: vi.fn(async (_id: string, state: string) => ({ state, creditedSeconds: 30, plannedSeconds: 600, done: false, serverNow: "" })),
    pauseNow: vi.fn(),
    end: vi.fn(async () => ({ creditedSeconds: 30, plannedSeconds: 600, completed: false, todaySeconds: 30, streak: 0, rankBefore: null, rankAfter: 3, newBadges: [] })),
    current: vi.fn(async () => null),
  } as unknown as MeditationRepository & Record<string, ReturnType<typeof vi.fn>>;
  const page = fakePage();
  const release = vi.fn();
  const sit = new SitController({ repository, page, screen: { hold: async () => release }, now: () => now, newId: () => "s1", every: (_ms, run) => { tick = run; return () => { tick = null; }; } });
  return { sit, repository, page, release, advance(ms: number) { now += ms; tick?.(); }, at: () => now };
}

describe("a sit", () => {
  it("can be a focus session: kept as \"study\" with the server, timed and beaten like a sit", async () => {
    const { sit, repository } = setup();
    sit.setOnScreen(true);
    await sit.start(1500, "g1", { kind: "study" });
    expect(repository.start).toHaveBeenCalledWith("s1", 1500, "g1", { kind: "study", sutra: null });
    expect(sit.snapshot().kind).toBe("study");
    expect(sit.snapshot().phase).toBe("sitting");
  });
  it("counts on the phone between the server's answers and beats every 30 seconds", async () => {
    const { sit, repository, advance } = setup();
    sit.setOnScreen(true);
    await sit.start(600, null);
    expect(sit.snapshot().phase).toBe("sitting");
    advance(12_000);
    expect(sit.elapsed()).toBeCloseTo(12);
    expect(repository.beat).not.toHaveBeenCalled();
    advance(18_000);
    await vi.waitFor(() => expect(repository.beat).toHaveBeenCalledWith("s1", "focus"));
    await vi.waitFor(() => expect(sit.snapshot().creditedSeconds).toBe(30));
  });
  it("pauses the moment the app is left, and goes on by itself after a short leave", async () => {
    const { sit, repository, page, advance } = setup();
    sit.setOnScreen(true);
    await sit.start(600, null);
    page.set(false);
    expect(sit.snapshot().phase).toBe("paused");
    expect(repository.pauseNow).toHaveBeenCalledWith("s1");
    advance(5_000);
    page.set(true);
    await vi.waitFor(() => expect(sit.snapshot().phase).toBe("sitting"));
    expect(repository.beat).toHaveBeenLastCalledWith("s1", "focus");
  });
  it("shows the time already saved when the server closed the sit before continue", async () => {
    const { sit, repository, page, advance } = setup();
    sit.setOnScreen(true);
    await sit.start(600, null);
    page.set(false);
    advance(60_000);
    page.set(true);
    vi.mocked(repository.beat).mockRejectedValueOnce(new Error("session not found"));
    await sit.resume();
    expect(repository.end).toHaveBeenCalledWith("s1", "stopped");
    expect(sit.snapshot().phase).toBe("done");
    expect(sit.snapshot().creditedSeconds).toBe(30);
  });
  it("asks before going on after a longer leave, and stops with a summary", async () => {
    const { sit, page, advance, release } = setup();
    sit.setOnScreen(true);
    await sit.start(600, null);
    await Promise.resolve();
    page.set(false);
    expect(release).toHaveBeenCalled();
    advance(60_000);
    page.set(true);
    expect(sit.snapshot().phase).toBe("away");
    await sit.stop();
    expect(sit.snapshot().phase).toBe("done");
    expect(sit.snapshot().summary?.rankAfter).toBe(3);
  });
  it("leaving the meditation screen inside the app pauses too, but not a screen that comes straight back", async () => {
    const { sit } = setup();
    sit.setOnScreen(true);
    await sit.start(600, null);
    sit.setOnScreen(false);
    sit.setOnScreen(true);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(sit.snapshot().phase).toBe("sitting");
    sit.setOnScreen(false);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(sit.snapshot().phase).toBe("paused");
  });
});

describe("the board and the breath", () => {
  it("ticks a sit that is going on, up to what it may still count, and lets it overtake", () => {
    const since = "2026-11-07T10:00:00.000Z", now = Date.parse(since) + 90_000;
    const sitting = { userId: "a", seconds: 100, liveState: "focus" as const, liveSince: since, liveLeft: 60 };
    const still = { userId: "b", seconds: 130, liveState: null, liveSince: null, liveLeft: null };
    expect(liveSeconds(sitting, now)).toBe(160);
    expect(rankLive([still, sitting], now).map(item => item.row.userId)).toEqual(["a", "b"]);
    expect(liveSeconds({ ...sitting, liveState: "paused" }, now)).toBe(100);
  });
  it("opens the lotus on the in-breath and closes it on the out-breath", () => {
    const calm = breathPatterns.find(pattern => pattern.id === "calm")!;
    expect(breathAt(calm, 0)).toMatchObject({ step: "in", open: 0 });
    expect(breathAt(calm, 4).step).toBe("out");
    expect(breathAt(calm, 4).open).toBeCloseTo(1);
    expect(breathAt(calm, 9.99).open).toBeLessThan(0.01);
    expect(clock(3725)).toBe("1:02:05");
    expect(clock(64)).toBe("01:04");
  });
});

describe("the path of practice and the room's light", () => {
  it("names the level from the total time: Phát tâm at 15 minutes, Quy y Tam bảo (and a name) at 2 hours, Sa di at 10, Hòa thượng at 200", () => {
    expect([0, 899, 900, 3_600, 7_199, 7_200, 18_000, 36_000, 72_000, 180_000, 360_000, 719_999, 720_000].map(levelOf))
      .toEqual([0, 0, 1, 2, 2, 3, 4, 5, 6, 7, 8, 8, 9]);
    expect(levels[nameLevel]).toMatchObject({ from: 7_200, rite: "Quy y Tam bảo" });
    expect(toNextLevel(600)).toMatchObject({ left: 300, step: { level: 1 } });
    expect(toNextLevel(3_600)).toMatchObject({ left: 3_600, step: { level: 3 } });
    expect(toNextLevel(800_000)).toBeNull();
  });

  it("makes a Dharma name of what the person typed, and says when it cannot be taken", () => {
    expect(toDharmaName("  tâm   an ")).toBe("Thích Tâm An");
    expect(toDharmaName("thích MINH quang")).toBe("Thích Minh Quang");
    expect(toDharmaName("Thích")).toBe("");
    expect(toDharmaName("")).toBe("");
    expect(dharmaNameProblem("")).toBe("empty");
    expect(dharmaNameProblem("Thích Tâm An")).toBeNull();
    expect(dharmaNameProblem("Thích An")).toBeNull();
    expect(dharmaNameProblem("Thích Nguyên Đức Hải")).toBeNull();
    expect(dharmaNameProblem("Thích A B C D")).toBe("shape");
    expect(dharmaNameProblem("Thích Tâm2")).toBe("shape");
    expect(dharmaNameProblem("Thích Tâm-An")).toBe("shape");
    expect(dharmaNameProblem("Thích Mười Mộtchữcáiii")).toBe("shape");
    expect(dharmaNameProblem("Thích Minh Tuệ")).toBe("not allowed");
    expect(dharmaNameProblem(toDharmaName("ca mâu ni"))).toBe("not allowed");
    expect(dharmaNameProblem(toDharmaName("tâm đéo"))).toBe("not allowed");
  });

  it("calls a person by their Dharma name once they have one, with the title at the top level", () => {
    expect(meditationName({ name: "Vy", level: 1, dharmaName: null })).toBe("Vy");
    expect(meditationName({ name: "Vy", level: 3, dharmaName: "Thích Tâm An" })).toBe("Thích Tâm An");
    expect(meditationName({ name: "Vy", level: 6, dharmaName: "Thích Tâm An" })).toBe("Thích Tâm An");
    expect(meditationName({ name: "Vy", level: 7, dharmaName: "Thích Tâm An" })).toBe("Đại đức Thích Tâm An");
    expect(meditationName({ name: "Vy", level: 9, dharmaName: "Thích Tâm An" })).toBe("Hòa thượng Thích Tâm An");
  });

  it("brightens the halo with the time of everyone sitting, within its bounds, and a pause does not run", () => {
    const at = Date.parse("2026-11-08T10:00:00Z");
    const since = new Date(at - 600_000).toISOString();
    const sitting = { state: "focus" as const, creditedSeconds: 0, plannedSeconds: 3600, liveSince: since };
    const paused = { ...sitting, state: "paused" as const, creditedSeconds: 300 };
    expect(haloGlow([], at).glow).toBeCloseTo(0.1);
    const one = haloGlow([sitting], at);
    const two = haloGlow([sitting, sitting], at);
    expect(one.seconds).toBe(600);
    expect(two.glow).toBeGreaterThan(one.glow);
    expect(haloGlow([sitting], at + 600_000).glow).toBeGreaterThan(one.glow);
    expect(haloGlow([paused], at + 3_600_000).seconds).toBe(300);
    expect(haloGlow(Array.from({ length: 40 }, () => sitting), at + 3_000_000).glow).toBeLessThanOrEqual(1);
    expect(haloGlow([{ ...sitting, plannedSeconds: 60 }], at).seconds).toBe(60);
  });
});

describe("chanting hall, rank seating and bodhi wishing tree", () => {
  it("groups practitioners into 3 temple tiers by rank and centers elders symmetrically", () => {
    expect(([0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as Level[]).map(seatTierOf))
      .toEqual(["lay", "lay", "lay", "lay", "lay", "ordained", "ordained", "elder", "elder", "elder"]);
    expect(centerArrange(["a", "b", "c", "d", "e"])).toEqual(["d", "b", "a", "c", "e"]);

    const seat = (userId: string, level: Level, activity: SanctuarySeat["activity"]): SanctuarySeat => ({
      userId, name: userId, avatarUrl: null, level, dharmaName: null, activity, sutra: null, beads: 0,
      startedAt: null, liveSince: null, creditedSeconds: 0, plannedSeconds: 0, isMe: false, serverNow: "",
    });
    const arranged = arrangeSanctuarySeats([
      seat("lay-online", 1, "online"),
      seat("lay-chant", 3, "chant"),
      seat("elder-7", 7, "sit"),
      seat("elder-9", 9, "chant"),
      seat("elder-8", 8, "online"),
      seat("monk-5", 5, "online"),
      seat("monk-6", 6, "chant"),
    ]);
    // Highest elder (level 9) sits centered between level 8 and level 7.
    expect(arranged.elder.map(s => s.userId)).toEqual(["elder-8", "elder-9", "elder-7"]);
    expect(arranged.ordained.map(s => s.userId)).toEqual(["monk-5", "monk-6"]);
    expect(arranged.lay.map(s => s.userId)).toEqual(["lay-chant", "lay-online"]);
  });

  it("tracks 108-bead mala cycles and sutra lookup", () => {
    expect(sutras.length).toBe(4);
    expect(sutraById("niem_phat").targetBeads).toBe(108);
    expect(sutraById(null).id).toBe("bat_nha");
    expect(malaProgress(0, 108)).toMatchObject({ rounds: 0, inRound: 0, completedRound: false });
    expect(malaProgress(108, 108)).toMatchObject({ rounds: 1, inRound: 0, completedRound: true, ratio: 1 });
    expect(malaProgress(115, 108)).toMatchObject({ rounds: 1, inRound: 7, completedRound: false });
  });

  it("grows the Bodhi Wishing Tree across 5 stages and gates silk ribbons by rank", () => {
    expect([0, 4, 5, 19, 20, 49, 50, 149, 150, 500].map(n => treeStageOf(n).stage))
      .toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
    expect(treeGrowthProgress(10)).toMatchObject({ stage: { stage: 2 }, next: { stage: 3 }, remaining: 10 });
    expect(treeGrowthProgress(200)).toMatchObject({ stage: { stage: 5 }, next: null, remaining: 0, ratio: 1 });
    expect(ribbonMeta("red").minLevel).toBe(0);
    expect(ribbonMeta("saffron").minLevel).toBe(5);
    expect(ribbonMeta("gold").minLevel).toBe(7);
    expect(ticketLabel("daily_monk", "day:2026-11-25:1")).toBe("Đặc quyền tu tập hôm nay");
    expect(ticketLabel("level_up", "level:5")).toContain("Sa di");
    expect(ticketLabel("moment_streak", "mstreak:7")).toContain("7");
    expect(ticketLabel("meditation_streak", "sstreak:3")).toContain("3");

    const tickets = [{ source: "level_up" as const, key: "level:2" }, { source: "moment_streak" as const, key: "mstreak:7" }];
    expect(missionStatusOf(false, "level_up", "level:3", tickets)).toBe("locked");
    expect(missionStatusOf(true, "level_up", "level:2", tickets)).toBe("ready");
    expect(missionStatusOf(true, "level_up", "level:1", tickets)).toBe("claimed");
    expect(missionStatusOf(true, "moment_streak", "mstreak:7", tickets)).toBe("ready");
    expect(rankPrivilegeHint(3)).toContain("Pháp danh");
    expect(rankPrivilegeHint(5)).toContain("Cam nghệ");
    expect(rankPrivilegeHint(7)).toContain("Vàng");
    expect(rankPrivilegeHint(2)).toBeNull();
  });

  it("runs a chanting session in SitController and syncs wooden-fish beads on beat and stop", async () => {
    const { sit, repository, advance } = setup();
    sit.setOnScreen(true);
    await sit.start(600, null, { kind: "chant", sutra: "niem_phat" });
    expect(repository.start).toHaveBeenCalledWith("s1", 600, null, { kind: "chant", sutra: "niem_phat" });
    expect(sit.snapshot()).toMatchObject({ phase: "sitting", kind: "chant", sutra: "niem_phat", beads: 0 });

    sit.tapBead();
    sit.tapBead();
    expect(sit.snapshot().beads).toBe(2);
    advance(30_000);
    await vi.waitFor(() => expect(repository.beat).toHaveBeenCalledWith("s1", "focus", 2));

    sit.tapBead();
    await sit.stop();
    expect(repository.beat).toHaveBeenLastCalledWith("s1", "focus", 3);
    expect(repository.end).toHaveBeenCalledWith("s1", "stopped");
  });
});
