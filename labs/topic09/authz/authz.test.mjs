import { createHash, generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { expect, test } from "vitest";
import { jwkThumbprint, parseXfcc, sha256Base64url, verifyCertBinding, verifyDpopProof } from "./dpop.mjs";
import { SoarController } from "./soar.mjs";

function makeEs256Pair() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pubJwk = publicKey.export({ format: "jwk" });
  return { privateKey, publicKey, publicJwk: { kty: pubJwk.kty, crv: pubJwk.crv, x: pubJwk.x, y: pubJwk.y } };
}

function makeEd25519Pair() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pubJwk = publicKey.export({ format: "jwk" });
  return { privateKey, publicKey, publicJwk: { kty: pubJwk.kty, crv: pubJwk.crv, x: pubJwk.x } };
}

function signJws(header, payload, privateKey, alg = "ES256") {
  const h = Buffer.from(JSON.stringify(header)).toString("base64url");
  const p = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const data = Buffer.from(`${h}.${p}`);
  const sig = alg === "EdDSA"
    ? cryptoSign(null, data, privateKey)
    : cryptoSign("sha256", data, { key: privateKey, dsaEncoding: "ieee-p1363" });
  return `${h}.${p}.${sig.toString("base64url")}`;
}

test("SOAR controller verifies valid soc-action+jwt, blocks before OPA, and expires after TTL", async () => {
  const signer = makeEs256Pair();
  const thumbprint = jwkThumbprint(signer.publicJwk);
  const ctrl = new SoarController({
    bridgeKeyid: "lab-authz-1",
    pinnedThumbprint: thumbprint,
    expectedIssuer: "https://9try.gnouht.space",
    publicJwk: signer.publicJwk,
  });

  const now = 1796635000;
  const actionJws = signJws(
    { alg: "ES256", typ: "soc-action+jwt", kid: "act-es256-1" },
    {
      iss: "https://9try.gnouht.space",
      aud: "soc-source:lab-authz-1",
      jti: "act-jti-0001",
      seq: 1,
      nbf: now - 5,
      exp: now + 600,
      act: { type: "block_principal", target: "principal-hash-alice", ttl_s: 120 },
      approval: { id: "appr-1", tier: "single", approvers: ["admin-1"] },
      case_id: "case-42",
      playbook: "pb-contain-compromised-token",
    },
    signer.privateKey,
  );

  const applied = await ctrl.applyAction(actionJws, { now });
  expect(applied).toMatchObject({ ok: true, seq: 1, jti: "act-jti-0001" });

  // Active containment blocks matching principal before OPA
  const checkBlocked = ctrl.checkRequest({ principalHash: "principal-hash-alice", now: now + 10 });
  expect(checkBlocked).toMatchObject({ blocked: true, reason: "soar_principal_blocked", case_id: "case-42" });

  // Unrelated principal is not blocked
  expect(ctrl.checkRequest({ principalHash: "principal-hash-bob", now: now + 10 })).toEqual({ blocked: false });

  // After TTL expires, principal is unblocked automatically
  expect(ctrl.checkRequest({ principalHash: "principal-hash-alice", now: now + 125 })).toEqual({ blocked: false });
});

test("SOAR controller refuses every Spec §D failure mode: bad sig, wrong thumbprint, typ, aud, exp, lifetime, seq, jti replay, disallowed action", async () => {
  const signer = makeEs256Pair();
  const rogue = makeEs256Pair();
  const thumbprint = jwkThumbprint(signer.publicJwk);
  const ctrl = new SoarController({
    bridgeKeyid: "lab-authz-1",
    pinnedThumbprint: thumbprint,
    expectedIssuer: "https://9try.gnouht.space",
    publicJwk: signer.publicJwk,
  });

  const now = 1796635000;
  const basePayload = {
    iss: "https://9try.gnouht.space",
    aud: "soc-source:lab-authz-1",
    jti: "act-jti-1001",
    seq: 1,
    nbf: now - 5,
    exp: now + 300,
    act: { type: "block_client", target: "topic09-lab", ttl_s: 300 },
  };
  const baseHeader = { alg: "ES256", typ: "soc-action+jwt", kid: "act-es256-1" };

  // 1. Bad signature (signed by rogue key, verified with pinned key)
  expect((await ctrl.applyAction(signJws(baseHeader, basePayload, rogue.privateKey), { now })).reason).toBe("action_signature_invalid");

  // 2. Wrong pinned thumbprint (attacker tries to swap public JWK)
  expect((await ctrl.applyAction(signJws(baseHeader, basePayload, rogue.privateKey), { publicJwk: rogue.publicJwk, now })).reason).toBe("action_key_thumbprint_mismatch");

  // 3. Wrong typ
  expect((await ctrl.applyAction(signJws({ ...baseHeader, typ: "at+jwt" }, basePayload, signer.privateKey), { now })).reason).toBe("action_wrong_typ");

  // 4. Wrong alg
  expect((await ctrl.applyAction(signJws({ ...baseHeader, alg: "RS256" }, basePayload, signer.privateKey), { now })).reason).toBe("action_alg_not_allowed");

  // 5. Wrong aud
  expect((await ctrl.applyAction(signJws(baseHeader, { ...basePayload, aud: "soc-source:other-bridge" }, signer.privateKey), { now })).reason).toBe("action_aud_mismatch");

  // 6. Expired
  expect((await ctrl.applyAction(signJws(baseHeader, { ...basePayload, exp: now - 1 }, signer.privateKey), { now })).reason).toBe("action_expired");

  // 7. Lifetime > 1 hour (3600s)
  expect((await ctrl.applyAction(signJws(baseHeader, { ...basePayload, nbf: now, exp: now + 7200 }, signer.privateKey), { now })).reason).toBe("action_lifetime_exceeded");

  // 8. Disallowed action type
  expect((await ctrl.applyAction(signJws(baseHeader, { ...basePayload, act: { type: "exec_shell", target: "rm -rf", ttl_s: 60 } }, signer.privateKey), { now })).reason).toBe("action_type_not_allowed");

  // 9. Apply seq=5, then reject seq=5 (non-monotonic), seq=3 (rollback), and replayed jti on seq=6
  expect((await ctrl.applyAction(signJws(baseHeader, { ...basePayload, seq: 5, jti: "act-jti-seq5" }, signer.privateKey), { now })).ok).toBe(true);
  expect((await ctrl.applyAction(signJws(baseHeader, { ...basePayload, seq: 5, jti: "act-jti-seq5b" }, signer.privateKey), { now })).reason).toBe("action_seq_not_monotonic");
  expect((await ctrl.applyAction(signJws(baseHeader, { ...basePayload, seq: 3, jti: "act-jti-seq3" }, signer.privateKey), { now })).reason).toBe("action_seq_not_monotonic");
  expect((await ctrl.applyAction(signJws(baseHeader, { ...basePayload, seq: 6, jti: "act-jti-seq5" }, signer.privateKey), { now })).reason).toBe("action_jti_replayed");
});

test("DPoP verifier enforces htm, htu, ath, jti replay, and cnf.jkt for ES256 and EdDSA", () => {
  const pair = makeEs256Pair();
  const edPair = makeEd25519Pair();
  const jkt = jwkThumbprint(pair.publicJwk);
  const edJkt = jwkThumbprint(edPair.publicJwk);
  const accessToken = "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJhbGljZSJ9.sig";
  const ath = sha256Base64url(accessToken);
  const now = 1796635000;
  const cache = new Map();

  const validProof = signJws(
    { typ: "dpop+jwt", alg: "ES256", jwk: pair.publicJwk },
    { htm: "GET", htu: "https://127.0.0.1:10443/service-a/items/17", iat: now, jti: "dpop-jti-0001", ath },
    pair.privateKey,
  );

  // Valid first use
  expect(verifyDpopProof({ headerValue: validProof, method: "GET", htu: "https://127.0.0.1:10443/service-a/items/17", accessToken, expectedJkt: jkt, jtiCache: cache, now })).toMatchObject({ ok: true, jkt });

  // Replay refused
  expect(verifyDpopProof({ headerValue: validProof, method: "GET", htu: "https://127.0.0.1:10443/service-a/items/17", accessToken, expectedJkt: jkt, jtiCache: cache, now }).reason).toBe("dpop_replayed");

  // Wrong ath refused
  const badAth = signJws({ typ: "dpop+jwt", alg: "ES256", jwk: pair.publicJwk }, { htm: "GET", htu: "https://127.0.0.1:10443/service-a/items/17", iat: now, jti: "dpop-jti-0002", ath: "wrong" }, pair.privateKey);
  expect(verifyDpopProof({ headerValue: badAth, method: "GET", htu: "https://127.0.0.1:10443/service-a/items/17", accessToken, expectedJkt: jkt, jtiCache: cache, now }).reason).toBe("dpop_ath_mismatch");

  // Wrong htu refused
  const badHtu = signJws({ typ: "dpop+jwt", alg: "ES256", jwk: pair.publicJwk }, { htm: "GET", htu: "https://127.0.0.1:10443/service-b/items/27", iat: now, jti: "dpop-jti-0003", ath }, pair.privateKey);
  expect(verifyDpopProof({ headerValue: badHtu, method: "GET", htu: "https://127.0.0.1:10443/service-a/items/17", accessToken, expectedJkt: jkt, jtiCache: cache, now }).reason).toBe("dpop_htu_mismatch");

  // EdDSA DPoP accepted when bound to EdDSA cnf.jkt
  const edProof = signJws({ typ: "dpop+jwt", alg: "EdDSA", jwk: edPair.publicJwk }, { htm: "POST", htu: "https://127.0.0.1:10443/service-b/items/27", iat: now, jti: "dpop-jti-ed1", ath }, edPair.privateKey, "EdDSA");
  expect(verifyDpopProof({ headerValue: edProof, method: "POST", htu: "https://127.0.0.1:10443/service-b/items/27", accessToken, expectedJkt: edJkt, jtiCache: cache, now }).ok).toBe(true);
});

test("mTLS cert-bound token verifier checks cnf.x5t#S256 against Envoy XFCC Hash", () => {
  const certBytes = Buffer.from("synthetic-der-cert-bytes-for-unit-test");
  const hashHex = createHash("sha256").update(certBytes).digest("hex");
  const x5tS256 = createHash("sha256").update(certBytes).digest("base64url");
  const xfcc = `By=spiffe://zone-b.topic09.local/ns/lab/sa/service-b;Hash=${hashHex};Subject="CN=client";URI=spiffe://zone-a.topic09.local/ns/lab/sa/client`;

  const parsed = parseXfcc(xfcc);
  expect(parsed).toMatchObject({ hashHex, sha256B64url: x5tS256, uri: "spiffe://zone-a.topic09.local/ns/lab/sa/client" });

  expect(verifyCertBinding({ cnf: { "x5t#S256": x5tS256 } }, xfcc)).toMatchObject({ ok: true, bound: true });
  expect(verifyCertBinding({ cnf: { "x5t#S256": "wrong-thumbprint" } }, xfcc)).toMatchObject({ ok: false, reason: "mtls_cert_thumbprint_mismatch" });
  expect(verifyCertBinding({ cnf: { "x5t#S256": x5tS256 } }, "")).toMatchObject({ ok: false, reason: "mtls_client_cert_missing" });
});
