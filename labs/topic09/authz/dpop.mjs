import { createHash, createPublicKey, timingSafeEqual, verify as cryptoVerify } from "node:crypto";

// DPoP (RFC 9449) & mTLS Certificate-Bound Access Token (RFC 8705 cnf.x5t#S256) verification
// for the Topic 09 authz bridge. Zero external dependencies.

const DPOP_ALGS = new Set(["ES256", "EdDSA"]);
const MAX_CLOCK_SKEW_S = 60;

export function sha256Base64url(value) {
  return createHash("sha256").update(value).digest("base64url");
}

/** RFC 7638 JWK SHA-256 thumbprint (base64url). */
export function jwkThumbprint(jwk) {
  if (!jwk || typeof jwk !== "object") throw new Error("jwk_invalid");
  let canonical;
  if (jwk.kty === "EC") {
    if (!jwk.crv || !jwk.x || !jwk.y) throw new Error("jwk_ec_incomplete");
    canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y });
  } else if (jwk.kty === "OKP") {
    if (!jwk.crv || !jwk.x) throw new Error("jwk_okp_incomplete");
    canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x });
  } else if (jwk.kty === "RSA") {
    if (!jwk.e || !jwk.n) throw new Error("jwk_rsa_incomplete");
    canonical = JSON.stringify({ e: jwk.e, kty: jwk.kty, n: jwk.n });
  } else {
    throw new Error("jwk_kty_unsupported");
  }
  return sha256Base64url(canonical);
}

function normalizeHtu(raw) {
  try {
    const parsed = new URL(raw);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return "";
  }
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a ?? ""), "utf8");
  const right = Buffer.from(String(b ?? ""), "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Verifies a DPoP proof JWT (RFC 9449): typ="dpop+jwt", alg ES256/EdDSA, public jwk without `d`,
 * signature, htm, htu, ath (when accessToken is supplied), iat ±60s, jti replay cache, and cnf.jkt.
 */
export function verifyDpopProof({
  headerValue,
  method,
  htu,
  acceptedHtus = null,
  accessToken,
  expectedJkt,
  jtiCache,
  now = Math.floor(Date.now() / 1000),
}) {
  if (typeof headerValue !== "string" || !headerValue.trim()) {
    return { ok: false, reason: "dpop_missing" };
  }
  const parts = headerValue.trim().split(".");
  if (parts.length !== 3 || parts.some(p => !p)) {
    return { ok: false, reason: "dpop_malformed" };
  }

  let header;
  let claims;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "dpop_decode_failed" };
  }

  if (header.typ !== "dpop+jwt") return { ok: false, reason: "dpop_wrong_typ" };
  if (!DPOP_ALGS.has(header.alg)) return { ok: false, reason: "dpop_alg_rejected" };
  if (!header.jwk || typeof header.jwk !== "object" || "d" in header.jwk) {
    return { ok: false, reason: "dpop_jwk_invalid" };
  }

  let jkt;
  let keyObj;
  try {
    jkt = jwkThumbprint(header.jwk);
    keyObj = createPublicKey({ key: header.jwk, format: "jwk" });
  } catch {
    return { ok: false, reason: "dpop_jwk_invalid" };
  }

  if (expectedJkt && !safeEqual(jkt, expectedJkt)) {
    return { ok: false, reason: "dpop_jkt_mismatch" };
  }

  const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`);
  const sig = Buffer.from(parts[2], "base64url");
  let sigOk = false;
  try {
    if (header.alg === "ES256" && header.jwk.kty === "EC") {
      sigOk = cryptoVerify("sha256", signingInput, { key: keyObj, dsaEncoding: "ieee-p1363" }, sig);
    } else if (header.alg === "EdDSA" && header.jwk.kty === "OKP") {
      sigOk = cryptoVerify(null, signingInput, keyObj, sig);
    }
  } catch {
    sigOk = false;
  }
  if (!sigOk) return { ok: false, reason: "dpop_signature_invalid" };

  if (typeof claims.htm !== "string" || claims.htm.toUpperCase() !== method.toUpperCase()) {
    return { ok: false, reason: "dpop_htm_mismatch" };
  }

  const claimedHtu = normalizeHtu(claims.htu);
  const allowedSet = acceptedHtus
    ? new Set([...acceptedHtus].map(normalizeHtu).filter(Boolean))
    : new Set([normalizeHtu(htu)].filter(Boolean));
  if (!claimedHtu || !allowedSet.has(claimedHtu)) {
    return { ok: false, reason: "dpop_htu_mismatch" };
  }

  if (typeof claims.iat !== "number" || Math.abs(now - claims.iat) > MAX_CLOCK_SKEW_S) {
    return { ok: false, reason: "dpop_iat_skew" };
  }

  if (accessToken) {
    const expectedAth = sha256Base64url(accessToken);
    if (typeof claims.ath !== "string" || !safeEqual(claims.ath, expectedAth)) {
      return { ok: false, reason: "dpop_ath_mismatch" };
    }
  }

  if (typeof claims.jti !== "string" || claims.jti.length < 8 || claims.jti.length > 128) {
    return { ok: false, reason: "dpop_jti_invalid" };
  }

  if (jtiCache) {
    for (const [k, exp] of jtiCache.entries()) {
      if (exp <= now) jtiCache.delete(k);
    }
    const cacheKey = `${jkt}:${claims.jti}`;
    if (jtiCache.has(cacheKey)) {
      return { ok: false, reason: "dpop_replayed" };
    }
    jtiCache.set(cacheKey, now + 300);
  }

  return { ok: true, jkt, jti: claims.jti, jtiHash: sha256Base64url(claims.jti), alg: header.alg };
}

/**
 * Parses Envoy's `x-forwarded-client-cert` header (first peer element).
 * Example: By=spiffe://...;Hash=6e9a...;Subject="CN=client";URI=spiffe://zone-a.topic09.local/ns/lab/sa/client
 */
export function parseXfcc(headerValue) {
  if (typeof headerValue !== "string" || !headerValue.trim()) return null;
  // Take first element if comma-separated (outside quotes)
  const first = headerValue.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)[0] ?? "";
  const out = { hashHex: null, sha256B64url: null, uri: null, subject: null, by: null };
  for (const part of first.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim().toLowerCase();
    let v = part.slice(eq + 1).trim();
    if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
    if (k === "hash") {
      if (/^[0-9a-f]{64}$/i.test(v)) {
        out.hashHex = v.toLowerCase();
        out.sha256B64url = Buffer.from(out.hashHex, "hex").toString("base64url");
      } else if (/^[A-Za-z0-9_-]{43}$/.test(v)) {
        out.sha256B64url = v;
        out.hashHex = Buffer.from(v, "base64url").toString("hex");
      }
    } else if (k === "uri") {
      out.uri = v;
    } else if (k === "subject") {
      out.subject = v;
    } else if (k === "by") {
      out.by = v;
    }
  }
  return out;
}

/**
 * Verifies RFC 8705 mTLS certificate-bound access token (`cnf.x5t#S256`) against Envoy XFCC Hash.
 */
export function verifyCertBinding(claims, xfccHeader) {
  const expectedThumbprint = claims?.cnf?.["x5t#S256"];
  if (!expectedThumbprint) return { ok: true, bound: false };
  const parsed = parseXfcc(xfccHeader);
  if (!parsed?.sha256B64url) {
    return { ok: false, bound: true, reason: "mtls_client_cert_missing" };
  }
  if (!safeEqual(parsed.sha256B64url, expectedThumbprint)) {
    return { ok: false, bound: true, reason: "mtls_cert_thumbprint_mismatch" };
  }
  return { ok: true, bound: true, peerUri: parsed.uri, certHashHex: parsed.hashHex };
}
