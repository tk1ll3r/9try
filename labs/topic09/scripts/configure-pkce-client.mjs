const base = new URL(process.env.TOPIC09_KEYCLOAK_URL ?? "http://127.0.0.1:8081");
if (base.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)) {
  throw new Error("PKCE client provisioning is restricted to a loopback Keycloak instance.");
}

const realm = "topic09";
const clientId = "topic09-pkce";
const redirectUri = "http://127.0.0.1:8765/callback";
const adminUrl = new URL(`/admin/realms/${realm}/clients`, base);
const adminUsername = process.env.TOPIC09_KEYCLOAK_ADMIN ?? "topic09-admin";
const adminPassword = process.env.TOPIC09_KEYCLOAK_ADMIN_PASSWORD ?? "topic09-only-local-admin";

async function responseJson(response, label) {
  const body = await response.text();
  if (!response.ok) throw new Error(`${label} failed with HTTP ${response.status}.`);
  try { return body ? JSON.parse(body) : null; } catch { throw new Error(`${label} returned invalid JSON.`); }
}

const tokenResponse = await fetch(new URL("/realms/master/protocol/openid-connect/token", base), {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    grant_type: "password",
    client_id: "admin-cli",
    username: adminUsername,
    password: adminPassword,
  }),
  signal: AbortSignal.timeout(5000),
});
const adminToken = await responseJson(tokenResponse, "Keycloak admin login");
if (typeof adminToken?.access_token !== "string") throw new Error("Keycloak admin login did not return an access token.");

const representation = {
  clientId,
  name: "Topic 09 Authorization Code with PKCE client",
  enabled: true,
  protocol: "openid-connect",
  publicClient: true,
  directAccessGrantsEnabled: false,
  standardFlowEnabled: true,
  implicitFlowEnabled: false,
  serviceAccountsEnabled: false,
  fullScopeAllowed: true,
  redirectUris: [redirectUri],
  webOrigins: ["http://127.0.0.1:8765"],
  attributes: { "pkce.code.challenge.method": "S256" },
  defaultClientScopes: ["topic09-api-audience"],
};
const headers = {
  authorization: `Bearer ${adminToken.access_token}`,
  "content-type": "application/json",
};
const search = new URL(adminUrl);
search.searchParams.set("clientId", clientId);
const matches = await responseJson(await fetch(search, { headers, signal: AbortSignal.timeout(5000) }), "Client lookup");

if (!Array.isArray(matches) || matches.length > 1) throw new Error("Keycloak returned an ambiguous PKCE client lookup.");
if (matches.length === 0) {
  const created = await fetch(adminUrl, {
    method: "POST",
    headers,
    body: JSON.stringify(representation),
    signal: AbortSignal.timeout(5000),
  });
  if (!created.ok) throw new Error(`PKCE client creation failed with HTTP ${created.status}.`);
} else {
  const clientUrl = new URL(`${adminUrl.pathname}/${encodeURIComponent(matches[0].id)}`, base);
  const updated = await fetch(clientUrl, {
    method: "PUT",
    headers,
    body: JSON.stringify(representation),
    signal: AbortSignal.timeout(5000),
  });
  if (!updated.ok) throw new Error(`PKCE client update failed with HTTP ${updated.status}.`);
}

const verified = await responseJson(await fetch(search, { headers, signal: AbortSignal.timeout(5000) }), "Client verification");
if (!Array.isArray(verified) || verified.length !== 1) throw new Error("PKCE client could not be verified after provisioning.");
const configured = verified[0];
if (configured.publicClient !== true
  || configured.directAccessGrantsEnabled !== false
  || configured.standardFlowEnabled !== true
  || configured.attributes?.["pkce.code.challenge.method"] !== "S256"
  || configured.redirectUris?.length !== 1
  || configured.redirectUris[0] !== redirectUri) {
  throw new Error("Keycloak PKCE client settings do not match the required local profile.");
}

process.stdout.write(JSON.stringify({
  client_id: clientId,
  public_client: true,
  flow: "authorization_code",
  pkce: "S256",
  redirect_uri: redirectUri,
  direct_access_grants: false,
}, null, 2) + "\n");
