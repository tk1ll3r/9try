import { describe, expect, it } from "vitest";
import { payloadFor, payloadLimit, sendToDevices, urgencyOf } from "./pushQueue.ts";

describe("a push's payload", () => {
  it("puts the sender's face in a message's push when it fits, never with a private preview, and never at the cost of the push", () => {
    const face = "data:image/jpeg;base64," + "A".repeat(2000);
    const item = { title: "Kha", body: "Tối nay đi không?", url: "/chat/c1", tag: "chat:c1:u2", private: false, category: "chat_message", icon: face };
    expect(JSON.parse(payloadFor(item, "vi"))).toEqual({ title: "Kha", body: "Tối nay đi không?", url: "/chat/c1", tag: "chat:c1:u2", kind: "chat_message", icon: face });
    expect(JSON.parse(payloadFor({ ...item, private: true }, "vi"))).not.toHaveProperty("icon");
    expect(JSON.parse(payloadFor({ ...item, icon: "https://example.com/a.png" }, "vi"))).not.toHaveProperty("icon");
    const long = { ...item, body: "ừ".repeat(160), icon: "data:image/jpeg;base64," + "A".repeat(2990) };
    const sent = payloadFor(long, "vi");
    expect(new TextEncoder().encode(sent).length).toBeLessThanOrEqual(payloadLimit);
    expect(JSON.parse(sent).body).toBe("ừ".repeat(160));
  });
});

describe("how soon a push is handed over", () => {
  it("wakes a sleeping phone for everything but a friend's new post and the meditation board", async () => {
    for (const kind of ["chat_message", "chat_mention", "friend_request", "meetup_invite", "upcoming_event", "personal_reminder",
      "event_shared", "event_changed", "feed_comment", "feed_reaction", "moment", "friend_mode", "expenses", "group", "tournament_coin", undefined]) expect(urgencyOf(kind)).toBe("high");
    for (const kind of ["feed_post", "meditation", "public_chat"]) expect(urgencyOf(kind)).toBe("normal");
    const asked: unknown[] = [];
    const device = { id: "d", endpoint: "https://fcm.googleapis.com/fcm/send/d", p256dh: "k", auth: "a", language: "vi" as const };
    await sendToDevices({ title: "An", body: "Alo", url: "/chat/c1", tag: "chat:c1:u2", private: false, category: "chat_message" }, [device], async (_device, _payload, options) => { asked.push(options); return { status: 201 }; });
    expect(asked).toEqual([{ urgency: "high" }]);
  });
});
