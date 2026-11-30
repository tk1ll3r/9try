// What each refusal code of the gateway means, in words a person reading the console understands.
//
// A code is `error` or `error:reason` exactly as the gateway writes it in the answer, the decision
// trace and the edge log (worker/crypto). A code missing here is shown as it is, never guessed.

import type { StepName } from "./Exchange";

export interface Explanation {
  /** One sentence: what happened. */
  text: string;
  step: StepName | "route";
  /** The standard or rule the check comes from, when there is one. */
  basis?: string;
}

const proof = (text: string, basis = "RFC 9449 §4.3"): Explanation => ({ text, step: "proof", basis });
const token = (text: string, basis = "RFC 8725 / RFC 9068"): Explanation => ({ text, step: "token", basis });
const policy = (text: string): Explanation => ({ text, step: "policy", basis: "policy.js, crypto-gateway-v2" });
const backend = (text: string, basis?: string): Explanation => ({ text, step: "backend", basis });

export const REASONS: Record<string, Explanation> = {
  // guard
  blocked: { text: "This address is blocked for a while after repeated failed checks; nothing else was looked at.", step: "guard", basis: "abuse guard (T10)" },
  rate_limited: { text: "Over the request budget for this window; the answer says when to try again.", step: "guard", basis: "RFC 6585 429, RateLimit headers" },
  guard_unavailable: { text: "The guard did not answer, so the gateway refused (fail closed).", step: "guard", basis: "T9-SR-11" },
  auto_failed_checks: { text: "The guard blocked this caller after too many failed token or proof checks.", step: "guard", basis: "abuse guard (T10)" },
  crypto_route_not_found: { text: "No such endpoint. Refused before any credential was read.", step: "route" },
  origin_not_allowed: { text: "The page that sent this is not an allowed origin.", step: "route", basis: "CORS" },

  // token
  admin_token_required: token("No gateway token was presented."),
  "admin_token_invalid:malformed": token("The token is not a well-formed JWT."),
  "admin_token_invalid:wrong_type": token("The token is not an access token (typ must be at+jwt).", "RFC 9068 §2.1"),
  "admin_token_invalid:algorithm_not_allowed": token("The token names an algorithm the gateway never accepts (algorithm confusion).", "RFC 8725 §3.1"),
  "admin_token_invalid:unknown_kid": token("The token names a key the gateway does not know, or one that was retired."),
  "admin_token_invalid:algorithm_key_mismatch": token("The algorithm in the header is not the one bound to that key id.", "RFC 8725 §3.1"),
  "admin_token_invalid:bad_signature": token("The signature does not verify: the token was changed or forged."),
  "admin_token_invalid:expired": token("The token is past its five-minute lifetime."),
  "admin_token_invalid:wrong_audience": token("The token was issued for another audience.", "RFC 8725 §3.9"),
  "admin_token_invalid:wrong_issuer": token("The token was issued by someone else."),
  "admin_token_invalid:missing_claims": token("The token lacks its subject, session or key binding (cnf.jkt)."),
  supabase_token_required: token("The sign-in token of the person was not sent along.", "Supabase Auth"),
  supabase_token_invalid: token("The sign-in token of the person was refused by Supabase Auth.", "Supabase Auth"),
  token_subject_mismatch: token("The gateway token and the sign-in token name different people."),
  "admin_role_required:non_admin_token_request": token("A normal account asked for an admin token and was refused.", "T9-SR-06"),

  // proof
  dpop_required: proof("No DPoP proof came with a token that is bound to a key."),
  dpop_key_mismatch: proof("The proof was signed by another key than the one the token is bound to: a stolen token.", "RFC 9449 §6"),
  dpop_replayed: proof("This exact proof (its jti) was already used: a replay.", "RFC 9449 §11.1"),
  "dpop_invalid:bad_signature": proof("The proof's signature does not verify."),
  "dpop_invalid:stale": proof("The proof is too old (or its clock is far off)."),
  "dpop_invalid:issued_in_future": proof("The proof says it was made in the future: a clock far off."),
  "dpop_invalid:method_mismatch": proof("The proof was made for another HTTP method (htm)."),
  "dpop_invalid:address_mismatch": proof("The proof was made for another address (htu)."),
  "dpop_invalid:token_hash_mismatch": proof("The proof was made for another token (ath)."),
  "dpop_invalid:wrong_type": proof("The proof is not of type dpop+jwt."),
  "dpop_invalid:private_key_in_proof": proof("The proof carries a private key in its header and is refused."),
  "dpop_invalid:missing_claims": proof("The proof lacks jti or iat."),

  // policy
  "policy_denied:no_matching_rule": policy("No policy rule covers this action: denied by default."),
  "policy_denied:scope_not_granted": policy("The token's scope does not include this action."),
  "policy_denied:role_not_granted": policy("The caller's role may not do this (function-level authorization)."),
  "policy_denied:zone_mismatch": policy("The object is in another zone than the caller (attribute rule)."),
  "policy_denied:not_owner_or_shared": policy("The object is neither the caller's nor shared with them (relationship rule)."),
  "policy_denied:not_owner": policy("Only the owner may change this object (relationship rule)."),

  // backend and database
  "object_access_denied:backend_not_owner_or_shared": backend("The gateway let it through, the resource server refused the object (BOLA stopped at the backend).", "OWASP API1:2023"),
  object_access_denied: backend("The resource server refused this object.", "OWASP API1:2023"),
  "not_authorized:session_ended": backend("The admin session behind this token was revoked or expired.", "T9-SR-03"),
  "not_authorized:role_missing": backend("The database found no active admin role for this account.", "T9-SR-06"),
  "not_authorized:gateway_attestation": backend("The database refused a call without a valid gateway attestation.", "T9-SR-15"),
  "not_authorized:not_authenticated": backend("The database saw no signed-in person."),
  database_error: backend("The database refused the request."),
  database_unavailable: backend("The database could not be reached; the request was refused."),

  // response actions
  key_still_signing: backend("The key that signs new tokens cannot be retired; rotate first.", "T9-SR-08"),
  key_not_found: backend("No key with this id is accepted now."),
  block_self: backend("That is the address this console calls from; blocking it would lock the admin out.", "T9-SR-12"),
  signing_key_not_configured: backend("Rotation needs a configured signing key (CRYPTO_ADMIN_PRIVATE_JWK)."),
  key_store_unavailable: backend("The key store did not answer; nothing was changed."),
  telemetry_unavailable: backend("The edge log did not answer."),
  siem_unavailable: backend("The lab SIEM is not reachable from this gateway (it runs on the lab machine only)."),
  gan_unavailable: backend("The lab's dataset generator is not reachable from this gateway."),
};

/** Refusals that say a lab service is not running, not that a request was misused. */
export const isLabService = (code: string | null | undefined) => /^(siem|gan)_/.test(code ?? "");

/** The explanation of a code, trying `error:reason` first, then `error`. */
export function explain(code: string | null | undefined): Explanation | null {
  if (!code) return null;
  return REASONS[code] ?? REASONS[code.split(":")[0]] ?? null;
}
