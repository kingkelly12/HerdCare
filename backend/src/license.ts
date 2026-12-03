import { asciiToBytes, base64UrlToBytes, bytesToBase64Url, utf8ToBytes } from './encoding';
import type { Plan } from './plans';

/**
 * Signing and checking HerdCare activation codes.
 *
 * The format is fixed by what the app already verifies offline: `HC1.<payload>.<signature>`, with
 * the signature being Ed25519 over the ASCII string `HC1.<payload>`. Phase zero signed these from
 * a laptop with tweetnacl; this file signs them in the Worker with WebCrypto. Ed25519 signing is
 * deterministic, so the same key produces byte-identical signatures either way — every code
 * already in a farmer's hands stays valid, and the app needs no change at all.
 */

export const TOKEN_PREFIX = 'HC1';

export interface LicensePayload {
  v: number;
  /** The farmer's M-Pesa number, digits only. */
  acc: string;
  farm: string;
  plan: Plan;
  /** Issued on, local ISO date. */
  iat: string;
  /** Last day covered, inclusive, local ISO date. */
  exp: string;
  agent: string | null;
}

/** Raw Ed25519 seeds are 32 bytes; PKCS8 wants them inside this fixed DER header. */
const PKCS8_ED25519_PREFIX = Uint8Array.from([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
]);

async function importSigningKey(seedBase64Url: string): Promise<CryptoKey> {
  const seed = base64UrlToBytes(seedBase64Url.trim());
  if (seed.length !== 32) {
    throw new Error(`LICENSE_SIGNING_SEED must be a 32-byte base64url seed, got ${seed.length} bytes.`);
  }

  const pkcs8 = new Uint8Array(PKCS8_ED25519_PREFIX.length + seed.length);
  pkcs8.set(PKCS8_ED25519_PREFIX, 0);
  pkcs8.set(seed, PKCS8_ED25519_PREFIX.length);

  return crypto.subtle.importKey('pkcs8', pkcs8, { name: 'Ed25519' }, false, ['sign']);
}

export async function signLicense(payload: LicensePayload, seedBase64Url: string): Promise<string> {
  const body = bytesToBase64Url(utf8ToBytes(JSON.stringify(payload)));
  const signingInput = `${TOKEN_PREFIX}.${body}`;
  const key = await importSigningKey(seedBase64Url);
  const signature = new Uint8Array(await crypto.subtle.sign('Ed25519', key, asciiToBytes(signingInput)));
  return `${signingInput}.${bytesToBase64Url(signature)}`;
}

/**
 * Kenyan numbers get written every which way. One shape stored means an M-Pesa notification can be
 * matched to a farm without a human squinting at it.
 */
export function normalisePhone(input: string): string {
  const digits = input.replace(/[^0-9]/g, '');
  if (digits.startsWith('254')) return digits;
  if (digits.startsWith('0')) return `254${digits.slice(1)}`;
  if (digits.length === 9) return `254${digits}`;
  return digits;
}
