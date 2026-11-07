import { describe, expect, it, vi } from "vitest";
import { SitController } from "./application/SitController";
import { breathAt, breathPatterns, clock, haloGlow, levelOf, liveSeconds, meditationName, rankLive, toNextLevel, type MeditationRepository } from "./domain/Meditation";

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
  it("names the level from the total time: Phật tử at an hour, Sa di at ten, Đại đức at a hundred", () => {
    expect([0, 3599, 3600, 35_999, 36_000, 359_999, 360_000].map(levelOf)).toEqual([0, 0, 1, 1, 2, 2, 3]);
    expect(toNextLevel(1800)).toMatchObject({ left: 1800, step: { level: 1 } });
    expect(toNextLevel(3600)).toMatchObject({ left: 32_400, step: { level: 2 } });
    expect(toNextLevel(400_000)).toBeNull();
  });

  it("calls a person by their Dharma name once they have one, with the title at the top level", () => {
    expect(meditationName({ name: "Vy", level: 1, dharmaName: null })).toBe("Vy");
    expect(meditationName({ name: "Vy", level: 2, dharmaName: "Thích Tâm An" })).toBe("Thích Tâm An");
    expect(meditationName({ name: "Vy", level: 3, dharmaName: "Thích Tâm An" })).toBe("Đại đức Thích Tâm An");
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
