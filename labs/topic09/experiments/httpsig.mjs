import { createHash, createHmac, sign, timingSafeEqual, verify } from "node:crypto";

// HTTP Message Signatures (RFC 9421) and Content-Digest (RFC 9530), for the components this lab
// uses: derived @method, @target-uri, @path, @authority, and plain header fields. Checked against
// the RFC 9421 Appendix B.2.6 Ed25519 test vector and the RFC 9530 example digest (see E4).

/** RFC 9530: the digest of the body as a Content-Digest field value. */
export const contentDigest = body => `sha-256=:${createHash("sha256").update(body).digest("base64")}:`;

function componentValue(request, name) {
  const url = new URL(request.url);
  switch (name) {
    case "@method": return request.method.toUpperCase();
    case "@target-uri": return url.href;
    case "@path": return url.pathname;
    case "@authority": return url.host.toLowerCase();
    default: {
      const value = request.headers[name];
      if (value === undefined) throw new Error(`covered field ${name} is missing`);
      return String(value).trim();
    }
  }
}

const quote = value => `"${value}"`;

export function signatureParams(components, params) {
  const list = `(${components.map(quote).join(" ")})`;
  const parts = [list];
  if (params.created !== undefined) parts.push(`created=${params.created}`);
  if (params.expires !== undefined) parts.push(`expires=${params.expires}`);
  if (params.keyid !== undefined) parts.push(`keyid=${quote(params.keyid)}`);
  if (params.alg !== undefined) parts.push(`alg=${quote(params.alg)}`);
  return parts.join(";");
}

/** RFC 9421 §2.5: one line per covered component, then the signature parameters. */
export function signatureBase(request, components, params) {
  const lines = components.map(name => `${quote(name)}: ${componentValue(request, name)}`);
  lines.push(`"@signature-params": ${signatureParams(components, params)}`);
  return lines.join("\n");
}

const ALGORITHMS = {
  ed25519: { sign: (base, key) => sign(null, base, key), verify: (base, key, signature) => verify(null, base, key, signature) },
  "ecdsa-p256-sha256": {
    sign: (base, key) => sign("sha256", base, { key, dsaEncoding: "ieee-p1363" }),
    verify: (base, key, signature) => verify("sha256", base, { key, dsaEncoding: "ieee-p1363" }, signature),
  },
  "hmac-sha256": {
    sign: (base, key) => createHmac("sha256", key).update(base).digest(),
    verify: (base, key, signature) => { const mac = createHmac("sha256", key).update(base).digest(); return mac.length === signature.length && timingSafeEqual(mac, signature); },
  },
};

export function signRequest(request, { label = "sig1", components, keyid, alg, key, created = Math.floor(Date.now() / 1000), includeAlg = true }) {
  const params = { created, keyid, ...(includeAlg ? { alg } : {}) };
  const base = signatureBase(request, components, params);
  const signature = ALGORITHMS[alg].sign(Buffer.from(base), key);
  return { "signature-input": `${label}=${signatureParams(components, params)}`, signature: `${label}=:${signature.toString("base64")}:`, base };
}

/** Parses one signature of a request. Only the shapes produced above are accepted. */
function parse(request) {
  const input = /^([a-z][a-z0-9-]*)=\(([^)]*)\)((?:;[a-z]+=(?:"[^"]*"|\d+))*)$/.exec(request.headers["signature-input"] ?? "");
  const value = /^([a-z][a-z0-9-]*)=:([A-Za-z0-9+/=]+):$/.exec(request.headers.signature ?? "");
  if (!input || !value || input[1] !== value[1]) return null;
  const components = input[2].trim() ? input[2].trim().split(/\s+/).map(item => item.replace(/^"|"$/g, "")) : [];
  const params = {};
  for (const [, name, raw] of input[3].matchAll(/;([a-z]+)=("[^"]*"|\d+)/g)) params[name] = raw.startsWith('"') ? raw.slice(1, -1) : Number(raw);
  return { label: input[1], components, params, signature: Buffer.from(value[2], "base64") };
}

/**
 * Verifies a request. The verifier decides which components must be covered and how old a signature
 * may be; the algorithm comes from the key it knows, never from the message.
 */
export function verifyRequest(request, { keys, required, maxAgeSeconds = 300, now = Math.floor(Date.now() / 1000) }) {
  const parsed = parse(request);
  if (!parsed) return { ok: false, reason: "signature_missing_or_malformed" };
  const known = keys[parsed.params.keyid];
  if (!known) return { ok: false, reason: "unknown_keyid" };
  if (parsed.params.alg !== undefined && parsed.params.alg !== known.alg) return { ok: false, reason: "algorithm_not_bound_to_key" };
  for (const name of required) if (!parsed.components.includes(name)) return { ok: false, reason: `component_not_covered:${name}` };
  if (typeof parsed.params.created !== "number" || now - parsed.params.created > maxAgeSeconds || parsed.params.created - now > 30) return { ok: false, reason: "signature_too_old_or_future" };
  if (parsed.components.includes("content-digest") && request.headers["content-digest"] !== contentDigest(request.body ?? "")) return { ok: false, reason: "content_digest_mismatch" };
  let base;
  try {
    base = signatureBase(request, parsed.components, parsed.params);
  } catch {
    return { ok: false, reason: "covered_component_missing" };
  }
  return ALGORITHMS[known.alg].verify(Buffer.from(base), known.key, parsed.signature) ? { ok: true } : { ok: false, reason: "signature_invalid" };
}
