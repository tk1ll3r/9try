import { describe, expect, it } from "vitest";
import { isPlainPath, preloadRoute } from "../kernel/module";
import { directory, primaryScreens } from "../kernel/navigation";
import { defaultShortcuts } from "../modules/menu/domain/shortcuts";
import { loginRedirect } from "../modules/identity/domain/login";
import { registry } from "./modules";

describe("module registry", () => {
  it("accepts only plain routes of registered modules as outside-supplied paths", () => {
    for (const path of ["/", "/today", "/groups", "/groups/1234", "/invite/group/test_token-1", "/invite/friend/abc123", "/me/friends", "/me/relationships", "/notifications", "/calendar/shared/abc", "/mode", "/feed/22222222-2222-4222-8222-222222222222", "/me/privacy", "/me/organizer", "/stats", "/expenses", "/meetups", "/meetups/22222222-2222-4222-8222-222222222222", "/free-time", "/meditate", "/meditate/board", "/meditate/hall", "/meditate/room/chung", "/meditate/session", "/moments", "/moments/22222222-2222-4222-8222-222222222222", "/moments/22222222-2222-4222-8222-222222222222/33333333-2222-4222-8222-222222222222"]) expect(registry.safePath(path)).toBe(path);
    for (const path of ["//evil.test", "//groups", "https://evil.test", "/calendar?access_token=secret", "/unknown", "/invite/group/../../evil", "/tournaments", "/groups/a/b"]) expect(registry.safePath(path)).toBe("/");
  });
  it("lets only a plain path into the emailed sign-in link, before the modules are loaded", () => {
    for (const path of ["/", "/groups/1234", "/not-a-route-yet"]) expect(isPlainPath(path)).toBe(true);
    for (const path of ["//evil.test", "https://evil.test", "/a//evil.test", "/calendar?next=//evil.test", "/a\\evil.test", "/a@evil.test", ""]) expect(isPlainPath(path)).toBe(false);
    expect(loginRedirect("https://app.test", "/groups/1234")).toBe("https://app.test/groups/1234");
  });
  it("opens on Mode, with the calendar, chat and the Menu in the bottom bar; the friend board and Khoảnh khắc are tabs of Mode, and Thiền is reached from Mode and the Menu", () => {
    expect(primaryScreens(registry.navigation).map(item => item.to)).toEqual(["/", "/calendar", "/chat", "/menu"]);
    expect(directory(registry.navigation).flatMap(part => part.items).map(item => item.to)).toContain("/mode");
    // The feed has no screen of its own: it is the lower part of the home screen.
    expect(registry.navigation.filter(item => item.to === "/").map(item => item.label)).toEqual(["Mode"]);
    expect(registry.navigation.find(item => item.to === "/mode")).toMatchObject({ label: "Mọi người", parent: "/" });
    expect(registry.navigation.find(item => item.to === "/moments")).toMatchObject({ parent: "/" });
    expect(directory(registry.navigation).flatMap(part => part.items).map(item => item.to)).toContain("/meditate");
  });
  it("has no screen, route or search entry for habits and notes any more", () => {
    for (const gone of ["/habits", "/notes"]) {
      expect(registry.safePath(gone)).toBe("/");
      expect(registry.navigation.some(item => item.to === gone)).toBe(false);
    }
    expect(registry.modules.map(module => module.id)).not.toEqual(expect.arrayContaining(["habits"]));
    expect(registry.modules.some(module => module.id === "notes" || module.id === "habits")).toBe(false);
  });
  it("lists every screen in the Menu once, keeps top-bar screens in their own place, and gives each a route", () => {
    const listed = directory(registry.navigation).flatMap(part => part.items).map(item => item.to);
    expect(new Set(listed).size).toBe(listed.length);
    const screens = registry.navigation.filter(item => item.tab !== "menu" && item.tab !== "inbox" && item.tab !== "me").map(item => item.to).sort();
    expect([...listed].sort()).toEqual(screens);
    for (const item of registry.navigation.filter(item => item.parent && item.tab !== "inbox" && item.tab !== "me")) {
      expect(listed).toContain(item.to);
      expect(registry.navigation.some(parent => parent.to === item.parent)).toBe(true);
    }
    for (const to of ["/notifications", "/me", "/me/privacy", "/me/settings"]) expect(listed).not.toContain(to);
    for (const to of [...defaultShortcuts, ...registry.navigation.map(item => item.to), "/groups"]) expect(registry.safePath(to)).toBe(to);
    for (const hidden of ["/today", "/me/organizer", "/stats", "/meetups", "/expenses"]) expect(registry.navigation.some(item => item.to === hidden)).toBe(false);
  });
  it("starts the download of the screen a press will open, preferring the longer path", () => {
    const calls: string[] = [];
    const routes = [
      { path: "chat", component: () => null, preload: () => calls.push("list") },
      { path: "chat/:conversationId", component: () => null, preload: () => calls.push("thread") },
      { path: "me/location", component: () => null, preload: () => calls.push("map") },
    ];
    preloadRoute(routes, "/chat");
    preloadRoute(routes, "/chat/abc");
    preloadRoute(routes, "/nope");
    expect(calls).toEqual(["list", "thread"]);
  });
  it("gives every module a unique id", () => {
    const ids = registry.modules.map(module => module.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("registers Admin and CryptoTrust as standalone routes outside the consumer Menu", () => {
    const cryptoEntry = registry.navigation.find(item => item.to === "/crypto");
    expect(cryptoEntry?.feature).toBe("crypto_admin");
    expect(cryptoEntry?.tab).toBe("me");
    expect(registry.routes.find(route => route.path === "crypto/*")?.layout).toBe("standalone");

    const adminEntry = registry.navigation.find(item => item.to === "/admin");
    expect(adminEntry?.feature).toBe("app_admin");
    expect(adminEntry?.tab).toBe("me");
    expect(registry.routes.find(route => route.path === "admin/*")?.layout).toBe("standalone");
    const listed = directory(registry.navigation).flatMap(part => part.items).map(item => item.to);
    expect(listed).not.toContain("/admin");
    expect(listed).not.toContain("/crypto");
  });
});
