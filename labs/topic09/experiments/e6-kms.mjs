import { createCipheriv, createDecipheriv, generateKeyPairSync, randomBytes, sign, verify } from "node:crypto";
import { bootstrapCi, endpoints, newRun, reachable, round, seeded, shuffled } from "./lib.mjs";

// E6 — keys in the process against keys in a key-management service (Vault Transit): latency, what a
// limited caller may do, whether the key can leave the service, and rotation of a key version.

const ROOT = process.env.TOPIC09_VAULT_TOKEN ?? "topic09-local-root";
const PER_CELL = 30;
const PAYLOAD = Buffer.from(JSON.stringify({ order: 17, amount: 125000, note: "lab payload" }));

async function vault(path, { method = "GET", token = ROOT, body } = {}) {
  const response = await fetch(`${endpoints.vault}/v1/${path}`, {
    method,
    headers: { "X-Vault-Token": token, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 200) }; }
  return { status: response.status, data };
}

const b64 = buffer => Buffer.from(buffer).toString("base64");

export default {
  id: "E6",
  title: "Key management: software keys against Vault Transit",
  requirements: ["T9-SR-08"],
  needs: ["vault"],
  async run({ reps, seed }) {
    const run = newRun("E6", {
      title: "Key management: software keys against Vault Transit",
      goal: "Compare signing and encryption with a key held by the process against the same operations in Vault Transit, and check that the service limits callers, keeps keys inside and rotates versions.",
      limits: "Vault runs in development mode in Docker on the same machine (in-memory storage, a root token for setup), reached over loopback HTTP through the lab's port bridge. A cloud KMS or HSM adds network latency and rate limits that this does not measure.",
      settings: { operations_per_cell: PER_CELL, repetitions: reps, seed, vault: endpoints.vault },
    });
    if (!await reachable(`${endpoints.vault}/v1/sys/health`)) throw new Error(`Vault does not answer at ${endpoints.vault}; start the lab and the port bridge first.`);
    const suffix = Date.now().toString(36);
    const signKey = `e6-sign-${suffix}`;
    const encKey = `e6-enc-${suffix}`;
    const ensure = async (label, promise) => {
      const result = await promise;
      if (result.status >= 300) throw new Error(`${label}: Vault answered ${result.status} ${JSON.stringify(result.data).slice(0, 160)}`);
      return result;
    };
    await vault("sys/mounts/transit", { method: "POST", body: { type: "transit" } });
    await ensure("create the signing key", vault(`transit/keys/${signKey}`, { method: "POST", body: { type: "ecdsa-p256", exportable: false } }));
    await ensure("create the encryption key", vault(`transit/keys/${encKey}`, { method: "POST", body: { type: "aes256-gcm96", exportable: false } }));

    // 1. Latency, interleaved.
    const software = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const aes = randomBytes(32);
    const operations = {
      "software ES256 sign": async () => sign("sha256", PAYLOAD, software.privateKey),
      "Vault ecdsa-p256 sign": async () => (await vault(`transit/sign/${signKey}/sha2-256`, { method: "POST", body: { input: b64(PAYLOAD) } })).data.data.signature,
      "software AES-256-GCM encrypt": async () => { const iv = randomBytes(12); const cipher = createCipheriv("aes-256-gcm", aes, iv); return Buffer.concat([cipher.update(PAYLOAD), cipher.final(), cipher.getAuthTag()]); },
      "Vault aes256-gcm96 encrypt": async () => (await vault(`transit/encrypt/${encKey}`, { method: "POST", body: { plaintext: b64(PAYLOAD) } })).data.data.ciphertext,
    };
    const random = seeded(seed);
    const times = Object.fromEntries(Object.keys(operations).map(name => [name, []]));
    for (const name of Object.keys(operations)) for (let index = 0; index < 10; index += 1) await operations[name]();
    for (let rep = 0; rep < reps; rep += 1) {
      for (const name of shuffled(Object.keys(operations), random)) {
        for (let index = 0; index < PER_CELL; index += 1) {
          const started = process.hrtime.bigint();
          await operations[name]();
          times[name].push(Number(process.hrtime.bigint() - started) / 1e6);
        }
      }
    }
    const summary = { latency_ms: {} };
    for (const name of Object.keys(operations)) {
      const result = run.bench(name, "one operation", times[name], { payload_bytes: PAYLOAD.length });
      const ci = bootstrapCi(times[name], { seed });
      summary.latency_ms[name] = { p50: round(result.p50, 4), p95: round(result.p95, 4), p99: round(result.p99, 4), median_ci95: ci && [round(ci.low, 4), round(ci.high, 4)] };
      run.sample({ kind: "latency", operation: name, count: times[name].length, p50_ms: round(result.p50, 4), p95_ms: round(result.p95, 4), p99_ms: round(result.p99, 4) });
    }
    console.table(summary.latency_ms);

    // 2. A Vault signature verifies with the published public key, outside Vault.
    const signed = await vault(`transit/sign/${signKey}/sha2-256`, { method: "POST", body: { input: b64(PAYLOAD) } });
    const published = await vault(`transit/keys/${signKey}`);
    const publicPem = published.data.data.keys["1"].public_key;
    const der = Buffer.from(signed.data.data.signature.split(":")[2], "base64");
    run.check("e6.signature_interoperable", "T9-SR-08", verify("sha256", PAYLOAD, publicPem, der), "a Vault signature verifies with the public key alone, outside Vault", "verified in Node with the published key");

    // 3. A caller limited to encryption with one key.
    await ensure("write the limited policy", vault(`sys/policies/acl/e6-encrypt-only-${suffix}`, { method: "PUT", body: { policy: `path "transit/encrypt/${encKey}" { capabilities = ["update"] }` } }));
    const limited = (await ensure("issue the limited token", vault("auth/token/create", { method: "POST", body: { policies: [`e6-encrypt-only-${suffix}`], ttl: "10m", no_default_policy: true } }))).data.auth.client_token;
    const allowedOp = await vault(`transit/encrypt/${encKey}`, { method: "POST", token: limited, body: { plaintext: b64(PAYLOAD) } });
    const deniedSign = await vault(`transit/sign/${signKey}/sha2-256`, { method: "POST", token: limited, body: { input: b64(PAYLOAD) } });
    const deniedDecrypt = await vault(`transit/decrypt/${encKey}`, { method: "POST", token: limited, body: { ciphertext: allowedOp.data?.data?.ciphertext } });
    const wrongToken = await vault(`transit/encrypt/${encKey}`, { method: "POST", token: "not-a-token", body: { plaintext: b64(PAYLOAD) } });
    for (const [name, result, expected] of [["limited token encrypts", allowedOp, 200], ["limited token signs", deniedSign, 403], ["limited token decrypts", deniedDecrypt, 403], ["unknown token encrypts", wrongToken, 403]]) {
      run.sample({ kind: "authorization", case: name, expected, status: result.status });
    }
    run.check("e6.least_privilege", "T9-SR-08", allowedOp.status === 200 && deniedSign.status === 403 && deniedDecrypt.status === 403 && wrongToken.status === 403, "a caller may do only what its policy names", `encrypt ${allowedOp.status}, sign ${deniedSign.status}, decrypt ${deniedDecrypt.status}, unknown token ${wrongToken.status}`);

    // 4. The key cannot be taken out.
    const exported = await vault(`transit/export/signing-key/${signKey}`);
    const backup = await vault(`transit/backup/${signKey}`);
    run.sample({ kind: "export", request: "export signing key", status: exported.status });
    run.sample({ kind: "export", request: "backup key", status: backup.status });
    run.check("e6.key_not_exportable", "T9-SR-08", exported.status >= 400 && backup.status >= 400, "neither export nor backup returns the key", `export ${exported.status}, backup ${backup.status}`);

    // 5. Rotation: old ciphertext stays readable until the minimum version moves past it.
    const before = (await vault(`transit/encrypt/${encKey}`, { method: "POST", body: { plaintext: b64(PAYLOAD) } })).data.data.ciphertext;
    await ensure("rotate", vault(`transit/keys/${encKey}/rotate`, { method: "POST" }));
    const after = (await vault(`transit/encrypt/${encKey}`, { method: "POST", body: { plaintext: b64(PAYLOAD) } })).data.data.ciphertext;
    const oldStillReadable = await vault(`transit/decrypt/${encKey}`, { method: "POST", body: { ciphertext: before } });
    await ensure("raise the minimum version", vault(`transit/keys/${encKey}/config`, { method: "POST", body: { min_decryption_version: 2 } }));
    const oldRefused = await vault(`transit/decrypt/${encKey}`, { method: "POST", body: { ciphertext: before } });
    const rewrapped = await vault(`transit/decrypt/${encKey}`, { method: "POST", body: { ciphertext: after } });
    run.sample({ kind: "rotation", step: "ciphertext version before / after", value: `${before.split(":")[1]} / ${after.split(":")[1]}` });
    run.sample({ kind: "rotation", step: "decrypt v1 after rotation", value: oldStillReadable.status });
    run.sample({ kind: "rotation", step: "decrypt v1 with minimum version 2", value: oldRefused.status });
    run.check("e6.rotation_overlap", "T9-SR-08", before.startsWith("vault:v1:") && after.startsWith("vault:v2:") && oldStillReadable.status === 200 && Buffer.from(oldStillReadable.data.data.plaintext, "base64").equals(PAYLOAD), "after rotation new data uses v2 and v1 data still decrypts", `${before.split(":")[1]} → ${after.split(":")[1]}, v1 decrypt ${oldStillReadable.status}`);
    run.check("e6.retire_old_version", "T9-SR-08", oldRefused.status >= 400 && rewrapped.status === 200, "raising the minimum version retires v1 and keeps v2", `v1 ${oldRefused.status}, v2 ${rewrapped.status}`);

    // Leave nothing behind but the run.
    for (const key of [signKey, encKey]) {
      await vault(`transit/keys/${key}/config`, { method: "POST", body: { deletion_allowed: true } });
      await vault(`transit/keys/${key}`, { method: "DELETE" });
    }
    await vault(`sys/policies/acl/e6-encrypt-only-${suffix}`, { method: "DELETE" });
    return run.finish(summary);
  },
};
