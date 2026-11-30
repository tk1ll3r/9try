import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { Agent, request } from "node:https";
import { resolve } from "node:path";
import { bootstrapCi, endpoints, labDir, newRun, round, seeded, shuffled, sleep } from "./lib.mjs";

// E5 — east–west workload trust: which client identities a workload (service-a) accepts over mTLS, a
// SPIRE-issued short-lived SVID beside the static certificate, and what the mutual-TLS handshake costs
// against a reused connection.

const PER_CELL = 25;
const GATEWAY_ID = "spiffe://topic09.local/ns/research/sa/envoy-gateway";
const certDir = resolve(labDir, ".lab-data/certs");
const scratch = resolve(certDir, "e5");
const SPIRE = "topic09-cryptotrust-spire-server-1";
const SOCKET = "/run/spire/server/private/api.sock";

const openssl = (args, cwd = scratch) => execFileSync("openssl", args, { cwd, stdio: ["ignore", "ignore", "pipe"] });

/** A certificate from the lab CA with a chosen SPIFFE id and lifetime: the static profile's way. */
async function labCertificate(name, spiffeId, days) {
  const ext = resolve(scratch, `${name}.ext`);
  await writeFile(ext, `basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=clientAuth\nsubjectAltName=URI:${spiffeId}\n`);
  openssl(["req", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-keyout", `${name}-key.pem`, "-out", `${name}.csr`, "-subj", `/CN=${name}`]);
  openssl(["x509", "-req", "-in", `${name}.csr`, "-CA", resolve(certDir, "lab-ca.pem"), "-CAkey", resolve(certDir, "lab-ca-key.pem"), "-CAcreateserial", "-CAserial", resolve(scratch, "ca.srl"), "-out", `${name}.pem`, "-days", String(days), "-extfile", ext]);
  return { key: await readFile(resolve(scratch, `${name}-key.pem`)), cert: await readFile(resolve(scratch, `${name}.pem`)) };
}

/** A short-lived X509-SVID from the lab's SPIRE server, with its chain. */
function mintSvid(spiffeId, ttl) {
  const output = execFileSync("docker", ["exec", SPIRE, "/opt/spire/bin/spire-server", "x509", "mint", "-socketPath", SOCKET, "-spiffeID", spiffeId, "-ttl", ttl], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 20000 });
  const blocks = output.match(/-----BEGIN [A-Z ]+-----[\s\S]+?-----END [A-Z ]+-----/g) ?? [];
  const key = blocks.find(block => block.includes("PRIVATE KEY"));
  const certs = blocks.filter(block => block.includes("CERTIFICATE"));
  // The last certificate is the trust bundle; the ones before it are the SVID and its intermediate.
  return { key, cert: certs.slice(0, -1).join("\n") };
}

function call(agent) {
  return new Promise(done => {
    const started = process.hrtime.bigint();
    const url = new URL(endpoints.service);
    const req = request({ host: url.hostname, port: url.port, path: "/service-a/items/17", servername: "service-a", agent }, response => {
      response.resume();
      response.on("end", () => done({ status: response.statusCode, ms: Number(process.hrtime.bigint() - started) / 1e6 }));
    });
    req.on("error", error => done({ status: 0, error: error.code ?? error.message, ms: Number(process.hrtime.bigint() - started) / 1e6 }));
    req.setTimeout(5000, () => req.destroy(new Error("timeout")));
    req.end();
  });
}

export default {
  id: "E5",
  title: "East–west trust: workload identity over mTLS, static and SPIRE-issued",
  requirements: ["T9-SR-05"],
  needs: ["service-a", "spire-server"],
  async run({ reps, seed }) {
    const run = newRun("E5", {
      title: "East–west trust: workload identity over mTLS, static and SPIRE-issued",
      goal: "Show which client identities the workload accepts, that a SPIRE-issued SVID works and stops working when it expires, and what the mutual-TLS handshake costs against a reused connection.",
      limits: "One trust domain on one machine; the workload is reached through the lab's loopback bridge. SPIRE issues the SVIDs here with `x509 mint` on the server (the agent's SDS delivery to Envoy and its automatic renewal are recorded in docs/evidence/topic09-spire-svid.json). No federation with a second trust domain.",
      settings: { per_cell: PER_CELL, repetitions: reps, seed, workload: endpoints.service, expected_identity: GATEWAY_ID },
    });
    await mkdir(scratch, { recursive: true });
    const ca = await readFile(resolve(certDir, "lab-ca.pem"));
    const staticCert = { key: await readFile(resolve(certDir, "gateway-client-key.pem")), cert: await readFile(resolve(certDir, "gateway-client.pem")) };
    // maxSockets only on the kept connection: with keep-alive off it made Node's client wait ~40 ms per request.
    const agent = (identity, keepAlive = false) => new Agent({ ca, ...(identity ?? {}), keepAlive, ...(keepAlive ? { maxSockets: 1 } : {}) });
    const once = async identity => { const used = agent(identity); const answer = await call(used); used.destroy(); return answer; };

    // 1. Who is let in.
    const wrongId = await labCertificate("wrong-identity", "spiffe://topic09.local/ns/research/sa/intruder", 2);
    const expired = await labCertificate("expired", GATEWAY_ID, 0);
    const otherCa = existsSync(resolve(certDir, "e2/thief.pem")) ? { key: await readFile(resolve(certDir, "e2/thief-key.pem")), cert: await readFile(resolve(certDir, "e2/thief.pem")) } : null;
    await sleep(1500);
    let spire = null;
    let spireIntruder = null;
    try {
      spire = mintSvid(GATEWAY_ID, "10s");
      spireIntruder = mintSvid("spiffe://topic09.local/ns/research/sa/intruder", "10s");
    } catch {
      // SPIRE is optional; its rows are skipped when the server is not running.
    }
    const cases = [
      ["static certificate, gateway identity", staticCert, 200],
      ["no client certificate", null, 0],
      ...(otherCa ? [["certificate from another CA", otherCa, 0]] : []),
      ["lab CA, another SPIFFE id", wrongId, 403],
      ["lab CA, gateway identity, expired", expired, 0],
      ...(spire ? [["SPIRE SVID (10 s), gateway identity", spire, 200], ["SPIRE SVID (10 s), another SPIFFE id", spireIntruder, 403]] : []),
    ];
    let correct = 0;
    for (const [name, identity, expected] of cases) {
      const answer = await once(identity);
      const ok = expected === 0 ? answer.status === 0 : answer.status === expected;
      if (ok) correct += 1;
      run.sample({ kind: "identity", case: name, expected: expected === 0 ? "handshake refused" : expected, observed: answer.status === 0 ? `handshake refused (${answer.error})` : answer.status, as_expected: ok });
      console.log(`    ${ok ? "ok " : "BAD"} ${name}: ${answer.status === 0 ? `refused (${answer.error})` : answer.status}`);
    }
    run.check("e5.identity_cases", "T9-SR-05", correct === cases.length, "only the gateway identity from the trusted CA, still valid, is served", `${correct}/${cases.length} as expected`);

    if (spire) {
      // The SVID's lifetime runs out; the same credentials are then refused.
      const notAfter = new Date(execFileSync("openssl", ["x509", "-noout", "-enddate"], { input: spire.cert.split("-----END CERTIFICATE-----")[0] + "-----END CERTIFICATE-----\n", encoding: "utf8" }).split("=")[1]);
      await sleep(Math.max(0, notAfter.getTime() - Date.now()) + 1500);
      const afterExpiry = await once(spire);
      run.sample({ kind: "identity", case: "same SPIRE SVID after it expired", expected: "handshake refused", observed: afterExpiry.status === 0 ? `handshake refused (${afterExpiry.error})` : afterExpiry.status, as_expected: afterExpiry.status === 0 });
      run.check("e5.svid_expiry", "T9-SR-05", afterExpiry.status === 0, "an SVID is refused once its short lifetime ends", afterExpiry.status === 0 ? `refused ${round((Date.now() - notAfter.getTime()) / 1000, 1)} s after notAfter` : `served (${afterExpiry.status})`);
    } else {
      run.check("e5.svid_expiry", "T9-SR-05", null, "an SVID is refused once its short lifetime ends", "SPIRE server not running");
    }

    // 2. What the handshake costs: a new connection per request against one kept open.
    const random = seeded(seed);
    const kept = agent(staticCert, true);
    const times = { "new mTLS connection": [], "reused connection": [] };
    await call(kept);
    for (let rep = 0; rep < reps; rep += 1) {
      for (const mode of shuffled(Object.keys(times), random)) {
        for (let index = 0; index < PER_CELL; index += 1) {
          const answer = mode === "reused connection" ? await call(kept) : await once(staticCert);
          if (answer.status !== 200) throw new Error(`the gateway identity was refused (${answer.status} ${answer.error ?? ""})`);
          times[mode].push(answer.ms);
        }
      }
    }
    kept.destroy();
    const summary = { latency_ms: {} };
    for (const [mode, values] of Object.entries(times)) {
      const result = run.bench(mode, "request to service-a over mTLS", values);
      const ci = bootstrapCi(values, { seed });
      summary.latency_ms[mode] = { p50: round(result.p50), p95: round(result.p95), p99: round(result.p99), median_ci95: ci && [round(ci.low), round(ci.high)] };
      run.sample({ kind: "latency", mode, requests: values.length, p50_ms: round(result.p50), p95_ms: round(result.p95), p99_ms: round(result.p99) });
    }
    console.table(summary.latency_ms);
    run.check("e5.reuse_amortises_handshake", null, summary.latency_ms["reused connection"].p50 < summary.latency_ms["new mTLS connection"].p50, "a reused connection avoids the handshake's cost", `${summary.latency_ms["new mTLS connection"].p50} ms → ${summary.latency_ms["reused connection"].p50} ms (p50)`);
    return run.finish(summary);
  },
};
