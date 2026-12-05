import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { workerRpcNames } from "../../scripts/gateway-rpcs.mjs";
import { gwEnabled, gwKeys, gwRequest } from "./gw.js";

// Attestation v3 on the Worker side. The vector is shared with the pgTAP file
// supabase/tests/database/gateway_attestation_v3.test.sql, so both ends compute the same bytes.

const vector = JSON.parse(readFileSync(new URL("./vectors/gw-v3.json", import.meta.url), "utf8"));
const env = {
  SUPABASE_URL: "https://db.test",
  CRYPTO_GW_KEYS: JSON.stringify({ user: { keyid: vector.keyid, secret: vector.secret }, service: { keyid: "s-vector", secret: "gw-vector-service-key-0123456789abcdef" } }),
};

test("the Worker signs exactly the vector the database checks", async () => {
  const signed = await gwRequest(env, {
    fn: "crypto_overview",
    args: { p_session_id: vector.session },
    subject: vector.subject,
    sessionId: vector.session,
    requestId: vector.request_id,
    created: vector.created,
    nonce: vector.nonce,
  });
  expect(signed.body).toBe(vector.body);
  expect(signed.base).toBe(vector.base);
  expect(signed.headers).toMatchObject({
    "content-type": "text/plain; charset=utf-8",
    "content-digest": vector.content_digest,
    "x-crypto-request-id": vector.request_id,
    "x-crypto-session": vector.session,
    "x-crypto-subject": vector.subject,
    "signature-input": vector.signature_input,
    signature: vector.signature,
  });
  expect(signed.url).toBe("https://db.test/rest/v1/rpc/gw");
});

test("every call gets a new 128-bit nonce, and a session-less call names '-'", async () => {
  const a = await gwRequest(env, { fn: "my_gateway_roles", subject: vector.subject });
  const b = await gwRequest(env, { fn: "my_gateway_roles", subject: vector.subject });
  const nonceOf = signed => /;nonce="([A-Za-z0-9_-]{22})";/.exec(signed.headers["signature-input"])[1];
  expect(nonceOf(a)).not.toBe(nonceOf(b));
  expect(a.headers["x-crypto-session"]).toBe("-");
});

test("a service call needs the service key and an svc: subject; a user call needs an account id", async () => {
  const service = await gwRequest(env, { fn: "soc_svc_heartbeat", subject: "svc:cron", kind: "service" });
  expect(service.headers["signature-input"]).toContain('keyid="s-vector"');
  await expect(gwRequest(env, { fn: "x_y", subject: "svc:cron" })).rejects.toThrow(/account id/);
  await expect(gwRequest(env, { fn: "x_y", subject: vector.subject, kind: "service" })).rejects.toThrow(/svc:/);
});

test("v3 is on only with a valid user key, and CRYPTO_ATTESTATION=v2 switches it off", () => {
  expect(gwEnabled(env)).toBe(true);
  expect(gwEnabled({ ...env, CRYPTO_ATTESTATION: "v2" })).toBe(false);
  expect(gwKeys({ CRYPTO_GW_KEYS: JSON.stringify({ user: { keyid: "u", secret: "short" } }) })).toBeNull();
  expect(gwKeys({ CRYPTO_GW_KEYS: "not json" })).toBeNull();
  expect(gwEnabled({})).toBe(false);
});

test("the route allow-list seeded by the migrations is exactly what the Worker calls", () => {
  const dir = new URL("../../supabase/migrations/", import.meta.url);
  const seeded = new Set();
  for (const file of readdirSync(dir).filter(name => name.endsWith(".sql")).sort()) {
    const sql = readFileSync(new URL(file, dir), "utf8");
    // Inserts and deletes in file order, as the database applies them.
    for (const statement of sql.matchAll(/(insert into private\.gw_routes\(fn(?:, kind)?\) values|delete from private\.gw_routes where fn in)([\s\S]*?)(?:on conflict|;)/g)) {
      const names = [...statement[2].matchAll(/'([a-z][a-z0-9_]+)'/g)].map(match => match[1]).filter(name => !["user", "service", "both"].includes(name));
      for (const name of names) statement[1].startsWith("insert") ? seeded.add(name) : seeded.delete(name);
    }
  }
  expect([...seeded].sort()).toEqual(workerRpcNames());
});
