import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { json, preflight } from "../_shared/cors.ts";

// An app admin deletes someone else's account from /admin. The database checks the admin, the reason and the
// @username typed back, hands the person's groups over and logs it all (admin_prepare_account_deletion, 0124);
// then the account goes as it does when people delete their own (delete-account): their photos of the day at once,
// the auth user, and everything that hangs on it. Files left on R2 are swept by the push worker within the hour.

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const GW_HEADERS = ["content-type", "content-digest", "x-crypto-request-id", "x-crypto-session", "x-crypto-subject", "signature-input", "signature"];

/**
 * Attestation v3 (migration 0130): the gateway signed the database call itself. This function only
 * forwards it to /rest/v1/rpc/gw unchanged, and deletes the account named inside the signed body.
 */
export function readSignedRequest(body: unknown): { body: string; headers: Record<string, string>; user: string } | null {
  if (!body || typeof body !== "object") return null;
  const gw = (body as Record<string, unknown>).gw;
  if (!gw || typeof gw !== "object") return null;
  const { body: text, headers } = gw as Record<string, unknown>;
  if (typeof text !== "string" || text.length > 8 * 1024 || !headers || typeof headers !== "object") return null;
  const picked: Record<string, string> = {};
  for (const name of GW_HEADERS) {
    const value = (headers as Record<string, unknown>)[name];
    if (typeof value !== "string" || value.length > 512) return null;
    picked[name] = value;
  }
  let call: { fn?: unknown; args?: Record<string, unknown> };
  try { call = JSON.parse(text); } catch { return null; }
  if (call.fn !== "admin_prepare_account_deletion" || typeof call.args?.p_user !== "string" || !uuid.test(call.args.p_user)) return null;
  return { body: text, headers: picked, user: call.args.p_user };
}

/** The request's body when it is whole: whose account, the name typed back, and the reason. */
export function readRequest(body: unknown): { user: string; confirm: string; reason: string } | null {
  if (!body || typeof body !== "object") return null;
  const { user, confirm, reason } = body as Record<string, unknown>;
  if (typeof user !== "string" || !uuid.test(user)) return null;
  if (typeof confirm !== "string" || !confirm.trim() || confirm.length > 80) return null;
  if (typeof reason !== "string" || reason.trim().length < 3 || reason.trim().length > 300) return null;
  return { user, confirm: confirm.trim(), reason: reason.trim() };
}

Deno.serve(async (req) => {
  const asked = preflight(req);
  if (asked) return asked;
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const authorization = req.headers.get("authorization");
  if (!authorization) return json({ error: "unauthorized" }, 401);
  const raw = await req.json().catch(() => null);
  const signed = readSignedRequest(raw);
  const request = signed ? null : readRequest(raw);
  if (!signed && !request) return json({ error: "invalid request" }, 400);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return json({ error: "server not configured" }, 500);

  let user: string;
  if (signed) {
    // v3: forward the gateway's signed call byte for byte, as the admin who asked.
    let response: Response;
    try {
      response = await fetch(`${url}/rest/v1/rpc/gw`, {
        method: "POST",
        headers: { ...signed.headers, apikey: anonKey, Authorization: authorization, Accept: "application/json" },
        body: signed.body,
      });
    } catch {
      return json({ error: "database unavailable" }, 502);
    }
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      const message = String(data?.message ?? "account deletion refused");
      const authRefusal = response.status === 401 || response.status === 403 || /not allowed|not authorized|session expired|not authenticated|approval_required/i.test(message);
      return json({ error: message }, authRefusal ? 403 : 409);
    }
    user = signed.user;
  } else {
    // Legacy (attestation v1/v2, until migration 0131): the database refuses anyone who is not an app
    // admin, and when attestation is enforced any call that bypassed the CryptoTrust Worker.
    const forwardedHeaders: Record<string, string> = { Authorization: authorization };
    const gatewayHeader = req.headers.get("x-crypto-gateway");
    const requestIdHeader = req.headers.get("x-crypto-request-id");
    if (gatewayHeader) forwardedHeaders["X-Crypto-Gateway"] = gatewayHeader;
    if (requestIdHeader) forwardedHeaders["X-Crypto-Request-Id"] = requestIdHeader;

    const adminClient = createClient(url, anonKey, { global: { headers: forwardedHeaders } });
    const { error: prepareError } = await adminClient.rpc("admin_prepare_account_deletion", {
      p_user: request!.user, p_confirm: request!.confirm, p_reason: request!.reason,
    });
    if (prepareError) {
      const authRefusal = /not allowed|not authorized|session expired|not authenticated|approval_required/i.test(prepareError.message);
      return json({ error: prepareError.message }, authRefusal ? 403 : 409);
    }
    user = request!.user;
  }

  const service = createClient(url, serviceKey);
  const photos = service.storage.from("moments");
  const { data: files } = await photos.list(user, { limit: 1000 });
  if (files?.length) await photos.remove(files.map(file => `${user}/${file.name}`));

  const { error: deleteError } = await service.auth.admin.deleteUser(user);
  if (deleteError) return json({ error: "account deletion failed" }, 500);
  return json({ ok: true });
});
