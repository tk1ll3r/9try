const personas = {
  alice: "topic09-alice-local",
  bob: "topic09-bob-local",
  "lab-admin": "topic09-admin-local",
  mallory: "topic09-mallory-local",
};
const getArg = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const username = getArg("user") ?? "alice";
const method = (getArg("method") ?? "GET").toUpperCase();
const pathname = getArg("path") ?? "/service-a/items/17";
if (!personas[username]) throw new Error("Use --user=alice|bob|lab-admin|mallory.");
if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(method)) throw new Error("Unsupported method.");
if (!/^\/service-[ab]\/items\/[0-9]{1,6}$/.test(pathname)) throw new Error("Use a path such as /service-a/items/17.");

const base = process.env.TOPIC09_KEYCLOAK_URL ?? "http://127.0.0.1:8081";
const gateway = process.env.TOPIC09_GATEWAY_URL ?? "http://127.0.0.1:10000";
for (const endpoint of [base, gateway]) {
  const url = new URL(endpoint);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new Error("Sample requests are restricted to loopback endpoints.");
  }
}

const tokenResponse = await fetch(`${base}/realms/topic09/protocol/openid-connect/token`, {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    grant_type: "password",
    client_id: "topic09-lab",
    username,
    password: personas[username],
    scope: "openid topic09-api-audience",
  }),
  signal: AbortSignal.timeout(5000),
});
const tokenBody = await tokenResponse.json();
if (!tokenResponse.ok || typeof tokenBody.access_token !== "string") throw new Error(`Local Keycloak rejected the sample user (${tokenResponse.status}).`);

const response = await fetch(`${gateway}${pathname}`, {
  method,
  headers: { authorization: `Bearer ${tokenBody.access_token}` },
  signal: AbortSignal.timeout(5000),
});
const text = await response.text();
let body;
try { body = text ? JSON.parse(text) : null; } catch { body = { response: text.slice(0, 500) }; }
process.stdout.write(`${JSON.stringify({ user: username, method, path: pathname, status: response.status, body }, null, 2)}\n`);
