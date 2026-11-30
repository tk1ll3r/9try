import { describe, expect, it } from "vitest";
import { forgetPrivateData } from "./privateData";

function store(entries: Record<string, string>) {
  const map = new Map(Object.entries(entries));
  return { map, get length() { return map.size; }, key: (index: number) => [...map.keys()][index] ?? null, removeItem: (key: string) => void map.delete(key) };
}

describe("signing out", () => {
  it("removes the person's photos, addresses, drafts and recent names, and keeps the device's own choices", async () => {
    const local = store({
      "gnouht-file:moments:a/b.jpg": "{}", "gnouht-chat-draft:c1": "hẹn 7h", "gnouht-chat-outbox:c1": "[{\"id\":\"m1\",\"body\":\"gửi lúc mất mạng\"}]", "gnouht-moment-viewers": "[]", "gnouht-event-recent": "[]",
      "gnouht-feed-seen:u1": "x", "gnouht-thumb-checked:u1": "1763700000000", "gnouht-theme": "dark", "gnouht-calendar-view": "week", "gnouht-language": "en",
    });
    const names = ["gnouht-photos-v1", "gnouht-photos-v2", "gnouht-static-v2", "workbox-precache-v2"];
    const deleted: string[] = [];
    await forgetPrivateData(local, { keys: async () => names, delete: async name => { deleted.push(name); return true; } });
    expect([...local.map.keys()].sort()).toEqual(["gnouht-calendar-view", "gnouht-language", "gnouht-theme"]);
    expect(deleted).toEqual(["gnouht-photos-v1", "gnouht-photos-v2"]);
  });
});
