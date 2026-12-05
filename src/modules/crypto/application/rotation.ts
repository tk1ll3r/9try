import type { CryptoConsoleApi } from "../domain/CryptoGateway";
import { defaultTarget, sandboxPath } from "../domain/Exchange";
import type { RunDraft } from "../domain/Run";

const headerOf = (token: string) => JSON.parse(atob(token.split(".")[0].replace(/-/g, "+").replace(/_/g, "/"))) as { kid?: string; alg?: string };

/**
 * Rotates the gateway's signing key and checks the two things a rotation must keep true
 * (experiment E9): a token of the previous key still verifies during the overlap, and a new token
 * is signed by the new key with its algorithm.
 */
export async function rotationRun(api: CryptoConsoleApi, alg: string, { retirePrevious = false }: { retirePrevious?: boolean } = {}): Promise<RunDraft> {
  const started = new Date();
  const path = sandboxPath(defaultTarget);
  const send = async (token: string) => api.exchange({ method: "GET", path, authorization: `DPoP ${token}`, proof: await api.dpop.proof("GET", path, token) });

  const before = (await api.sandboxCredentials(60, { fresh: true })).token;
  const previous = headerOf(before);
  const rotated = await api.rotateKey(alg);
  const oldAfter = await send(before);
  const after = (await api.sandboxCredentials(60, { fresh: true })).token;
  const current = headerOf(after);
  const newAfter = await send(after);
  // The compromise drill: end the previous key's overlap now; its token must then be refused.
  let retired: Awaited<ReturnType<typeof send>> | null = null;
  if (retirePrevious && previous.kid) {
    await api.retireKey(previous.kid);
    retired = await send(before);
  }
  const published = await fetch("/crypto/api/.well-known/jwks.json", { cache: "no-store" }).then(response => response.json() as Promise<{ keys: { kid: string; alg: string; d?: string }[] }>);
  const kids = published.keys.map(item => item.kid);

  return {
    experiment: "E9",
    title: `Key rotation: ${previous.alg} → ${alg}${retired ? ", previous key retired" : ""}`,
    environment: window.location.hostname,
    started_at: started.toISOString(),
    finished_at: new Date().toISOString(),
    metadata: { previous_kid: previous.kid, previous_alg: previous.alg, new_kid: rotated.kid, new_alg: rotated.alg, verify_until: rotated.verify_until, published_kids: kids, origin: window.location.origin },
    samples: [
      { token: "issued before the rotation", kid: previous.kid ?? null, alg: previous.alg ?? null, status: oldAfter.status, code: oldAfter.code, round_trip_ms: Math.round(oldAfter.ms * 100) / 100 },
      { token: "issued after the rotation", kid: current.kid ?? null, alg: current.alg ?? null, status: newAfter.status, code: newAfter.code, round_trip_ms: Math.round(newAfter.ms * 100) / 100 },
      ...(retired ? [{ token: "issued before, after retirement", kid: previous.kid ?? null, alg: previous.alg ?? null, status: retired.status, code: retired.code, round_trip_ms: Math.round(retired.ms * 100) / 100 }] : []),
    ],
    checks: [
      { test_id: "rotation.previous_key_verifies", requirement_id: "T9-SR-08", status: oldAfter.status === 200 ? "pass" : "fail", expected: "A token of the previous key is still accepted", observed: `${oldAfter.status}${oldAfter.code ? ` ${oldAfter.code}` : ""} with kid ${previous.kid}` },
      { test_id: "rotation.new_key_signs", requirement_id: "T9-SR-08", status: current.kid === rotated.kid && current.alg === alg && newAfter.status === 200 ? "pass" : "fail", expected: "A new token is signed by the new key", observed: `kid ${current.kid}, ${current.alg}, answer ${newAfter.status}` },
      ...(retired ? [
        { test_id: "rotation.retired_key_refused", requirement_id: "T9-SR-08", status: retired.status === 401 && retired.code === "admin_token_invalid:unknown_kid" ? "pass" as const : "fail" as const, expected: "After retirement, a token of the previous key is refused at once", observed: `${retired.status}${retired.code ? ` ${retired.code}` : ""}` },
        { test_id: "rotation.retired_key_withdrawn", requirement_id: "T9-SR-08", status: !kids.includes(previous.kid ?? "") && kids.includes(rotated.kid) ? "pass" as const : "fail" as const, expected: "The retired key is no longer published", observed: kids.join(", ") },
      ] : [
        { test_id: "rotation.both_published", requirement_id: "T9-SR-08", status: kids.includes(previous.kid ?? "") && kids.includes(rotated.kid) ? "pass" as const : "fail" as const, expected: "Both public keys are published", observed: kids.join(", ") },
      ]),
      { test_id: "rotation.no_private_material", requirement_id: "T9-SR-08", status: published.keys.every(item => !("d" in item)) ? "pass" : "fail", expected: "The published keys hold no private part", observed: `${published.keys.length} keys checked` },
    ],
    benchmarks: [],
  };
}
