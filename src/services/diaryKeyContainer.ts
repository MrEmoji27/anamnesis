// ─────────────────────────────────────────────────────────────────────────────
// v0.9.0 — a file sealed with a diary's own data key.
//
// Scheduled backups used to be written as plain JSON, however locked the
// diary was. They are now sealed with the diary's data key (AES-256-GCM), the
// same key that seals its entries. The header carries that key twice, wrapped
// under the diary password and under the recovery key, exactly as the diary
// list stores them on the day the backup is made. So the file restores on
// another machine, or after the diary itself is gone, with either secret --
// and still with the old password after the password changes.
//
// The diary id and format are bound into the GCM additional data: a header
// edited to claim a different diary fails authentication instead of
// decrypting under a borrowed key.
// ─────────────────────────────────────────────────────────────────────────────

import { base64ToBytes, bytesToBase64, DecryptError } from './cryptoService';
import { subtle, unwrapDataKey, type WrappedDataKey } from './encryptionService';

export const DIARY_KEY_FORMAT = 'anamnesis-diary-encrypted';
export const DIARY_KEY_VERSION = 1;

export type DiaryKeyContainer = {
  format: typeof DIARY_KEY_FORMAT;
  version: typeof DIARY_KEY_VERSION;
  /** What's inside (e.g. 'backup') — informational. */
  payload: string;
  diaryId: string;
  keys: { password: WrappedDataKey; recovery: WrappedDataKey | null };
  cipher: { name: 'AES-GCM'; iv: string };
  data: string; // base64 ciphertext (includes GCM auth tag)
};

const aad = (diaryId: string): BufferSource =>
  new TextEncoder().encode(`${DIARY_KEY_FORMAT}:${DIARY_KEY_VERSION}:${diaryId}`);

export async function sealWithDiaryKey(
  plaintext: string,
  dek: CryptoKey,
  diaryId: string,
  keys: { password: WrappedDataKey; recovery: WrappedDataKey | null },
  payload = 'backup',
): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle().encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: aad(diaryId) },
    dek,
    new TextEncoder().encode(plaintext),
  );
  const container: DiaryKeyContainer = {
    format: DIARY_KEY_FORMAT,
    version: DIARY_KEY_VERSION,
    payload,
    diaryId,
    keys,
    cipher: { name: 'AES-GCM', iv: bytesToBase64(iv) },
    data: bytesToBase64(new Uint8Array(ct)),
  };
  return JSON.stringify(container);
}

export function parseDiaryKeyContainer(json: string): DiaryKeyContainer | null {
  try {
    const c = JSON.parse(json) as DiaryKeyContainer;
    if (c?.format !== DIARY_KEY_FORMAT || c.version !== DIARY_KEY_VERSION) return null;
    if (typeof c.diaryId !== 'string' || c.cipher?.name !== 'AES-GCM') return null;
    if (typeof c.cipher.iv !== 'string' || typeof c.data !== 'string') return null;
    if (!c.keys?.password) return null;
    return c;
  } catch {
    return null;
  }
}

export const isDiaryKeyContainer = (json: string): boolean => parseDiaryKeyContainer(json) !== null;

/** Open with a data key already in hand. Throws DecryptError on the wrong key or tampering. */
export async function openWithDataKey(c: DiaryKeyContainer, dek: CryptoKey): Promise<string> {
  try {
    const pt = await subtle().decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(c.cipher.iv) as BufferSource, additionalData: aad(c.diaryId) },
      dek,
      base64ToBytes(c.data) as BufferSource,
    );
    return new TextDecoder().decode(pt);
  } catch {
    throw new DecryptError();
  }
}

/**
 * Open with whatever the person typed: the diary password, or its recovery
 * key. Throws DecryptError when it is neither.
 */
export async function openWithSecret(c: DiaryKeyContainer, secret: string): Promise<string> {
  const attempts: Array<[WrappedDataKey, string]> = [[c.keys.password, secret]];
  if (c.keys.recovery) {
    attempts.push([c.keys.recovery, secret]);
    const tidy = secret.trim().toUpperCase();
    if (tidy !== secret) attempts.push([c.keys.recovery, tidy]);
  }
  for (const [wrapped, candidate] of attempts) {
    let dek: CryptoKey;
    try {
      dek = await unwrapDataKey(wrapped, candidate);
    } catch {
      continue;
    }
    return openWithDataKey(c, dek);
  }
  throw new DecryptError();
}
