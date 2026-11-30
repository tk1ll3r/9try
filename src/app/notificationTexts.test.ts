import { describe, expect, it } from "vitest";
import { activityNames, fixedTexts, localize, localizeFor, personName, pushText, safeUrl } from "../../supabase/functions/_shared/notificationTexts";
import { en } from "../kernel/locales/en";
import { vietnamDay } from "../kernel/activeDay";
import { choices } from "../modules/presence/presentation/modes";

// The table of what the database writes into notifications is shared by the inbox and the push worker.
describe("notification texts", () => {
  it("names every activity of the app the way the app names it, in both languages", () => {
    expect(Object.keys(activityNames).sort()).toEqual(choices.map(choice => choice.id).sort());
    for (const choice of choices) expect(activityNames[choice.id]).toEqual([choice.label, en[choice.label]]);
  });
  it("says a text of the app the same way the app's own dictionary does", () => {
    const shared = Object.entries(fixedTexts).filter(([text]) => text in en);
    expect(shared.length).toBeGreaterThan(0);
    for (const [text, english] of shared) expect(english).toBe(en[text]);
  });
  it("leaves Vietnamese as written, and turns the key of an activity into its name", () => {
    expect(localize("Lời mời kết bạn", "vi")).toBe("Lời mời kết bạn");
    expect(localize("mode:coffee", "vi")).toBe("Cà phê");
    expect(localize("mode:coffee", "en")).toBe("Coffee");
    expect(localize("mode:something_newer", "en")).toBe("Doing something else");
    expect(localize("mode:custom_47492c3a50994119859f77e20ec4d039", "vi")).toBe("Đang làm việc khác");
    expect(localize("mode:custom_47492c3a50994119859f77e20ec4d039", "en")).toBe("Doing something else");
  });
  it("puts names and times into the English sentence, and leaves what a person wrote alone", () => {
    expect(localize("Tin nhắn mới · Nhóm đồ án", "en")).toBe("New message · Nhóm đồ án");
    expect(localize("Kha vừa bật mode", "en")).toBe("Kha turned a mode on");
    expect(localize("Sắp diễn ra: Ăn tối", "en")).toBe("Coming up: Ăn tối");
    expect(localize("Bắt đầu lúc 18:30", "en")).toBe("Starts at 18:30");
    expect(localize("An $1 & $& muốn xem lịch của bạn", "en")).toBe("An $1 & $& wants to see your schedule");
    expect(localize("Ăn tối cuối tuần", "en")).toBe("Ăn tối cuối tuần");
    expect(localize("An $2 muốn nhận 500 xu", "en")).toBe("An $2 asks for 500 coins");
    expect(localize("Admin đã cộng 500 xu vào ví hội thao.", "en")).toBe("The admin added 500 coins to your tournament wallet.");
    expect(localize("Lan xin bạn 20 xu", "en")).toBe("Lan asks you for 20 coins");
    expect(localize("Lan đã gửi bạn 20 xu", "en")).toBe("Lan sent you 20 coins");
    expect(localize("Bình thả cảm xúc vào bài viết của bạn", "en")).toBe("Bình reacted to your post");
    expect(localize("Bình đã đăng lại ảnh của bạn", "en")).toBe("Bình reposted your photo");
    expect(localize("Bình đã đăng lại bài viết của bạn", "en")).toBe("Bình reposted your post");
    expect(localize("Bình vừa đăng bài", "en")).toBe("Bình just posted");
    expect(localize("Đã đăng một tấm ảnh", "en")).toBe("Posted a photo");
    expect(localize("Bình bình luận bài viết của bạn", "en")).toBe("Bình commented on your post");
    expect(localize("Bình trả lời bình luận của bạn", "en")).toBe("Bình replied to your comment");
    expect(localize("Bình đã thêm bạn vào nhóm Lớp 12A", "en")).toBe("Bình added you to the group Lớp 12A");
    expect(localize("Đã thêm Lan, Minh vào nhóm", "en")).toBe("Added Lan, Minh to the group");
  });
  it("hides who and what on the lock screen when the person asked for that", () => {
    const item = { title: "Tin nhắn mới · Kha", body: "", private: true };
    expect(pushText(item, "en")).toEqual({ title: "Gnouht Together", body: "You have a new notification." });
    expect(pushText({ ...item, private: false }, "en")).toEqual({ title: "New message · Kha", body: "" });
    expect(pushText({ title: "Kha vừa bật mode", body: "mode:free", private: false }, "vi")).toEqual({ title: "Kha vừa bật mode", body: "Đang rảnh" });
  });
  it("never translates what someone wrote in a message, only the lines the app writes for it (0107)", () => {
    expect(localizeFor("Bạn đang gần trường", "en", "chat_message", "body")).toBe("Bạn đang gần trường");
    expect(localizeFor("Kha: Bạn đang gần trường", "en", "chat_message", "body")).toBe("Kha: Bạn đang gần trường");
    expect(localizeFor("Đã gửi ảnh", "en", "chat_message", "body")).toBe("Sent a photo");
    expect(localizeFor("Kha: Đã gửi ảnh", "en", "chat_message", "body")).toBe("Kha: Sent a photo");
    expect(localizeFor("An: Đã đăng một tấm ảnh", "en", "chat_message", "body")).toBe("An: Posted a photo");
    expect(localizeFor("An: Đã thêm Lan, Minh vào nhóm", "en", "chat_message", "body")).toBe("An: Added Lan, Minh to the group");
    // A title is a name (a person, a group), except a mention's and one written before 0107.
    expect(localizeFor("Nhắc việc", "en", "chat_message", "title")).toBe("Nhắc việc");
    expect(localizeFor("Tin nhắn mới · Kha", "en", "chat_message", "title")).toBe("New message · Kha");
    expect(localizeFor("Kha nhắc đến bạn trong Lớp KTPM", "en", "chat_mention", "title")).toBe("Kha mentioned you in Lớp KTPM");
    expect(localizeFor("Kha: Đã gửi ảnh", "vi", "chat_message", "body")).toBe("Kha: Đã gửi ảnh");
    // A room opened on a mode is named by the activity (0037 names it by its key).
    expect(localizeFor("mode:coffee", "vi", "chat_message", "title")).toBe("Cà phê");
    expect(localizeFor("mode:coffee", "en", "chat_message", "title")).toBe("Coffee");
    expect(localizeFor("An nhắc đến bạn trong mode:studying", "vi", "chat_mention", "title")).toBe("An nhắc đến bạn trong Học bài");
    expect(localizeFor("An nhắc đến bạn trong mode:studying", "en", "chat_mention", "title")).toBe("An mentioned you in Studying");
    expect(localizeFor("Lớp mode:coffee nhé", "vi", "chat_message", "body")).toBe("Lớp mode:coffee nhé");
    // Someone without a name of their own is "A friend" on an English screen; a real name stays as written.
    expect(localizeFor("Một người bạn", "en", "chat_message", "title")).toBe("A friend");
    expect(localizeFor("Một người bạn", "vi", "chat_message", "title")).toBe("Một người bạn");
    expect(personName("Người dùng", "en")).toBe("User");
    expect(personName("Nhắc việc", "en")).toBe("Nhắc việc");
    // Other kinds as before.
    expect(localizeFor("Bình vừa đăng bài", "en", "feed_post", "title")).toBe("Bình just posted");
  });
  it("lets a push lead only to a plain path inside the app", () => {
    for (const url of ["/", "/chat/abc-123", "/meetups/22222222-2222-4222-8222-222222222222", "/calendar/shared/x", "/moments/22222222-2222-4222-8222-222222222222/33333333-2222-4222-8222-222222222222", "/mode", "/feed/22222222-2222-4222-8222-222222222222"]) expect(safeUrl(url)).toBe(url);
    for (const url of ["https://evil.example", "//evil.example", "/a//b", "/chat?next=//evil.example", "javascript:alert(1)", "/a\\b", "", null, 5, undefined]) expect(safeUrl(url)).toBe("/notifications");
  });
  it("says who joined the app, in the language of the device (0120)", () => {
    expect(localize("Duy vừa tham gia Gnouht Together", "en")).toBe("Duy just joined Gnouht Together");
    expect(localize("Kênh chung", "en")).toBe("Public channel");
  });
  it("counts the days in Vietnam's time, as the admin reads them", () => {
    expect(vietnamDay(new Date("2026-11-30T17:30:00Z"))).toBe("2026-12-01");
    expect(vietnamDay(new Date("2026-11-30T16:30:00Z"))).toBe("2026-11-30");
  });
  it("reads a line of Kênh chung as a message: its name translated, what someone wrote left alone (0123)", () => {
    const line = (body: string) => pushText({ title: "Kênh chung", body, private: false, category: "public_chat" }, "en");
    expect(line("Bình: Tin nhắn đã thu hồi")).toEqual({ title: "Public channel", body: "Bình: This message was unsent" });
    expect(line("Bình: Đã gửi ảnh")).toEqual({ title: "Public channel", body: "Bình: Sent a photo" });
    // Words someone wrote that happen to look like a line of the app stay as written.
    expect(line("Sắp diễn ra: tiệc lớp")).toEqual({ title: "Public channel", body: "Sắp diễn ra: tiệc lớp" });
  });
  it("says the day a season of the challenge starts (0123)", () => {
    expect(localize("Thử thách 7 ngày bắt đầu ngày 3/12", "en")).toBe("The 7-day challenge starts on 3/12");
    expect(localize("Thử thách 7 ngày bắt đầu", "en")).toBe("The 7-day challenge starts");
  });
});
