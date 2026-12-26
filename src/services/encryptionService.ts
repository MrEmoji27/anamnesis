// ─────────────────────────────────────────────────────────────────────────────
// v0.7.10 — encryption at rest (cryptographic core).
//
// DESIGN (envelope encryption): a random per-diary AES-256-GCM *data key* (DEK)
// encrypts entry fields/media. The DEK itself is *wrapped* (encrypted) by a
// *key-encryption key* (KEK) derived from the diary password via PBKDF2. Only
// the wrapped DEK is ever stored; the raw DEK lives in memory while the diary is
// unlocked and is dropped on lock. A password reset (recovery flow) RE-WRAPS the
// same DEK under the new password, so resetting never orphans encrypted data.
//
// Wired into: diaryService (setPassword, verifyPassword, resetPassword, lock),
// diaryEncryption (DEK cache, encrypt/decrypt entry fields), db.ts (schema v10).
// ─────────────────────────────────────────────────────────────────────────────

import { bytesToBase64, base64ToBytes, DEFAULT_ITERATIONS, DecryptError } from './cryptoService';

// Re-export for diaryEncryption
export { bytesToBase64, base64ToBytes };

/** Master switch. Enabled: encryption at rest is wired into storage boundary. */
export const ENCRYPTION_AT_REST_ENABLED = true;

/** Marker stored per diary: the wrapped data key + KDF params. */
export type WrappedDataKey = {
  v: 1;
  kdf: { name: 'PBKDF2'; hash: 'SHA-256'; iterations: number; salt: string };
  iv: string;   // base64 — IV used to wrap the DEK
  key: string;  // base64 — AES-GCM ciphertext of the raw DEK
};

/** Prefix marking a field value as encrypted-at-rest (vs. plaintext). */
export const ENC_FIELD_PREFIX = 'enc1:';

export const subtle = (): SubtleCrypto => {
  const c = (globalThis.crypto ?? (globalThis as any).crypto);
  if (!c?.subtle) throw new Error('WebCrypto unavailable');
  return c.subtle;
};

function randomBytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}

async function deriveKek(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Fresh random data key (extractable so it can be wrapped). */
export async function generateDataKey(): Promise<CryptoKey> {
  return subtle().generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

/** Wrap (encrypt) a DEK under a password-derived KEK. */
export async function wrapDataKey(dek: CryptoKey, password: string, iterations = DEFAULT_ITERATIONS): Promise<WrappedDataKey> {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const kek = await deriveKek(password, salt, iterations);
  const raw = new Uint8Array(await subtle().exportKey('raw', dek));
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, kek, raw as BufferSource));
  return {
    v: 1,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: bytesToBase64(salt) },
    iv: bytesToBase64(iv),
    key: bytesToBase64(ct),
  };
}

/** Unwrap a DEK with the diary password. Throws DecryptError on the wrong password. */
export async function unwrapDataKey(wrapped: WrappedDataKey, password: string): Promise<CryptoKey> {
  const kek = await deriveKek(password, base64ToBytes(wrapped.kdf.salt), wrapped.kdf.iterations);
  let raw: ArrayBuffer;
  try {
    raw = await subtle().decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(wrapped.iv) as BufferSource },
      kek,
      base64ToBytes(wrapped.key) as BufferSource,
    );
  } catch {
    throw new DecryptError();
  }
  return subtle().importKey('raw', raw, 'AES-GCM', true, ['encrypt', 'decrypt']);
}

/**
 * Re-wrap the SAME data key under a new password (recovery / password change).
 * The DEK is unchanged, so all existing ciphertext stays readable.
 */
export async function rewrapDataKey(wrapped: WrappedDataKey, oldPassword: string, newPassword: string, iterations = DEFAULT_ITERATIONS): Promise<WrappedDataKey> {
  const dek = await unwrapDataKey(wrapped, oldPassword);
  return wrapDataKey(dek, newPassword, iterations);
}

/** Provision encryption for a diary: new DEK + its wrapped marker. */
export async function createDiaryEncryption(password: string): Promise<{ dataKey: CryptoKey; wrapped: WrappedDataKey }> {
  const dataKey = await generateDataKey();
  const wrapped = await wrapDataKey(dataKey, password);
  return { dataKey, wrapped };
}

/** Encrypt a single field value with the in-memory DEK. Returns a prefixed string. */
export async function encryptField(plaintext: string, dek: CryptoKey): Promise<string> {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, dek, new TextEncoder().encode(plaintext)));
  return `${ENC_FIELD_PREFIX}${bytesToBase64(iv)}.${bytesToBase64(ct)}`;
}

/** True if a stored value is an encrypted-at-rest field. */
export function isEncryptedField(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(ENC_FIELD_PREFIX);
}

/** Decrypt a field produced by encryptField. Throws DecryptError on tamper/wrong key. */
export async function decryptField(value: string, dek: CryptoKey): Promise<string> {
  if (!isEncryptedField(value)) return value; // plaintext passthrough
  const body = value.slice(ENC_FIELD_PREFIX.length);
  const dot = body.indexOf('.');
  if (dot < 0) throw new DecryptError();
  try {
    const iv = base64ToBytes(body.slice(0, dot));
    const ct = base64ToBytes(body.slice(dot + 1));
    const pt = await subtle().decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, dek, ct as BufferSource);
    return new TextDecoder().decode(pt);
  } catch {
    throw new DecryptError();
  }
}
