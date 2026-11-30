import { describe, expect, it } from "vitest";
import { folded, mentionAt, mentionParts, mentionsIn, nameMatches, withMention } from "./mentions";

const people = [{ id: "1", name: "Nguyễn Đức Anh" }, { id: "2", name: "Dũng" }, { id: "3", name: "Chi" }, { id: "4", name: "Anh Thư" }];

describe("mentions", () => {
  it("finds a name typed without its accents", () => {
    expect(folded("Nguyễn Đức Dũng")).toBe("nguyen duc dung");
    expect(nameMatches(people, "dung").map(person => person.id)).toEqual(["2"]);
    expect(nameMatches(people, "anh").map(person => person.id)).toEqual(["1", "4"]);
    expect(nameMatches(people, "").length).toBe(4);
  });

  it("knows a name is being typed after an @ at the start of a word only", () => {
    expect(mentionAt("Chào @Dũ", 8)).toEqual({ start: 5, query: "Dũ" });
    expect(mentionAt("@", 1)).toEqual({ start: 0, query: "" });
    expect(mentionAt("mail an@gmail", 13)).toBeNull();
    expect(mentionAt("@Chi\nơi", 7)).toBeNull();
    expect(mentionAt("@ Chi", 5)).toBeNull();
    expect(mentionAt("@một hai ba bốn năm", 19)).toBeNull();
  });

  it("puts the chosen name in place of what was typed, and the caret after it", () => {
    expect(withMention("Chào @Dũ nhé", 5, 8, "Dũng")).toEqual({ text: "Chào @Dũng nhé", caret: 11 });
    expect(withMention("@", 0, 1, "mọi người")).toEqual({ text: "@mọi người ", caret: 11 });
  });

  it("sends only the names the words still have, each once", () => {
    const chosen = [{ id: "2", name: "Dũng" }, { id: "3", name: "Chi" }, { id: "2", name: "Dũng" }, { id: null, name: "mọi người" }];
    expect(mentionsIn("@Dũng ơi, @mọi người", chosen)).toEqual([{ id: "2", name: "Dũng" }, { id: null, name: "mọi người" }]);
  });

  it("draws the names apart from the words, the longest name first", () => {
    const names = [{ id: "4", name: "Anh" }, { id: "1", name: "Anh Thư" }];
    expect(mentionParts("Hỏi @Anh Thư và @Anh nhé", names)).toEqual([
      { text: "Hỏi " }, { text: "@Anh Thư", mention: names[1] }, { text: " và " }, { text: "@Anh", mention: names[0] }, { text: " nhé" },
    ]);
    expect(mentionParts("a@b.c", names)).toEqual([{ text: "a@b.c" }]);
    expect(mentionParts("không tên", undefined)).toEqual([{ text: "không tên" }]);
  });
});
