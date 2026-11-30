import { sandboxPath, type ProofSigner, type RawRequest, type SandboxTarget, type VariantInfo } from "../domain/Exchange";

// The ways the console can send a sandbox request: once correctly, and once for each misuse the
// gateway must refuse. A variant only ever builds a request the browser could build anyway; the
// gateway has no "attack" endpoint.
//
// To add one: append an entry with what it does, the answer the gateway must give, and `build`.

export interface ForgeContext {
  target: SandboxTarget;
  token: string;
  /** The key the token is bound to. */
  dpop: ProofSigner;
  /** Another key: someone who holds the token and not its key. */
  stranger: ProofSigner;
}

export interface Variant extends VariantInfo {
  /** Fields of the target this variant fixes, whatever was chosen on screen. */
  target?: Partial<SandboxTarget>;
  /** The requests to send, in order. The answer to the last one is the result. */
  build(context: ForgeContext): Promise<RawRequest[]>;
}

const encode = (value: unknown) => btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
const decode = (part: string) => JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))) as Record<string, unknown>;

/** The same token with other header fields. Its signature no longer matters: the header is refused first. */
function reheader(token: string, change: (header: Record<string, unknown>) => Record<string, unknown>) {
  const [header, payload] = token.split(".");
  return `${encode(change(decode(header)))}.${payload}.AAAA`;
}

/** A complete, correct request; a variant changes one part of it. */
async function correct({ target, token, dpop }: ForgeContext, change: Partial<RawRequest> = {}): Promise<RawRequest> {
  const path = sandboxPath(target);
  // The sandbox never reads the database, so the Supabase session is not sent to it.
  const request: RawRequest = { method: target.method, path, authorization: `DPoP ${token}`, ...change };
  if (!("proof" in change)) request.proof = await dpop.proof(target.method, path, token);
  return request;
}

const one = async (request: Promise<RawRequest>) => [await request];
const p1 = { profile: "p1" } as const;
const aliceItem = { item: 1, method: "GET", profile: "p1" } as const;

export const variants: Variant[] = [
  {
    id: "valid", group: "baseline", label: "Valid request", threat: "—", requirement: "T9-SR-04",
    does: "A fresh proof signed by the key the token is bound to.",
    expect: { status: 200, code: null },
    build: context => one(correct(context)),
  },

  // Proof of possession (RFC 9449)
  {
    id: "proof.replay", group: "proof", label: "Replayed proof", threat: "T1", requirement: "T9-SR-04", target: p1,
    does: "The same proof is sent a second time, as an observer of the first request would.",
    expect: { status: 401, code: "dpop_replayed" },
    build: async context => { const request = await correct(context); return [request, request]; },
  },
  {
    id: "proof.wrong_key", group: "proof", label: "Stolen token, another key", threat: "T1", requirement: "T9-SR-04", target: p1,
    does: "The token is used with a proof signed by a key it is not bound to.",
    expect: { status: 401, code: "dpop_key_mismatch" },
    build: async context => one(correct(context, { proof: await context.stranger.proof(context.target.method, sandboxPath(context.target), context.token) })),
  },
  {
    id: "proof.method", group: "proof", label: "Proof for another method", threat: "T1", requirement: "T9-SR-04", target: p1,
    does: "A proof made for a different HTTP method is attached to this request.",
    expect: { status: 401, code: "dpop_invalid:method_mismatch" },
    build: async context => one(correct(context, { proof: await context.dpop.proof(context.target.method, sandboxPath(context.target), context.token, { htm: context.target.method === "GET" ? "POST" : "GET" }) })),
  },
  {
    id: "proof.address", group: "proof", label: "Proof for another address", threat: "T1", requirement: "T9-SR-04", target: p1,
    does: "A proof made for a different endpoint is attached to this request.",
    expect: { status: 401, code: "dpop_invalid:address_mismatch" },
    build: async context => one(correct(context, { proof: await context.dpop.proof(context.target.method, sandboxPath(context.target), context.token, { htu: `${window.location.origin}/crypto/api/overview` }) })),
  },
  {
    id: "proof.stale", group: "proof", label: "Old proof", threat: "T1", requirement: "T9-SR-04", target: p1,
    does: "The proof says it was made ten minutes ago.",
    expect: { status: 401, code: "dpop_invalid:stale" },
    build: async context => one(correct(context, { proof: await context.dpop.proof(context.target.method, sandboxPath(context.target), context.token, { iat: Math.floor(Date.now() / 1000) - 600 }) })),
  },
  {
    id: "proof.token_hash", group: "proof", label: "Proof for another token", threat: "T1", requirement: "T9-SR-04", target: p1,
    does: "The proof carries the hash of a different access token.",
    expect: { status: 401, code: "dpop_invalid:token_hash_mismatch" },
    build: async context => one(correct(context, { proof: await context.dpop.proof(context.target.method, sandboxPath(context.target), context.token, { hashOf: `${context.token}x` }) })),
  },
  {
    id: "proof.missing", group: "proof", label: "No proof", threat: "T1", requirement: "T9-SR-04", target: p1,
    does: "The bound token is sent without any proof.",
    expect: { status: 401, code: "dpop_required" },
    build: context => one(correct(context, { proof: undefined })),
  },

  // Token validation (RFC 8725)
  {
    id: "token.bearer_p0", group: "token", label: "Stolen token under the bearer profile", threat: "T1", requirement: "T9-SR-04", target: { profile: "p0" }, weakness: true,
    does: "Profile p0 accepts the token alone. A thief needs nothing else, which is why p1 exists.",
    expect: { status: 200, code: null },
    build: context => one(correct(context, { authorization: `Bearer ${context.token}`, proof: undefined })),
  },
  {
    id: "token.bearer_p1", group: "token", label: "Same stolen token under the DPoP profile", threat: "T1", requirement: "T9-SR-04", target: p1,
    does: "The token alone, as a bearer token, against the profile that demands the proof.",
    expect: { status: 401, code: "admin_token_required" },
    build: context => one(correct(context, { authorization: `Bearer ${context.token}`, proof: undefined })),
  },
  {
    id: "token.signature", group: "token", label: "Changed signature", threat: "T2", requirement: "T9-SR-02", target: p1,
    does: "The last characters of the token's signature are replaced.",
    expect: { status: 401, code: "admin_token_invalid:bad_signature" },
    build: context => { const token = `${context.token.slice(0, -6)}AAAAAA`; return one(correct({ ...context, token })); },
  },
  {
    id: "token.alg_hs256", group: "token", label: "Algorithm confusion (HS256)", threat: "T2", requirement: "T9-SR-02", target: p1,
    does: "The header claims HS256, hoping the verifier treats the public key as a shared secret.",
    expect: { status: 401, code: "admin_token_invalid:algorithm_not_allowed" },
    build: context => one(correct({ ...context, token: reheader(context.token, header => ({ ...header, alg: "HS256" })) })),
  },
  {
    id: "token.alg_none", group: "token", label: "Algorithm \"none\"", threat: "T2", requirement: "T9-SR-02", target: p1,
    does: "The header claims that the token needs no signature.",
    expect: { status: 401, code: "admin_token_invalid:algorithm_not_allowed" },
    build: context => one(correct({ ...context, token: reheader(context.token, header => ({ ...header, alg: "none" })) })),
  },
  {
    id: "token.alg_key", group: "token", label: "Allowed algorithm, wrong key", threat: "T2", requirement: "T9-SR-02", target: p1,
    does: "The header names an algorithm the gateway supports, but not the one this key id belongs to.",
    expect: { status: 401, code: "admin_token_invalid:algorithm_key_mismatch" },
    build: context => one(correct({ ...context, token: reheader(context.token, header => ({ ...header, alg: header.alg === "ES256" ? "EdDSA" : "ES256" })) })),
  },
  {
    id: "token.kid", group: "token", label: "Unknown key id", threat: "T2", requirement: "T9-SR-02", target: p1,
    does: "The header names a key the gateway never published.",
    expect: { status: 401, code: "admin_token_invalid:unknown_kid" },
    build: context => one(correct({ ...context, token: reheader(context.token, header => ({ ...header, kid: "attacker-key" })) })),
  },
  {
    id: "token.type", group: "token", label: "Wrong token type", threat: "T2", requirement: "T9-SR-02", target: p1,
    does: "A token of another type (an ID token, say) is presented as an access token.",
    expect: { status: 401, code: "admin_token_invalid:wrong_type" },
    build: context => one(correct({ ...context, token: reheader(context.token, header => ({ ...header, typ: "JWT" })) })),
  },
  {
    id: "token.missing", group: "token", label: "No token", threat: "T3", requirement: "T9-SR-02", target: p1,
    does: "The request carries no credential at all.",
    expect: { status: 401, code: "admin_token_required" },
    build: context => one(correct(context, { authorization: undefined, proof: undefined })),
  },

  // Authorization: the gateway's decision and the backend's own check
  {
    id: "policy.bola_rbac", group: "policy", label: "Another person's object · roles only", threat: "T4", requirement: "T9-SR-06", target: { ...aliceItem, persona: "mallory", mode: "rbac" },
    does: "Mallory, a reader, asks for Alice's item. A role-only gateway lets it through; the backend refuses it.",
    expect: { status: 403, code: "object_access_denied:backend_not_owner_or_shared" },
    build: context => one(correct(context)),
  },
  {
    id: "policy.bola_abac", group: "policy", label: "Another person's object · same zone", threat: "T4", requirement: "T9-SR-06", target: { ...aliceItem, persona: "mallory", mode: "abac" },
    does: "Mallory works in Alice's zone, so the zone attribute does not stop her either; the backend does.",
    expect: { status: 403, code: "object_access_denied:backend_not_owner_or_shared" },
    build: context => one(correct(context)),
  },
  {
    id: "policy.bola_rebac", group: "policy", label: "Another person's object · relationship", threat: "T4", requirement: "T9-SR-06", target: { ...aliceItem, persona: "mallory", mode: "rebac" },
    does: "With the ownership rule, the gateway itself refuses Mallory.",
    expect: { status: 403, code: "policy_denied:not_owner_or_shared" },
    build: context => one(correct(context)),
  },
  {
    id: "policy.zone", group: "policy", label: "Object in another zone", threat: "T4", requirement: "T9-SR-06", target: { ...aliceItem, persona: "bob", mode: "abac" },
    does: "Bob works in zone b and asks for an item of zone a.",
    expect: { status: 403, code: "policy_denied:zone_mismatch" },
    build: context => one(correct(context)),
  },
  {
    id: "policy.shared", group: "policy", label: "Shared object", threat: "—", requirement: "T9-SR-06", target: { item: 5, method: "GET", profile: "p1", persona: "mallory", mode: "rebac" },
    does: "Item 5 is shared with Mallory, so both the gateway and the backend allow her to read it.",
    expect: { status: 200, code: null },
    build: context => one(correct(context)),
  },
  {
    id: "policy.function", group: "policy", label: "Function the role does not have", threat: "T4", requirement: "T9-SR-06", target: { item: 5, method: "POST", profile: "p1", persona: "mallory", mode: "rebac" },
    does: "Mallory may read item 5 and now tries to change it; changing needs the operator role.",
    expect: { status: 403, code: "policy_denied:role_not_granted" },
    build: context => one(correct(context)),
  },

  {
    id: "route.unknown", group: "route", label: "Unknown address", threat: "T5", requirement: "T9-SR-11", target: p1,
    does: "An address that is not in the gateway's route table.",
    expect: { status: 404, code: "crypto_route_not_found" },
    build: async context => one(correct(context, { path: "/crypto/api/sandbox/unlisted", proof: await context.dpop.proof("GET", "/crypto/api/sandbox/unlisted", context.token) })),
  },
];

export const variantGroups: Record<Variant["group"], string> = {
  baseline: "Baseline",
  proof: "Proof of possession",
  token: "Token validation",
  policy: "Authorization",
  route: "Routing",
};

export const variantById = (id: string) => variants.find(item => item.id === id) ?? variants[0];
