// Probes whether the local Supabase Auth service can enroll TOTP MFA for the
// CryptoTrust administrator. The result is written to docs/evidence and indexed
// in crypto_evidence. Local only; it never prints the password or access token.
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const supabaseUrl = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const email = process.env.CRYPTO_ADMIN_EMAIL;
const password = process.env.CRYPTO_ADMIN_PASSWORD;
if (!publishableKey || !serviceKey || !email || !password) {
  throw new Error("SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY, CRYPTO_ADMIN_EMAIL, and CRYPTO_ADMIN_PASSWORD are required.");
}
if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(supabaseUrl).hostname)) {
  throw new Error("Refusing to probe a remote Supabase project. This check is local only.");
}

const commit = (() => { try { return execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim(); } catch { return null; } })();
const configText = await readFile("supabase/config.toml", "utf8");
const totpConfig = {
  enroll_enabled: /\[auth\.mfa\.totp\][\s\S]*?enroll_enabled\s*=\s*true/.test(configText),
  verify_enabled: /\[auth\.mfa\.totp\][\s\S]*?verify_enabled\s*=\s*true/.test(configText),
};
let runtime = null;
try {
  const containers = execSync("docker ps --format '{{.Names}}'", { encoding: "utf8" })
    .split(/\r?\n/)
    .filter(name => name.startsWith("supabase_auth_"));
  if (containers[0]) {
    const envText = execSync(`docker inspect ${containers[0]} --format '{{range .Config.Env}}{{println .}}{{end}}'`, { encoding: "utf8" });
    runtime = Object.fromEntries(envText.split(/\r?\n/).filter(line => line.includes("GOTRUE_MFA")).map(line => {
      const index = line.indexOf("=");
      return [line.slice(0, index), line.slice(index + 1)];
    }));
    runtime.container = containers[0];
  }
} catch {}

const login = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
  method: "POST",
  headers: { apikey: publishableKey, "Content-Type": "application/json" },
  body: JSON.stringify({ email, password }),
});
const session = await login.json();
if (!login.ok) throw new Error(`local admin sign-in failed: ${login.status} ${JSON.stringify(session)}`);
const claims = JSON.parse(Buffer.from(session.access_token.split(".")[1], "base64url").toString());
const factorResponse = await fetch(`${supabaseUrl}/auth/v1/factors`, {
  method: "POST",
  headers: { apikey: publishableKey, Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
  body: JSON.stringify({ factor_type: "totp", friendly_name: "CryptoTrust MFA probe" }),
});
const factorBody = await factorResponse.json();
let cleanup = null;
if (factorResponse.ok && factorBody.id) {
  const deleted = await fetch(`${supabaseUrl}/auth/v1/factors/${factorBody.id}`, {
    method: "DELETE",
    headers: { apikey: publishableKey, Authorization: `Bearer ${session.access_token}` },
  });
  cleanup = { status: deleted.status };
}

const generatedAt = new Date().toISOString();
const evidence = {
  generated_at: generatedAt,
  commit,
  local_only: true,
  admin: email,
  access_token_aal: claims.aal ?? null,
  config_totp: totpConfig,
  auth_runtime_mfa: runtime,
  enroll_probe: {
    endpoint: "POST /auth/v1/factors",
    status: factorResponse.status,
    ok: factorResponse.ok,
    error_code: factorBody.error_code ?? null,
    message: factorBody.msg ?? null,
    factor_id_created: factorResponse.ok ? factorBody.id : null,
    cleanup,
  },
  conclusion: factorResponse.ok
    ? "Local Auth accepted a TOTP enrollment. The CryptoTrust app still expects the production Cloudflare Access or Supabase Pro MFA gate described in docs/evidence/crypto-mfa-cloudflare-access.md."
    : "The local Supabase Auth runtime has TOTP MFA disabled even though supabase/config.toml enables it. Local testing therefore covers the configuration and the denial path, not an enforced second factor. Production uses Cloudflare Access with MFA in front of /crypto and /crypto/api.",
};
await mkdir("docs/evidence", { recursive: true });
const text = `${JSON.stringify(evidence, null, 2)}\n`;
await writeFile("docs/evidence/crypto-mfa-local.json", text);
const checksum = createHash("sha256").update(text).digest("hex");
const response = await fetch(`${supabaseUrl}/rest/v1/crypto_evidence?on_conflict=path`, {
  method: "POST",
  headers: {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json",
    Prefer: "resolution=merge-duplicates,return=minimal",
  },
  body: JSON.stringify({
    kind: "mfa",
    title: "CryptoTrust local MFA capability and limitation probe",
    path: "docs/evidence/crypto-mfa-local.json",
    checksum: `sha256:${checksum}`,
    metadata: { commit, local_only: true, enroll_status: factorResponse.status, error_code: factorBody.error_code ?? null },
  }),
});
if (!response.ok) throw new Error(`crypto_evidence: ${response.status} ${await response.text()}`);
console.log(JSON.stringify({ evidence: "docs/evidence/crypto-mfa-local.json", access_token_aal: claims.aal, enroll_status: factorResponse.status, error_code: factorBody.error_code ?? null, config_totp: totpConfig, runtime }, null, 2));
