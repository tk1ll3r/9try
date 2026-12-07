import { HttpError, serviceRpc } from "../http.js";
import { socKeys } from "../keystore.js";
import { route } from "./route.js";

// Public transparency endpoints (RFC 6962 §4.3–§4.5, spec §C): anyone can read the latest Signed Tree
// Head, check consistency between two heads, fetch an inclusion proof for an event hash, or download
// the public keys to verify them offline. Database reads run as service principal svc:public through gw.

const pub = { plane: "public", action: "public.jwks" };
const HEX64 = /^[0-9a-f]{64}$/;

function positiveInt(value, name) {
  if (value === null || !/^\d+$/.test(value)) throw new HttpError(400, `${name}_invalid`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new HttpError(400, `${name}_invalid`);
  return parsed;
}

export const transparencyRoutes = [
  route("GET", "/crypto/api/audit/ct/v1/get-sth", {
    ...pub,
    event: "transparency_sth_read",
    handler: async call => {
      const sth = await serviceRpc(call.env, "svc:public", "crypto_public_sth", {}, { requestId: call.event.request_id });
      if (!sth?.tree_size) throw new HttpError(404, "no_sth_available", "No signed tree head has been recorded yet.");
      return sth;
    },
  }),

  route("GET", "/crypto/api/audit/ct/v1/get-sth-consistency", {
    ...pub,
    event: "transparency_consistency_read",
    handler: call => {
      const first = positiveInt(call.url.searchParams.get("first"), "first");
      const second = positiveInt(call.url.searchParams.get("second"), "second");
      if (first > second) throw new HttpError(400, "sizes_out_of_order");
      return serviceRpc(call.env, "svc:public", "crypto_public_consistency", { p_first: first, p_second: second }, { requestId: call.event.request_id });
    },
  }),

  route("GET", "/crypto/api/audit/ct/v1/get-proof-by-hash", {
    ...pub,
    event: "transparency_inclusion_read",
    handler: call => {
      const hash = (call.url.searchParams.get("hash") ?? "").toLowerCase();
      if (!HEX64.test(hash)) throw new HttpError(400, "hash_invalid");
      const treeSize = positiveInt(call.url.searchParams.get("tree_size"), "tree_size");
      return serviceRpc(call.env, "svc:public", "crypto_public_inclusion", { p_hash: hash, p_tree_size: treeSize }, { requestId: call.event.request_id });
    },
  }),

  route("GET", "/crypto/api/.well-known/soc-keys.json", {
    ...pub,
    event: "soc_keys_read",
    handler: call => socKeys(call.env),
  }),
];
