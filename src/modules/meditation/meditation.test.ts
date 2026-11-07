import { describe, expect, it, vi } from "vitest";
import { SitController } from "./application/SitController";
import { breathAt, breathPatterns, clock, liveSeconds, rankLive, type MeditationRepository } from "./domain/Meditation";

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
