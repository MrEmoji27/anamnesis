// ─────────────────────────────────────────────────────────────────────────────
// v0.7.10 — In-memory DEK (data encryption key) management for encryption at rest.
// ─────────────────────────────────────────────────────────────────────────────

import { unwrapDataKey, encryptField, decryptField, isEncryptedField, ENCRYPTION_AT_REST_ENABLED, bytesToBase64, base64ToBytes } from './encryptionService';
import { diaryService } from './diaryService';
import { subtle } from './encryptionService';

/** In-memory cache of unwrapped DEKs per diary. Cleared on lock. */
const dekCache = new Map<string, CryptoKey>();

/** Get the DEK for a diary, unwrapping it with the password if needed. */
export async function getDataKey(diaryId: string, password?: string): Promise<CryptoKey | null> {
  if (!ENCRYPTION_AT_REST_ENABLED) return null;

  const cached = dekCache.get(diaryId);
  if (cached) return cached;

  const diary = diaryService.loadList().diaries.find(d => d.id === diaryId);
  if (!diary?.wrappedDataKey) return null;

  // If no password provided, try to get it from the unlock session
  // (the diary must have been unlocked with verifyPassword first)
  if (!password) {
    // The diary should be unlocked; we can't unwrap without password
    return null;
  }

  try {
    const dek = await unwrapDataKey(diary.wrappedDataKey, password);
    dekCache.set(diaryId, dek);
    return dek;
  } catch {
    return null;
  }
}

/**
 * Reach a diary's data key with its recovery key rather than its password.
 *
 * Returns null when the diary has no recovery wrap -- a diary created before
 * 0.8.6, whose recovery key was stored only as a verifier. Nothing can be done
 * for those until the next password unlock; see the upgrade in diaryService.
 */
export async function getDataKeyWithRecovery(diaryId: string, recoveryKey: string): Promise<CryptoKey | null> {
  if (!ENCRYPTION_AT_REST_ENABLED) return null;
  const diary = diaryService.loadList().diaries.find(d => d.id === diaryId);
  if (!diary?.recoveryWrappedDataKey) return null;
  try {
    const dek = await unwrapDataKey(diary.recoveryWrappedDataKey, recoveryKey);
    dekCache.set(diaryId, dek);
    return dek;
  } catch {
    return null;
  }
}

/** Set the DEK for a diary directly (after unlock). */
export function setDataKey(diaryId: string, dek: CryptoKey): void {
  dekCache.set(diaryId, dek);
}

/** Clear the DEK for a diary (on lock). */
export function clearDataKey(diaryId: string): void {
  dekCache.delete(diaryId);
}

/** Clear all DEKs. */
export function clearAllDataKeys(): void {
  dekCache.clear();
}

/** Check if a diary has encryption enabled and a wrapped DEK. */
export function hasEncryption(diaryId: string): boolean {
  if (!ENCRYPTION_AT_REST_ENABLED) return false;
  const diary = diaryService.loadList().diaries.find(d => d.id === diaryId);
  return !!diary?.wrappedDataKey;
}

/** Encrypt sensitive fields of an entry. */
export async function encryptEntryFields(entry: Record<string, any>, dek: CryptoKey): Promise<Record<string, any>> {
  if (!ENCRYPTION_AT_REST_ENABLED || !dek) return entry;

  const encrypted = { ...entry };
  const fieldsToEncrypt: string[] = [
    'title', 'content', 'tags', 'mood', 'summary',
    'document', 'contentText', 'contentMdBackup'
  ];

  for (const field of fieldsToEncrypt) {
    const value = entry[field];
    if (value !== null && value !== undefined && value !== '') {
      if (field === 'tags') {
        encrypted[field] = await encryptField(JSON.stringify(value), dek);
      } else if (typeof value === 'string') {
        encrypted[field] = await encryptField(value, dek);
      } else if (value !== null) {
        // For objects like document, serialize to JSON first
        encrypted[field] = await encryptField(JSON.stringify(value), dek);
      }
    }
  }
  return encrypted;
}

/** Decrypt sensitive fields of an entry. */
export async function decryptEntryFields(entry: Record<string, any>, dek: CryptoKey): Promise<Record<string, any>> {
  if (!ENCRYPTION_AT_REST_ENABLED || !dek) return entry;

  const decrypted = { ...entry };
  const fieldsToDecrypt: string[] = [
    'title', 'content', 'tags', 'mood', 'summary',
    'document', 'contentText', 'contentMdBackup'
  ];

  for (const field of fieldsToDecrypt) {
    const value = entry[field];
    if (typeof value === 'string' && isEncryptedField(value)) {
      try {
        const decryptedValue = await decryptField(value, dek);
        if (field === 'tags') {
          decrypted[field] = JSON.parse(decryptedValue);
        } else if (field === 'document' || field === 'contentMdBackup') {
          // Try to parse as JSON, fall back to string
          try {
            decrypted[field] = JSON.parse(decryptedValue);
          } catch {
            decrypted[field] = decryptedValue;
          }
        } else {
          decrypted[field] = decryptedValue;
        }
      } catch (err) {
        console.error(`[anamnesis/encryption] Failed to decrypt field ${field}`, err);
        // Leave as encrypted marker to avoid data corruption
      }
    }
  }
  return decrypted;
}

/** Encrypt multiple entries. */
export async function encryptEntries(entries: any[], dek: CryptoKey): Promise<any[]> {
  if (!ENCRYPTION_AT_REST_ENABLED || !dek) return entries;
  return Promise.all(entries.map(e => encryptEntryFields(e, dek)));
}

/** Decrypt multiple entries. */
export async function decryptEntries(entries: any[], dek: CryptoKey): Promise<any[]> {
  if (!ENCRYPTION_AT_REST_ENABLED || !dek) return entries;
  return Promise.all(entries.map(e => decryptEntryFields(e, dek)));
}

/** Encrypt a Blob (image, video, audio) with the DEK. Returns encrypted Blob + metadata. */
export async function encryptBlob(blob: Blob, dek: CryptoKey): Promise<{ encryptedBlob: Blob; iv: string; originalType: string }> {
  if (!ENCRYPTION_AT_REST_ENABLED || !dek) {
    return { encryptedBlob: blob, iv: '', originalType: blob.type };
  }

  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await blob.arrayBuffer();
  const encrypted = await subtle().encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    dek,
    data
  );
  const encryptedBlob = new Blob([encrypted], { type: 'application/octet-stream' });
  return {
    encryptedBlob,
    iv: bytesToBase64(iv),
    originalType: blob.type
  };
}

/** Decrypt an encrypted Blob back to its original type. */
export async function decryptBlob(encryptedBlob: Blob, iv: string, originalType: string, dek: CryptoKey): Promise<Blob> {
  if (!ENCRYPTION_AT_REST_ENABLED || !dek || !iv) {
    return encryptedBlob;
  }

  try {
    const data = await encryptedBlob.arrayBuffer();
    const decrypted = await subtle().decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(iv) as BufferSource },
      dek,
      data
    );
    return new Blob([decrypted], { type: originalType });
  } catch (err) {
    console.error('[anamnesis/encryption] Failed to decrypt blob', err);
    throw err;
  }
}

/** Check if a media item has encrypted blob data. */
export function isEncryptedMedia(item: { iv?: string; originalType?: string }): boolean {
  return !!(item.iv && item.originalType);
}