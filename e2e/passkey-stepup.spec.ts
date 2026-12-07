import { expect, test } from "@playwright/test";
import { calculateJwkThumbprint, decodeProtectedHeader } from "jose";
import { verifyAssertion, verifyRegistration } from "../worker/crypto/webauthnVerify.js";
import { mockCryptoGateway } from "./cryptoFixtures";
import { signIn, user } from "./signedIn";

const profile = { id: user.id, display_name: "Vy Trần", username: "tk1ll3r", bio: "", timezone: "Asia/Ho_Chi_Minh", birthday: null };

test("Chromium CDP virtual authenticator enrolls a passkey, keeps DPoP jkt across reload, and completes 403 stepup_required", async ({ page, context, baseURL }) => {
  // WebAuthn requires a valid domain (localhost), never an IP literal (127.0.0.1).
  const localhostBase = (baseURL ?? "http://127.0.0.1:5180").replace("127.0.0.1", "localhost");
  await page.setViewportSize({ width: 1280, height: 900 });
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  await signIn(page);
  await page.route("**/rest/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/rpc/my_features")) return route.fulfill({ json: ["crypto_admin"] });
    if (path.endsWith("/profiles")) return route.fulfill({ json: profile });
    return route.fulfill({ json: [] });
  });
  await mockCryptoGateway(page);

  const enrolled: { id: string; credential_id: string; public_jwk: Record<string, unknown>; alg: string; sign_count: number; transports: string[]; label: string; created_at: string; last_used_at: string | null }[] = [];
  const dpopJkts: string[] = [];
  let requireStepup = false;
  let lastChallenge = "";
  let stepupCompleted = false;

  // Intercept passkey/session endpoints ahead of mockCryptoGateway (Playwright routes run LIFO).
  await page.route("**/crypto/api/**", async route => {
    const reqUrl = new URL(route.request().url());
    const path = reqUrl.pathname.replace(/^\/crypto\/api/, "");
    const method = route.request().method();
    const dpopHeader = route.request().headers()["dpop"];
    if (dpopHeader) {
      const hdr = decodeProtectedHeader(dpopHeader);
      if (hdr.jwk) dpopJkts.push(await calculateJwkThumbprint(hdr.jwk));
    }

    if (path === "/token" && method === "POST" && requireStepup && !stepupCompleted) {
      return route.fulfill({ status: 403, json: { error: "stepup_required", message: "Passkey required" } });
    }
    if (path === "/passkeys" && method === "GET") {
      return route.fulfill({
        json: {
          passkey_required: requireStepup,
          bootstrap_open: true,
          bootstrap_until: new Date(Date.now() + 1800_000).toISOString(),
          items: enrolled.map(({ public_jwk: _jwk, ...rest }) => rest),
        },
      });
    }
    if (path === "/session/challenge" && method === "POST") {
      const body = route.request().postDataJSON() as { mode?: string };
      lastChallenge = `cdp-challenge-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      return route.fulfill({
        json: {
          mode: body?.mode === "register" ? "register" : "authenticate",
          challenge: lastChallenge,
          expires_at: Math.floor(Date.now() / 1000) + 180,
          rpId: reqUrl.hostname,
          timeout: 60_000,
          userVerification: "required",
          passkey_required: requireStepup,
          bootstrap_open: true,
          has_passkeys: enrolled.length > 0,
          allowCredentials: enrolled.map(item => ({ id: item.credential_id, type: "public-key", transports: item.transports })),
        },
      });
    }
    if (path === "/passkeys/register" && method === "POST") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      const verified = await verifyRegistration({
        clientDataJSON: String(body.client_data_json),
        attestationObject: body.attestation_object ? String(body.attestation_object) : undefined,
        authenticatorData: body.authenticator_data ? String(body.authenticator_data) : undefined,
        publicKey: body.public_key ? String(body.public_key) : undefined,
        publicKeyAlgorithm: typeof body.public_key_algorithm === "number" ? body.public_key_algorithm : undefined,
        expectedChallenge: lastChallenge,
        rpId: reqUrl.hostname,
        allowedOrigins: new Set([reqUrl.origin]),
      });
      const row = {
        id: "55555555-5555-4555-8555-555555555555",
        credential_id: verified.credentialId,
        public_jwk: verified.publicJwk,
        alg: verified.alg,
        sign_count: verified.signCount,
        transports: Array.isArray(body.transports) ? body.transports as string[] : ["internal"],
        label: String(body.label ?? "Passkey"),
        created_at: new Date().toISOString(),
        last_used_at: null,
      };
      enrolled.push(row);
      return route.fulfill({ json: { id: row.id, credential_id: row.credential_id, alg: row.alg, label: row.label, created_at: row.created_at } });
    }
    if (path === "/session" && method === "POST") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      const stored = enrolled.find(item => item.credential_id === body.credential_id);
      expect(stored).toBeTruthy();
      const verified = await verifyAssertion({
        clientDataJSON: String(body.client_data_json),
        authenticatorData: String(body.authenticator_data),
        signature: String(body.signature),
        publicJwk: stored!.public_jwk,
        alg: stored!.alg,
        prevSignCount: stored!.sign_count,
        expectedChallenge: lastChallenge,
        rpId: reqUrl.hostname,
        allowedOrigins: new Set([reqUrl.origin]),
      });
      stored!.sign_count = verified.signCount;
      stored!.last_used_at = new Date().toISOString();
      stepupCompleted = true;
      return route.fulfill({
        json: {
          token: "e2e-stepup-token",
          token_type: "DPoP",
          expires_in: 300,
          session_id: "session-stepup-1",
          acr: "aal2-passkey",
          scope: "soc:read soc:operate soc:approve soc:audit",
          roles: ["crypto_admin"],
        },
      });
    }
    return route.fallback();
  });

  // 1. Open /crypto/access (AccessSection) and enroll a real WebAuthn passkey via CDP virtual authenticator.
  await page.goto(`${localhostBase}/crypto/access`);
  await expect(page.getByText("Khóa bảo mật Passkey (WebAuthn)")).toBeVisible();
  await page.getByLabel("Tên thiết bị Passkey").fill("Virtual YubiKey");
  await page.getByRole("button", { name: "Đăng ký Passkey" }).click();

  await expect(page.getByText("Virtual YubiKey")).toBeVisible();
  expect(enrolled).toHaveLength(1);
  const jktBeforeReload = dpopJkts.at(-1);
  expect(jktBeforeReload).toBeTruthy();

  // 2. Turn on step-up enforcement and reload the page: DPoP key persists in IndexedDB and assertion completes automatically.
  requireStepup = true;
  await page.reload();
  await expect(page.getByText("Khóa bảo mật Passkey (WebAuthn)")).toBeVisible();
  expect(stepupCompleted).toBe(true);
  expect(dpopJkts.at(-1)).toBe(jktBeforeReload);

  await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId });
});
