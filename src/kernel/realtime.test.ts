import { describe, expect, it } from "vitest";
import { queriesForRealtimeEvent } from "./realtime";

describe("realtime refresh", () => {
  it("reloads the moment list and the streak, and leaves signed photo addresses alone", () => {
    expect(queriesForRealtimeEvent("moments")).toEqual([
      { queryKey: ["moments"], exact: true },
      { queryKey: ["moments", "streaks"] },
      { queryKey: ["moments", "archive"] },
      { queryKey: ["moments", "group"] },
    ]);
  });
  it("reloads unread counts and pins, marks messages old for the open thread to read its newest page, and leaves photo addresses alone", () => {
    const keys = queriesForRealtimeEvent("chat").map(item => item.queryKey.join("/"));
    expect(keys).toEqual(["chat/conversations", "chat/messages", "chat/reads", "chat/pins", "chat/nicknames", "chat/people"]);
    expect(queriesForRealtimeEvent("chat").filter(item => item.refetchType === "none").map(item => item.queryKey.join("/"))).toEqual(["chat/messages"]);
  });
  it("reloads only the unread counts when the reader read a conversation on another screen", () => {
    expect(queriesForRealtimeEvent("chat-read")).toEqual([{ queryKey: ["chat", "conversations"] }]);
  });
  it("reloads the feed's posts, an open post, open comments and an open list of who reacted, and leaves photo addresses and the last look alone", () => {
    const keys = queriesForRealtimeEvent("feed").map(item => item.queryKey.join("/"));
    expect(keys).toEqual(["feed/posts", "feed/post", "feed/comments", "feed/reactors"]);
    // The posts are read a newest page at a time by the screen that holds them (useFeedPages).
    expect(queriesForRealtimeEvent("feed")[0]).toEqual({ queryKey: ["feed", "posts"], refetchType: "none" });
  });
  it("reloads what a friendship or a group change names, and ignores an unknown event", () => {
    expect(queriesForRealtimeEvent("friends").map(item => item.queryKey[0])).toEqual(["friends"]);
    expect(queriesForRealtimeEvent("groups").map(item => item.queryKey[0])).toEqual(["groups"]);
    expect(queriesForRealtimeEvent("relationship-streaks")).toEqual([
      { queryKey: ["friends", "shared-relationships"], exact: true },
    ]);
    expect(queriesForRealtimeEvent("typing")).toEqual([]);
  });
});
