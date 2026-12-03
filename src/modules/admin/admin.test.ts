import { describe, expect, it } from "vitest";
import { actionArgs, change, movingAverage, periodOf, shadeOf, ticks, toCsv } from "./domain/Admin";

describe("the admin's numbers", () => {
  it("move by a share of themselves for a count, by points for a rate", () => {
    expect(change(12, 10)).toEqual({ value: 20, direction: "up" });
    expect(change(8, 10)).toEqual({ value: -20, direction: "down" });
    expect(change(62, 57, true)).toEqual({ value: 5, direction: "up" });
    expect(change(10, 10)).toEqual({ value: 0, direction: "flat" });
  });
  it("have nothing to compare with before a period was counted", () => {
    expect(change(5, null)).toEqual({ value: null, direction: "flat" });
    expect(change(5, 0)).toEqual({ value: null, direction: "up" });
    expect(change(null, 3)).toEqual({ value: null, direction: "flat" });
  });
  it("are drawn on round steps from zero", () => {
    expect(ticks(17)).toEqual([0, 5, 10, 15, 20]);
    expect(ticks(740)).toEqual([0, 200, 400, 600, 800]);
    expect(ticks(3, 2)).toEqual([0, 2, 4]);
    expect(ticks(0)).toEqual([0, 1]);
  });
  it("average the last seven days known, and say nothing before any is known", () => {
    expect(movingAverage([null, null, 3, 5, 7], 2)).toEqual([null, null, 3, 4, 6]);
    expect(movingAverage([1, 2, 3, 4, 5, 6, 7, 8])).toEqual([1, 1.5, 2, 2.5, 3, 3.5, 4, 5]);
  });
  it("shade a cell lighter for less and darkest for the most, and leave nothing blank", () => {
    expect(shadeOf(0, 10, 7)).toBe(0);
    expect(shadeOf(10, 10, 7)).toBe(6);
    expect(shadeOf(1, 10, 7)).toBe(1);
    expect(shadeOf(null, 10, 7)).toBeNull();
  });
  it("go into a CSV that keeps commas, quotes and lines inside their cell", () => {
    expect(toCsv([["Tên", "Số"], ["Bình, An", 3], ['Câu "trích"', null]])).toBe('Tên,Số\r\n"Bình, An",3\r\n"Câu ""trích""",');
  });
  it("read the period from the address, 30 days unless 7 or 90 is asked for", () => {
    expect([periodOf("7"), periodOf("90"), periodOf(null), periodOf("14")]).toEqual([7, 90, 30, 30]);
  });
  it("send each account action with the arguments the server takes", () => {
    expect(actionArgs({ action: "account.suspend", hours: 24 })).toEqual({ hours: 24 });
    expect(actionArgs({ action: "profile.update", displayName: "Bình", username: "binh", bio: "" })).toEqual({ display_name: "Bình", username: "binh", bio: "" });
    expect(actionArgs({ action: "feature.grant", feature: "app_admin" })).toEqual({ feature: "app_admin" });
    expect(actionArgs({ action: "role.grant", role: "crypto_admin" })).toEqual({ role: "crypto_admin" });
    expect(actionArgs({ action: "role.revoke", role: "security_auditor" })).toEqual({ role: "security_auditor" });
    expect(actionArgs({ action: "friend.add", otherId: "u2" })).toEqual({ other_id: "u2" });
    expect(actionArgs({ action: "friend.remove", otherId: "u2" })).toEqual({ other_id: "u2" });
    expect(actionArgs({ action: "relationship.remove", otherId: "u2" })).toEqual({ other_id: "u2" });
    expect(actionArgs({ action: "block.remove", otherId: "u2" })).toEqual({ other_id: "u2" });
    expect(actionArgs({ action: "post.delete", postId: "p1" })).toEqual({ post_id: "p1" });
    expect(actionArgs({ action: "comment.delete", commentId: "c1" })).toEqual({ comment_id: "c1" });
    expect(actionArgs({ action: "moment.delete", momentId: "m1" })).toEqual({ moment_id: "m1" });
    expect(actionArgs({ action: "account.sign_out" })).toEqual({});
  });
});
