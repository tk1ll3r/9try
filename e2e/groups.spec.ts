import { expect, test, type Page } from "@playwright/test";
import { kha, signIn, user } from "./signedIn";

const lan = "33333333-2222-4222-8222-222222222222";
const minh = "44444444-2222-4222-8222-222222222222";
const group = "66666666-2222-4222-8222-222222222222";
const shot = "77777777-2222-4222-8222-222222222222";
const fits = (page: Page) => expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
const friend = (userId: string, name: string) => ({ user_id: userId, display_name: name, username: name.toLowerCase(), avatar_url: null, status: "accepted", direction: "incoming", created_at: "2026-01-01T00:00:00Z" });
const member = (userId: string, name: string, role: string) => ({ user_id: userId, display_name: name, username: name.toLowerCase(), avatar_url: null, role, joined_at: "2026-01-01T00:00:00Z" });
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
interface Row { [key: string]: unknown }

/** One group, owned by Vy, with Minh in it (not a friend). Kha and Lan are Vy's friends outside it. */
async function groupServer(page: Page) {
  const state = { name: "Lớp 12A", description: "", members: [member(user.id, "Vy", "owner"), member(minh, "Minh", "member")], calls: [] as { name: string; body: Row }[] };
  await page.route("**/rest/v1/**", route => {
    const request = route.request(); const path = new URL(request.url()).pathname.replace(/^.*\/rest\/v1/, "");
    if (path === "/group_memberships") return route.fulfill({ json: [{ role: "owner", group: { id: group, name: state.name, description: state.description, member_count: state.members.length, archived_at: null } }] });
    // Since 0108 the list comes from list_my_groups, with the photo and the badge.
    if (path === "/rpc/list_my_groups") return route.fulfill({ json: [{ id: group, name: state.name, description: state.description, avatar_url: null, role: "owner", member_count: state.members.length, badge_tier: "none", message_count: 0, moment_count: 0, active_days: 0, badge_unlocked_at: null }] });
    if (path === "/rpc/list_friend_connections") return route.fulfill({ json: [friend(kha, "Kha"), friend(lan, "Lan")] });
    if (path === "/rpc/list_group_members") return route.fulfill({ json: state.members });
    if (path === "/rpc/list_group_moments") return route.fulfill({ json: [{ id: shot, owner_id: minh, owner_name: "Minh", path: `${minh}/${shot}.jpg`, caption: "Họp lớp", width: 800, height: 800, created_at: new Date().toISOString() }] });
    if (!path.startsWith("/rpc/") || request.method() !== "POST") return route.fulfill({ json: [] });
    const body = (request.postDataJSON() ?? {}) as Row; const name = path.slice(5);
    if (["add_group_members", "update_group", "post_moment"].includes(name)) state.calls.push({ name, body });
    if (name === "add_group_members") {
      const ids = body.p_user_ids as string[];
      for (const id of ids) state.members.push(member(id, id === kha ? "Kha" : "Lan", "member"));
      return route.fulfill({ json: ids.length });
    }
    if (name === "update_group") { state.name = String(body.p_name); state.description = String(body.p_description); }
    return route.fulfill({ json: null });
  });
  await page.route("**/storage/v1/object/**", route => {
    const request = route.request(); const path = decodeURIComponent(new URL(request.url()).pathname.replace(/^.*\/storage\/v1\/object\//, ""));
    if (request.method() === "GET") return route.fulfill({ body: pixel, contentType: "image/png" });
    if (path === "sign/moments") {
      const paths = (request.postDataJSON() as { paths: string[] }).paths;
      return route.fulfill({ json: paths.map(item => ({ path: item, signedURL: `/object/sign/moments/${item}?token=t`, error: null })) });
    }
    return route.fulfill({ json: { Key: path, Id: "file" } });
  });
  return state;
}
const called = (state: { calls: { name: string; body: Row }[] }, name: string) => state.calls.filter(call => call.name === name).map(call => call.body);

test("a group on a phone: its photos, friends added by name, a new name, and a photo posted for the group", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const state = await groupServer(page);
  await page.goto(`/groups/${group}`);
  await expect(page.getByRole("heading", { name: "Lớp 12A", level: 1 })).toBeVisible();

  // The group's photos, each opening large right here (a group's photos outlive the 24-hour story).
  const photos = page.getByRole("region", { name: "Ảnh của nhóm" });
  await photos.getByRole("button", { name: "Ảnh của Minh: Họp lớp" }).click();
  const viewer = page.getByRole("dialog", { name: "Ảnh của Minh" });
  await expect(viewer.getByRole("img", { name: "Họp lớp" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);

  // Friends who are not in it yet, added by name.
  await page.getByRole("button", { name: "Thêm", exact: true }).click();
  const adding = page.getByRole("dialog", { name: "Thêm thành viên" });
  await expect(adding.getByRole("checkbox")).toHaveCount(2);
  await adding.getByRole("checkbox", { name: /Kha/ }).click();
  await adding.getByRole("button", { name: "Thêm 1 người" }).click();
  await expect.poll(() => called(state, "add_group_members")).toEqual([{ p_group_id: group, p_user_ids: [kha] }]);
  await expect(page.getByRole("status").filter({ hasText: "Đã thêm 1 người vào nhóm." })).toBeVisible();
  await expect(page.getByText("Kha", { exact: true })).toBeVisible();

  // A new name.
  await page.getByRole("button", { name: "Sửa tên, ảnh và mô tả nhóm" }).click();
  const editing = page.getByRole("dialog", { name: "Sửa nhóm" });
  await editing.getByLabel("Tên nhóm").fill("Lớp 12A1");
  await editing.getByLabel("Mô tả (tùy chọn)").fill("Họp lớp mỗi tháng");
  await editing.getByRole("button", { name: "Lưu" }).click();
  await expect.poll(() => called(state, "update_group")).toEqual([{ p_group_id: group, p_name: "Lớp 12A1", p_description: "Họp lớp mỗi tháng" }]);
  await expect(page.getByRole("heading", { name: "Lớp 12A1", level: 1 })).toBeVisible();

  // A photo for the group: the form opens with the group chosen.
  await photos.getByRole("button", { name: "Đăng ảnh vào nhóm" }).click();
  const composer = page.getByRole("dialog", { name: "Đăng ảnh" });
  await composer.getByLabel("Chọn ảnh có sẵn").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: pixel });
  // The group stands among the quick choices, chosen, one tap from any other audience.
  await expect(composer.getByRole("button", { name: "Lớp 12A1" })).toHaveAttribute("aria-pressed", "true");
  await expect(composer.getByRole("radio", { name: /Lớp 12A1/ })).toHaveAttribute("aria-checked", "true");
  await expect(composer.getByText("Mọi người trong nhóm thấy ảnh, kể cả người chưa là bạn. Chat nhóm sẽ có tin báo ảnh mới.")).toBeVisible();
  await fits(page);
  await composer.getByRole("button", { name: "Đăng", exact: true }).click();
  await expect.poll(() => called(state, "post_moment").map(body => [body.p_group_id, body.p_viewer_ids]).at(-1)).toEqual([group, null]);
});
