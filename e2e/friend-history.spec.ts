import { expect, test } from "@playwright/test";
import { signIn } from "./signedIn";

test("the privacy screen says how far back new friends see, one week by default, and changes it with one tap", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  let choice = "week";
  const asked: unknown[] = [];
  await page.route("**/rest/v1/**", route => {
    const request = route.request(); const path = new URL(request.url()).pathname.replace(/^.*\/rest\/v1/, "");
    if (path === "/rpc/my_new_friend_history") return route.fulfill({ json: choice });
    if (path === "/rpc/set_new_friend_history") { const body = request.postDataJSON() as { p_choice: string }; asked.push(body); choice = body.p_choice; return route.fulfill({ json: null }); }
    return route.fulfill({ json: path.startsWith("/rpc/") ? null : [] });
  });
  await page.goto("/me/privacy");
  const card = page.getByRole("radiogroup", { name: "Bạn mới xem được tin cũ" });
  await expect(card.getByRole("radio", { name: "7 ngày trước đó" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText("Bạn mới thấy tin và ảnh của bạn từ 7 ngày trước khi kết bạn trở đi.", { exact: false })).toBeVisible();
  await card.getByRole("radio", { name: "Chỉ từ hôm nay" }).click();
  await expect.poll(() => asked).toEqual([{ p_choice: "none" }]);
  await expect(card.getByRole("radio", { name: "Chỉ từ hôm nay" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText("Bạn mới chỉ thấy tin và ảnh từ ngày kết bạn trở đi.", { exact: false })).toBeVisible();
});
