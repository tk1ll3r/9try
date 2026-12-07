// Browser WebAuthn (Passkey) helpers for CryptoTrust SOC step-up and enrollment (P1e).
// Lazy-loaded on demand so users who never open /crypto or /admin never download it.

export function webauthnSupported(): boolean {
  return typeof window !== "undefined"
    && typeof PublicKeyCredential !== "undefined"
    && Boolean(navigator.credentials?.create)
    && Boolean(navigator.credentials?.get);
}

function toBase64url(buffer: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64url(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export interface StepupChallengeResponse {
  mode: "authenticate" | "register";
  challenge: string;
  expires_at: number;
  rpId: string;
  timeout: number;
  userVerification: UserVerificationRequirement;
  passkey_required: boolean;
  bootstrap_open: boolean;
  has_passkeys: boolean;
  allowCredentials: { id: string; type: "public-key"; transports?: AuthenticatorTransport[] }[];
}

export interface PasskeyAssertionPayload {
  credential_id: string;
  client_data_json: string;
  authenticator_data: string;
  signature: string;
}

export interface PasskeyRegistrationPayload {
  client_data_json: string;
  attestation_object: string;
  authenticator_data?: string;
  public_key?: string;
  public_key_algorithm?: number;
  transports: string[];
}

export async function getPasskeyAssertion(options: StepupChallengeResponse): Promise<PasskeyAssertionPayload> {
  if (!webauthnSupported()) throw new Error("WebAuthn is not supported in this browser.");
  const credential = await navigator.credentials.get({
    publicKey: {
      challenge: fromBase64url(options.challenge),
      rpId: options.rpId,
      timeout: options.timeout,
      userVerification: "required",
      allowCredentials: options.allowCredentials.map(item => ({
        id: fromBase64url(item.id),
        type: "public-key",
        transports: item.transports,
      })),
    },
  }) as PublicKeyCredential | null;
  if (!credential) throw new Error("Passkey verification was cancelled.");
  const response = credential.response as AuthenticatorAssertionResponse;
  return {
    credential_id: toBase64url(credential.rawId),
    client_data_json: toBase64url(response.clientDataJSON),
    authenticator_data: toBase64url(response.authenticatorData),
    signature: toBase64url(response.signature),
  };
}

export async function createPasskeyCredential(
  options: StepupChallengeResponse,
  user: { id: string; name: string; displayName: string },
): Promise<PasskeyRegistrationPayload> {
  if (!webauthnSupported()) throw new Error("WebAuthn is not supported in this browser.");
  const credential = await navigator.credentials.create({
    publicKey: {
      challenge: fromBase64url(options.challenge),
      rp: { name: "Gnouht Together SOC", id: options.rpId },
      user: {
        id: new TextEncoder().encode(user.id),
        name: user.name,
        displayName: user.displayName,
      },
      pubKeyCredParams: [
        { alg: -7, type: "public-key" },
        { alg: -8, type: "public-key" },
        { alg: -257, type: "public-key" },
      ],
      timeout: options.timeout,
      attestation: "none",
      authenticatorSelection: {
        userVerification: "required",
        residentKey: "preferred",
      },
      excludeCredentials: options.allowCredentials.map(item => ({
        id: fromBase64url(item.id),
        type: "public-key",
        transports: item.transports,
      })),
    },
  }) as PublicKeyCredential | null;
  if (!credential) throw new Error("Passkey registration was cancelled.");
  const response = credential.response as AuthenticatorAttestationResponse;
  const spki = typeof response.getPublicKey === "function" ? response.getPublicKey() : null;
  const authData = typeof response.getAuthenticatorData === "function" ? response.getAuthenticatorData() : null;
  const alg = typeof response.getPublicKeyAlgorithm === "function" ? response.getPublicKeyAlgorithm() : undefined;
  const transports = typeof response.getTransports === "function" ? response.getTransports() : [];
  return {
    client_data_json: toBase64url(response.clientDataJSON),
    attestation_object: toBase64url(response.attestationObject),
    ...(authData ? { authenticator_data: toBase64url(authData) } : {}),
    ...(spki ? { public_key: toBase64url(spki), public_key_algorithm: alg } : {}),
    transports,
  };
}
