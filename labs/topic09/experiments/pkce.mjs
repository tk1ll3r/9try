import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { labDir, newRun } from "./lib.mjs";

// PKCE — the interactive login of the brief (Authorization Code + PKCE S256, SR-03), through the lab's
// Keycloak in a real browser, then a call through the gateway with the token it gave. The positive case and
// three protocol negatives use the existing script (scripts/request-sample-pkce.mjs).

const script = name => resolve(labDir, "scripts", name);

function runScript(name, args = []) {
  try {
    const output = execFileSync(process.execPath, [script(name), ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 90000 });
    const start = output.indexOf("{");
    if (start < 0) throw new Error(`Script ${name} produced non-JSON output: ${output.slice(0, 300)}`);
    return { ok: true, result: JSON.parse(output.slice(start)) };
  } catch (error) {
    // Surface full diagnostic error (never swallow failures silently).
    const detail = [error.stderr, error.stdout, error.message].filter(Boolean).join("\n").trim();
    process.stderr.write(`[pkce] ${name} ${args.join(" ")} failed:\n${detail}\n`);
    return { ok: false, error: detail.split("\n").filter(Boolean).slice(-3).join(" | ") || "failed" };
  }
}

export default {
  id: "PKCE",
  title: "Interactive login: Authorization Code with PKCE S256",
  repeats: false,
  requirements: ["SR-03"],
  needs: ["keycloak", "envoy"],
  async run() {
    const run = newRun("PKCE", {
      title: "Interactive login: Authorization Code with PKCE S256",
      goal: "Sign in through the lab identity provider with Authorization Code + PKCE S256 in a browser, call the gateway with the token, and show that a changed redirect, state or verifier is refused.",
      limits: "Keycloak in development mode on loopback with synthetic personas and a public client; the browser is headless Chromium. The direct-access grant client stays for the unattended experiments and is not the interactive path.",
      settings: { client: "topic09-pkce", challenge_method: "S256", direct_access_grants: false },
    });
    const configured = runScript("configure-pkce-client.mjs");
    run.sample({ case: "client configuration", outcome: configured.ok ? JSON.stringify(configured.result) : configured.error });
    run.check("pkce.client_profile", "SR-03", configured.ok && configured.result.pkce === "S256" && configured.result.direct_access_grants === false && configured.result.public_client === true, "a public client that requires S256 and has no password grant", configured.ok ? `pkce ${configured.result.pkce}, direct grants ${configured.result.direct_access_grants}` : configured.error);

    const alice = runScript("request-sample-pkce.mjs", ["--user=alice"]);
    const bob = runScript("request-sample-pkce.mjs", ["--user=bob"]);
    for (const [name, answer] of [["alice signs in and reads her object", alice], ["bob signs in and reads alice's object", bob]]) {
      run.sample({ case: name, outcome: answer.ok ? `token from ${answer.result.issuer}, client ${answer.result.client_id}, nonce ${answer.result.nonce_valid ? "valid" : "invalid"}, gateway ${answer.result.gateway?.status}` : answer.error });
    }
    run.check("pkce.login_and_call", "SR-03", alice.ok && alice.result.client_id === "topic09-pkce" && alice.result.nonce_valid === true && alice.result.gateway?.status === 200, "a PKCE login yields a token the gateway accepts for the owner", alice.ok ? `gateway ${alice.result.gateway?.status}` : alice.error);
    run.check("pkce.policy_still_applies", "SR-06", bob.ok && bob.result.gateway?.status === 403, "the same login path does not bypass the object policy", bob.ok ? `bob → alice's object: ${bob.result.gateway?.status}` : bob.error);

    const expected = { redirect: "redirect_uri_rejected", state: "state_rejected_before_token_exchange", pkce: "verifier_rejected" };
    let refused = 0;
    for (const [negative, result] of Object.entries(expected)) {
      const answer = runScript("request-sample-pkce.mjs", [`--negative=${negative}`]);
      const ok = answer.ok && answer.result.result === result;
      if (ok) refused += 1;
      run.sample({ case: `negative: ${negative}`, expected: result, outcome: answer.ok ? `${answer.result.result}${answer.result.oauth_error ? ` (${answer.result.oauth_error})` : ""}` : answer.error, as_expected: ok });
      console.log(`    ${ok ? "ok " : "BAD"} ${negative}: ${answer.ok ? answer.result.result : answer.error}`);
    }
    run.check("pkce.negatives", "SR-03", refused === 3, "an unregistered redirect, a changed state and a wrong verifier are each refused", `${refused}/3 refused`);
    return run.finish({ negatives_refused: refused });
  },
};
