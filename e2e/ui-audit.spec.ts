import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { mockCryptoGateway } from "./cryptoFixtures";
import { signIn, user } from "./signedIn";

const routeValues: Record<string, string> = {
  bookId: "audit-book",
  conversationId: "audit-conversation",
  groupId: "99999999-9999-4999-8999-999999999999",
  meetupId: "88888888-8888-4888-8888-888888888888",
  momentId: "77777777-7777-4777-8777-777777777777",
  postId: "66666666-6666-4666-8666-666666666666",
  ownerId: "22222222-2222-4222-8222-222222222222",
  token: "audit-invite-token",
  userId: "22222222-2222-4222-8222-222222222222",
};

// Active product routes from src/app/modules.ts. The dormant expenses module is outside this UI audit.
const routePatterns = [
  "", "today", "calendar", "timetable", "free-time", "calendar/requests", "calendar/shared/:ownerId",
  "me/organizer", "mode", "feed/:postId", "chat", "chat/:conversationId", "chat/with/:userId", "chat/group/:groupId",
  "notifications", "me/friends", "me/relationships", "invite/friend/:token", "groups", "groups/:groupId", "invite/group/:token",
  "meetups", "meetups/:meetupId", "moments", "moments/archive", "moments/:userId", "moments/:userId/:momentId",
  "stats", "meditate", "meditate/board", "meditate/hall", "feedback", "me", "me/privacy", "me/settings", "menu",
];
const registeredRoutes = routePatterns.map(path => path
  ? `/${path.replace(/:([^/]+)/g, (_, name: string) => routeValues[name] ?? "audit-id")}`
  : "/");

async function auditBackend(page: import("@playwright/test").Page) {
  await page.route("**/rest/v1/**", route => {
    const path = new URL(route.request().url()).pathname.replace(/^.*\/rest\/v1/, "");
    if (path === "/meetup_invitees") return route.fulfill({ json: [{ rsvp_status: "going", meetup: {
      id: routeValues.meetupId, group_id: null, organizer_id: user.id, title: "Audit meetup", description: "A sample activity for the route audit.",
      status: "proposed", start_at: null, end_at: null, capacity: null, location_name: null,
    } }] });
    // A game of Ma sói at night, the person a wolf, so the role card, the seats to choose and the channels are audited.
    if (path === "/rpc/werewolf_state") return route.fulfill({ json: {
      id: "audit-id", title: "Audit game", status: "night", round: 1, host_id: user.id, winner: null, phase_ends_at: new Date(Date.now() + 600_000).toISOString(),
      night_seconds: 60, day_seconds: 180, server_now: new Date().toISOString(), mode: "auto", roles: null, capacity: 16, next_game_id: null,
      moderator_id: null, moderator_name: null, is_moderator: false, choices: null,
      me: { role: "wolf", alive: true, heal_used: false, poison_used: false, last_guarded: null, actions: {} },
      players: ["Vy", "Kha", "Lan", "Minh"].map((name, index) => ({ user_id: index ? `0000000${index}-0000-4000-8000-000000000000` : user.id, name, avatar_url: null, seat: index + 1, alive: true, died_round: null, left: false, role: index ? null : "wolf" })),
      pack: [], wolves_done: null, victim: null, votes: null, events: [], messages: [],
    } });
    if (path === "/profiles") return route.fulfill({ json: {
      id: user.id, display_name: "Vy", username: "vy", bio: "", timezone: "Asia/Ho_Chi_Minh", birthday: null, avatar_url: null,
    } });
    if (path.startsWith("/rpc/my_features")) return route.fulfill({ json: ["crypto_admin"] });
    return route.fulfill({ json: [] });
  });
}

async function checkVisibleControls(page: import("@playwright/test").Page, path: string) {
  const audit = await page.evaluate(() => {
    const short = [...document.querySelectorAll<HTMLElement>("a, button, input, select, textarea, summary")].flatMap(element => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    if (!box.width || !box.height || style.visibility === "hidden" || Number(style.opacity) === 0 || element.closest(".sr-only") || (element as HTMLButtonElement).disabled) return [];
    if (element.closest("details:not([open])") && element.tagName !== "SUMMARY") return [];
    if (element.matches("input[type=checkbox], input[type=radio]") && (element.closest("label")?.getBoundingClientRect().height ?? 0) >= 44) return [];
    return box.height < 43.5
      ? [`${Math.round(box.width)}×${Math.round(box.height)} ${element.tagName.toLowerCase()} “${(element.getAttribute("aria-label") || element.textContent || "").trim().slice(0, 36)}”`]
      : [];
    });
    // Text under 12px is hard to read with Vietnamese diacritics. 11px is allowed only inside [data-dense]
    // (count badges, the calendar grid); nothing goes under 11px.
    const tiny = [...document.querySelectorAll<HTMLElement>("body *")].flatMap(element => {
      const own = [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
      if (!own || element.closest("[aria-hidden='true'], svg, .sr-only")) return [];
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      if (!box.width || !box.height || style.visibility === "hidden" || Number(style.opacity) === 0) return [];
      const size = parseFloat(style.fontSize);
      const allowed = element.closest("[data-dense]") ? 11 : 12;
      return size < allowed - 0.01 ? [`${size}px “${element.textContent!.trim().slice(0, 30)}”`] : [];
    });
    return { short, tiny: [...new Set(tiny)].slice(0, 12), fits: document.documentElement.scrollWidth <= innerWidth };
  });
  return [
    ...audit.short.map(item => `${path}: control under 44 px (${item})`),
    ...audit.tiny.map(item => `${path}: text under 12 px (${item})`),
    ...(!audit.fits ? [`${path}: horizontal overflow`] : []),
  ];
}

/** The 8 unified workspaces and core tabs of the CryptoTrust console (src/modules/crypto/presentation/sections/index.ts). */
const cryptoRoutes = [
  "/crypto",
  ...[
    "detections",
    "detections?tab=cases",
    "detections?tab=guard",
    "detections?tab=rules",
    "review",
    "review?tab=trail",
    "review?tab=content",
    "requests",
    "requests?tab=ddos",
    "telemetry",
    "keys",
    "keys?tab=sessions",
    "keys?tab=sources",
    "audit",
    "verify",
    "verify?tab=matrix",
    "verify?tab=benchmarks",
    "verify?tab=files",
    "verify?tab=record",
    "verify?tab=datasets",
  ].map(id => `/crypto/${id}`),
];

test("every registered screen fits a touch phone and keeps its visible controls finger-sized", async ({ browser }, testInfo) => {
  test.setTimeout(400_000);
  const context = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  try {
    await signIn(page);
    await auditBackend(page);
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);

    const issues: string[] = [];
    for (const path of registeredRoutes) {
      await page.goto(path);
      await expect(page.locator(".page-slot").getByRole("heading").first(), `screen did not render at ${path}`).toBeVisible();
      issues.push(...await checkVisibleControls(page, path));
    }

    // Narrow phones, a tablet, and a desktop width catch different wrapping and fixed-shell issues.
    for (const width of [320, 360, 430, 768, 1280]) {
      await page.setViewportSize({ width, height: width < 400 ? 740 : 900 });
      for (const path of ["/", "/mode", "/calendar", "/chat", "/me/relationships", "/menu"]) {
        await page.goto(path);
        await expect(page.locator(".page-slot").getByRole("heading").first()).toBeVisible();
        if (!await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)) issues.push(`${width}px overflow on ${path}`);
      }
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/calendar");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("calendar-mobile.png") });
    await page.goto("/chat");
    await expect(page.getByRole("heading", { name: "Trò chuyện" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("chat-mobile.png") });

    expect(issues, "mobile controls and layouts need fixes").toEqual([]);
    expect(pageErrors, "uncaught browser errors during the route audit").toEqual([]);
  } finally {
    await context.close();
  }
});

test("mobile scrolling near the bottom does not snap back to the top", async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  try {
    await signIn(page);
    await page.goto("/");
    await page.evaluate(() => {
      document.documentElement.style.minHeight = "2800px";
      window.scrollTo(0, 1800);
      window.visualViewport?.dispatchEvent(new Event("scroll"));
    });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(1500);
  } finally {
    await context.close();
  }
});

test("the CryptoTrust console fits a phone and keeps its controls finger-sized and its text readable", async ({ browser }) => {
  test.setTimeout(300_000);
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  const page = await context.newPage();
  try {
    await signIn(page);
    await page.route("**/rest/v1/**", route => route.fulfill({ json: new URL(route.request().url()).pathname.endsWith("/rpc/my_features") ? ["crypto_admin"] : [] }));
    await mockCryptoGateway(page);
    const issues: string[] = [];
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      for (const path of cryptoRoutes) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 2 }).first()).toBeVisible({ timeout: 15_000 });
        await page.waitForTimeout(300);
        issues.push(...(await checkVisibleControls(page, path)).map(item => `${width}px ${item}`));
      }
    }
    expect(issues, "console controls and text need fixes").toEqual([]);
  } finally {
    await context.close();
  }
});

/** WCAG checks axe can make on a rendered screen: contrast, names of controls, labels, ARIA, heading order. */
const axeRules = ["color-contrast", "button-name", "link-name", "label", "aria-allowed-attr", "aria-required-attr", "aria-valid-attr", "aria-valid-attr-value", "aria-roles", "heading-order", "image-alt", "duplicate-id-aria"];

for (const scheme of ["light", "dark"] as const) {
  test(`every screen passes the axe checks in the ${scheme} theme`, async ({ browser }) => {
    test.setTimeout(600_000);
    const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: { width: 390, height: 844 }, colorScheme: scheme, reducedMotion: "reduce" });
    const page = await context.newPage();
    try {
      await signIn(page);
      await auditBackend(page);
      await mockCryptoGateway(page);
      await page.route("**/rest/v1/rpc/my_features", route => route.fulfill({ json: ["crypto_admin"] }));
      const issues: string[] = [];
      for (const path of [...registeredRoutes, ...cryptoRoutes]) {
        await page.goto(path);
        await page.getByRole("heading").first().waitFor({ timeout: 8000 }).catch(() => issues.push(`${path}: no heading rendered`));
        await page.waitForTimeout(250);
        // A screen may still redirect (an invitation, a missing item): analyse the page it settles on.
        const analyze = () => new AxeBuilder({ page }).withRules(axeRules).analyze();
        const result = await analyze().catch(async () => { await page.waitForTimeout(1000); return analyze(); });
        for (const violation of result.violations) {
          for (const node of violation.nodes.slice(0, 4)) issues.push(`${path}: ${violation.id} ${node.target.join(" ")} — ${node.failureSummary?.split("\n").slice(1, 2).join(" ").trim() ?? ""}`);
        }
      }
      expect(issues, `axe violations (${scheme})`).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

