#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdir, access, chmod, rm } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const labDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runtimeDir = path.join(labDir, '.lab-data', 'spire', 'runtime');
const agentDataDir = path.join(runtimeDir, 'agent-data');
const agentSocketDir = path.join(runtimeDir, 'agent-public');
const tokenSocket = '/run/spire/server/private/api.sock';
const agentSocket = '/run/spire/agent/public/api.sock';
const serverBin = '/opt/spire/bin/spire-server';
const agentBin = '/opt/spire/bin/spire-agent';

const env = {
  ...process.env,
  TOPIC09_UID: process.env.TOPIC09_UID ?? String(process.getuid?.() ?? 1000),
  TOPIC09_GID: process.env.TOPIC09_GID ?? String(process.getgid?.() ?? 1000),
};

function run(command, args, { capture = false, quiet = false, extraEnv = {} } = {}) {
  const result = spawnSync(command, args, {
    cwd: labDir,
    env: { ...env, ...extraEnv },
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  });
  if (result.error) throw new Error(`${command} could not run: ${result.error.message}`);
  if (result.status !== 0) {
    if (!quiet && result.stdout) process.stderr.write(result.stdout);
    if (!quiet && result.stderr) process.stderr.write(result.stderr);
    throw new Error(`${command} ${args[0] ?? ''} exited with ${result.status ?? 'a signal'}`);
  }
  if (!capture && !quiet && result.stdout) process.stdout.write(result.stdout);
  if (!quiet && result.stderr) process.stderr.write(result.stderr);
  return result.stdout ?? '';
}

const composeBase = [
  'compose', '--project-directory', labDir,
  '-f', path.join(labDir, 'compose.yaml'),
  '-f', path.join(labDir, 'compose.spire.yaml'),
  '--profile', 'spire',
];
function compose(args, options) {
  return run('docker', [...composeBase, ...args], options);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function containerExists(name) {
  const result = spawnSync('docker', ['container', 'inspect', name], {
    cwd: labDir, encoding: 'utf8', stdio: 'ignore',
  });
  return result.status === 0;
}

function containerRunning(name) {
  const result = spawnSync('docker', ['inspect', '-f', '{{.State.Running}}', name], {
    cwd: labDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  });
  return result.status === 0 && result.stdout.trim() === 'true';
}

function findJoinToken(output) {
  try {
    const parsed = JSON.parse(output);
    const visit = (value) => {
      if (!value || typeof value !== 'object') return undefined;
      for (const [key, child] of Object.entries(value)) {
        if (/^(token|value)$/i.test(key) && typeof child === 'string' && child.length > 20) return child;
        const nested = visit(child);
        if (nested) return nested;
      }
      return undefined;
    };
    const token = visit(parsed);
    if (token) return token;
  } catch {
    // The pretty output is also supported by SPIRE and is handled below.
  }
  return output.match(/(?:^|\n)Token:\s*(\S+)/)?.[1];
}

async function waitFor(label, check, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await sleep(2000);
  }
  throw new Error(`${label} did not become ready within ${Math.round(timeoutMs / 1000)} seconds`);
}

async function main() {
  const caCert = path.join(labDir, '.lab-data', 'certs', 'lab-ca.pem');
  const caKey = path.join(labDir, '.lab-data', 'certs', 'lab-ca-key.pem');
  try {
    await access(caCert, constants.R_OK);
    await access(caKey, constants.R_OK);
  } catch {
    run('sh', ['scripts/init-certs.sh']);
  }

  const envoyName = 'topic09-cryptotrust-envoy-1';
  const agentName = 'topic09-cryptotrust-spire-agent-1';
  if (containerRunning(envoyName)) run('docker', ['stop', envoyName], { quiet: true });
  if (containerExists(agentName)) run('docker', ['rm', '-f', agentName], { quiet: true });

  await rm(runtimeDir, { recursive: true, force: true });
  await mkdir(agentDataDir, { recursive: true, mode: 0o700 });
  await mkdir(agentSocketDir, { recursive: true, mode: 0o777 });
  await chmod(agentSocketDir, 0o777);

  compose(['up', '-d', 'spire-server']);
  await waitFor('SPIRE Server', () => {
    const result = spawnSync('docker', [
      ...composeBase, 'exec', '-T', 'spire-server', serverBin,
      'healthcheck', '-socketPath', tokenSocket,
    ], { cwd: labDir, env, stdio: 'ignore' });
    return result.status === 0;
  });

  const runId = randomUUID();
  const compactId = runId.replaceAll('-', '');
  const nodeId = `spiffe://topic09.local/agent/envoy/${runId}`;
  const workloadId = 'spiffe://topic09.local/ns/research/sa/envoy-gateway';
  const tokenOutput = compose([
    'exec', '-T', 'spire-server', serverBin,
    'token', 'generate', '-output', 'json', '-spiffeID', nodeId,
    '-ttl', '600', '-socketPath', tokenSocket,
  ], { capture: true, quiet: true });
  const joinToken = findJoinToken(tokenOutput);
  if (!joinToken) throw new Error('SPIRE Server did not return a parseable join token');

  const expiry = String(Math.floor(Date.now() / 1000) + 3600);
  compose([
    'exec', '-T', 'spire-server', serverBin,
    'entry', 'create', '-output', 'json',
    '-entryID', `topic09-envoy-${compactId}`,
    '-parentID', nodeId,
    '-spiffeID', workloadId,
    '-selector', 'unix:uid:1000',
    '-selector', 'unix:path:/usr/local/bin/envoy',
    '-entryExpiry', expiry,
    '-socketPath', tokenSocket,
  ], { quiet: true });

  compose(['up', '-d', 'spire-agent'], {
    quiet: true,
    extraEnv: { TOPIC09_SPIRE_JOIN_TOKEN: joinToken },
  });

  const agentApiHealthy = () => {
    const result = spawnSync('docker', [
      ...composeBase, 'exec', '-T', 'spire-agent', agentBin,
      'healthcheck', '-socketPath', agentSocket,
    ], { cwd: labDir, env, stdio: 'ignore' });
    return result.status === 0;
  };
  await waitFor('SPIRE Agent Workload API', agentApiHealthy);
  await waitFor('SPIRE node attestation', () => {
    const logs = spawnSync('docker', ['logs', agentName], {
      cwd: labDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 4 * 1024 * 1024,
    });
    return logs.status === 0 && logs.stdout.includes('Node attestation was successful');
  });

  // Recreate the Agent without its consumed one-time token in container metadata.
  compose(['stop', 'spire-agent'], { quiet: true });
  compose(['up', '-d', 'spire-agent'], {
    quiet: true,
    extraEnv: { TOPIC09_SPIRE_JOIN_TOKEN: 'placeholder' },
  });
  await waitFor('SPIRE Agent restart using persisted identity', agentApiHealthy);
  const agentCommand = run('docker', ['inspect', '-f', '{{json .Config.Cmd}}', agentName], {
    capture: true, quiet: true,
  });
  const commandArgs = JSON.parse(agentCommand);
  if (commandArgs[commandArgs.indexOf('-joinToken') + 1] !== 'placeholder') {
    throw new Error('SPIRE join token remained in the Agent container configuration');
  }

  compose(['up', '-d', '--build', 'envoy']);
  await waitFor('Envoy SDS workload identity', () => {
    const state = spawnSync('docker', ['inspect', '-f', '{{.State.Running}}', envoyName], {
      cwd: labDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    });
    if (state.status !== 0 || state.stdout.trim() !== 'true') return false;
    const logs = spawnSync('docker', ['logs', agentName], {
      cwd: labDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 4 * 1024 * 1024,
    });
    return logs.status === 0 && logs.stdout.includes(workloadId);
  });

  process.stdout.write(`${JSON.stringify({
    profile: 'spire',
    server: 'healthy',
    agent: 'healthy',
    envoy: 'started with SDS',
    node_spiffe_id: nodeId,
    workload_spiffe_id: workloadId,
    x509_svid_ttl_seconds: 120,
    workload_registration_expires_in_seconds: 3600,
    join_token: 'single-use; removed from container config after attestation',
  }, null, 2)}\n`);
}

main().catch((error) => {
  process.stderr.write(`SPIRE profile startup failed: ${error.message}\n`);
  process.exitCode = 1;
});
