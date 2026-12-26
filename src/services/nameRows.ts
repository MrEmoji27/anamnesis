// v0.9.0 - one diary_name row, sealed or not. Kept apart from db.ts so a test
// can run it against node:sqlite; db.ts only adds the connection.
import type { DiaryName } from '../types';
import { decryptNamePayload, encryptNamePayload, isEncryptedEntryRow } from './entryCrypto';
import { toKind } from './nameModel';

export const NAME_COLS = 'id, diary_id, label, kind, merged_into, ciphertext, iv, crypto_version, created_at, updated_at';
export const NAME_PLACEHOLDER = '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';

/** Row values in NAME_COLS order. With a key, the plain columns are null. */
export async function nameParams(n: DiaryName, key: CryptoKey | null): Promise<unknown[]> {
  if (!key) {
    return [n.id, n.diaryId, n.label, n.kind, n.mergedInto, null, null, null, n.createdAt, n.updatedAt];
  }
  const s = await encryptNamePayload({ label: n.label, kind: n.kind, mergedInto: n.mergedInto }, key);
  return [n.id, n.diaryId, null, null, null, s.ciphertext, s.iv, s.cryptoVersion, n.createdAt, n.updatedAt];
}

/**
 * Read one row. A sealed row with no usable key comes back `locked`, never
 * blank: a blank name would be shown, renamed and saved over the real one.
 */
export async function openNameRow(row: Record<string, unknown>, key: CryptoKey | null): Promise<DiaryName> {
  const base: DiaryName = {
    id: row.id as string,
    diaryId: row.diary_id as string,
    label: (row.label as string | null) ?? '',
    kind: toKind(row.kind),
    mergedInto: (row.merged_into as string | null) ?? null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
  if (!isEncryptedEntryRow({ ciphertext: row.ciphertext as string, iv: row.iv as string })) return base;
  if (!key) return { ...base, locked: true };
  try {
    const p = await decryptNamePayload({
      ciphertext: row.ciphertext as string,
      iv: row.iv as string,
      cryptoVersion: (row.crypto_version as number | null) ?? 1,
    }, key);
    return { ...base, label: p.label, kind: toKind(p.kind), mergedInto: p.mergedInto };
  } catch (err) {
    console.error('[anamnesis/names] name will not open; treating it as locked', base.id, err);
    return { ...base, locked: true };
  }
}

// ─── The encryption pass (v0.9.0) ───────────────────────────────────
// A password can be set on a diary that already has names, and taken off one
// whose names are sealed. Both walk this diary's rows once. Each statement
// names the state it expects (still plain / still sealed), so a pass that is
// interrupted and run again never seals a row twice or opens one twice.

/** The two calls the pass needs; db.ts hands in the real connection. */
export type NameDb = {
  select<T>(query: string, params?: unknown[]): Promise<T>;
  execute(query: string, params?: unknown[]): Promise<unknown>;
};

/** Seal every name in this diary that is still in the clear. Returns how many. */
export async function sealNameRows(db: NameDb, diaryId: string, key: CryptoKey): Promise<number> {
  const rows = await db.select<Record<string, unknown>[]>(
    'SELECT * FROM diary_name WHERE diary_id = ? AND ciphertext IS NULL', [diaryId],
  );
  for (const row of rows) {
    const n = await openNameRow(row, null);
    const s = await encryptNamePayload({ label: n.label, kind: n.kind, mergedInto: n.mergedInto }, key);
    await db.execute(
      'UPDATE diary_name SET label = NULL, kind = NULL, merged_into = NULL, ciphertext = ?, iv = ?, crypto_version = ? WHERE id = ? AND ciphertext IS NULL',
      [s.ciphertext, s.iv, s.cryptoVersion, n.id],
    );
  }
  return rows.length;
}

/**
 * Put every sealed name in this diary back in the clear, with the key that is
 * about to be thrown away. A row that will not open is left sealed and
 * counted: writing it back as an empty name would destroy what is there.
 */
export async function unsealNameRows(db: NameDb, diaryId: string, key: CryptoKey): Promise<{ done: number; skipped: number }> {
  const rows = await db.select<Record<string, unknown>[]>(
    'SELECT * FROM diary_name WHERE diary_id = ? AND ciphertext IS NOT NULL', [diaryId],
  );
  let done = 0;
  let skipped = 0;
  for (const row of rows) {
    const n = await openNameRow(row, key);
    if (n.locked) { skipped++; continue; }
    await db.execute(
      'UPDATE diary_name SET label = ?, kind = ?, merged_into = ?, ciphertext = NULL, iv = NULL, crypto_version = NULL WHERE id = ? AND ciphertext IS NOT NULL',
      [n.label, n.kind, n.mergedInto, n.id],
    );
    done++;
  }
  return { done, skipped };
}
