import { execFileSync } from "node:child_process";
import net from "node:net";

const endpoints = [
  { service: "keycloak", network: "control", localPort: 8081, targetPort: 8080 },
  { service: "envoy", network: "control", localPort: 10000, targetPort: 10000 },
  { service: "opa", network: "control", localPort: 8181, targetPort: 8181 },
  { service: "vault", network: "control", localPort: 8200, targetPort: 8200 },
  { service: "vector", network: "siem", localPort: 9000, targetPort: 9000 },
  { service: "opensearch", network: "siem", localPort: 9200, targetPort: 9200 },
  { service: "gan", network: "siem", localPort: 8090, targetPort: 8090 },
  { service: "service-a", network: "workloads", localPort: 18443, targetPort: 8443 },
];

function canConnect(port) {
  return new Promise(resolve => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const done = value => { socket.destroy(); resolve(value); };
    socket.setTimeout(400);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

function inspect(service, expectedNetwork) {
  const container = `topic09-cryptotrust-${service}-1`;
  let data;
  try {
    data = JSON.parse(execFileSync("docker", ["inspect", container], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }))[0];
  } catch {
    throw new Error(`Container ${container} is not running. Start the Topic 09 Compose lab first.`);
  }
  const network = Object.entries(data.NetworkSettings.Networks).find(([name]) => name.endsWith(`_${expectedNetwork}`));
  if (!network?.[1]?.IPAddress) throw new Error(`Container ${container} is not attached to the ${expectedNetwork} network.`);
  return network[1].IPAddress;
}

const servers = [];
for (const endpoint of endpoints) {
  if (await canConnect(endpoint.localPort)) {
    process.stdout.write(`127.0.0.1:${endpoint.localPort} already reachable\n`);
    continue;
  }

  const upstream = inspect(endpoint.service, endpoint.network);
  const server = net.createServer(client => {
    const target = net.connect(endpoint.targetPort, upstream);
    const close = () => { client.destroy(); target.destroy(); };
    client.pipe(target);
    target.pipe(client);
    client.once("error", close);
    target.once("error", close);
    client.once("close", () => target.destroy());
    target.once("close", () => client.destroy());
  });
  await new Promise((resolve, reject) => {
    server.once("error", error => reject(new Error(`Cannot bind 127.0.0.1:${endpoint.localPort}: ${error.message}`)));
    server.listen(endpoint.localPort, "127.0.0.1", resolve);
  });
  servers.push(server);
  process.stdout.write(`127.0.0.1:${endpoint.localPort} -> ${endpoint.service} (${endpoint.network})\n`);
}

if (servers.length === 0) {
  process.stdout.write("All lab endpoints are already reachable; no bridge is needed.\n");
} else {
  process.stdout.write("Local-only port bridge ready. Press Ctrl+C to stop it.\n");
  const stop = () => { for (const server of servers) server.close(); process.exit(0); };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
