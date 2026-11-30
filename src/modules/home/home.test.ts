import { describe, expect, it } from "vitest";
import { favouritePhoto, headlineStat, otherStats, recapDue, recapWeek, recapWorthShowing, weekRange, type WeekPhoto, type WeekRecap } from "./domain/Week";

describe("the week's card on Mode", () => {
  it("shows from Sunday 18:00 to the end of Monday, on the person's clock", () => {
    expect(recapDue(new Date(2026, 10, 29, 17, 59))).toBe(false); // Sunday afternoon
    expect(recapDue(new Date(2026, 10, 29, 18, 0))).toBe(true);
    expect(recapDue(new Date(2026, 10, 30, 23, 59))).toBe(true); // Monday night
    expect(recapDue(new Date(2026, 11, 1, 0, 0))).toBe(false); // Tuesday
  });
  it("is put away for its own week: Sunday and Monday are the same week", () => {
    expect(recapWeek(new Date(2026, 10, 29, 20))).toBe("2026-11-29");
    expect(recapWeek(new Date(2026, 10, 30, 9))).toBe("2026-11-29");
  });
  it("stays away for a week where nothing happened", () => {
    expect(recapWorthShowing(empty)).toBe(false);
    expect(recapWorthShowing({ ...empty, messages: 1 })).toBe(true);
  });
});

const empty: WeekRecap = { from: "", to: "", moments: 0, momentDays: 0, streak: 0, practiceSeconds: 0, messages: 0, posts: 0, reactions: 0, photos: [] };
const photo = (id: string, reactions: number): WeekPhoto => ({ id, path: `u/${id}.jpg`, width: 1080, height: 1350, caption: "", createdAt: "", reactions });

describe("the week's picture", () => {
  it("starts with the most loved photo, the newest of those (the list is newest first)", () => {
    expect(favouritePhoto([])).toBeNull();
    expect(favouritePhoto([photo("new", 0), photo("old", 0)])?.id).toBe("new");
    expect(favouritePhoto([photo("new", 1), photo("mid", 3), photo("old", 3)])?.id).toBe("mid");
  });
  it("leads with photos, then quiet minutes, then reactions, then messages", () => {
    expect(headlineStat({ ...empty, moments: 4, practiceSeconds: 600 })).toBe("moments");
    expect(headlineStat({ ...empty, practiceSeconds: 600, reactions: 3 })).toBe("practice");
    expect(headlineStat({ ...empty, practiceSeconds: 30, reactions: 3 })).toBe("reactions");
    expect(headlineStat({ ...empty, messages: 2 })).toBe("messages");
    expect(headlineStat(empty)).toBeNull();
  });
  it("lists up to three others, never a zero and never the one it leads with", () => {
    const week = { ...empty, moments: 12, momentDays: 5, practiceSeconds: 5100, reactions: 34, messages: 80 };
    expect(otherStats(week, "moments")).toEqual(["momentDays", "practice", "reactions"]);
    expect(otherStats({ ...empty, practiceSeconds: 600, messages: 2 }, "practice")).toEqual(["messages"]);
  });
  it("names the week by its days, across two months too", () => {
    expect(weekRange("2026-11-23", "2026-11-29")).toBe("23–29/11");
    expect(weekRange("2026-11-28", "2026-12-04")).toBe("28/11–4/12");
    expect(weekRange("", "")).toBe("");
  });
});

import { SupabaseHomeRepository } from "./infrastructure/SupabaseHomeRepository";

describe("the challenge as the server gives it", () => {
  const repository = (data: unknown, error: unknown = null) => new SupabaseHomeRepository({ rpc: async () => ({ data, error }) } as never);
  it("is nothing when no season is on, also from a server or a stand-in that answers with an empty list", async () => {
    expect(await repository(null).challenge()).toBeNull();
    expect(await repository([]).challenge()).toBeNull();
    expect(await repository(null, { code: "PGRST202", message: "not found" }).challenge()).toBeNull();
  });
  it("reads a season with its days and the friends in it", async () => {
    const status = await repository({ id: "s1", title: "Thử thách", starts_on: "2026-12-01", days: 7, today: "2026-12-02", upcoming: false, done: 1, badge: false,
      mine: [{ day: "2026-12-01", moment: true, practice: true }], friends: [{ user_id: "u2", name: "Kha", avatar: null, done: 2 }] }).challenge();
    expect(status).toMatchObject({ id: "s1", done: 1, mine: [{ day: "2026-12-01", moment: true, practice: true }], friends: [{ userId: "u2", name: "Kha", done: 2 }] });
  });
});
