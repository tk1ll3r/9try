import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { mockCryptoGateway } from "./cryptoFixtures";
import { signIn, user } from "./signedIn";

const axeRules = ["color-contrast", "button-name", "link-name", "label", "aria-allowed-attr", "aria-required-attr", "aria-valid-attr", "aria-valid-attr-value", "aria-roles", "heading-order", "image-alt", "duplicate-id-aria"];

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

  // Typing the address leads home: the console does not exist for this account.
  await page.goto("/crypto/accounts");
  await expect(page).not.toHaveURL(/\/crypto/);
  await expect(page.getByRole("heading", { name: "CryptoTrust Gateway" })).toHaveCount(0);
});

test("the console shows a gateway that does not answer, and old section addresses lead to their merged sections", async ({ page }) => {
  await mockAccount(page, ["crypto_admin"]);
  await page.goto("/crypto/lab");
  await expect(page).toHaveURL(/\/crypto\/results$/);
  await expect(page.getByRole("heading", { name: "Results", exact: true })).toBeVisible();

  // Every gateway call answers 503 here: the status bar says so instead of showing numbers.
  const status = page.getByRole("region", { name: "Gateway status" });
  await expect(status.getByRole("link", { name: /^Gateway: unreachable/ })).toBeVisible();

  await page.goto("/crypto/traceability");
  await expect(page).toHaveURL(/\/crypto\/evidence$/);
  await expect(page.getByRole("navigation", { name: "CryptoTrust sections" }).getByRole("link")).toHaveCount(15);
});

test("an admin can toggle the lazy trust map and log or verify real-world evidence in the hash chain", async ({ page }) => {
  await mockAccount(page, ["crypto_admin"]);
  await mockCryptoGateway(page);
  await page.goto("/crypto");

  // Trust map is collapsed by default and lazy-loads GraphidyCanvas on demand.
  const mapToggle = page.getByRole("button", { name: "Trust map" });
  await expect(mapToggle).toHaveAttribute("aria-expanded", "false");
  await mapToggle.click();
  await expect(page.getByRole("button", { name: "Hide map" })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("img", { name: "Cryptographic Trust Mesh" })).toBeVisible();
  expect((await new AxeBuilder({ page }).withRules(axeRules).analyze()).violations).toEqual([]);

  // Header quick action opens the real-world evidence logger tab directly.
  // The overview's evidence card has a link of the same name, to the same place; this is the one in the console's header.
  await page.locator("header").filter({ hasText: "CryptoTrust Gateway" }).getByRole("link", { name: "Log evidence" }).click();
  await expect(page).toHaveURL(/\/crypto\/evidence\?tab=record$/);
  await expect(page.getByRole("heading", { name: "Quick evidence logger" })).toBeVisible();
  expect((await new AxeBuilder({ page }).withRules(axeRules).analyze()).violations).toEqual([]);

  // Switch to Mode 2 (Field observation / test log), record in chain, and verify event #413.
  await page.getByRole("button", { name: "2 · Field observation / test log" }).click();
  await page.getByLabel("Observation title").fill("k6 DPoP replay check");
  await page.getByLabel("Observation summary").fill("Observed 401 dpop_replayed on second replay attempt.");
  await page.getByRole("button", { name: "Hash & record in chain" }).click();
  await expect(page.getByText(/Recorded in hash-chained audit log · event #413/)).toBeVisible();

  // Instant file verifier matches an existing SHA-256 digest in the ledger.
  await page.getByLabel("Or paste a 64-character SHA-256 digest").fill("e".repeat(64));
  await expect(page.getByText("Verified match in evidence ledger")).toBeVisible();
});


