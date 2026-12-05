// One request sent through the gateway and what the gateway said about it.

/** The steps every request walks, in order. */
export const STEPS = ["guard", "token", "proof", "quota", "policy", "backend"] as const;
export type StepName = typeof STEPS[number];

export const STEP_LABELS: Record<StepName, { title: string; what: string }> = {
  guard: { title: "Guard", what: "Blocked callers and the per-address budget, before any cryptography" },
  token: { title: "Token", what: "Algorithm bound to the key id, signature, issuer, audience, type, expiry" },
  proof: { title: "Proof", what: "DPoP: key bound to the token, method, address, age, token hash, not seen before" },
  quota: { title: "Quota", what: "Budget of the signed-in principal" },
  policy: { title: "Policy", what: "Role, attribute and relationship rules, with a version and a reason" },
  backend: { title: "Backend", what: "The resource server's own object-level check" },
};

export interface TraceStep {
  step: StepName;
  result: "pass" | "fail" | "skip";
  ms: number;
  reason?: string;
}

export interface Exchange {
  /** When the request left the browser (epoch ms). */
  sentAt: number;
  method: string;
  path: string;
  status: number;
  /** `error` of the answer, with its `reason` after a colon when there is one; null on success. */
  code: string | null;
  message: string | null;
  requestId: string | null;
  /** Round trip as the browser saw it. */
  ms: number;
  trace: TraceStep[];
  retryAfter: number | null;
  rate: { limit: number; remaining: number; reset: number } | null;
  body: unknown;
}

export type Profile = "p0" | "p1";
export type PolicyMode = "rbac" | "abac" | "rebac";
export type Persona = "alice" | "bob" | "mallory";

export const PERSONAS: Record<Persona, string> = {
  alice: "reader, zone a — owns the odd items",
  bob: "operator, zone b — owns the even items",
  mallory: "reader, zone a — owns nothing; Alice shares items 5, 15, 25… with her",
};

export const POLICY_MODES: Record<PolicyMode, string> = {
  rbac: "Roles only",
  abac: "Roles + zone attribute",
  rebac: "Roles + zone + ownership/sharing",
};

/** Where and as whom a sandbox request is made. */
export interface SandboxTarget {
  item: number;
  method: "GET" | "POST";
  profile: Profile;
  persona: Persona;
  mode: PolicyMode;
}

export const defaultTarget: SandboxTarget = { item: 1, method: "GET", profile: "p1", persona: "alice", mode: "rebac" };

export function sandboxPath(target: SandboxTarget) {
  return `/crypto/api/sandbox/items/${target.item}?profile=${target.profile}&as=${target.persona}&mode=${target.mode}`;
}

export type VariantGroup = "baseline" | "proof" | "token" | "policy" | "route";

/** A way to send a request: correctly, or misused in one named respect. */
export interface VariantInfo {
  id: string;
  group: VariantGroup;
  label: string;
  /** What is done to the request, in one sentence. */
  does: string;
  /** Threat of the brief this exercises (T1 … T11). */
  threat: string;
  /** Requirement it gives evidence for. */
  requirement: string;
  expect: { status: number; code: string | null };
  /** True when the expected answer is an acceptance that shows a weakness (the bearer profile). */
  weakness?: boolean;
}

export const outcomeOf = (exchange: Exchange) => `${exchange.status}${exchange.code ? ` ${exchange.code}` : ""}`;

export function matches(variant: VariantInfo, exchange: Exchange) {
  return exchange.status === variant.expect.status && (exchange.code ?? null) === variant.expect.code;
}

export interface BlockEntry {
  key: string;
  reason: string;
  until: number;
  level: number;
  created: number;
  by: string | null;
  refused: number;
}

export interface Limit { limit: number; windowSeconds: number; baseSeconds?: number; maxSeconds?: number }

export interface GuardState {
  generated_at: string;
  limits: Record<string, Limit>;
  items: BlockEntry[];
}

export interface GatewayKey {
  kid: string;
  alg: string;
  status: "active" | "verify" | "retired";
  origin: string;
  verify_until: number | null;
}

export interface KeyState {
  active_kid: string;
  overlap_seconds: number;
  supported_algorithms: string[];
  items: GatewayKey[];
}

/** Everything a raw request may carry. Only what is given is sent: a missing proof is a request without one. */
export interface RawRequest {
  method: string;
  path: string;
  authorization?: string;
  proof?: string;
  supabaseToken?: string;
  body?: string;
}

/** What a proof says. Left alone it is correct; a test overrides one field to send a wrong proof on purpose. */
export interface ProofOverrides {
  htm?: string;
  htu?: string;
  iat?: number;
  /** The token whose hash goes into the proof, when it should differ from the token that is sent. */
  hashOf?: string;
  /** A nonce the server gave in DPoP-Nonce (RFC 9449 §8). */
  nonce?: string;
}

export interface ProofSigner {
  proof(method: string, path: string, accessToken?: string, overrides?: ProofOverrides): Promise<string>;
}

/** What code that builds requests by hand needs from the gateway client. */
export interface RequestPort {
  /** The key the current token is bound to. */
  readonly dpop: ProofSigner;
  /** A second key, for requests made as someone who holds the token and not its key. */
  newSigner(): ProofSigner;
  /** The current token, renewed first when less than the given lifetime is left on it. */
  credentials(minLifetimeSeconds?: number): Promise<{ token: string; supabaseToken: string; sessionId: string }>;
  /** A token for the sandbox only (two minutes, its own audience); `fresh` asks the gateway for a new one. */
  sandboxCredentials(minLifetimeSeconds?: number, options?: { fresh?: boolean }): Promise<{ token: string }>;
  /** Sends exactly the given request and reports the answer, whatever its status. */
  exchange(raw: RawRequest, signal?: AbortSignal): Promise<Exchange>;
}
