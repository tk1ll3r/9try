import { matches, outcomeOf, type Exchange, type ProofSigner, type RequestPort, type SandboxTarget } from "../domain/Exchange";
import type { RunDraft } from "../domain/Run";
import { variants, type Variant } from "./variants";

export interface VariantResult {
  variant: Variant;
  target: SandboxTarget;
  exchange: Exchange;
  /** The gateway answered as the variant says it must. */
  ok: boolean;
}

/** Sends one variant against the sandbox and reports the answer to its last request. */
export async function sendVariant(port: RequestPort, variant: Variant, chosen: SandboxTarget, stranger: ProofSigner): Promise<VariantResult> {
  const target = { ...chosen, ...variant.target };
  const { token } = await port.sandboxCredentials();
  const requests = await variant.build({ target, token, dpop: port.dpop, stranger });
  let exchange!: Exchange;
  for (const request of requests) exchange = await port.exchange(request);
  return { variant, target, exchange, ok: matches(variant, exchange) };
}

/** Every variant once, as one recorded run: the security test suite of the gateway. */
export async function runSuite(port: RequestPort, chosen: SandboxTarget, onResult?: (result: VariantResult, done: number, total: number) => void): Promise<{ results: VariantResult[]; run: RunDraft }> {
  const started = new Date();
  const stranger = port.newSigner();
  const results: VariantResult[] = [];
  for (const variant of variants) {
    const result = await sendVariant(port, variant, chosen, stranger);
    results.push(result);
    onResult?.(result, results.length, variants.length);
  }
  return { results, run: suiteRun(results, started) };
}

export function suiteRun(results: readonly VariantResult[], started: Date): RunDraft {
  const expected = (variant: Variant) => `${variant.expect.status}${variant.expect.code ? ` ${variant.expect.code}` : ""}`;
  return {
    experiment: "security-suite",
    title: "Security test suite: request variants against the sandbox",
    environment: window.location.hostname,
    started_at: started.toISOString(),
    finished_at: new Date().toISOString(),
    metadata: {
      origin: window.location.origin,
      variants: results.length,
      passed: results.filter(item => item.ok).length,
      user_agent: navigator.userAgent,
    },
    samples: results.map(({ variant, target, exchange, ok }) => ({
      variant: variant.id,
      group: variant.group,
      threat: variant.threat,
      requirement: variant.requirement,
      profile: target.profile,
      persona: target.persona,
      policy_mode: target.mode,
      expected: expected(variant),
      observed: outcomeOf(exchange),
      as_expected: ok,
      refused_at: exchange.trace.find(step => step.result === "fail")?.step ?? null,
      round_trip_ms: Math.round(exchange.ms * 100) / 100,
      request_id: exchange.requestId,
    })),
    checks: results.map(({ variant, exchange, ok }) => ({
      test_id: variant.id,
      requirement_id: variant.requirement,
      status: ok ? "pass" : "fail",
      expected: expected(variant),
      observed: outcomeOf(exchange),
      evidence: { request_id: exchange.requestId, trace: exchange.trace },
    })),
    benchmarks: [],
  };
}
