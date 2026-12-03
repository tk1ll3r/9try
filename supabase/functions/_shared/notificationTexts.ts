// What the database writes into a notification, and how to say it in each language.
//
// The SQL functions under supabase/migrations write notifications in Vietnamese. This file is the
// one place that knows their English. The web app shows the inbox through it and the push worker
// writes each push through it, in the language of the device it goes to. It has no imports, so
// both can load it. A text that is not listed here is something a person wrote (the name of a
// meetup, of an event) and is shown as it is.

export type Language = "vi" | "en";

/** The texts that are written the same way every time. */
export const fixedTexts: Readonly<Record<string, string>> = {
  // The public channel's name (0096) and the start of a game of Ma sói (0097).
  "Kênh chung": "Public channel",
  "Ván Ma sói đã bắt đầu": "Your Werewolf game has started",
  "Admin đã gỡ một bài viết của bạn": "An admin took down one of your posts",
  "Lời mời kết bạn": "Friend requests",
  "Có người muốn kết nối với bạn.": "Someone wants to connect with you.",
  "Đã kết bạn": "You are friends now",
  "Hai bạn đã có thể lên kế hoạch cùng nhau.": "You two can plan together now.",
  "Lời mời đã được chấp nhận": "Your request was accepted",
  "Hai bạn đã kết nối.": "You two are connected.",
  "Có bạn mới qua liên kết": "A new friend through your link",
  "Một người vừa dùng liên kết kết bạn của bạn.": "Someone has just used your friend link.",
  "Lời mời hoạt động": "Meetup invites",
  "Hoạt động có thay đổi": "A meetup has changed",
  "Đã chốt thời gian": "The time is confirmed",
  "Hoạt động đã hủy": "A meetup was cancelled",
  "Cập nhật tham gia": "Answers to invites",
  "Mở bản đồ nếu bạn muốn chia sẻ vị trí.": "Open the map if you want to share your location.",
  "Nhắc việc": "Reminder",
  "Bạn có một việc sắp tới.": "You have something coming up.",
  "Bạn chọn chia sẻ lúc bận, cả tên sự kiện, hoặc từ chối.": "You choose to share busy times, event names too, or to decline.",
  "Mở để xem lịch trong những ngày được chia sẻ.": "Open to see the schedule on the shared days.",
  "Bạn có thể hỏi lại sau một tuần.": "You can ask again in a week.",
  "Thông báo thử": "Test notification",
  "Thiết bị này nhận được thông báo đẩy của Gnouht.": "This device receives push notifications from Gnouht.",
  "Bạn có thông báo mới.": "You have a new notification.",
  "Góp ý mới": "New feedback",
  "Phản hồi góp ý từ Gnouht Together": "Reply to your feedback from Gnouht Together",
  // The 7-day challenge (0122).
  "Thử thách 7 ngày bắt đầu": "The 7-day challenge starts",
  "Mỗi ngày một khoảnh khắc và 10 phút thiền hay tập trung, cùng bạn bè.": "One moment and 10 minutes of meditation or focus each day, with your friends.",
  // The week in numbers (0121).
  "Tuần qua của bạn": "Your week",
  "Xem lại tuần này và chia sẻ với bạn bè.": "Look back at your week and share it with friends.",
  // Reports of content (0119), for the admins.
  "Báo cáo nội dung mới": "New content report",
  "Một tin nhắn ở Kênh chung bị báo cáo.": "A message in the public channel was reported.",
  "Một điều ước bị báo cáo.": "A wish was reported.",
  "Một bài viết bị báo cáo.": "A post was reported.",
  "Yêu cầu nạp xu": "Top-up requests",
  "Đã cộng xu": "Coins added",
  "Yêu cầu xu đã đóng": "Coin request closed",
  "Admin đã từ chối yêu cầu nhận xu.": "The admin declined your coin request.",
  "Bảng vinh danh thiền": "Meditation hall of fame",
  // The one line the database writes for a message without words of its own, in the list of conversations and in a quoted reply.
  "Tin nhắn đã thu hồi": "This message was unsent",
  "Đã gửi ảnh": "Sent a photo",
  "Đã chia sẻ một mục": "Shared something",
  "Đã đăng một tấm ảnh": "Posted a photo",
  "Đã cập nhật ảnh nhóm": "Updated the group photo",
  "Đã gỡ ảnh nhóm": "Removed the group photo",
};

/** What the database calls someone with neither a nickname nor a name of their own (0034; "Người dùng" before 0107). */
const nameless: Readonly<Record<string, string>> = { "Một người bạn": "A friend", "Người dùng": "User" };
/** A person's name in `language`: as they wrote it, except the database's word for someone without one. */
export function personName(name: string, language: Language): string {
  return language === "en" && name in nameless ? nameless[name] : name;
}

/** The texts that carry a name, a title or a time. `$1` (and `$2`) are those parts. */
const patterned: readonly [vietnamese: RegExp, english: string][] = [
  [/^Tin nhắn mới · (.+)$/s, "New message · $1"],
  // Someone named in a group's or a room's chat (0107).
  [/^(.+) nhắc đến bạn trong (.+)$/s, "$1 mentioned you in $2"],
  [/^Ảnh mới · (.+)$/s, "New photo · $1"],
  // Groups (0100, 0108): someone added to a group, and the line the group's chat shows for it.
  [/^(.+) đã thêm bạn vào nhóm (.+)$/s, "$1 added you to the group $2"],
  [/^Đã thêm (.+) vào nhóm$/s, "Added $1 to the group"],
  [/^Đã đổi tên nhóm thành “(.+)” và cập nhật ảnh nhóm$/s, "Renamed the group to “$1” and updated the group photo"],
  [/^Đã đổi tên nhóm thành “(.+)”$/s, "Renamed the group to “$1”"],
  [/^(.+) mời bạn vào sổ chi tiêu$/s, "$1 invited you to an expense book"],
  [/^(.+) đã vào sổ chi tiêu$/s, "$1 joined the expense book"],
  [/^(.+) mở sổ chi tiêu cho nhóm$/s, "$1 opened an expense book for the group"],
  [/^(.+) ghi một khoản trả lại$/s, "$1 recorded a repayment"],
  [/^(.+) thả cảm xúc vào ảnh của bạn$/s, "$1 reacted to your photo"],
  [/^(.+) đã đăng lại ảnh của bạn$/s, "$1 reposted your photo"],
  [/^(.+) đã đăng lại bài viết của bạn$/s, "$1 reposted your post"],
  [/^(.+) thả cảm xúc vào bài viết của bạn$/s, "$1 reacted to your post"],
  [/^(.+) bình luận bài viết của bạn$/s, "$1 commented on your post"],
  [/^(.+) vừa đăng bài$/s, "$1 just posted"],
  [/^(.+) vừa tham gia Gnouht Together$/s, "$1 just joined Gnouht Together"],
  [/^(.+) trả lời bình luận của bạn$/s, "$1 replied to your comment"],
  [/^(.+) muốn biết bạn đang ở đâu$/s, "$1 wants to know where you are"],
  [/^Bạn đang gần (.+)$/s, "You're near $1"],
  [/^Cả hai đang ở trong phạm vi khoảng (\d+) m\.$/s, "You're both within about $1 m."],
  [/^(.+) muốn xem lịch của bạn$/s, "$1 wants to see your schedule"],
  [/^(.+) đã chia sẻ lịch với bạn$/s, "$1 shared their schedule with you"],
  [/^(.+) chưa chia sẻ lịch với bạn$/s, "$1 has not shared their schedule with you"],
  [/^(.+) vừa bật mode$/s, "$1 turned a mode on"],
  [/^(.+) mở thảo luận$/s, "$1 opened a discussion"],
  [/^(.+) chia sẻ một sự kiện với bạn$/s, "$1 shared an event with you"],
  [/^(.+) đã đổi một sự kiện$/s, "$1 changed an event"],
  [/^Sắp diễn ra: (.+)$/s, "Coming up: $1"],
  [/^(.+) muốn nhận (\d+) xu$/s, "$1 asks for $2 coins"],
  [/^Hạng (\d) tuần qua với (\d+) phút thiền$/s, "Number $1 last week with $2 minutes of meditation"],
  [/^Hạng (\d) tháng qua với (\d+) phút thiền$/s, "Number $1 last month with $2 minutes of meditation"],
  [/^(.+) đã gửi bạn (\d+) xu$/s, "$1 sent you $2 coins"],
  [/^(.+) gửi bạn (\d+) xu$/s, "$1 sent you $2 coins"],
  [/^(.+) xin bạn (\d+) xu$/s, "$1 asks you for $2 coins"],
  [/^(.+) chưa đồng ý cho xu$/s, "$1 declined to give coins"],
  [/^Admin đã trừ (\d+) xu khỏi ví hội thao\.$/s, "The admin took $1 coins from your tournament wallet."],
  [/^Admin đã cộng (\d+) xu vào ví hội thao\.$/s, "The admin added $1 coins to your tournament wallet."],
  [/^Bắt đầu lúc (\d{2}:\d{2})$/, "Starts at $1"],
  // A season of the 7-day challenge opened for a later day (0123).
  [/^Thử thách 7 ngày bắt đầu ngày (\d{1,2}\/\d{1,2})$/, "The 7-day challenge starts on $1"],
];

/**
 * The activities by their key, in both languages. The database stores the key only, and writes
 * "mode:<key>" where a notification names an activity. The app's own list is in
 * src/modules/presence/presentation/modes.ts; a test keeps the two the same.
 */
export const activityNames: Readonly<Record<string, readonly [vietnamese: string, english: string]>> = {
  free: ["Đang rảnh", "Free now"],
  busy: ["Đang bận", "Busy"],
  studying: ["Học bài", "Studying"],
  school: ["Đi học", "In class"],
  working: ["Làm việc", "Working"],
  coffee: ["Cà phê", "Coffee"],
  eating: ["Ăn uống", "Eating"],
  drinks: ["Nhậu", "Drinks"],
  hangout: ["Đi chơi", "Out and about"],
  shopping: ["Mua sắm", "Shopping"],
  gaming: ["Chơi game", "Gaming"],
  billiards: ["Chơi Bi a", "Billiards"],
  movie: ["Xem phim", "Watching a film"],
  music: ["Nghe nhạc", "Listening to music"],
  reading: ["Đọc sách", "Reading"],
  workout: ["Tập thể dục", "Working out"],
  sport: ["Chơi thể thao", "Playing sport"],
  moving: ["Đang di chuyển", "On the way"],
  sleeping: ["Ngủ", "Sleeping"],
  meditating: ["Đang thiền", "Meditating"],
};
const otherActivity = ["Đang làm việc khác", "Doing something else"] as const;

/** A notification's title or text in `language`. */
export function localize(text: string, language: Language): string {
  const mode = /^mode:([a-z0-9_]+)$/.exec(text);
  if (mode) return (activityNames[mode[1]] ?? otherActivity)[language === "en" ? 1 : 0];
  if (language === "vi") return text;
  if (text in fixedTexts) return fixedTexts[text];
  for (const [vietnamese, english] of patterned) {
    const found = vietnamese.exec(text);
    // A function, so that a "$" in someone's name is not read as a place to fill.
    if (found) return english.replace(/\$(\d)/g, (_, part: string) => found[Number(part)] ?? "");
  }
  return text;
}

/** The kinds of notification about a message (0107, and Kênh chung's since 0120): their texts are what someone wrote. */
const chatKinds = new Set(["chat_message", "chat_mention", "public_chat"]);
/** What the database writes in place of a message's words: a photo, a card, a message taken back, a group's photo. */
const messageStandIns = new Set(["Đã gửi ảnh", "Đã chia sẻ một mục", "Tin nhắn đã thu hồi", "Đã đăng một tấm ảnh"]);
/** The lines the app itself writes into a group's chat (0100) that carry names. */
const appLines: readonly [RegExp, string][] = [[/^Đã thêm (.+) vào nhóm$/s, "Added $1 to the group"]];
/** One line of a message's notification in English when the app wrote it; null when a person did. */
function appLine(text: string): string | null {
  if (messageStandIns.has(text)) return fixedTexts[text] ?? text;
  for (const [vietnamese, english] of appLines) {
    const found = vietnamese.exec(text);
    if (found) return english.replace(/\$(\d)/g, (_, part: string) => found[Number(part)] ?? "");
  }
  return null;
}

/**
 * A notification's title or text in `language`, knowing its kind. A message's notification carries a name and what
 * someone wrote, which are never put through the sentences above ("Bạn đang gần trường" is a message, not an alert):
 * only the app's own words are, the line that stands for a photo or a card ("Bình: Đã gửi ảnh"), the title of a
 * mention, and the title of a notification written before 0107 ("Tin nhắn mới · Kha").
 */
export function localizeFor(text: string, language: Language, category: string | undefined, part: "title" | "body"): string {
  if (!category || !chatKinds.has(category)) return localize(text, language);
  // A room opened on a mode is named by the activity's key ("mode:coffee"): its name, in either language.
  if (part === "title") text = text.replace(/mode:[a-z0-9_]+$/, key => localize(key, language));
  if (language === "vi") return text;
  if (part === "title") return category === "chat_mention" || category === "public_chat" || /^Tin nhắn mới · /.test(text) ? localize(text, language) : personName(text, language);
  const whole = appLine(text);
  if (whole !== null) return whole;
  const said = /^(.+?): (.+)$/s.exec(text);
  const line = said ? appLine(said[2]) : null;
  return said && line !== null ? `${said[1]}: ${line}` : text;
}

export interface PushText {
  title: string;
  body: string;
}

/**
 * What a push says on a device. With a private preview it says only that something arrived: the
 * lock screen then shows no name and no message.
 */
export function pushText(item: { title: string; body: string; private: boolean; category?: string }, language: Language): PushText {
  if (item.private) return { title: "Gnouht Together", body: localize("Bạn có thông báo mới.", language) };
  return { title: localizeFor(item.title, language, item.category, "title"), body: localizeFor(item.body, language, item.category, "body") };
}

/**
 * Where a push may lead: a plain path inside the app, or the inbox. A push is text from a server; a
 * link in it is followed only when it cannot leave the app. The service worker has the same rule.
 */
export function safeUrl(url: unknown): string {
  return typeof url === "string" && /^\/[A-Za-z0-9_\-/]*$/.test(url) && !url.includes("//") ? url : "/notifications";
}
