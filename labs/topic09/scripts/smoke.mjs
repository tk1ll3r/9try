#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// P4 End-to-End Verification Smoke for Topic 09 Lab (Org 2).
// Verifies:
//   1. Disposable PKI certs (CA, workload mTLS, Envoy TLS 1.3 ingress, client-bound mTLS cert).
//   2. Signed ES256 OPA bundles (v1 + v2-misconfig + rollback to v1).
//   3. Exhaustive 3,456-state formal model checker + `opa test --coverage` >= 90%.
//   4. Docker Compose config validity (`compose.yaml`, `compose.spire.yaml`, `compose.zones.yaml`).
//   5. Vector config validity (`timberio/vector:0.60.0-alpine validate`).
//   6. Envoy TLS 1.3 config validity (`envoyproxy/envoy:v1.40.0 --mode validate`).
//   7. Vitest suites: forwarder RFC 9421 + Worker interop, SOAR Spec §D + DPoP + XFCC, backend BOLA/BFLA/ABAC, OPA model.

const here = dirname(fileURLToPath(import.meta.url));
const labDir = resolve(here, "..");
const repoDir = resolve(labDir, "../..");

function step(label, fn) {
  const started = Date.now();
  process.stdout.write(`• ${label} ... `);
  const detail = fn();
  process.stdout.write(`OK (${Date.now() - started} ms)${detail ? ` — ${detail}` : ""}\n`);
}

function run(cmd, args, cwd = repoDir) {
  return execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 }).trim();
}

step("1. Disposable lab PKI (including Envoy TLS 1.3 & mTLS client-bound certs)", () => {
  run("sh", [resolve(labDir, "scripts/init-certs.sh")]);
  for (const file of ["lab-ca.pem", "service.pem", "gateway-client.pem", "envoy-tls.pem", "client-bound.pem"]) {
    accessSync(resolve(labDir, ".lab-data/certs", file), constants.R_OK);
  }
  return "5 certs present";
});

step("2. Signed ES256 OPA bundles (v1 + v2-misconfig + rollback to v1)", () => {
  run("sh", [resolve(labDir, "opa/build-bundle.sh"), "--activate", "v2"]);
  run("sh", [resolve(labDir, "opa/build-bundle.sh"), "--activate", "v1"]);
  accessSync(resolve(labDir, ".lab-data/opa/bundle-v1.tar.gz"), constants.R_OK);
  accessSync(resolve(labDir, ".lab-data/opa/bundle-v2-misconfig.tar.gz"), constants.R_OK);
  accessSync(resolve(labDir, ".lab-data/opa/signing/bundle-verify-pub.pem"), constants.R_OK);
  return "bundle-v1 & bundle-v2-misconfig signed ES256";
});

step("3. OPA formal model checker (3,456 states) + coverage >= 90%", () => {
  const raw = run(process.execPath, [resolve(labDir, "opa/model/reference.mjs")]);
  const report = JSON.parse(raw);
  if (report.opa_mismatches !== 0 || report.opa_violations !== 0 || report.coverage.authz_coverage < 90) {
    throw new Error(`OPA model check failed: ${raw}`);
  }
  return `${report.opa_matches}/${report.total_states} states matched, ${report.coverage.authz_coverage}% coverage`;
});

step("4. Docker Compose overlays (compose.yaml, compose.spire.yaml, compose.zones.yaml)", () => {
  run("docker", ["compose", "--project-directory", labDir, "-f", resolve(labDir, "compose.yaml"), "--profile", "forwarder", "--profile", "gan", "--profile", "bootstrap", "config", "--quiet"]);
  run("docker", ["compose", "--project-directory", labDir, "-f", resolve(labDir, "compose.yaml"), "-f", resolve(labDir, "compose.spire.yaml"), "--profile", "spire", "config", "--quiet"]);
  run("docker", ["compose", "--project-directory", labDir, "-f", resolve(labDir, "compose.yaml"), "-f", resolve(labDir, "compose.zones.yaml"), "--profile", "zones", "config", "--quiet"]);
  return "all 3 compose stacks valid";
});

step("5. Vector config validation (timberio/vector:0.60.0-alpine)", () => {
  run("docker", [
    "run", "--rm",
    "-v", `${resolve(labDir, "vector/vector.yaml")}:/etc/vector/vector.yaml:ro`,
    "timberio/vector:0.60.0-alpine",
    "validate", "--no-environment", "--skip-healthchecks", "/etc/vector/vector.yaml",
  ]);
  return "sources(events,opa,idp,spire,vault_audit) -> sinks(opensearch,soc_forwarder)";
});

step("6. Envoy TLS 1.3 & two-zone SPIRE configs validation (envoyproxy/envoy:v1.40.0)", () => {
  for (const [label, rel] of [
    ["envoy.yaml", "envoy/envoy.yaml"],
    ["envoy-zone-a-gateway.yaml", "spire/zones/envoy-zone-a-gateway.yaml"],
    ["envoy-zone-b-sidecar.yaml", "spire/zones/envoy-zone-b-sidecar.yaml"],
  ]) {
    run("docker", [
      "run", "--rm",
      "-u", `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`,
      "-v", `${resolve(labDir, rel)}:/etc/envoy/envoy.yaml:ro`,
      "-v", `${resolve(labDir, ".lab-data/certs")}:/certs:ro`,
      "envoyproxy/envoy:v1.40.0",
      "--mode", "validate",
      "--service-cluster", "topic09-validate",
      "--service-node", "topic09-node",
      "-c", "/etc/envoy/envoy.yaml",
    ]);
    void label;
  }
  return "3 Envoy configs (TLS 1.3 ingress + Zone A gateway + Zone B sidecar) valid";
});

step("7. P4 Vitest unit & interop suites (forwarder RFC 9421, SOAR §D, DPoP/XFCC, BOLA/BFLA/ABAC)", () => {
  run("npx", [
    "--no-install", "vitest", "run",
    "labs/topic09/forwarder/forwarder.test.mjs",
    "labs/topic09/authz/authz.test.mjs",
    "labs/topic09/fixtures/backendAuthz.test.mjs",
    "labs/topic09/opa/model/reference.test.mjs",
  ]);
  return "4 test files passed";
});

process.stdout.write("\nALL P4 TOPIC 09 LAB SMOKE CHECKS PASSED.\n");
