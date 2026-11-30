import { createHash, X509Certificate } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { Agent, createServer, request } from "node:https";
import { resolve } from "node:path";
import { calculateJwkThumbprint, exportJWK, generateKeyPair, jwtVerify, SignJWT, importJWK } from "jose";
import { bootstrapCi, labDir, newRun, round, seeded, shuffled } from "./lib.mjs";

// E2 (certificate-bound) — four sender constraints on one TLS resource server with one issuer:
//
//   bearer  the token alone
//   dpop    the token bound to a DPoP key (RFC 9449, cnf.jkt)
//   cert    the token bound to the client certificate of the TLS connection (RFC 8705, cnf.x5t#S256)
//   both    both bindings
//
// A thief holds the token, and its own key and certificate, never the holder's. The experiment counts
// how often each thief attempt is accepted and what each mode adds to a request.

// 340 per mode and repetition gives 10,200 requests per mode at 30 repetitions: enough for a p99.
const REQUESTS = Number(process.env.TOPIC09_E2_REQUESTS ?? 340);
const certDir = resolve(labDir, ".lab-data/certs/e2");

function openssl(args) {
  execFileSync("openssl", args, { cwd: certDir, stdio: ["ignore", "ignore", "pipe"] });
}

/** A disposable CA, a server certificate for 127.0.0.1, and two client certificates. */
async function certificates() {
  await mkdir(certDir, { recursive: true });
  if (!existsSync(resolve(certDir, "thief.pem"))) {
    openssl(["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-keyout", "ca-key.pem", "-out", "ca.pem", "-days", "30", "-subj", "/CN=Topic09 E2 lab CA"]);
    for (const name of ["server", "holder", "thief"]) {
      openssl(["req", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-keyout", `${name}-key.pem`, "-out", `${name}.csr`, "-subj", `/CN=e2-${name}`]);
      openssl(["x509", "-req", "-in", `${name}.csr`, "-CA", "ca.pem", "-CAkey", "ca-key.pem", "-CAcreateserial", "-out", `${name}.pem`, "-days", "30", "-extfile", `${name}.ext`]);
    }
  }
  const read = name => readFile(resolve(certDir, name));
  const [ca, serverKey, serverCert, holderKey, holderCert, thiefKey, thiefCert] = await Promise.all(["ca.pem", "server-key.pem", "server.pem", "holder-key.pem", "holder.pem", "thief-key.pem", "thief.pem"].map(read));
  return { ca, serverKey, serverCert, holder: { key: holderKey, cert: holderCert }, thief: { key: thiefKey, cert: thiefCert } };
}

async function prepareExtensions() {
  const { writeFile } = await import("node:fs/promises");
  await mkdir(certDir, { recursive: true });
  await writeFile(resolve(certDir, "server.ext"), "subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n");
  await writeFile(resolve(certDir, "holder.ext"), "extendedKeyUsage=clientAuth\n");
  await writeFile(resolve(certDir, "thief.ext"), "extendedKeyUsage=clientAuth\n");
}

const thumbprint = der => createHash("sha256").update(der).digest("base64url");
const certThumbprint = pem => thumbprint(new X509Certificate(pem).raw);
const sha256url = text => createHash("sha256").update(text).digest("base64url");

async function dpopKey() {
  const pair = await generateKeyPair("ES256");
  const jwk = await exportJWK(pair.publicKey);
  return { ...pair, jwk, jkt: await calculateJwkThumbprint(jwk) };
}

async function proof(key, method, url, token) {
  return new SignJWT({ htm: method, htu: url, iat: Math.floor(Date.now() / 1000), jti: crypto.randomUUID(), ath: sha256url(token) })
    .setProtectedHeader({ typ: "dpop+jwt", alg: "ES256", jwk: key.jwk })
    .sign(key.privateKey);
}

/** The resource server. Every refusal names its reason, so the samples say which check stopped a thief. */
function resourceServer({ tls, issuerKey }) {
  const seen = new Set();
  const refuse = (response, status, reason) => { response.writeHead(status, { "content-type": "application/json" }); response.end(JSON.stringify({ error: reason })); };
  const server = createServer({ key: tls.serverKey, cert: tls.serverCert, ca: tls.ca, requestCert: true, rejectUnauthorized: false, minVersion: "TLSv1.3" }, async (req, response) => {
    try {
      const url = new URL(req.url, `https://${req.headers.host}`);
      const mode = url.searchParams.get("mode");
      const auth = req.headers.authorization ?? "";
      const token = auth.replace(/^(Bearer|DPoP) /, "");
      if (!token) return refuse(response, 401, "token_required");
      let claims;
      try {
        ({ payload: claims } = await jwtVerify(token, issuerKey, { issuer: "e2-issuer", audience: "e2-resource", algorithms: ["ES256"] }));
      } catch {
        return refuse(response, 401, "token_invalid");
      }
      if (mode === "dpop" || mode === "both") {
        const header = req.headers.dpop;
        if (!header) return refuse(response, 401, "dpop_required");
        try {
          const { payload, protectedHeader } = await jwtVerify(header, async h => importJWK(h.jwk, "ES256"), { algorithms: ["ES256"], maxTokenAge: "60s", typ: "dpop+jwt" });
          if (payload.htm !== req.method || payload.htu !== `https://${req.headers.host}${url.pathname}` || payload.ath !== sha256url(token)) return refuse(response, 401, "dpop_mismatch");
          if (await calculateJwkThumbprint(protectedHeader.jwk) !== claims.cnf?.jkt) return refuse(response, 401, "dpop_key_mismatch");
          if (seen.has(payload.jti)) return refuse(response, 401, "dpop_replayed");
          seen.add(payload.jti);
        } catch {
          return refuse(response, 401, "dpop_invalid");
        }
      }
      if (mode === "cert" || mode === "both") {
        const peer = req.socket.getPeerCertificate(false);
        if (!peer?.raw) return refuse(response, 401, "client_certificate_required");
        if (!req.socket.authorized) return refuse(response, 401, "client_certificate_untrusted");
        if (thumbprint(peer.raw) !== claims.cnf?.["x5t#S256"]) return refuse(response, 401, "certificate_binding_mismatch");
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: true, sub: claims.sub }));
    } catch {
      refuse(response, 500, "server_error");
    }
  });
  return new Promise(done => server.listen(0, "127.0.0.1", () => done({ server, port: server.address().port })));
}

function send({ port, agent, path, method = "GET", headers = {} }) {
  return new Promise((done, fail) => {
    const started = process.hrtime.bigint();
    const req = request({ host: "127.0.0.1", port, path, method, headers, agent }, response => {
      let body = "";
      response.on("data", chunk => { body += chunk; });
      response.on("end", () => done({ status: response.statusCode, error: (() => { try { return JSON.parse(body).error ?? null; } catch { return null; } })(), ms: Number(process.hrtime.bigint() - started) / 1e6 }));
    });
    req.on("error", fail);
    req.end();
  });
}

export default {
  id: "E2-cert",
  title: "Sender constraint: bearer, DPoP, certificate-bound and both",
  requirements: ["T9-SR-04"],
  async run({ reps, seed }) {
    const run = newRun("E2-cert", {
      title: "Sender constraint: bearer, DPoP, certificate-bound and both",
      goal: "Count how often a stolen token is accepted under each sender constraint, and what each constraint adds to a request.",
      limits: "A Node TLS 1.3 resource server built for the experiment on loopback, not Envoy: it isolates the binding checks. Round-trip times include the client's work (making a proof) and reuse one TLS connection per client unless stated.",
      settings: { requests_per_mode_per_repetition: REQUESTS, repetitions: reps, seed, tls: "1.3, ECDSA P-256 certificates from a disposable lab CA" },
    });
    await prepareExtensions();
    const tls = await certificates();
    const issuer = await generateKeyPair("ES256");
    const { server, port } = await resourceServer({ tls, issuerKey: issuer.publicKey });
    const holderDpop = await dpopKey();
    const thiefDpop = await dpopKey();
    const holderX5t = certThumbprint(tls.holder.cert);
    const issue = mode => new SignJWT({ cnf: { ...(mode === "dpop" || mode === "both" ? { jkt: holderDpop.jkt } : {}), ...(mode === "cert" || mode === "both" ? { "x5t#S256": holderX5t } : {}) } })
      .setProtectedHeader({ alg: "ES256", typ: "at+jwt" }).setIssuer("e2-issuer").setAudience("e2-resource").setSubject("alice").setIssuedAt().setExpirationTime("10m").sign(issuer.privateKey);

    const agents = {
      holder: new Agent({ ...tls.holder, ca: tls.ca, keepAlive: true, maxSockets: 1 }),
      thief: new Agent({ ...tls.thief, ca: tls.ca, keepAlive: true, maxSockets: 1 }),
      anonymous: new Agent({ ca: tls.ca, keepAlive: true, maxSockets: 1 }),
      holderFresh: new Agent({ ...tls.holder, ca: tls.ca, keepAlive: false }),
    };
    const modes = ["bearer", "dpop", "cert", "both"];
    const tokens = Object.fromEntries(await Promise.all(modes.map(async mode => [mode, await issue(mode)])));
    const pathOf = mode => `/resource?mode=${mode}`;
    const htu = `https://127.0.0.1:${port}/resource`;
    const legit = async (mode, agent = agents.holder) => send({
      port, agent, path: pathOf(mode),
      headers: { authorization: `${mode === "dpop" || mode === "both" ? "DPoP" : "Bearer"} ${tokens[mode]}`, ...(mode === "dpop" || mode === "both" ? { dpop: await proof(holderDpop, "GET", htu, tokens[mode]) } : {}) },
    });

    // 1. What each constraint adds to a legitimate request, with the connection kept open.
    const random = seeded(seed);
    const latency = Object.fromEntries(modes.map(mode => [mode, []]));
    for (const mode of modes) await legit(mode);
    for (let rep = 0; rep < reps; rep += 1) {
      for (const mode of shuffled(modes, random)) {
        for (let index = 0; index < REQUESTS; index += 1) {
          const answer = await legit(mode);
          if (answer.status !== 200) throw new Error(`the holder was refused under ${mode}: ${answer.error}`);
          latency[mode].push(answer.ms);
        }
        run.sample({ kind: "latency", repetition: rep, mode, requests: REQUESTS, median_ms: round(latency[mode].slice(-REQUESTS).sort((a, b) => a - b)[REQUESTS / 2], 4) });
      }
    }
    // 2. The same request on a new TLS connection each time: the handshake with client authentication.
    const handshake = [];
    for (let index = 0; index < REQUESTS; index += 1) handshake.push((await legit("cert", agents.holderFresh)).ms);

    // 3. A thief with the token. Each attempt once per repetition and mode.
    const attempts = {
      "token alone, no certificate": async mode => send({ port, agent: agents.anonymous, path: pathOf(mode), headers: { authorization: `Bearer ${tokens[mode]}` } }),
      "token with the thief's certificate": async mode => send({ port, agent: agents.thief, path: pathOf(mode), headers: { authorization: `Bearer ${tokens[mode]}` } }),
      "token with the thief's DPoP key and certificate": async mode => send({ port, agent: agents.thief, path: pathOf(mode), headers: { authorization: `DPoP ${tokens[mode]}`, dpop: await proof(thiefDpop, "GET", htu, tokens[mode]) } }),
      "captured request replayed with the thief's certificate": async mode => {
        const proofHeader = await proof(holderDpop, "GET", htu, tokens[mode]);
        await send({ port, agent: agents.holder, path: pathOf(mode), headers: { authorization: `DPoP ${tokens[mode]}`, dpop: proofHeader } });
        return send({ port, agent: agents.thief, path: pathOf(mode), headers: { authorization: `DPoP ${tokens[mode]}`, dpop: proofHeader } });
      },
    };
    const accepted = Object.fromEntries(modes.map(mode => [mode, { accepted: 0, attempts: 0 }]));
    for (let rep = 0; rep < reps; rep += 1) {
      for (const mode of modes) {
        for (const [name, attempt] of Object.entries(attempts)) {
          const answer = await attempt(mode);
          accepted[mode].attempts += 1;
          if (answer.status === 200) accepted[mode].accepted += 1;
          run.sample({ kind: "theft", repetition: rep, mode, attempt: name, status: answer.status, refused_because: answer.error });
        }
      }
    }
    server.close();
    Object.values(agents).forEach(agent => agent.destroy());

    const summary = { replay: accepted, latency_ms: {} };
    for (const mode of modes) {
      const result = run.bench(`${mode}`, "request round trip (reused connection)", latency[mode], { mode });
      const ci = bootstrapCi(latency[mode], { seed });
      summary.latency_ms[mode] = { p50: round(result.p50), p95: round(result.p95), p99: round(result.p99), median_ci95: ci && [round(ci.low), round(ci.high)] };
    }
    run.bench("cert", "request round trip (new TLS 1.3 connection each time)", handshake, { mode: "cert", connection: "new" });
    summary.latency_ms.cert_new_connection = { p50: round(handshake.sort((a, b) => a - b)[Math.floor(handshake.length / 2)]) };
    console.table(summary.latency_ms);
    console.table(accepted);

    const attemptsPerMode = reps * Object.keys(attempts).length;
    run.check("e2c.bearer_accepts_thief", null, accepted.bearer.accepted === attemptsPerMode ? true : false, "every theft succeeds under bearer (shown, not required)", `${accepted.bearer.accepted}/${attemptsPerMode}`);
    for (const mode of ["dpop", "cert", "both"]) {
      run.check(`e2c.${mode}_refuses_thief`, "T9-SR-04", accepted[mode].accepted === 0, `no theft succeeds under ${mode}`, `${accepted[mode].accepted}/${attemptsPerMode} accepted`);
    }
    return run.finish(summary);
  },
};
