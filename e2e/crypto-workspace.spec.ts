import { expect, test } from "@playwright/test";
import { signIn, user } from "./signedIn";

const profile = { id: user.id, display_name: "Vy Trần", username: "tk1ll3r", bio: "", timezone: "Asia/Ho_Chi_Minh", birthday: null };

async function mockAccount(page: Parameters<typeof signIn>[0], features: string[]) {
  await signIn(page);
  await page.route("**/rest/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/rpc/my_features")) return route.fulfill({ json: features });
    if (path.endsWith("/profiles")) return route.fulfill({ json: profile });
    return route.fulfill({ json: [] });
  });
  // The routing and console chrome are the subject of this test; gateway authorization has its own checks.
  await page.route("**/crypto/api/**", route => route.fulfill({ status: 503, json: { error: "test_gateway_unavailable" } }));
}

test("an admin can switch workspaces from the header and account menu, then return to the app", async ({ page }) => {
  await mockAccount(page, ["crypto_admin"]);
  await page.goto("/calendar");

  const headerSwitch = page.getByRole("main").getByRole("link", { name: "Chuyển sang CryptoTrust" });
  await expect(headerSwitch).toBeVisible();
  await headerSwitch.click();
  await expect(page).toHaveURL(/\/crypto$/);
  await expect(page.getByRole("heading", { name: "CryptoTrust Gateway" })).toBeVisible();
  await page.getByRole("link", { name: "Back to app" }).click();
  await expect(page).toHaveURL(/\/calendar$/);

  await page.getByLabel("Tài khoản và cài đặt").click();
  const accountSwitch = page.getByRole("link", { name: "Chuyển sang CryptoTrust" }).last();
  await expect(accountSwitch).toBeVisible();
  await accountSwitch.click();
  await expect(page).toHaveURL(/\/crypto$/);
  await expect(page.getByRole("heading", { name: "CryptoTrust Gateway" })).toBeVisible();
});

test("an account without the server-granted crypto_admin feature does not see the workspace switch", async ({ page }) => {
  await mockAccount(page, []);
  await page.goto("/calendar");

  await expect(page.getByRole("link", { name: "Chuyển sang CryptoTrust" })).toHaveCount(0);
  await page.getByLabel("Tài khoản và cài đặt").click();
  await expect(page.getByRole("link", { name: "Chuyển sang CryptoTrust" })).toHaveCount(0);
});
