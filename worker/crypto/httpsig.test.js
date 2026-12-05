import { createPrivateKey, createPublicKey } from "node:crypto";
import { describe, expect, test } from "vitest";
import { contentDigest, parseSignature, parseSignatureInput, serializeSignatureParams, signMessage, signatureBase, verifyMessage } from "./httpsig.js";

// RFC 9421 Appendix B and RFC 9530 §2 test vectors, plus the strictness the gateway relies on.

const RFC_REQUEST = {
  method: "POST",
  url: "https://example.com/foo?param=Value&Pet=dog",
  headers: {
    host: "example.com",
    date: "Tue, 20 Apr 2021 02:07:55 GMT",
    "content-type": "application/json",
    "content-digest": "sha-512=:WZDPaVn/7XgHaAy8pmojAkGWoRx2UFChF41A2svX+TaPm+AbwAgBWnrIiYllu7BNNyealdVLvRwEmTHWXvJwew==:",
    "content-length": "18",
  },
};
const SHARED_SECRET = Buffer.from("uzvJfB4u3N0Jy4T7NZ75MDVcr8zSTInedJtkgcu46YW4XByzNJjxBdtjUkdJPBtbmHhIDi6pcl8jsasjlTMtDQ==", "base64");
const ED25519_PEM = "-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIJ+DYvh6SEqVTm50DFtMDoQikTmiCqirVv9mWG9qfSnF\n-----END PRIVATE KEY-----\n";

describe("RFC test vectors", () => {
  test("RFC 9530 §2: Content-Digest of the example body", async () => {
    expect(await contentDigest('{"hello": "world"}')).toBe("sha-256=:X48E9qOokqqrvdts8nOJRJN3OWDUoyWxBf7kbu9DBPE=:");
  });

  test("RFC 9421 B.2.5: hmac-sha256 over date, @authority, content-type", async () => {
    const signed = await signMessage(RFC_REQUEST, {
      label: "sig-b25", components: ["date", "@authority", "content-type"],
      params: [["created", 1618884473], ["keyid", "test-shared-secret"]], alg: "hmac-sha256", key: SHARED_SECRET,
    });
    expect(signed["signature-input"]).toBe('sig-b25=("date" "@authority" "content-type");created=1618884473;keyid="test-shared-secret"');
    expect(signed.signature).toBe("sig-b25=:pxcQw6G3AjtMBQjwo8XzkZf/bws5LelbaMk5rGIGtE8=:");
  });

  test("RFC 9421 B.2.6: ed25519 over six components, and it verifies with the public key", async () => {
    const privateJwk = createPrivateKey(ED25519_PEM).export({ format: "jwk" });
    const publicJwk = createPublicKey(ED25519_PEM).export({ format: "jwk" });
    const signed = await signMessage(RFC_REQUEST, {
      label: "sig-b26", components: ["date", "@method", "@path", "@authority", "content-type", "content-length"],
      params: [["created", 1618884473], ["keyid", "test-key-ed25519"]], alg: "ed25519", key: privateJwk,
    });
    expect(signed.signature).toBe("sig-b26=:wqcAqbmYJ2ji2glfAMaRy4gruYYnx2nEFN2HN6jrnDnQCK1u02Gb04v9EDgwUPiu4A0w6vuQv5lIp5WPpBKRCw==:");
    const message = { ...RFC_REQUEST, headers: { ...RFC_REQUEST.headers, "signature-input": signed["signature-input"], signature: signed.signature } };
    const result = await verifyMessage(message, { lookupKey: () => ({ alg: "ed25519", key: publicJwk }), now: 1618884473, requiredParams: ["created", "keyid"] });
    expect(result).toMatchObject({ ok: true, keyid: "test-key-ed25519" });
  });
});

describe("parsing is strict and keeps what was received", () => {
  test("the inner list is kept verbatim, so parameter order, nonce and tag survive", async () => {
    const field = 'gw=("@method" "content-digest");nonce="abc";tag="t1";created=1700000000;keyid="k"';
    const parsed = parseSignatureInput(field);
    expect(parsed.raw).toBe('("@method" "content-digest");nonce="abc";tag="t1";created=1700000000;keyid="k"');
    expect(Object.fromEntries(parsed.params)).toEqual({ nonce: "abc", tag: "t1", created: 1700000000, keyid: "k" });
    const message = { method: "POST", url: "https://x.test/a", headers: { "content-digest": "sha-256=:AA=:" } };
    expect(signatureBase(message, parsed.components, parsed.raw)).toBe('"@method": POST\n"content-digest": sha-256=:AA=:\n"@signature-params": ' + parsed.raw);
  });

  test.each([
    ['gw=("@method" "@method");created=1', "a repeated component"],
    ['gw=("@method");created=1;created=2', "a repeated parameter"],
    ['gw=("@method");created="1\\"x"', "an escaped string"],
    ['gw=("@Method");created=1', "an upper-case component"],
    ['gw=("@method"), other=("@path")', "two signatures"],
    ['gw=(@method);created=1', "an unquoted component"],
    ["", "an empty field"],
  ])("refuses %s (%s)", field => {
    expect(parseSignatureInput(field)).toBeNull();
  });

  test("a Signature field must be one label and base64 between colons", () => {
    expect(parseSignature("gw=:AAAA:")).toMatchObject({ label: "gw" });
    expect(parseSignature("gw=AAAA")).toBeNull();
    expect(parseSignature("gw=:AA AA:")).toBeNull();
  });

  test("serialising refuses values that are not plain structured-field strings", () => {
    expect(() => serializeSignatureParams(["@method"], [["keyid", 'a"b']])).toThrow();
    expect(() => serializeSignatureParams(["Bad"], [])).toThrow();
    expect(() => serializeSignatureParams(["@method"], [["created", -1]])).toThrow();
  });
});

describe("verification decides what must be covered, not the sender", () => {
  const key = "a-shared-secret-of-at-least-32-characters!";
  const body = '{"fn":"x","args":{}}';
  const now = 1_764_900_000;
  async function signed(overrides = {}) {
    const headers = { "content-type": "text/plain", "content-digest": await contentDigest(body), "x-subject": "alice" };
    const result = await signMessage({ method: "POST", url: "https://db.test/rpc/gw", headers }, {
      label: "gw", components: ["@method", "content-digest", "x-subject"],
      params: [["created", now], ["nonce", "n-1"], ["keyid", "k1"], ["alg", "hmac-sha256"], ["tag", "t"]], alg: "hmac-sha256", key, ...overrides,
    });
    return { method: "POST", url: "https://db.test/rpc/gw", headers: { ...headers, "signature-input": result["signature-input"], signature: result.signature } };
  }
  const options = (extra = {}) => ({ lookupKey: keyid => (keyid === "k1" ? { alg: "hmac-sha256", key } : null), required: ["@method", "content-digest"], requiredParams: ["created", "keyid", "nonce"], tag: "t", now, body, ...extra });

  test("a correct message passes", async () => {
    expect(await verifyMessage(await signed(), options())).toMatchObject({ ok: true, params: { nonce: "n-1", tag: "t" } });
  });

  test.each([
    ["a changed body", message => message, { body: '{"fn":"y","args":{}}' }, "content_digest_mismatch"],
    ["a changed covered header", message => ({ ...message, headers: { ...message.headers, "x-subject": "mallory" } }), {}, "signature_invalid"],
    ["an old signature", message => message, { now: now + 301 }, "signature_stale"],
    ["a signature from the future", message => message, { now: now - 31 }, "signature_stale"],
    ["an unknown key", message => message, { lookupKey: () => null }, "unknown_keyid"],
    ["an algorithm the key does not have", message => message, { lookupKey: () => ({ alg: "ed25519", key: {} }) }, "algorithm_not_bound_to_key"],
    ["another tag", message => message, { tag: "other" }, "tag_mismatch"],
    ["a component the verifier requires but the signer left out", message => message, { required: ["@method", "@path"] }, "component_not_covered:@path"],
  ])("refuses %s", async (_name, change, extra, reason) => {
    const result = await verifyMessage(change(await signed()), options(extra));
    expect(result).toEqual({ ok: false, reason });
  });

  test("a missing nonce is refused when the verifier requires one", async () => {
    const message = await signed({ params: [["created", now], ["keyid", "k1"], ["alg", "hmac-sha256"], ["tag", "t"]] });
    expect(await verifyMessage(message, options())).toEqual({ ok: false, reason: "parameter_missing:nonce" });
  });
});
