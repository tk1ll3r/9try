// Pictures of the main screens and the console, both themes, phone and desktop, for reviewing a change of
// look by eye (used for the 2026-11-18 redesign). Not a test of behaviour.
// Run: E2E_PREVIEW=1 STYLE=block SHOTS_DIR=design-system/9try/review npx playwright test e2e/zz-design-shots.spec.ts
import { test, type Page } from "@playwright/test";
import { mockCryptoGateway } from "./cryptoFixtures";
import { kha, signIn, user } from "./signedIn";

const style = process.env.STYLE === "block" ? "block" : "classic";
const out = `${process.env.SHOTS_DIR ?? "test-results/design"}/${style}`;
const lan = "33333333-2222-4222-8222-222222222222";
const minh = "44444444-2222-4222-8222-222222222222";
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const soon = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const friend = (userId: string, name: string) => ({ user_id: userId, display_name: name, username: name.toLowerCase(), avatar_url: null, status: "accepted", direction: "incoming", created_at: "2026-01-01T00:00:00Z" });
const picture = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7a1c4"/><stop offset="1" stop-color="#7b5cd6"/></linearGradient></defs><rect width="1080" height="1350" fill="url(#g)"/></svg>`;
const today = (hour: number, minute = 0) => { const at = new Date(); at.setHours(hour, minute, 0, 0); return at.toISOString(); };
const event = (id: string, title: string, start: string, end: string, category: string, place: string | null = null) => ({
  id, owner_id: user.id, title, event_kind: "timed", start_at: start, end_at: end, all_day_start: null, all_day_end_exclusive: null, timezone: "Asia/Ho_Chi_Minh",
  visibility: "only_me", recurrence_rule: null, recurrence_until: null, calendar_event_exceptions: [], category, place,
});
const message = (id: string, sender: string, name: string, body: string, minutes: number) => ({
  id, sender_id: sender, sender_name: name, body, created_at: ago(minutes), reply_to: null, reactions: {}, my_reaction: null, edited: false, deleted: false,
  kind: "text", attachments: null, ref_path: null, ref_title: null, has_text: true,
});
const messages = [
  message("m1", kha, "Kha", "Chiều nay học nhóm không?", 40), message("m2", user.id, "Vy", "Ok, 3h ở thư viện nhé", 38),
  message("m3", kha, "Kha", "Nhớ mang laptop 💻", 37), message("m4", user.id, "Vy", "Chốt!", 2),
];

async function server(page: Page) {
  await page.route("**/rest/v1/**", route => {
    const request = route.request(); const path = new URL(request.url()).pathname.replace(/^.*\/rest\/v1/, ""); const name = path.slice(5);
    if (path === "/profiles") return route.fulfill({ json: { id: user.id, display_name: "Vy", username: "vy", bio: "", timezone: "Asia/Ho_Chi_Minh", birthday: null, avatar_url: null } });
    if (path === "/rpc/my_features") return route.fulfill({ json: ["app_admin", "crypto_admin"] });
    if (path === "/rpc/list_friend_connections") return route.fulfill({ json: [friend(kha, "Kha"), friend(lan, "Lan"), friend(minh, "Minh")] });
    if (path === "/rpc/list_visible_activity_modes") return route.fulfill({ json: [
      { user_id: kha, mode: "coffee", updated_at: ago(5), expires_at: soon(60) }, { user_id: lan, mode: "study", updated_at: ago(20), expires_at: soon(90) },
      { user_id: user.id, mode: "coffee", updated_at: ago(10), expires_at: soon(80) },
    ] });
    if (path === "/rpc/list_moments") return route.fulfill({ json: [{ id: "aaaaaaaa-2222-4222-8222-222222222222", owner_id: kha, owner_name: "Kha", owner_avatar_url: null, path: `${kha}/a.jpg`, mode: "coffee", caption: "Cà phê sáng nay", width: 1080, height: 1350,
      created_at: ago(12), expires_at: soon(1400), audience: "friends", seen: false, my_reaction: null, views: null, reactions: null }] });
    if (path === "/rpc/list_feed") return route.fulfill({ json: [
      { id: "b1111111-2222-4222-8222-222222222222", author_id: lan, author_name: "Lan", body: "Hôm nay trời đẹp quá, ai đi dạo không?", photo_path: null, photo_width: null, photo_height: null, music: null,
        created_at: ago(3), posted_at: ago(3), edited_at: null, reactions: { heart: 2, laugh: 1 }, my_reaction: "heart", comment_count: 2, repost_id: null, reposter_id: null, reposter_name: null, mine_repost: false },
      { id: "b2222222-2222-4222-8222-222222222222", author_id: kha, author_name: "Kha", body: "Ảnh cà phê sáng", photo_path: `${kha}/p.jpg`, photo_width: 1080, photo_height: 1350, music: null,
        created_at: ago(40), posted_at: ago(40), edited_at: null, reactions: {}, my_reaction: null, comment_count: 0, repost_id: null, reposter_id: null, reposter_name: null, mine_repost: false },
    ] });
    if (path === "/calendar_events") return route.fulfill({ json: [
      event("e1", "Cấu trúc dữ liệu", today(7, 30), today(9, 45), "class", "B1.02"), event("e2", "Học nhóm", today(15), today(17), "event", "Thư viện"),
      event("e3", "Chạy bộ", today(18, 30), today(19, 15), "activity"),
    ] });
    if (path === "/rpc/list_conversations") return route.fulfill({ json: [{ id: "c1", kind: "direct", title: "Kha", other_user_id: kha, group_id: null, last_message_at: ago(2), last_message_body: "Chốt!", unread_count: 1, recent_messages: 4,
      closes_at: null, closed: false, source_kind: null, source_id: null, owner_id: null, muted: false, muted_until: null }] });
    if (path === "/rpc/list_messages") return route.fulfill({ json: [...messages].reverse() });
    if (path === "/rpc/list_conversation_reads") return route.fulfill({ json: [{ user_id: kha, display_name: "Kha", avatar_url: null, last_read_at: ago(1) }] });
    if (name === "list_friend_presence") return route.fulfill({ json: [{ user_id: kha, state: "active", last_active_at: null }, { user_id: lan, state: "active", last_active_at: null }] });
    if (name === "meditation_current") return route.fulfill({ json: null });
    if (name === "get_meditation_profile") return route.fulfill({ json: { today_seconds: 600, week_seconds: 3600, total_seconds: 30_000, sessions: 9, streak: 3, rank_today: 2, badges: ["first_sit"], on_board: true, level: 1, dharma_name: null } });
    if (name === "list_meditation_room") return route.fulfill({ json: [{ user_id: lan, display_name: "Lan", avatar_url: null, state: "focus", started_at: ago(2), live_since: ago(2), credited_seconds: 120, planned_seconds: 1200, is_me: false, server_now: ago(0), level: 2, dharma_name: "Thích Tâm An" }] });
    return route.fulfill({ json: [] });
  });
  await page.route("**/storage/v1/object/**", route => {
    const request = route.request();
    if (request.method() === "GET") return route.fulfill({ body: picture, contentType: "image/svg+xml" });
    const paths = (request.postDataJSON() as { paths?: string[] } | null)?.paths ?? [];
    const bucket = new URL(request.url()).pathname.split("/sign/")[1] ?? "moments";
    return route.fulfill({ json: paths.map(item => ({ path: item, signedURL: `/object/sign/${bucket}/${item}?token=t`, error: null })) });
  });
}

const screens: [string, string][] = [
  ["home", "/"], ["mode", "/mode"], ["calendar", "/calendar"], ["chat", "/chat"], ["thread", "/chat/c1"], ["menu", "/menu"],
  ["relationships", "/me/relationships"], ["meditate", "/meditate"],
  ["crypto-overview", "/crypto"], ["crypto-detections", "/crypto/detections"], ["crypto-review", "/crypto/review"],
  ["crypto-requests", "/crypto/requests"], ["crypto-audit", "/crypto/audit"], ["admin-overview", "/admin"],
];

for (const [device, width, height] of [["phone", 390, 844], ["desktop", 1280, 800], ["desktop-wide", 1440, 900]] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test(`${style} ${device} ${scheme}`, async ({ page }) => {
      test.setTimeout(180_000);
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await page.addInitScript(([chosen, id]) => {
        localStorage.setItem("gnouht-style", chosen);
        localStorage.setItem(`gnouht-feed-seen:${id}`, String(Date.now() - 30 * 60_000));
      }, [style, user.id]);
      await signIn(page);
      await server(page);
      await mockCryptoGateway(page);
      const batch = device === "desktop-wide"
        ? screens.filter(([name]) => name === "crypto-overview" || name === "crypto-detections" || name === "crypto-review" || name === "admin-overview")
        : screens;
      for (const [name, path] of batch) {
        await page.goto(path);
        await page.locator("h1").first().waitFor({ timeout: 15_000 }).catch(() => undefined);
        await page.waitForTimeout(900);
        await page.screenshot({ path: `${out}/${name}-${device}-${scheme}.png`, fullPage: device === "phone" || name === "crypto-overview" ? false : true });
      }
    });

    if (device !== "desktop-wide") {
      test(`${style} ${device} ${scheme} landing`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
        await page.addInitScript(chosen => localStorage.setItem("gnouht-style", chosen), style);
        await page.route("**/auth/v1/**", route => route.fulfill({ status: 401, json: {} }));
        await page.route("**/rest/v1/**", route => route.fulfill({ json: [] }));
        await page.goto("/");
        await page.waitForTimeout(1200);
        await page.screenshot({ path: `${out}/landing-${device}-${scheme}.png` });
      });
    }
  }
}
