import { HttpError, pseudonym, rpc } from "./http.js";
import { admit, limitsOf, quota, strike } from "./guard.js";
import { issueNonce, noncesEnabled, verifyDpop } from "./dpop.js";
import { checkIngestPolicy, verifyIngestProof, verifyIngestToken } from "./ingest.js";
import { decide } from "./policy.js";
import { emit } from "./telemetry.js";
import { supabaseUser, verifyToken } from "./tokens.js";

// The policy enforcement point. Every request walks the same named steps, cheapest first:
//
//   guard → token → proof → quota → policy → backend
//
// A plane (admin, sandbox, mint, public) says what each step means for its routes. A route
// only names its plane and action and supplies the handler that runs as the backend step. To add
// an endpoint, add a route (routes/*.js); to add a kind of caller, add a plane here.

export const STEPS = ["guard", "token", "proof", "quota", "policy", "backend"];

/** What happened at each step of one request. It is returned to the caller and never holds a secret. */
export class Trace {
  constructor() {
    this.steps = [];
  }

  async step(name, run) {
    // In a Worker the clock moves only across I/O, so a step of pure computation reads 0 ms.
    const started = Date.now();
    try {
      const value = await run();
      this.steps.push({ step: name, result: "pass", ms: Date.now() - started });
      return value;
    } catch (error) {
      const reason = error instanceof HttpError ? (error.detail?.reason ? `${error.code}:${error.detail.reason}` : error.code) : "gateway_error";
      // A refusal inside an outer step (the policy asked from a handler) is recorded once, where it happened.
      if (error.traced) this.steps.push({ step: name, result: "skip", ms: Date.now() - started, reason: "not_reached" });
      else this.steps.push({ step: name, result: "fail", ms: Date.now() - started, reason });
      error.traced = true;
      throw error;
    }
  }

  skip(name, reason) {
    this.steps.push({ step: name, result: "skip", ms: 0, reason });
  }

  get failed() {
    return this.steps.find(item => item.result === "fail") ?? null;
  }

  headers() {
    return {
      "Server-Timing": this.steps.map(item => `${item.step};dur=${item.ms}`).join(", "),
      "X-Decision-Trace": JSON.stringify(this.steps),
    };
  }
}

function bearer(request, scheme) {
  const header = request.headers.get("authorization") ?? "";
  return header.toLowerCase().startsWith(`${scheme.toLowerCase()} `) ? header.slice(scheme.length + 1).trim() : "";
}

async function guardStep(call, limitName) {
  const { env, trace } = call;
  const result = await trace.step("guard", () => admit(env, call.guardKey, limitsOf(env)[limitName]));
  Object.assign(call.headers, result.headers);
}

async function quotaStep(call, prefix, limitName) {
  const result = await call.trace.step("quota", () => quota(call.env, `${prefix}:${call.subject}`, limitsOf(call.env)[limitName]));
  Object.assign(call.headers, result.headers);
}

async function policyStep(call, input, mode) {
  const decision = await call.trace.step("policy", async () => {
    const result = decide({ plane: call.route.plane, action: call.route.action, subject: call.subject, ...input }, mode);
    call.event.policy_id = result.policy_id;
    call.event.policy_version = result.policy_version;
    if (!result.allow) throw new HttpError(403, "policy_denied", "The policy does not allow this request.", { reason: result.reason });
    return result;
  });
  call.decision = decision;
}

/** A gateway token plus the Supabase session of the same person: the two must name one subject. */
async function gatewayToken(call, plane) {
  const { env, request, trace } = call;
  await trace.step("token", async () => {
    const token = bearer(request, "DPoP");
    if (!token) throw new HttpError(401, "admin_token_required");
    call.token = token;
    call.claims = await verifyToken(env, plane, token);
    call.event.token_alg = call.claims.alg;
    call.event.token_kid = call.claims.kid;
    call.event.session_id = call.claims.sid;
    call.supabaseToken = request.headers.get("x-supabase-token") ?? "";
    if (!call.supabaseToken) throw new HttpError(401, "supabase_token_required");
    const user = await supabaseUser(env, call.supabaseToken);
    if (call.claims.sub !== user.sub) throw new HttpError(403, "token_subject_mismatch");
    call.subject = user.sub;
    call.event.actor_hash = await pseudonym(env, "actor", user.sub);
  });
  await trace.step("proof", async () => {
    call.proof = await verifyDpop({ request, env, proof: request.headers.get("dpop"), token: call.token, expectedJkt: call.claims.cnf.jkt, requireAth: true });
    call.event.dpop_status = "valid";
  });
}

const PLANES = {
  /** Open facts such as the public keys. Only the guard stands in front of them. */
  async public(call) {
    await guardStep(call, "ip");
    for (const name of ["token", "proof", "quota", "policy"]) call.trace.skip(name, "public_route");
  },

  /** Token endpoints: a Supabase sign-in and a first proof are exchanged for a bound gateway token. */
  async mint(call) {
    const { env, request, trace } = call;
    await guardStep(call, "ip");
    await trace.step("token", async () => {
      call.supabaseToken = bearer(request, "Bearer");
      if (!call.supabaseToken) throw new HttpError(401, "supabase_token_required");
      const user = await supabaseUser(env, call.supabaseToken);
      call.subject = user.sub;
      call.event.actor_hash = await pseudonym(env, "actor", user.sub);
    });
    await trace.step("proof", async () => {
      // The first proof covers the sign-in token it comes with (ath), so it cannot be moved to another.
      call.proof = await verifyDpop({ request, env, proof: request.headers.get("dpop"), token: call.supabaseToken, requireAth: true, requireNonce: noncesEnabled(env) });
      call.event.dpop_status = "valid";
    });
    // The next proof for this endpoint uses the newest nonce.
    if (noncesEnabled(env)) call.headers["DPoP-Nonce"] = await issueNonce(env);
    await quotaStep(call, "token", "token");
    call.trace.skip("policy", "decided_by_handler");
  },

  async admin(call) {
    await guardStep(call, "ip");
    await gatewayToken(call, "admin");
    await quotaStep(call, "api", "api");
    await policyStep(call, { scope: call.claims.scope, roles: call.claims.roles });
    // The database checks the role and the live session again on every call; this keeps the session fresh.
    call.sessionId = call.claims.sid;
    call.prepare = () => rpc(call.env, call.supabaseToken, "crypto_touch_session", { p_session_id: call.sessionId }, {
      requestId: call.event.request_id,
      sessionId: call.sessionId,
      subject: call.subject,
    });
  },

  /** App G operational admin plane (/admin): same 6-stage PEP, strictly isolated to the app_admin role. */
  async app_admin(call) {
    await guardStep(call, "ip");
    await gatewayToken(call, "admin");
    await quotaStep(call, "api", "api");
    await policyStep(call, { scope: call.claims.scope, roles: call.claims.roles });
    call.sessionId = call.claims.sid;
    call.prepare = () => rpc(call.env, call.supabaseToken, "crypto_touch_session", { p_session_id: call.sessionId }, {
      requestId: call.event.request_id,
      sessionId: call.sessionId,
      subject: call.subject,
    });
  },

  /**
   * A resource with no real data, for experiments. It accepts only sandbox tokens (their own
   * audience, 120 s, from POST /crypto/api/sandbox/token), never an admin token. Profile p0 takes
   * the sandbox token as a plain bearer token; p1 demands the proof. It never calls the database, so
   * a load test stays inside the Worker.
   */
  async sandbox(call) {
    const { env, request, trace, url } = call;
    const profile = url.searchParams.get("profile") === "p0" ? "p0" : "p1";
    call.event.token_type = profile === "p0" ? "bearer" : "DPoP";
    await guardStep(call, "sandboxIp");
    await trace.step("token", async () => {
      const token = bearer(request, "DPoP") || (profile === "p0" ? bearer(request, "Bearer") : "");
      if (!token) throw new HttpError(401, "admin_token_required");
      call.token = token;
      call.claims = await verifyToken(env, "sandbox", token);
      call.subject = call.claims.sub;
      call.event.token_alg = call.claims.alg;
      call.event.token_kid = call.claims.kid;
      call.event.session_id = call.claims.sid;
      call.event.actor_hash = await pseudonym(env, "actor", call.claims.sub);
    });
    if (profile === "p0") {
      trace.skip("proof", "bearer_profile");
      call.event.dpop_status = "not_required";
    } else {
      await trace.step("proof", async () => {
        call.proof = await verifyDpop({ request, env, proof: request.headers.get("dpop"), token: call.token, expectedJkt: call.claims.cnf.jkt, requireAth: true });
        call.event.dpop_status = "valid";
      });
    }
    await quotaStep(call, "sandbox", "sandbox");
    call.trace.skip("policy", "decided_by_handler");
  },

  /**
   * Signed external log ingestion plane (P3, Spec §B): reuses the 6 PEP stages:
   *   guard (IP) -> token (RFC 9421 by source public JWK, 60s cache) -> proof (TLS 1.3 + nonce replay)
   *   -> quota (30/min per keyid) -> policy (source active & org enabled) -> backend (ingest.js).
   */
  async ingest(call) {
    await guardStep(call, "ip");
    await call.trace.step("token", () => verifyIngestToken(call));
    await call.trace.step("proof", () => verifyIngestProof(call));
    await quotaStep(call, "ingest", "ingest");
    await call.trace.step("policy", () => checkIngestPolicy(call));
  },
};

/** Runs one matched route through its plane and its handler. Throws HttpError on any refusal. */
export async function enforce(call) {
  const plane = PLANES[call.route.plane];
  if (!plane) throw new HttpError(500, "unknown_plane");
  await plane(call);
  return call.trace.step("backend", async () => {
    await call.prepare?.();
    return call.route.handler(call);
  });
}

/** Lets a handler ask the policy itself, for routes whose input is only known inside the handler. */
export function decideIn(call, input, mode) {
  // The plane recorded the policy step as skipped; replace that record with the real decision.
  const index = call.trace.steps.findIndex(item => item.step === "policy");
  if (index >= 0) call.trace.steps.splice(index, 1);
  return policyStep(call, input, mode);
}

/** After a refusal: count failed credential checks against the caller and log what is worth logging. */
export function afterRefusal(call, error) {
  const { env, exec, trace } = call;
  const failed = trace.failed;
  const credentialFailure = error.status === 401 && failed && (failed.step === "token" || failed.step === "proof");
  if (credentialFailure) {
    exec.waitUntil(strike(env, call.guardKey, limitsOf(env).strike).then(result => {
      if (result?.created) emit(env, exec, { ...call.event, event_type: "auto_block_created", decision: "deny", reason: "auto_failed_checks", status: 429, stage: "guard" });
    }).catch(() => undefined));
  }
  // A flood of refusals is one event when it starts, not one event per refused request.
  return error.status !== 429 || Boolean(error.detail?.first);
}
