// TEMPORARY: pictures of the home screen for a look by eye. Removed before the work is handed over.
import { test, type Page } from "@playwright/test";
import { kha, signIn, user } from "./signedIn";

const out = process.env.SHOTS_DIR ?? "test-results";
const lan = "33333333-2222-4222-8222-222222222222";
const minh = "44444444-2222-4222-8222-222222222222";
const friend = (userId: string, name: string) => ({ user_id: userId, display_name: name, username: name.toLowerCase(), avatar_url: null, status: "accepted", direction: "incoming", created_at: "2026-01-01T00:00:00Z" });
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const soon = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
// A small picture with some colour, so the frame is not a blank box.
const picture = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7a1c4"/><stop offset="1" stop-color="#7b5cd6"/></linearGradient></defs><rect width="1080" height="1350" fill="url(#g)"/><circle cx="760" cy="380" r="170" fill="#fff5" /></svg>`;

async function server(page: Page, withMode: boolean) {
  await page.route("**/rest/v1/**", route => {
    const request = route.request(); const path = new URL(request.url()).pathname.replace(/^.*\/rest\/v1/, "");
    if (path === "/profiles") return route.fulfill({ json: { id: user.id, display_name: "Vy", username: "vy", bio: "", timezone: "Asia/Ho_Chi_Minh", birthday: null, avatar_url: null } });
    if (path === "/rpc/list_friend_connections") return route.fulfill({ json: [friend(kha, "Kha"), friend(lan, "Lan"), friend(minh, "Minh")] });
    if (path === "/rpc/list_visible_activity_modes") return route.fulfill({ json: [
      { user_id: kha, mode: "coffee", updated_at: ago(5), expires_at: soon(60) },
      { user_id: lan, mode: "study", updated_at: ago(20), expires_at: soon(90) },
      ...(withMode ? [{ user_id: user.id, mode: "coffee", updated_at: ago(10), expires_at: soon(80) }] : []),
    ] });
    if (path === "/rpc/list_moments") return route.fulfill({ json: [
      { id: "aaaaaaaa-2222-4222-8222-222222222222", owner_id: kha, owner_name: "Kha", owner_avatar_url: null, path: `${kha}/a.jpg`, mode: "coffee", caption: "Cà phê sáng nay", width: 1080, height: 1350,
        created_at: ago(12), expires_at: soon(1400), audience: "friends", seen: false, my_reaction: null, views: null, reactions: null },
    ] });
    if (path === "/rpc/list_feed") return route.fulfill({ json: [
      { id: "b1111111-2222-4222-8222-222222222222", author_id: lan, author_name: "Lan", body: "Hôm nay trời đẹp quá, ai đi dạo không?", photo_path: null, photo_width: null, photo_height: null, music: null,
        created_at: ago(3), posted_at: ago(3), edited_at: ago(2), reactions: { heart: 2, laugh: 1 }, my_reaction: "heart", comment_count: 2, repost_id: null, reposter_id: null, reposter_name: null, mine_repost: false },
      { id: "b2222222-2222-4222-8222-222222222222", author_id: kha, author_name: "Kha", body: "Bài này nghe hoài không chán", photo_path: null, photo_width: null, photo_height: null,
        music: { provider: "deezer", kind: "track", id: "3881984701", title: "Coming Up Roses", artist: "Harry Styles", cover: null },
        created_at: ago(40), posted_at: ago(2000), edited_at: null, reactions: {}, my_reaction: null, comment_count: 0, repost_id: "c1111111-2222-4222-8222-222222222222", reposter_id: minh, reposter_name: "Minh", mine_repost: false },
      { id: "b3333333-2222-4222-8222-222222222222", author_id: user.id, author_name: "Vy", body: "Một dòng của mình", photo_path: null, photo_width: null, photo_height: null, music: null,
        created_at: ago(300), posted_at: ago(300), edited_at: null, reactions: { like: 1 }, my_reaction: null, comment_count: 0, repost_id: null, reposter_id: null, reposter_name: null, mine_repost: false },
    ] });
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

for (const [name, width, height] of [["phone", 390, 844], ["narrow", 320, 640], ["desktop", 1280, 900]] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test(`home ${name} ${scheme}`, async ({ page }) => {
      test.skip(scheme === "dark" && name === "narrow", "one scheme is enough for the narrow width");
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await signIn(page);
      await page.addInitScript(([id]) => { localStorage.setItem(`gnouht-feed-seen:${id}`, String(Date.now() - 30 * 60_000)); }, [user.id]);
      await server(page, name !== "narrow");
      await page.goto("/");
      await page.getByRole("article", { name: "Bài viết của Lan" }).waitFor();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${out}/home-${name}-${scheme}-top.png` });
      await page.screenshot({ path: `${out}/home-${name}-${scheme}-full.png`, fullPage: true });
      if (name === "desktop" && scheme === "light") {
        await page.mouse.wheel(0, 700);
        await page.waitForTimeout(300);
        await page.screenshot({ path: `${out}/home-${name}-${scheme}-scrolled.png` });
        await page.goto("/mode");
        await page.getByRole("heading", { name: "Tất cả bạn bè" }).waitFor();
        await page.screenshot({ path: `${out}/board-${name}-${scheme}.png` });
      }
      if (name === "phone" && scheme === "light") {
        await page.goto("/mode");
        await page.getByRole("heading", { name: "Tất cả bạn bè" }).waitFor();
        await page.screenshot({ path: `${out}/board-${name}-${scheme}.png` });
      }
    });
  }
}
