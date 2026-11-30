import { describe, expect, it, vi } from "vitest";
import { holdReload, reloadHeld, whenSettled } from "./inFlight";

describe("work on its way", () => {
  it("holds a reload until every piece of work is done, and says when it is", () => {
    const settled = vi.fn();
    const stop = whenSettled(settled);
    const upload = holdReload(), message = holdReload();
    expect(reloadHeld()).toBe(true);
    upload();
    upload();
    expect(reloadHeld()).toBe(true);
    expect(settled).not.toHaveBeenCalled();
    message();
    expect(reloadHeld()).toBe(false);
    expect(settled).toHaveBeenCalledTimes(1);
    stop();
    holdReload()();
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it("lets a request that never answers hold the update for two minutes at most", () => {
    vi.useFakeTimers();
    const hung = holdReload();
    expect(reloadHeld()).toBe(true);
    vi.advanceTimersByTime(119_000);
    expect(reloadHeld()).toBe(true);
    vi.advanceTimersByTime(2_000);
    expect(reloadHeld()).toBe(false);
    hung();
    vi.useRealTimers();
  });
});
