import { HttpError, checkOrigin, cors, json, preflight, pseudonym } from "./http.js";
import { admit, limitsOf } from "./guard.js";
import { afterRefusal, enforce, Trace } from "./pep.js";
import { POLICY_VERSION } from "./policy.js";
import { findRoute } from "./routes/index.js";
import { emit } from "./telemetry.js";

export { CryptoGuard } from "./guard.js";
export { CryptoTelemetry } from "./telemetry.js";
export { CryptoKeyStore } from "./keystore.js";

// Entry of the CryptoTrust gateway: find the route, walk the enforcement steps, answer, and log.
//
//   http.js       errors, JSON, CORS, hashing, database calls
//   guard.js      admission, quotas, blocks, replay memory, key store (Durable Object)
//   tokens.js     gateway tokens and signing keys
//   dpop.js       proof of possession
//   policy.js     the decision function
//   pep.js        the steps and the planes
//   routes/*.js   the endpoints
//   telemetry.js  the edge security log (Durable Object)

function readablePath(url) {
  let path = url.pathname;
  try { path = decodeURIComponent(path); } catch { /* a malformed escape matches no route */ }
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

async function describe(request, env, url, found) {
  const cf = request.cf ?? {};
  const address = request.headers.get("cf-connecting-ip") ?? "local";
  const ipHash = (await pseudonym(env, "ip", address)).slice(0, 16);
  const plane = found?.route.plane ?? "unknown";
  return {
    guardKey: `${plane === "sandbox" ? "sandbox" : "api"}:${ipHash}`,
    event: {
      request_id: request.headers.get("cf-ray") ?? crypto.randomUUID(),
      event_type: found?.route.event ?? "crypto_api_request",
      plane,
      method: request.method,
      // The matched pattern's own path is logged for parameterised routes, so no object id reaches the log.
      route: readablePath(url)
        .replace(/\/\d+(?=\/|$)/g, "/{id}")
        .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27}(?=\/|$)/g, "/{id}")
        .replace(/\/(api|sandbox):[0-9a-f]{16}$/, "/{key}")
        .replace(/\/keys\/[^/]+\/retire$/, "/keys/{kid}/retire"),
      actor_hash: null,
      ip_hash: ipHash,
      dpop_status: "none",
      token_type: plane === "public" ? "none" : "DPoP",
      tls_version: cf.tlsVersion ?? null,
      tls_cipher: cf.tlsCipher ?? null,
      country: cf.country ?? null,
      asn: cf.asn ?? null,
    },
  };
}

export async function handleCryptoRequest(request, env, ctx) {
  if (request.method === "OPTIONS") return preflight(request, env);

  const url = new URL(request.url);
  const path = readablePath(url);
  const found = findRoute(request.method.toUpperCase(), path);
  const started = Date.now();
  const trace = new Trace();
  const { guardKey, event } = await describe(request, env, url, found);
  const call = { request, env, exec: ctx, url, trace, event, guardKey, headers: {}, route: found?.route, params: found?.params ?? [] };
  const respond = (body, status, { quiet = false } = {}) => json(body, status, {
    ...cors(request, env),
    ...call.headers,
    ...(quiet ? {} : trace.headers()),
    "X-Request-Id": event.request_id,
    "X-Crypto-Policy-Version": POLICY_VERSION,
  });

  try {
    checkOrigin(request, env);
    // An unknown address is refused before any check that costs something.
    if (!found) {
      await trace.step("guard", () => admit(env, guardKey, limitsOf(env).ip));
      throw new HttpError(404, "crypto_route_not_found");
    }
    const payload = await enforce(call);
    const okStatus = call.status ?? call.route?.status ?? 200;
    emit(env, ctx, { ...event, status: okStatus, decision: "allow", reason: null, latency_ms: Date.now() - started });
    return respond(payload, okStatus);
  } catch (error) {
    const known = error instanceof HttpError;
    const status = known ? error.status : 500;
    const code = known ? error.code : "gateway_error";
    const reason = known && error.detail?.reason ? `${code}:${error.detail.reason}` : code;
    Object.assign(call.headers, known ? error.headers : null);
    const worthLogging = afterRefusal(call, known ? error : new HttpError(500, code));
    if (worthLogging) {
      emit(env, ctx, { ...event, status, decision: "deny", reason, stage: trace.failed?.step ?? null, latency_ms: Date.now() - started });
    }
    // Outside the sandbox, a caller refused at the token or proof step learns only that it was refused
    // and the request id; which check failed is in the edge log, where the console reads it.
    // Transport/size/service-availability codes (503, 413, 403 tls_1_3_required, 400 use_dpop_nonce) are preserved.
    const preserve = status >= 500 || status === 413 || status === 409 || status === 422 || code === "use_dpop_nonce" || code === "tls_1_3_required";
    const quiet = !preserve && call.route?.plane !== "sandbox" && ["token", "proof"].includes(trace.failed?.step);
    if (quiet) return respond({ error: "unauthorized", reason: null, message: "Authentication failed.", request_id: event.request_id }, status === 403 ? 401 : status, { quiet: true });
    return respond({
      error: code,
      reason: known ? error.detail?.reason ?? null : null,
      message: status >= 500 ? "The CryptoTrust gateway could not complete the request." : error.message,
      request_id: event.request_id,
      ...(status === 429 ? { retry_after: error.detail?.retry_after } : {}),
      ...(known && error.detail?.extra && typeof error.detail.extra === "object" ? error.detail.extra : {}),
    }, status);
  }
}
