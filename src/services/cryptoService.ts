// ─────────────────────────────────────────────────────────────────────────────
// v0.7.0 — shared crypto (the same key-derivation code for
// encrypted backups, password-protected exports, and diary locking).
//
// WebCrypto only (no dependencies): PBKDF2-SHA-256 → AES-256-GCM.
// The encrypted container is a single portable JSON file whose header records
// every cipher parameter, so any future build (or a careful user with a
// script) can decrypt it with nothing but the passphrase.
// ─────────────────────────────────────────────────────────────────────────────

export const ENCRYPTED_FORMAT = 'anamnesis-encrypted';
export const CONTAINER_VERSION = 1;
/** OWASP 2023+ guidance for PBKDF2-HMAC-SHA-256. */
export const DEFAULT_ITERATIONS = 310_000;

export type EncryptedContainer = {
  format: typeof ENCRYPTED_FORMAT;
  version: typeof CONTAINER_VERSION;
  /** What's inside (e.g. 'backup', 'export-markdown') — informational. */
  payload: string;
  kdf: { name: 'PBKDF2'; hash: 'SHA-256'; iterations: number; salt: string };
  cipher: { name: 'AES-GCM'; iv: string };
  data: string; // base64 ciphertext (includes GCM auth tag)
};

/** Wrong passphrase (or corrupted ciphertext — GCM cannot tell them apart). */
export class DecryptError extends Error {
  constructor() {
    super('Could not decrypt: wrong passphrase or corrupted file.');
    this.name = 'DecryptError';
  }
}

// ── base64 helpers (chunked: backups can be tens of MB) ─────────────────────

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const normalized = b64.trim();
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(normalized)) {
    throw new Error('Invalid base64 encoding');
  }
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  // Reject alternate encodings whose ignored padding bits were modified.
  if (bytesToBase64(bytes) !== normalized) throw new Error('Non-canonical base64 encoding');
  return bytes;
}

// ── key derivation ───────────────────────────────────────────────────────────

async function deriveAesKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

// ── container encrypt / decrypt ──────────────────────────────────────────────

export async function encryptString(
  plaintext: string,
  passphrase: string,
  payload = 'backup',
  iterations = DEFAULT_ITERATIONS,
): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt, iterations);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource }, key, new TextEncoder().encode(plaintext),
  );
  const container: EncryptedContainer = {
    format: ENCRYPTED_FORMAT,
    version: CONTAINER_VERSION,
    payload,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: bytesToBase64(salt) },
    cipher: { name: 'AES-GCM', iv: bytesToBase64(iv) },
    data: bytesToBase64(new Uint8Array(ciphertext)),
  };
  return JSON.stringify(container);
}

export function parseContainer(json: string): EncryptedContainer | null {
  try {
    const c = JSON.parse(json) as EncryptedContainer;
    if (c?.format !== ENCRYPTED_FORMAT) return null;
    if (c.version !== CONTAINER_VERSION) return null;
    if (c.kdf?.name !== 'PBKDF2' || c.cipher?.name !== 'AES-GCM') return null;
    if (typeof c.kdf.salt !== 'string' || typeof c.cipher.iv !== 'string' || typeof c.data !== 'string') return null;
    if (!Number.isInteger(c.kdf.iterations) || c.kdf.iterations < 1) return null;
    return c;
  } catch {
    return null;
  }
}

export const isEncryptedContainer = (json: string): boolean => parseContainer(json) !== null;

export async function decryptString(json: string, passphrase: string): Promise<string> {
  const container = parseContainer(json);
  if (!container) throw new Error('Not an Anamnesis encrypted file.');
  const key = await deriveAesKey(passphrase, base64ToBytes(container.kdf.salt), container.kdf.iterations);
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(container.cipher.iv) as BufferSource },
      key,
      base64ToBytes(container.data) as BufferSource,
    );
    return new TextDecoder().decode(plain);
  } catch {
    throw new DecryptError();
  }
}

// ── password verifier (diary locking; replaces the plain digest) ────
//
// Stores salt + params + derived bits; verifying re-derives and compares.
// Format: "pbkdf2$<iterations>$<saltB64>$<hashB64>"

export async function createPasswordVerifier(password: string, iterations = DEFAULT_ITERATIONS): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await deriveBits(password, salt, iterations);
  return `pbkdf2$${iterations}$${bytesToBase64(salt)}$${bytesToBase64(bits)}`;
}

export async function verifyPassword(password: string, verifier: string): Promise<boolean> {
  const parts = verifier.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1) return false;
  const salt = base64ToBytes(parts[2]);
  const expected = base64ToBytes(parts[3]);
  const actual = await deriveBits(password, salt, iterations);
  if (actual.length !== expected.length) return false;
  let diff = 0; // constant-time compare
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

export const isKdfVerifier = (hash: string | null | undefined): boolean =>
  typeof hash === 'string' && hash.startsWith('pbkdf2$');

async function deriveBits(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const baseKey = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, baseKey, 256,
  );
  return new Uint8Array(bits);
}

// ── Password recovery (0.7.1) ───────────────────────────────────────
//
// Recovery key: 16 Crockford base32 chars formatted as XXXX-XXXX-XXXX-XXXX
// (~80 bits of entropy). A PBKDF2 verifier is stored in the diary row, so
// neither the plaintext key nor the password can be derived from what's stored.
//
// Security questions: up to 3 free-form Q&A pairs; answers are normalized
// (trim + lowercase + collapse whitespace) then hashed with the same
// pbkdf2$... verifier format used for passwords.

/** Crockford base32 alphabet (omits 0, 1, I, O to avoid visual ambiguity). */
const BASE32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Generate a XXXX-XXXX-XXXX-XXXX recovery key (~80 bits, 16 base32 chars). */
export function generateRecoveryKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10)); // 80 bits
  let bits = 0n;
  for (const b of bytes) bits = (bits << 8n) | BigInt(b);
  const chars: string[] = [];
  for (let i = 0; i < 16; i++) {
    chars.unshift(BASE32[Number(bits & 31n)]);
    bits >>= 5n;
  }
  return [
    chars.slice(0, 4).join(''),
    chars.slice(4, 8).join(''),
    chars.slice(8, 12).join(''),
    chars.slice(12, 16).join(''),
  ].join('-');
}

/** Strip formatting and lowercase a security-question answer for comparison. */
export function normalizeSecurityAnswer(answer: string): string {
  return answer.trim().toLowerCase().replace(/\s+/g, ' ');
}
