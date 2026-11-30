import { describe, expect, it } from "vitest";
import { recapDue, recapWeek, recapWorthShowing, type WeekRecap } from "./domain/Week";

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
    const empty: WeekRecap = { from: "", to: "", moments: 0, momentDays: 0, streak: 0, practiceSeconds: 0, messages: 0, posts: 0, reactions: 0 };
    expect(recapWorthShowing(empty)).toBe(false);
    expect(recapWorthShowing({ ...empty, messages: 1 })).toBe(true);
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
