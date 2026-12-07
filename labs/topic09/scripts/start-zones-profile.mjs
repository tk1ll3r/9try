#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Bootstraps Two-Zone SPIRE Federation (`zone-a.topic09.local` <-> `zone-b.topic09.local` via `https_spiffe`):
//   1. Starts spire-server-a and spire-server-b.
//   2. Exchanges initial SPIFFE trust bundles between server-a and server-b (`bundle show` -> `bundle set`).
//   3. Attests spire-agent-a and spire-agent-b via one-time join tokens and creates federated workload entries:
//        - Zone A: spiffe://zone-a.topic09.local/ns/research/sa/envoy-gateway (federatesWith zone-b.topic09.local)
//        - Zone B: spiffe://zone-b.topic09.local/ns/research/sa/service-b (federatesWith zone-a.topic09.local)
//   4. Starts envoy (Zone A) and envoy-zone-b (Zone B sidecar) with SDS + XFCC peer identity forwarding.

const labDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const zonesDir = path.join(labDir, ".lab-data", "spire", "zones");
const serverBin = "/opt/spire/bin/spire-server";
const agentBin = "/opt/spire/bin/spire-agent";
const serverSock = "/run/spire/server/private/api.sock";
const agentSock = "/run/spire/agent/public/api.sock";

const env = {
  ...process.env,
  TOPIC09_UID: process.env.TOPIC09_UID ?? String(process.getuid?.() ?? 1000),
  TOPIC09_GID: process.env.TOPIC09_GID ?? String(process.getgid?.() ?? 1000),
};

const composeBase = [
  "compose", "--project-directory", labDir,
  "-f", path.join(labDir, "compose.yaml"),
  "-f", path.join(labDir, "compose.zones.yaml"),
  "--profile", "zones",
];

function run(args, { input = undefined, extraEnv = {} } = {}) {
  const res = spawnSync("docker", [...composeBase, ...args], {
    cwd: labDir,
    env: { ...env, ...extraEnv },
    input,
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
  });
  if (res.status !== 0) {
    throw new Error(`docker ${args.join(" ")} failed (${res.status}): ${res.stderr || res.stdout}`);
  }
  return res.stdout ?? "";
}

async function waitFor(label, fn, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fn()) return;
    await new Promise(r => setTimeout(r, 2000));
  }
  throw new Error(`${label} did not become ready within ${timeoutMs / 1000}s`);
}

function healthOf(svc, bin, sock) {
  return spawnSync("docker", [...composeBase, "exec", "-T", svc, bin, "healthcheck", "-socketPath", sock], { cwd: labDir, env, stdio: "ignore" }).status === 0;
}

function parseToken(out) {
  return out.match(/Token:\s*(\S+)/)?.[1] ?? null;
}

await rm(zonesDir, { recursive: true, force: true });
for (const sub of ["agent-a-data", "agent-a-public", "agent-b-data", "agent-b-public"]) {
  const dir = path.join(zonesDir, sub);
  await mkdir(dir, { recursive: true, mode: sub.endsWith("public") ? 0o777 : 0o700 });
  if (sub.endsWith("public")) await chmod(dir, 0o777);
}

run(["up", "-d", "spire-server-a", "spire-server-b"]);
await waitFor("spire-server-a", () => healthOf("spire-server-a", serverBin, serverSock));
await waitFor("spire-server-b", () => healthOf("spire-server-b", serverBin, serverSock));

// Exchange initial SPIFFE trust bundles for https_spiffe federation
const bundleA = run(["exec", "-T", "spire-server-a", serverBin, "bundle", "show", "-format", "spiffe", "-socketPath", serverSock]);
const bundleB = run(["exec", "-T", "spire-server-b", serverBin, "bundle", "show", "-format", "spiffe", "-socketPath", serverSock]);
run(["exec", "-T", "spire-server-a", serverBin, "bundle", "set", "-format", "spiffe", "-id", "spiffe://zone-b.topic09.local", "-socketPath", serverSock], { input: bundleB });
run(["exec", "-T", "spire-server-b", serverBin, "bundle", "set", "-format", "spiffe", "-id", "spiffe://zone-a.topic09.local", "-socketPath", serverSock], { input: bundleA });

const runId = randomUUID();
const nodeA = `spiffe://zone-a.topic09.local/agent/${runId}`;
const nodeB = `spiffe://zone-b.topic09.local/agent/${runId}`;
const tokenA = parseToken(run(["exec", "-T", "spire-server-a", serverBin, "token", "generate", "-spiffeID", nodeA, "-ttl", "600", "-socketPath", serverSock]));
const tokenB = parseToken(run(["exec", "-T", "spire-server-b", serverBin, "token", "generate", "-spiffeID", nodeB, "-ttl", "600", "-socketPath", serverSock]));
if (!tokenA || !tokenB) throw new Error("Failed to mint SPIRE federation join tokens");

run([
  "exec", "-T", "spire-server-a", serverBin, "entry", "create",
  "-parentID", nodeA,
  "-spiffeID", "spiffe://zone-a.topic09.local/ns/research/sa/envoy-gateway",
  "-selector", `unix:uid:${env.TOPIC09_UID}`,
  "-selector", "unix:path:/usr/local/bin/envoy",
  "-federatesWith", "spiffe://zone-b.topic09.local",
  "-socketPath", serverSock,
]);
run([
  "exec", "-T", "spire-server-b", serverBin, "entry", "create",
  "-parentID", nodeB,
  "-spiffeID", "spiffe://zone-b.topic09.local/ns/research/sa/service-b",
  "-selector", `unix:uid:${env.TOPIC09_UID}`,
  "-selector", "unix:path:/usr/local/bin/envoy",
  "-federatesWith", "spiffe://zone-a.topic09.local",
  "-socketPath", serverSock,
]);

run(["up", "-d", "spire-agent-a", "spire-agent-b"], {
  extraEnv: { TOPIC09_SPIRE_A_JOIN_TOKEN: tokenA, TOPIC09_SPIRE_B_JOIN_TOKEN: tokenB },
});
await waitFor("spire-agent-a", () => healthOf("spire-agent-a", agentBin, agentSock));
await waitFor("spire-agent-b", () => healthOf("spire-agent-b", agentBin, agentSock));

run(["up", "-d", "service-b", "envoy-zone-b", "envoy"]);
process.stdout.write(JSON.stringify({
  ok: true,
  federation: "https_spiffe",
  zones: ["zone-a.topic09.local", "zone-b.topic09.local"],
  workloads: [
    "spiffe://zone-a.topic09.local/ns/research/sa/envoy-gateway",
    "spiffe://zone-b.topic09.local/ns/research/sa/service-b",
  ],
}, null, 2) + "\n");
