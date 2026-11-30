import { expect, test, type Page } from "@playwright/test";
import { kha, signIn, user } from "./signedIn";

const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const minutesAgo = (count: number) => new Date(Date.now() - count * 60_000).toISOString();
const track = "4cOdK2wGLETKBW3PvgPWqT";
const cover = "https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e02baf89eb11ec7c657805d2da0";

interface Row { [key: string]: any }
const post = (id: string, author: string, name: string, body: string, ago: number, extra: Row = {}): Row => ({
  id, author_id: author, author_name: name, body, photo_path: null, photo_width: null, photo_height: null, music: null,
  created_at: minutesAgo(ago), reactions: {}, my_reaction: null, comment_count: 0, ...extra,
});

/** A server that keeps a feed the way the database would, and records what the app asks of it. */
async function feedServer(page: Page, posts: Row[]) {
  const state = { posts, comments: [] as Row[], calls: [] as { name: string; body: Row }[], uploads: [] as string[], removed: [] as string[], spotify: [] as string[], players: 0 };
  await page.route("**/rest/v1/**", route => {
    const request = route.request(); const path = new URL(request.url()).pathname.replace(/^.*\/rest\/v1/, "");
    const body = (request.method() === "POST" ? request.postDataJSON() ?? {} : {}) as Row; const name = path.slice(5);
    if (path === "/profiles") return route.fulfill({ json: { id: user.id, display_name: "Vy", username: "vy", bio: "", timezone: "Asia/Ho_Chi_Minh", birthday: null, avatar_url: null } });
    if (path === "/rpc/list_friend_connections") return route.fulfill({ json: [{ user_id: kha, display_name: "Kha", username: "kha", avatar_url: null, status: "accepted", direction: "incoming", created_at: "2026-01-01T00:00:00Z" }] });
    if (path === "/rpc/list_visible_activity_modes") return route.fulfill({ json: [{ user_id: kha, mode: "coffee", updated_at: minutesAgo(5), expires_at: new Date(Date.now() + 3_600_000).toISOString(), mode_label: null, mode_icon: null, mode_color: null }] });
    if (!path.startsWith("/rpc/")) return route.fulfill({ json: [] });
    const newest = () => [...state.posts].sort((a, b) => b.created_at.localeCompare(a.created_at));
    if (name === "list_feed") return route.fulfill({ json: newest().filter(item => !body.p_before_created_at || item.created_at < body.p_before_created_at).slice(0, body.p_limit) });
    if (name === "get_feed_post") { const found = state.posts.filter(item => item.id === body.p_id); return found.length ? route.fulfill({ json: found }) : route.fulfill({ status: 400, json: { code: "P0001", message: "post not found" } }); }
    if (name === "list_feed_comments") return route.fulfill({ json: state.comments.filter(item => item.post_id === body.p_post_id) });
    if (["post_to_feed", "react_to_feed_post", "comment_on_feed_post", "delete_feed_post", "delete_feed_comment"].includes(name)) state.calls.push({ name, body });
    const target = state.posts.find(item => item.id === (name === "comment_on_feed_post" ? body.p_post_id : body.p_id));
    if (name === "post_to_feed") state.posts.push(post(body.p_id, user.id, "Vy", body.p_body, 0, {
      music: body.p_music, ...(body.p_photo_width ? { photo_path: `${user.id}/${body.p_id}.jpg`, photo_width: body.p_photo_width, photo_height: body.p_photo_height } : {}),
    }));
    if (name === "react_to_feed_post" && target) Object.assign(target, { my_reaction: body.p_reaction, reactions: body.p_reaction ? { [body.p_reaction]: 1 } : {} });
    if (name === "comment_on_feed_post" && target) { state.comments.push({ id: body.p_id, post_id: body.p_post_id, author_id: user.id, author_name: "Vy", body: body.p_body, created_at: minutesAgo(0) }); target.comment_count++; }
    if (name === "delete_feed_comment") { const gone = state.comments.find(item => item.id === body.p_id); state.comments = state.comments.filter(item => item !== gone); const under = state.posts.find(item => item.id === gone?.post_id); if (under) under.comment_count--; }
    if (name === "delete_feed_post") { state.posts = state.posts.filter(item => item !== target); return route.fulfill({ json: target?.photo_path ?? null }); }
    return route.fulfill({ json: null });
  });
  await page.route("**/storage/v1/object/**", route => {
    const request = route.request(); const path = decodeURIComponent(new URL(request.url()).pathname.replace(/^.*\/storage\/v1\/object\//, ""));
    if (request.method() === "GET") return route.fulfill({ body: pixel, contentType: "image/png" });
    if (path === "sign/feed") return route.fulfill({ json: (request.postDataJSON() as { paths: string[] }).paths.map(item => ({ path: item, signedURL: `/object/sign/feed/${item}?token=t`, error: null })) });
    if (request.method() === "DELETE") { state.removed.push(...(request.postDataJSON() as { prefixes: string[] }).prefixes); return route.fulfill({ json: [] }); }
    state.uploads.push(path);
    return route.fulfill({ json: { Key: path, Id: "file" } });
  });
  // Spotify: its public description of a link, its cover images and its player. Nothing leaves the test.
  await page.route("https://open.spotify.com/oembed**", route => {
    const asked = new URL(route.request().url()).searchParams.get("url") ?? "";
    state.spotify.push(asked);
    return route.fulfill({ json: { title: "Never Gonna Give You Up", thumbnail_url: cover, iframe_url: `https://open.spotify.com/embed/track/${track}?utm_source=oembed` }, headers: { "access-control-allow-origin": "*" } });
  });
  await page.route("https://*.spotifycdn.com/**", route => route.fulfill({ body: pixel, contentType: "image/png" }));
  await page.route("https://open.spotify.com/embed/**", route => { state.players++; return route.fulfill({ body: "<!doctype html><title>player</title><p>player</p>", contentType: "text/html" }); });
  await page.route("**/api/music/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/hot")) return route.fulfill({ json: { tracks: [{ id: "3881984701", title: "Coming Up Roses", artist: "Harry Styles", cover: null }] } });
    return route.fulfill({ json: { tracks: [] } });
  });
  return state;
}
const named = (state: { calls: { name: string; body: Row }[] }, name: string) => state.calls.filter(call => call.name === name).map(call => call.body);
const card = (page: Page, who: string) => page.getByRole("article", { name: `Bài viết của ${who}` });

test("the Home feed: read what friends shared, react, comment, and listen only when asked", async ({ page }) => {
  await signIn(page);
  const server = await feedServer(page, [
    post("p1", kha, "Kha", "Cà phê sáng nay ngon quá", 12, { reactions: { heart: 2, laugh: 1 }, comment_count: 0 }),
    post("p2", kha, "Kha", "Bài này hợp trời mưa", 50, { music: { provider: "spotify", kind: "track", id: track, title: "Never Gonna Give You Up", cover } }),
    post("p3", kha, "Kha", "", 90, { photo_path: `${kha}/p3.jpg`, photo_width: 1080, photo_height: 1350 }),
  ]);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Mọi người đang làm gì?" })).toBeVisible();
  // A friend's mode is a row above the feed: the name and what they are doing.
  const people = page.getByRole("region", { name: "Mọi người" });
  await expect(people.getByRole("listitem")).toHaveText([/Kha.*Cà phê/]);
  await expect(people.getByRole("link", { name: "Nhắn tin cho Kha" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Bảng tin" }).getByRole("article")).toHaveCount(3);
  const first = card(page, "Kha").first();
  await expect(first).toContainText("Cà phê sáng nay ngon quá");
  await expect(first.getByLabel("3 lượt cảm xúc")).toBeVisible();

  // One tap gives a heart, shown at once; the smile opens the six signs, and another one replaces it.
  await first.getByRole("button", { name: "Thả tim" }).click();
  await expect(first.getByRole("button", { name: "Bỏ cảm xúc: Tim" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => named(server, "react_to_feed_post")).toEqual([{ p_id: "p1", p_reaction: "heart" }]);
  await first.getByRole("button", { name: "Chọn cảm xúc" }).click();
  await first.getByRole("group", { name: "Thả cảm xúc" }).getByRole("button", { name: "Ngạc nhiên" }).click();
  await expect(first.getByRole("button", { name: "Bỏ cảm xúc: Ngạc nhiên" })).toBeVisible();
  await expect(first.getByRole("group", { name: "Thả cảm xúc" })).toHaveCount(0);
  await first.getByRole("button", { name: "Bỏ cảm xúc: Ngạc nhiên" }).click();
  await expect(first.getByRole("button", { name: "Thả tim" })).toBeVisible();
  await expect.poll(() => named(server, "react_to_feed_post").map(call => call.p_reaction)).toEqual(["heart", "wow", null]);

  // A comment is on screen at once and sent once.
  await first.getByRole("button", { name: "Bình luận" }).click();
  await expect(first.getByText("Chưa có bình luận. Viết lời đầu tiên.")).toBeVisible();
  await first.getByLabel("Viết bình luận").fill("Quán nào vậy?");
  await first.getByRole("button", { name: "Gửi bình luận" }).click();
  await expect(first.getByRole("region", { name: "Bình luận" }).getByText("Quán nào vậy?")).toBeVisible();
  await expect(first.getByText("1 bình luận")).toBeVisible();
  expect(named(server, "comment_on_feed_post").map(call => [call.p_post_id, call.p_body])).toEqual([["p1", "Quán nào vậy?"]]);
  await first.getByRole("button", { name: "Xóa bình luận của Vy" }).click();
  await page.getByRole("alertdialog", { name: "Xóa bình luận?" }).getByRole("button", { name: "Xóa bình luận" }).click();
  await expect(first.getByText("Quán nào vậy?")).toHaveCount(0);

  // Music is a still card. Spotify's player is loaded only when the reader asks to listen.
  const song = card(page, "Kha").nth(1);
  await expect(song.getByText("Never Gonna Give You Up")).toBeVisible();
  await expect(song.getByRole("link", { name: "Mở trong Spotify" })).toHaveAttribute("href", `https://open.spotify.com/track/${track}`);
  expect(server.players).toBe(0);
  await song.getByRole("button", { name: "Nghe: Never Gonna Give You Up" }).click();
  await expect(song.locator("iframe")).toHaveAttribute("src", `https://open.spotify.com/embed/track/${track}?utm_source=generator`);

  // A photo keeps its shape and opens full screen.
  const photo = card(page, "Kha").nth(2);
  await photo.getByRole("button", { name: "Mở ảnh của Kha" }).click();
  await expect(page.getByRole("dialog", { name: "Ảnh của Kha" })).toBeVisible();
  await page.getByRole("button", { name: "Đóng ảnh" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("the Home feed: post words, a photo and a Spotify link; a refused post comes back into the box; one's own post can be removed", async ({ page }) => {
  await signIn(page);
  const server = await feedServer(page, []);
  await page.goto("/");
  await expect(page.getByText("Bảng tin còn trống")).toBeVisible();
  const box = page.getByRole("form", { name: "Viết bài" });
  await expect(box.getByRole("button", { name: "Đăng" })).toBeDisabled();

  // Words and a photo. The photo is made smaller on the device and uploaded under the person's id.
  await box.getByLabel("Nội dung bài viết").fill("Chiều nay ở thư viện");
  await box.locator("input[type=file]").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: pixel });
  await expect(box.getByAltText("Ảnh sắp đăng")).toBeVisible();
  await box.getByRole("button", { name: "Đăng" }).click();
  const mine = card(page, "bạn");
  await expect(mine).toContainText("Chiều nay ở thư viện");
  await expect(box.getByLabel("Nội dung bài viết")).toHaveValue("");
  await expect.poll(() => named(server, "post_to_feed").length).toBe(1);
  const sent = named(server, "post_to_feed")[0];
  expect(sent.p_body).toBe("Chiều nay ở thư viện");
  expect(sent.p_photo_width).toBe(1);
  expect(server.uploads).toEqual([`feed/${user.id}/${sent.p_id}.jpg`]);

  // A Spotify link pasted into the words becomes the music; the words keep the rest.
  await box.getByLabel("Nội dung bài viết").fill(`Nghe đi https://open.spotify.com/intl-vi/track/${track}?si=abc`);
  await expect(box.getByText("Never Gonna Give You Up")).toBeVisible();
  await expect(box.getByLabel("Nội dung bài viết")).toHaveValue("Nghe đi");
  expect(server.spotify).toEqual([`https://open.spotify.com/track/${track}`]);
  await box.getByRole("button", { name: "Đăng" }).click();
  await expect(mine).toHaveCount(2);
  await expect.poll(() => named(server, "post_to_feed").length).toBe(2);
  expect(named(server, "post_to_feed")[1].p_music).toEqual({ provider: "spotify", kind: "track", id: track, title: "Never Gonna Give You Up", cover });

  // The music button opens the current TikTok shelf. A Spotify link is the second path, behind its own button.
  await box.getByRole("button", { name: "Nhạc" }).click();
  await expect(box.getByRole("list", { name: "TikTok mới" })).toBeVisible();
  await box.getByRole("button", { name: /Coming Up Roses/ }).click();
  await expect(box.getByRole("button", { name: "Bỏ nhạc" })).toBeVisible();
  await box.getByRole("button", { name: "Bỏ nhạc" }).click();
  await box.getByRole("button", { name: "Nhạc" }).click();
  await box.getByRole("button", { name: "Hoặc dán link Spotify" }).click();
  await box.getByLabel("Liên kết Spotify").fill("https://example.com/not-spotify");
  await box.getByRole("button", { name: "Thêm" }).click();
  await expect(box.getByRole("alert")).toContainText("Không tìm thấy trên Spotify");
  await box.getByLabel("Liên kết Spotify").fill(`spotify:track:${track}`);
  await expect(box.getByRole("button", { name: "Bỏ nhạc" })).toBeVisible();
  await box.getByRole("button", { name: "Bỏ nhạc" }).click();

  // The server refuses a post: it leaves the feed again, and its words are back in the box with the reason.
  await page.route("**/rest/v1/rpc/post_to_feed", route => route.fulfill({ status: 400, json: { code: "P0001", message: "too many posts" } }), { times: 1 });
  await box.getByLabel("Nội dung bài viết").fill("Bài thứ ba mươi mốt");
  await box.getByRole("button", { name: "Đăng" }).click();
  await expect(box.getByRole("alert")).toBeVisible();
  await expect(box.getByLabel("Nội dung bài viết")).toHaveValue("Bài thứ ba mươi mốt");
  await expect(mine).toHaveCount(2);

  // Removing one's own post asks first, then removes the post and the file of its photo.
  const withPhoto = mine.filter({ hasText: "Chiều nay ở thư viện" });
  await withPhoto.getByLabel("Thao tác với bài viết").click();
  await withPhoto.getByRole("button", { name: "Xóa bài viết" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Xóa bài viết" }).click();
  await expect(mine).toHaveCount(1);
  await expect.poll(() => server.removed).toEqual([`${user.id}/${sent.p_id}.jpg`]);
});

test("a notification about a post opens that post with its comments; a post that is gone says so", async ({ page }) => {
  await signIn(page);
  const server = await feedServer(page, [post("11111111-2222-4222-8222-222222222222", user.id, "Vy", "Ai đi chạy bộ không?", 30, { comment_count: 1 })]);
  server.comments.push({ id: "c1", post_id: "11111111-2222-4222-8222-222222222222", author_id: kha, author_name: "Kha", body: "Mình đi!", created_at: minutesAgo(5) });
  await page.goto("/feed/11111111-2222-4222-8222-222222222222");
  await expect(page.getByRole("heading", { name: "Bài viết" })).toBeVisible();
  await expect(card(page, "bạn")).toContainText("Ai đi chạy bộ không?");
  await expect(page.getByRole("region", { name: "Bình luận" }).getByText("Mình đi!")).toBeVisible();
  // The author of the post may remove a comment under it.
  await expect(page.getByRole("button", { name: "Xóa bình luận của Kha" })).toBeVisible();
  await page.goto("/feed/99999999-2222-4222-8222-222222222222");
  await expect(page.getByText("Không mở được bài viết này.")).toBeVisible();
  await page.getByRole("link", { name: "Về Bảng tin" }).last().click();
  await expect(page).toHaveURL(/\/$/);
});

test("navigation on a phone: Mode first, a photo button in the middle, Thiền reached from Mode, no habits or notes", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await feedServer(page, [post("p1", kha, "Kha", "Cà phê sáng nay ngon quá", 12, { reactions: { heart: 2 } }),
    post("p2", kha, "Kha", "Bài này hợp trời mưa", 50, { music: { provider: "spotify", kind: "track", id: track, title: "Never Gonna Give You Up", cover } })]);
  await page.goto("/");
  const bar = page.getByRole("navigation", { name: "Điều hướng chính" }).last();
  await expect(bar.getByRole("link")).toHaveText(["Mode", "Lịch", "Trò chuyện", "Menu"]);
  await expect(bar.getByRole("link", { name: "Mode" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Mọi người đang làm gì?" })).toBeVisible();
  // Mode has no strip of tabs: the screen links to everyone's board and to the photos itself.
  await expect(page.getByRole("navigation", { name: "Trong màn này" })).toHaveCount(0);
  await expect(card(page, "Kha").first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("home-mobile.png") });

  await page.getByRole("link", { name: /Xem tất cả bạn bè/ }).click();
  await expect(page).toHaveURL(/\/mode$/);
  await expect(page.getByRole("heading", { name: "Tất cả bạn bè" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Trong màn này" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Về Mode" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("button", { name: /Chụp/ })).toHaveCount(0);
  // The camera of the bar opens the camera (a file chooser here) at once, with no form before it.
  const chooser = page.waitForEvent("filechooser");
  await bar.getByRole("button", { name: "Chụp ảnh và đăng khoảnh khắc" }).click();
  expect((await chooser).isMultiple()).toBe(false);
  await expect(page.getByRole("dialog", { name: "Đăng ảnh" })).toHaveCount(0);
  await expect(page).toHaveURL(/\/mode$/);
  await page.screenshot({ path: testInfo.outputPath("mode-mobile.png") });
  await page.goto("/");
  await page.locator(".page-slot").getByRole("link", { name: "Thiền" }).click();
  await expect(page).toHaveURL(/\/meditate$/);
  // Thiền is reached through Mode and the Menu, so the Menu is the lit tab.
  await expect(bar.getByRole("link", { name: "Menu" })).toHaveAttribute("aria-current", "true");

  // The removed screens lead home, and the Menu does not list them.
  for (const gone of ["/habits", "/notes"]) { await page.goto(gone); await expect(page).toHaveURL(/\/$/); }
  await page.goto("/menu");
  await expect(page.locator(".page-slot").getByRole("link", { name: "Thiền" })).toBeVisible();
  for (const name of ["Thói quen", "Ghi chú"]) await expect(page.locator(".page-slot").getByRole("link", { name })).toHaveCount(0);
});

test("pins: anyone pins a post to the top of their own feed; an admin pins one for everyone and takes down someone's post", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const server = await feedServer(page, [post("p1", kha, "Kha", "Họp lớp tối nay lúc 7 giờ", 30), post("p2", kha, "Kha", "Quảng cáo bán hàng", 10)]);
  const pins = { everyone: new Set<string>(), me: new Set<string>() };
  await page.route("**/rest/v1/rpc/my_features", route => route.fulfill({ json: ["app_admin"] }));
  await page.route("**/rest/v1/rpc/list_feed_pins", route => route.fulfill({ json: server.posts.filter(item => pins.everyone.has(item.id) || pins.me.has(item.id))
    .map(item => ({ ...item, for_everyone: pins.everyone.has(item.id), for_me: pins.me.has(item.id), pinned_at: new Date().toISOString() })) }));
  await page.route("**/rest/v1/rpc/pin_feed_post", route => {
    const body = route.request().postDataJSON() as Row;
    server.calls.push({ name: "pin_feed_post", body });
    const set = body.p_for_everyone ? pins.everyone : pins.me;
    if (body.p_pinned) set.add(body.p_id); else set.delete(body.p_id);
    return route.fulfill({ json: null });
  });
  await page.goto("/");
  const meeting = page.getByRole("article").filter({ hasText: "Họp lớp tối nay" });
  await meeting.getByLabel("Thao tác với bài viết").click();
  await meeting.getByRole("button", { name: "Ghim lên đầu bảng tin của tôi" }).click();
  await expect.poll(() => server.calls.filter(call => call.name === "pin_feed_post").map(call => call.body)).toEqual([{ p_id: "p1", p_for_everyone: false, p_pinned: true }]);
  const pinned = page.getByRole("region", { name: "Bài đã ghim" });
  await expect(pinned.getByRole("article")).toHaveCount(1);
  await expect(pinned.getByText("Đã ghim")).toBeVisible();
  // It stands once, at the top, not again further down.
  await expect(page.getByRole("article").filter({ hasText: "Họp lớp tối nay" })).toHaveCount(1);

  await pinned.getByLabel("Thao tác với bài viết").click();
  await pinned.getByRole("button", { name: "Ghim cho mọi người" }).click();
  await expect(pinned.getByText("Ghim chung")).toBeVisible();

  const advert = page.getByRole("article").filter({ hasText: "Quảng cáo bán hàng" });
  await advert.getByLabel("Thao tác với bài viết").click();
  await advert.getByRole("button", { name: "Gỡ bài viết" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Gỡ bài viết" }).click();
  await expect.poll(() => server.calls.filter(call => call.name === "delete_feed_post").map(call => call.body.p_id)).toEqual(["p2"]);
  await expect(page.getByRole("article").filter({ hasText: "Quảng cáo bán hàng" })).toHaveCount(0);
});
