// HTTP Message Signatures (RFC 9421) and Content-Digest (RFC 9530) on WebCrypto, for the gateway.
//
// Ported from labs/topic09/experiments/httpsig.mjs with one correction: a verifier must rebuild the
// signature base from the "@signature-params" inner list exactly as it was received (RFC 9421 §3.2
// step 3), not from a list it re-serialises in its own order. The lab version re-serialised
// created/expires/keyid/alg in a fixed order and dropped nonce and tag, so a signer that put them in
// another order, or used a nonce, could not be verified.
//
// Covered components supported: @method, @target-uri, @path, @authority, @query, and header fields
// (lower-case names, values trimmed). Algorithms: hmac-sha256, ed25519, ecdsa-p256-sha256 (raw r‖s).

const encoder = new TextEncoder();

function toBytes(value) {
  if (typeof value === "string") return encoder.encode(value);
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  throw new TypeError("bytes or string expected");
}

export function base64(bytes) {
  let binary = "";
  for (const byte of toBytes(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function fromBase64(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** RFC 9530: the sha-256 Content-Digest field value of a body. */
export async function contentDigest(body) {
  return `sha-256=:${base64(await crypto.subtle.digest("SHA-256", toBytes(body ?? "")))}:`;
}

const COMPONENT = /^(@method|@target-uri|@path|@authority|@query|[a-z0-9][a-z0-9-]{0,63})$/;
const PARAM = /^[a-z][a-z0-9-]{0,31}$/;

/** A structured-field string (RFC 8941 §3.3.3) without escapes: printable ASCII except " and \. */
function sfString(value) {
  if (!/^[\x20-\x21\x23-\x5b\x5d-\x7e]*$/.test(value)) throw new Error("value cannot be a structured-field string");
  return `"${value}"`;
}

/**
 * The "@signature-params" value: the inner list of covered components and the parameters in the
 * order given. `params` is an array of [name, value]; numbers are integers, strings are sf-strings.
 */
export function serializeSignatureParams(components, params) {
  for (const name of components) if (!COMPONENT.test(name)) throw new Error(`unsupported component ${name}`);
  let out = `(${components.map(sfString).join(" ")})`;
  for (const [name, value] of params) {
    if (!PARAM.test(name)) throw new Error(`bad parameter ${name}`);
    if (typeof value === "number") {
      if (!Number.isSafeInteger(value) || value < 0) throw new Error(`parameter ${name} must be a non-negative integer`);
      out += `;${name}=${value}`;
    } else {
      out += `;${name}=${sfString(String(value))}`;
    }
  }
  return out;
}

/**
 * Parses a Signature-Input field holding one signature. Strict: one label, an inner list of quoted
 * component names, then ;name=value parameters (integer or quoted string, no escapes). Returns the
 * inner list text verbatim (`raw`) so the base is rebuilt from what was received.
 */
export function parseSignatureInput(field) {
  const match = /^([a-z][a-z0-9-]{0,31})=(\(((?:"[^"\\]+"(?: "[^"\\]+")*)?)\)((?:;[a-z][a-z0-9-]{0,31}=(?:"[\x20-\x21\x23-\x5b\x5d-\x7e]*"|[0-9]{1,15}))*))$/.exec(field ?? "");
  if (!match) return null;
  const components = match[3] ? match[3].split(" ").map(item => item.slice(1, -1)) : [];
  if (components.some(name => !COMPONENT.test(name)) || new Set(components).size !== components.length) return null;
  const params = new Map();
  for (const [, name, value] of match[4].matchAll(/;([a-z][a-z0-9-]{0,31})=("[^"]*"|[0-9]+)/g)) {
    if (params.has(name)) return null;
    params.set(name, value.startsWith('"') ? value.slice(1, -1) : Number(value));
  }
  return { label: match[1], raw: match[2], components, params };
}

/** Parses a Signature field holding one signature: label=:base64:. */
export function parseSignature(field) {
  const match = /^([a-z][a-z0-9-]{0,31})=:([A-Za-z0-9+/]+={0,2}):$/.exec(field ?? "");
  if (!match) return null;
  try {
    return { label: match[1], bytes: fromBase64(match[2]) };
  } catch {
    return null;
  }
}

function componentValue(message, name) {
  const url = new URL(message.url);
  switch (name) {
    case "@method": return message.method.toUpperCase();
    case "@target-uri": return url.href;
    case "@path": return url.pathname;
    case "@authority": return url.host.toLowerCase();
    case "@query": return url.search || "?";
    default: {
      const value = typeof message.headers?.get === "function" ? message.headers.get(name) : message.headers?.[name];
      if (value === undefined || value === null) throw new Error(`covered field ${name} is missing`);
      return String(value).trim();
    }
  }
}

/** RFC 9421 §2.5: one line per covered component, then "@signature-params" with the given value. */
export function signatureBase(message, components, signatureParams) {
  const lines = components.map(name => {
    const value = componentValue(message, name);
    if (/[\r\n]/.test(value)) throw new Error(`covered field ${name} has a line break`);
    return `"${name}": ${value}`;
  });
  lines.push(`"@signature-params": ${signatureParams}`);
  return lines.join("\n");
}

const keyCache = new Map();

async function cryptoKey(alg, key, usage) {
  if (key instanceof CryptoKey) return key;
  const cacheKey = `${alg}:${usage}:${typeof key === "string" ? key : JSON.stringify(key)}`;
  const cached = keyCache.get(cacheKey);
  if (cached) return cached;
  let imported;
  if (alg === "hmac-sha256") {
    imported = crypto.subtle.importKey("raw", toBytes(key), { name: "HMAC", hash: "SHA-256" }, false, [usage]);
  } else if (alg === "ed25519") {
    imported = crypto.subtle.importKey("jwk", key, { name: "Ed25519" }, false, [usage]);
  } else if (alg === "ecdsa-p256-sha256") {
    imported = crypto.subtle.importKey("jwk", key, { name: "ECDSA", namedCurve: "P-256" }, false, [usage]);
  } else {
    throw new Error(`unsupported algorithm ${alg}`);
  }
  if (keyCache.size > 64) keyCache.clear();
  keyCache.set(cacheKey, imported);
  return imported;
}

function webAlg(alg) {
  if (alg === "hmac-sha256") return { name: "HMAC" };
  if (alg === "ed25519") return { name: "Ed25519" };
  if (alg === "ecdsa-p256-sha256") return { name: "ECDSA", hash: "SHA-256" };
  throw new Error(`unsupported algorithm ${alg}`);
}

/**
 * Signs a message. `key` is the HMAC secret (string or bytes), or a private JWK / CryptoKey.
 * Returns the two field values and the base that was signed.
 */
export async function signMessage(message, { label = "sig1", components, params, alg, key }) {
  const signatureParams = serializeSignatureParams(components, params);
  const base = signatureBase(message, components, signatureParams);
  const signature = new Uint8Array(await crypto.subtle.sign(webAlg(alg), await cryptoKey(alg, key, "sign"), encoder.encode(base)));
  return {
    "signature-input": `${label}=${signatureParams}`,
    signature: `${label}=:${base64(signature)}:`,
    base,
  };
}

function header(message, name) {
  return typeof message.headers?.get === "function" ? message.headers.get(name) : message.headers?.[name];
}

/**
 * Verifies the one signature of a message. The verifier decides which components must be covered,
 * which parameters must be present and how old a signature may be; the algorithm comes from the key
 * it looks up by keyid, never from the message. `body` (string or bytes) is checked against
 * Content-Digest when that field is covered.
 */
export async function verifyMessage(message, { lookupKey, required = [], requiredParams = ["created", "keyid"], tag = null, maxAgeSeconds = 300, futureSeconds = 30, now = Math.floor(Date.now() / 1000), body = undefined }) {
  const input = parseSignatureInput(header(message, "signature-input"));
  const value = parseSignature(header(message, "signature"));
  if (!input || !value || input.label !== value.label) return { ok: false, reason: "signature_malformed" };
  for (const name of requiredParams) if (!input.params.has(name)) return { ok: false, reason: `parameter_missing:${name}` };
  if (tag !== null && input.params.get("tag") !== tag) return { ok: false, reason: "tag_mismatch" };
  for (const name of required) if (!input.components.includes(name)) return { ok: false, reason: `component_not_covered:${name}` };

  const created = input.params.get("created");
  if (typeof created !== "number" || now - created > maxAgeSeconds || created - now > futureSeconds) return { ok: false, reason: "signature_stale" };
  const expires = input.params.get("expires");
  if (expires !== undefined && (typeof expires !== "number" || expires < now || expires < created)) return { ok: false, reason: "signature_expired" };

  const keyid = input.params.get("keyid");
  const known = typeof keyid === "string" ? await lookupKey(keyid) : null;
  if (!known) return { ok: false, reason: "unknown_keyid" };
  const declared = input.params.get("alg");
  if (declared !== undefined && declared !== known.alg) return { ok: false, reason: "algorithm_not_bound_to_key" };

  if (input.components.includes("content-digest")) {
    if (body === undefined) return { ok: false, reason: "body_missing" };
    if (header(message, "content-digest") !== await contentDigest(body)) return { ok: false, reason: "content_digest_mismatch" };
  }

  let base;
  try {
    base = signatureBase(message, input.components, input.raw);
  } catch {
    return { ok: false, reason: "covered_component_missing" };
  }
  let valid = false;
  try {
    valid = await crypto.subtle.verify(webAlg(known.alg), await cryptoKey(known.alg, known.key, "verify"), value.bytes, encoder.encode(base));
  } catch {
    valid = false;
  }
  return valid ? { ok: true, keyid, label: input.label, params: Object.fromEntries(input.params), components: input.components, key: known } : { ok: false, reason: "signature_invalid" };
}
