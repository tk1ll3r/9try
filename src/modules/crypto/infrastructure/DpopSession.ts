import type { JWK, JWTPayload } from "jose";
import { clearDpopKeyPair, loadOrCreateDpopKeyPair } from "../../../kernel/dpopKeyStore";
import type { ProofOverrides, ProofSigner } from "../domain/Exchange";

function base64url(bytes: ArrayBuffer) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export async function sha256Base64url(value: string) {
  return base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

/**
 * The browser's proof-of-possession key (RFC 9449). The private key is non-extractable and stored in
 * IndexedDB so reloads preserve the bound 8-hour SOC session; sign-out wipes it immediately.
 */
export class DpopSession implements ProofSigner {
  reset() {
    void clearDpopKeyPair();
  }

  async proof(method: string, path: string, accessToken?: string, overrides: ProofOverrides = {}): Promise<string> {
    // jose loads with the first signed request, so people who never open a protected screen never download it.
    const [{ SignJWT, exportJWK }, keys] = await Promise.all([import("jose"), loadOrCreateDpopKeyPair()]);
    const payload: JWTPayload = {
      jti: crypto.randomUUID(),
      htm: overrides.htm ?? method.toUpperCase(),
      htu: overrides.htu ?? `${window.location.origin}${path.split("?")[0]}`,
      iat: overrides.iat ?? Math.floor(Date.now() / 1000),
    };
    const hashed = overrides.hashOf ?? accessToken;
    if (hashed) payload.ath = await sha256Base64url(hashed);
    if (overrides.nonce) payload.nonce = overrides.nonce;
    return new SignJWT(payload)
      .setProtectedHeader({ typ: "dpop+jwt", alg: "ES256", jwk: await exportJWK(keys.publicKey) as JWK })
      .sign(keys.privateKey);
  }
}
