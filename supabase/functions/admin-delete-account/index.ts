import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { json, preflight } from "../_shared/cors.ts";

// An app admin deletes someone else's account from /admin. The database checks the admin, the reason and the
// @username typed back, hands the person's groups over and logs it all (admin_prepare_account_deletion, 0124);
// then the account goes as it does when people delete their own (delete-account): their photos of the day at once,
// the auth user, and everything that hangs on it. Files left on R2 are swept by the push worker within the hour.

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  const request = readRequest(await req.json().catch(() => null));
  if (!request) return json({ error: "invalid request" }, 400);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return json({ error: "server not configured" }, 500);

  // As the admin who asked: the database refuses anyone who is not an app admin, and when gateway
  // attestation is enforced it also refuses any call that bypassed the CryptoTrust Worker.
  const forwardedHeaders: Record<string, string> = { Authorization: authorization };
  const gatewayHeader = req.headers.get("x-crypto-gateway");
  const requestIdHeader = req.headers.get("x-crypto-request-id");
  if (gatewayHeader) forwardedHeaders["X-Crypto-Gateway"] = gatewayHeader;
  if (requestIdHeader) forwardedHeaders["X-Crypto-Request-Id"] = requestIdHeader;

  const adminClient = createClient(url, anonKey, { global: { headers: forwardedHeaders } });
  const { error: prepareError } = await adminClient.rpc("admin_prepare_account_deletion", {
    p_user: request.user, p_confirm: request.confirm, p_reason: request.reason,
  });
  if (prepareError) {
    const authRefusal = /not allowed|not authorized|session expired|not authenticated|approval_required/i.test(prepareError.message);
    return json({ error: prepareError.message }, authRefusal ? 403 : 409);
  }

  const service = createClient(url, serviceKey);
  const photos = service.storage.from("moments");
  const { data: files } = await photos.list(request.user, { limit: 1000 });
  if (files?.length) await photos.remove(files.map(file => `${request.user}/${file.name}`));

  const { error: deleteError } = await service.auth.admin.deleteUser(request.user);
  if (deleteError) return json({ error: "account deletion failed" }, 500);
  return json({ ok: true });
});
