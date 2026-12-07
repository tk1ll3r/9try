import { createHash, generateKeyPairSync, randomBytes, sign as cryptoSign, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { chromium } from "@playwright/test";
import { createRemoteJWKSet, jwtVerify } from "jose";

const users = {
  alice: { password: "topic09-alice-local", expect: 200 },
  bob: { password: "topic09-bob-local", expect: 403 },
  "lab-admin": { password: "topic09-admin-local", expect: 200 },
  mallory: { password: "topic09-mallory-local", expect: 403 },
};
const argument = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const useDpop = process.argv.includes("--dpop");
const tokenOnly = process.argv.includes("--token-only");
const username = argument("user") ?? "alice";
const negative = argument("negative");
const pathname = argument("path") ?? "/service-a/items/17";
const expectedStatus = Number(argument("expect") ?? users[username]?.expect);
if (!users[username]) throw new Error("Choose --user=alice|bob|lab-admin|mallory.");
if (!/^\/service-[ab]\/items\/[0-9]{1,6}$/.test(pathname)) throw new Error("Use a path such as /service-a/items/17.");
if (!Number.isInteger(expectedStatus) || ![200, 403].includes(expectedStatus)) throw new Error("Expected gateway status must be 200 or 403.");
if (negative && !["state", "pkce", "redirect"].includes(negative)) throw new Error("Negative mode must be state, pkce, or redirect.");

const keycloakBase = new URL(process.env.TOPIC09_KEYCLOAK_URL ?? "http://127.0.0.1:8081");
const issuer = process.env.TOPIC09_ISSUER ?? "http://localhost:8081/realms/topic09";
const gateway = new URL(process.env.TOPIC09_GATEWAY_URL ?? "http://127.0.0.1:10000");
const clientId = useDpop ? "topic09-dpop" : "topic09-pkce";
const redirectUri = "http://127.0.0.1:8765/callback";
const audience = "topic09-api";

const dpopKeys = useDpop ? generateKeyPairSync("ec", { namedCurve: "P-256" }) : null;
const dpopPubJwk = dpopKeys ? (() => {
  const jwk = dpopKeys.publicKey.export({ format: "jwk" });
  return { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
})() : null;

function makeDpopProof(htm, htu, accessToken = null) {
  const header = Buffer.from(JSON.stringify({ typ: "dpop+jwt", alg: "ES256", jwk: dpopPubJwk })).toString("base64url");
  const claims = {
    htm: htm.toUpperCase(),
    htu,
    iat: Math.floor(Date.now() / 1000),
    jti: randomBytes(16).toString("base64url"),
    ...(accessToken ? { ath: createHash("sha256").update(accessToken).digest("base64url") } : {}),
  };
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const sig = cryptoSign("sha256", Buffer.from(`${header}.${body}`), { key: dpopKeys.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `${header}.${body}.${sig}`;
}

function assertLoopback(url, label) {
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || url.username || url.password) {
    throw new Error(`${label} must be a credential-free HTTP loopback URL.`);
  }
}
assertLoopback(keycloakBase, "Keycloak URL");
assertLoopback(new URL(issuer), "OIDC issuer");
assertLoopback(gateway, "Gateway URL");

const discoveryUrl = new URL(`/realms/topic09/.well-known/openid-configuration`, keycloakBase);
const discoveryResponse = await fetch(discoveryUrl, { signal: AbortSignal.timeout(5000), headers: { accept: "application/json" } });
if (!discoveryResponse.ok) throw new Error(`Keycloak discovery failed with HTTP ${discoveryResponse.status}.`);
const discovery = await discoveryResponse.json();
if (discovery.issuer !== issuer) throw new Error("Keycloak discovery issuer does not match the configured lab issuer.");
for (const field of ["authorization_endpoint", "token_endpoint", "jwks_uri"]) {
  const url = new URL(discovery[field]);
  assertLoopback(url, `OIDC ${field}`);
}

const verifier = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const state = randomBytes(32).toString("base64url");
const nonce = randomBytes(32).toString("base64url");
const expectedState = negative === "state" ? `${state}tampered` : state;
let callbackSeen = false;
let finishCallback;
const callbackResult = new Promise(resolve => { finishCallback = resolve; });
const callbackServer = createServer((request, response) => {
  const url = new URL(request.url ?? "/", redirectUri);
  if (url.pathname !== "/callback") {
    response.writeHead(404).end();
    return;
  }
  if (callbackSeen) {
    response.writeHead(409, { "content-type": "text/plain; charset=utf-8" }).end("Callback already used.");
    return;
  }
  callbackSeen = true;
  const returnedState = url.searchParams.get("state") ?? "";
  const left = Buffer.from(returnedState);
  const right = Buffer.from(expectedState);
  const validState = left.length === right.length && timingSafeEqual(left, right);
  if (!validState) {
    response.writeHead(400, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }).end("State validation failed.");
    finishCallback({ error: "state_mismatch" });
    return;
  }
  const oauthError = url.searchParams.get("error");
  const code = url.searchParams.get("code");
  if (oauthError || !code) {
    response.writeHead(400, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }).end("Authorization failed.");
    finishCallback({ error: oauthError ?? "authorization_code_missing" });
    return;
  }
  response.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }).end("Authorization complete. You may close this tab.");
  finishCallback({ code });
});
await new Promise((resolve, reject) => {
  callbackServer.once("error", error => reject(new Error(`Cannot bind the PKCE callback to 127.0.0.1:8765: ${error.message}`)));
  callbackServer.listen(8765, "127.0.0.1", resolve);
});

let browser;
try {
  const authorize = new URL(discovery.authorization_endpoint);
  const redirect = negative === "redirect" ? `${redirectUri}/unregistered` : redirectUri;
  authorize.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirect,
    response_type: "code",
    scope: "openid topic09-api-audience",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "login",
  }).toString();

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const authorizeResponse = await page.goto(authorize.toString(), { waitUntil: "domcontentloaded", timeout: 15000 });

  if (negative === "redirect") {
    const body = await page.locator("body").innerText().catch(() => "");
    if (authorizeResponse?.status() !== 400 || !/redirect|invalid request|invalid parameter/i.test(body)) {
      throw new Error("Keycloak did not reject the unregistered redirect URI as expected.");
    }
    process.stdout.write(JSON.stringify({ flow: "authorization_code", pkce: "S256", negative, result: "redirect_uri_rejected", http_status: authorizeResponse.status() }, null, 2) + "\n");
    process.exitCode = 0;
  } else {
    await page.locator("#username, input[name='username']").first().fill(username);
    await page.locator("#password, input[name='password']").first().fill(users[username].password);
    await page.locator("#kc-login, button[type='submit'], input[type='submit']").first().click();
    const callback = await Promise.race([
      callbackResult,
      page.waitForTimeout(20000).then(() => ({ error: "callback_timeout" })),
    ]);

    if (negative === "state") {
      if (callback.error !== "state_mismatch") throw new Error(`State rejection did not happen (${callback.error ?? "unexpected_callback"}).`);
      process.stdout.write(JSON.stringify({ flow: "authorization_code", pkce: "S256", negative, result: "state_rejected_before_token_exchange" }, null, 2) + "\n");
    } else {
      if (callback.error || !callback.code) throw new Error(`Authorization callback failed (${callback.error ?? "code_missing"}).`);
      const tokenHeaders = {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
        ...(useDpop ? { DPoP: makeDpopProof("POST", discovery.token_endpoint) } : {}),
      };
      const tokenResponse = await fetch(discovery.token_endpoint, {
        method: "POST",
        headers: tokenHeaders,
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: clientId,
          redirect_uri: redirectUri,
          code: callback.code,
          code_verifier: negative === "pkce" ? `${verifier}wrong` : verifier,
        }),
        signal: AbortSignal.timeout(8000),
      });
      const tokenBody = await tokenResponse.json();
      if (negative === "pkce") {
        if (tokenResponse.ok || tokenBody.error !== "invalid_grant") throw new Error("Keycloak did not reject the incorrect PKCE verifier.");
        process.stdout.write(JSON.stringify({ flow: "authorization_code", pkce: "S256", negative, result: "verifier_rejected", http_status: tokenResponse.status, oauth_error: tokenBody.error }, null, 2) + "\n");
      } else {
        if (!tokenResponse.ok || typeof tokenBody.access_token !== "string" || typeof tokenBody.id_token !== "string") {
          throw new Error(`Keycloak token exchange failed with HTTP ${tokenResponse.status}.`);
        }
        const jwks = createRemoteJWKSet(new URL(discovery.jwks_uri));
        const { payload: idClaims } = await jwtVerify(tokenBody.id_token, jwks, {
          issuer,
          audience: clientId,
          algorithms: ["ES256", "RS256"],
        });
        const { payload: accessClaims } = await jwtVerify(tokenBody.access_token, jwks, {
          issuer,
          audience,
          algorithms: ["ES256", "RS256"],
        });
        if (idClaims.nonce !== nonce || idClaims.azp !== clientId || accessClaims.azp !== clientId) {
          throw new Error("OIDC nonce or authorized-party validation failed.");
        }
        if (tokenOnly) {
          process.stdout.write(JSON.stringify({
            flow: useDpop ? "authorization_code_pkce_dpop" : "authorization_code_pkce",
            user: username,
            client_id: clientId,
            access_token: tokenBody.access_token,
            token_type: tokenBody.token_type,
            ...(dpopPubJwk ? { dpop_public_jwk: dpopPubJwk, dpop_private_pem: dpopKeys.privateKey.export({ format: "pem", type: "pkcs8" }) } : {}),
          }, null, 2) + "\n");
        } else {
          const targetUrl = `${gateway.origin}${pathname}`;
          const resourceHeaders = useDpop
            ? { authorization: `DPoP ${tokenBody.access_token}`, DPoP: makeDpopProof("GET", targetUrl, tokenBody.access_token) }
            : { authorization: `Bearer ${tokenBody.access_token}` };
          const resourceResponse = await fetch(targetUrl, {
            method: "GET",
            headers: resourceHeaders,
            signal: AbortSignal.timeout(8000),
          });
          const text = await resourceResponse.text();
          let body;
          try { body = text ? JSON.parse(text) : null; } catch { body = text.slice(0, 300); }
          if (resourceResponse.status !== expectedStatus) throw new Error(`Gateway returned ${resourceResponse.status}; expected ${expectedStatus}.`);
          process.stdout.write(JSON.stringify({
            flow: useDpop ? "authorization_code_dpop" : "authorization_code",
            pkce: "S256",
            user: username,
            issuer: accessClaims.iss,
            client_id: accessClaims.azp,
            audience: accessClaims.aud,
            nonce_valid: true,
            gateway: { method: "GET", path: pathname, status: resourceResponse.status, body },
          }, null, 2) + "\n");
        }
      }
    }
  }
} finally {
  await new Promise(resolve => callbackServer.close(resolve));
  await browser?.close();
}
