import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The function runs on Deno; here its handler runs on Node with Deno's globals and Supabase replaced.
const env: Record<string, string | undefined> = {};
const asked: { name: string; args: Record<string, unknown>; as: string }[] = [];
const removed: string[][] = [];
const deleted: string[] = [];
const database = { refuse: null as string | null, deleteFails: false };

vi.mock("jsr:@supabase/functions-js/edge-runtime.d.ts", () => ({}));
vi.mock("jsr:@supabase/supabase-js@2", () => ({
  createClient: (_url: string, key: string, options?: { global?: { headers?: Record<string, string> } }) => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      asked.push({ name, args, as: options?.global?.headers?.Authorization ?? key });
      return { data: null, error: database.refuse ? { message: database.refuse } : null };
    },
    storage: { from: () => ({
      list: async (folder: string) => ({ data: [{ name: "a.jpg" }, { name: "b.jpg" }].map(file => ({ ...file, folder })) }),
      remove: async (paths: string[]) => { removed.push(paths); return { error: null }; },
    }) },
    auth: { admin: { deleteUser: async (id: string) => { deleted.push(id); return { error: database.deleteFails ? { message: "no" } : null }; } } },
  }),
}));

let handler: (request: Request) => Promise<Response>;
const target = "00000000-0000-4000-8000-0000000000a5";
const call = (body: unknown, token: string | null = "Bearer admin-token") => handler(new Request("https://project.example/functions/v1/admin-delete-account", {
  method: "POST", headers: token ? { authorization: token, "content-type": "application/json" } : { "content-type": "application/json" }, body: JSON.stringify(body),
}));

beforeAll(async () => {
  vi.stubGlobal("Deno", { serve: (fn: typeof handler) => { handler = fn; }, env: { get: (name: string) => env[name] } });
  await import("./index.ts");
});
beforeEach(() => {
  Object.assign(env, { SUPABASE_URL: "http://db.example", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service" });
  asked.length = removed.length = deleted.length = 0;
  database.refuse = null;
  database.deleteFails = false;
});

describe("admin-delete-account function", () => {
  it("wants a signed-in caller and a whole request", async () => {
    expect((await call({ user: target, confirm: "binh", reason: "spam" }, null)).status).toBe(401);
    expect((await call({ user: "not-an-id", confirm: "binh", reason: "spam" })).status).toBe(400);
    expect((await call({ user: target, confirm: "", reason: "spam" })).status).toBe(400);
    expect((await call({ user: target, confirm: "binh", reason: "x" })).status).toBe(400);
    expect(deleted).toEqual([]);
  });
  it("lets the database judge the admin and the name typed back, as the admin who asked", async () => {
    database.refuse = "not allowed";
    expect((await call({ user: target, confirm: "binh", reason: "tài khoản rác" })).status).toBe(403);
    database.refuse = "confirmation does not match";
    const refused = await call({ user: target, confirm: "binh", reason: "tài khoản rác" });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "confirmation does not match" });
    expect(asked.at(-1)).toEqual({ name: "admin_prepare_account_deletion", args: { p_user: target, p_confirm: "binh", p_reason: "tài khoản rác" }, as: "Bearer admin-token" });
    expect(deleted).toEqual([]);
  });
  it("then removes the photos of the day and the account", async () => {
    const answer = await call({ user: target, confirm: " @binh ", reason: "tài khoản rác" });
    expect(answer.status).toBe(200);
    expect(asked[0]!.args.p_confirm).toBe("@binh");
    expect(removed).toEqual([[`${target}/a.jpg`, `${target}/b.jpg`]]);
    expect(deleted).toEqual([target]);
  });
  it("says so when the account could not be deleted", async () => {
    database.deleteFails = true;
    expect((await call({ user: target, confirm: "binh", reason: "tài khoản rác" })).status).toBe(500);
  });
});

describe("attestation v3: the gateway signed the database call", () => {
  const signedHeaders = {
    "content-type": "text/plain; charset=utf-8", "content-digest": "sha-256=:AA=:", "x-crypto-request-id": "req-1",
    "x-crypto-session": "0b9e3c52-0000-4000-8000-000000000001", "x-crypto-subject": "11111111-1111-4111-8111-111111111111",
    "signature-input": 'gw=("@method");created=1', signature: "gw=:AA=:",
  };
  const signedBody = JSON.stringify({ fn: "admin_prepare_account_deletion", args: { p_user: target, p_confirm: "someone", p_reason: "spam account" } });
  const forwarded: { url: string; headers: Headers; body: string }[] = [];
  let answer = { status: 200, body: {} as unknown };

  beforeEach(() => {
    forwarded.length = 0;
    answer = { status: 200, body: { user_id: target } };
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      forwarded.push({ url, headers: new Headers(init.headers), body: String(init.body) });
      return new Response(JSON.stringify(answer.body), { status: answer.status });
    }));
  });

  it("forwards the signed bytes unchanged and deletes the account named inside them", async () => {
    const response = await call({ gw: { body: signedBody, headers: signedHeaders } });
    expect(response.status).toBe(200);
    expect(forwarded).toHaveLength(1);
    expect(forwarded[0].url).toBe("http://db.example/rest/v1/rpc/gw");
    expect(forwarded[0].body).toBe(signedBody);
    expect(forwarded[0].headers.get("signature")).toBe(signedHeaders.signature);
    expect(forwarded[0].headers.get("authorization")).toBe("Bearer admin-token");
    expect(asked).toHaveLength(0);
    expect(deleted).toEqual([target]);
  });

  it("deletes nobody when the database refuses the signature", async () => {
    answer = { status: 403, body: { message: "not authorized: gateway attestation bad_signature" } };
    const response = await call({ gw: { body: signedBody, headers: signedHeaders } });
    expect(response.status).toBe(403);
    expect(deleted).toEqual([]);
  });

  it("refuses a signed call for any other function, or with a header missing", async () => {
    const other = JSON.stringify({ fn: "admin_account_action", args: { p_user: target } });
    expect((await call({ gw: { body: other, headers: signedHeaders } })).status).toBe(400);
    const { signature: _dropped, ...partial } = signedHeaders;
    expect((await call({ gw: { body: signedBody, headers: partial } })).status).toBe(400);
    expect(forwarded).toHaveLength(0);
    expect(deleted).toEqual([]);
  });
});
