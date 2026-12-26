/**
 * v0.9.0 - a name row, sealed and not, against the real schema in node:sqlite,
 * the same way sealSql.test.ts checks the entry statements: a column that does
 * not exist or a payload that leaks is not something a fake table would catch.
 */
import { describe, expect, it } from 'vitest';
import { runMigrations, type MigrationDb } from '../database/migrations';
import { generateDataKey } from './encryptionService';
import { NAME_COLS, NAME_PLACEHOLDER, nameParams, openNameRow, sealNameRows, unsealNameRows, type NameDb } from './nameRows';
import type { DiaryName } from '../types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let DatabaseSync: any;
try {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ({ DatabaseSync } = (await import('node:sqlite' as string)) as any);
} catch {
  // eslint-disable-next-line no-console
  console.warn('[nameRows.test] Skipping: node:sqlite is unavailable in this Node runtime.');
}
const describeSqlite = DatabaseSync ? describe : describe.skip;

async function freshDb() {
  const raw = new DatabaseSync(':memory:');
  const db: MigrationDb = {
    async select<T>(query: string): Promise<T> { return raw.prepare(query).all() as T; },
    async execute(query: string): Promise<unknown> { raw.exec(query); return undefined; },
  };
  await runMigrations(db);
  return raw;
}

const rosalind: DiaryName = {
  id: 'n_1', diaryId: 'd1', label: 'Rosalind', kind: 'person', mergedInto: null,
  createdAt: '2026-09-01T10:00:00.000Z', updatedAt: '2026-09-01T10:00:00.000Z',
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function write(raw: any, n: DiaryName, key: CryptoKey | null) {
  raw.prepare(`INSERT OR REPLACE INTO diary_name (${NAME_COLS}) VALUES ${NAME_PLACEHOLDER}`).run(...(await nameParams(n, key)));
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const readRow = (raw: any): Record<string, unknown> => raw.prepare('SELECT * FROM diary_name').all()[0];

describeSqlite('diary_name rows', () => {
  it('keeps a name in the clear when the diary has no password', async () => {
    const raw = await freshDb();
    await write(raw, rosalind, null);
    const row = readRow(raw);
    expect(row.label).toBe('Rosalind');
    expect(row.ciphertext).toBeNull();
    expect(await openNameRow(row, null)).toEqual(rosalind);
  });

  it('seals label, kind and merge under the diary key and leaves none of them readable', async () => {
    const key = await generateDataKey();
    const raw = await freshDb();
    const merged = { ...rosalind, kind: 'place' as const, mergedInto: 'n_2' };
    await write(raw, merged, key);
    const row = readRow(raw);
    expect(row.label).toBeNull();
    expect(row.kind).toBeNull();
    expect(row.merged_into).toBeNull();
    expect(JSON.stringify(row)).not.toContain('Rosalind');
    expect(await openNameRow(row, key)).toEqual(merged);
  });

  it('reads a sealed name as locked without the key, never as a blank name', async () => {
    const raw = await freshDb();
    await write(raw, rosalind, await generateDataKey());
    const opened = await openNameRow(readRow(raw), null);
    expect(opened.locked).toBe(true);
    expect(opened.id).toBe('n_1');
  });

  it('reads a name sealed under another key as locked', async () => {
    const raw = await freshDb();
    await write(raw, rosalind, await generateDataKey());
    const opened = await openNameRow(readRow(raw), await generateDataKey());
    expect(opened.locked).toBe(true);
  });
});

describeSqlite('the encryption pass over names', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const port = (raw: any): NameDb => ({
    async select<T>(query: string, params: unknown[] = []): Promise<T> { return raw.prepare(query).all(...params) as T; },
    async execute(query: string, params: unknown[] = []): Promise<unknown> { return raw.prepare(query).run(...params); },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rowsOf = (raw: any): Record<string, unknown>[] => raw.prepare('SELECT * FROM diary_name ORDER BY id').all();
  const lisbon: DiaryName = { ...rosalind, id: 'n_2', label: 'Lisbon', kind: 'place', mergedInto: 'n_1' };
  const elsewhere: DiaryName = { ...rosalind, id: 'n_9', diaryId: 'd2', label: 'Other diary' };

  it('seals the names a diary already had when a password is set, and only that diary', async () => {
    const raw = await freshDb();
    for (const n of [rosalind, lisbon, elsewhere]) await write(raw, n, null);
    const key = await generateDataKey();
    expect(await sealNameRows(port(raw), 'd1', key)).toBe(2);
    const [a, b, other] = rowsOf(raw);
    expect(JSON.stringify([a, b])).not.toMatch(/Rosalind|Lisbon/);
    expect(other.label).toBe('Other diary');
    expect(await openNameRow(b, key)).toEqual(lisbon);
    // Run again, as after an interruption: nothing left to do, nothing harmed.
    expect(await sealNameRows(port(raw), 'd1', key)).toBe(0);
    expect(await openNameRow(rowsOf(raw)[0], key)).toEqual(rosalind);
  });

  it('puts them back in the clear when the password is removed', async () => {
    const raw = await freshDb();
    const key = await generateDataKey();
    for (const n of [rosalind, lisbon]) await write(raw, n, key);
    expect(await unsealNameRows(port(raw), 'd1', key)).toEqual({ done: 2, skipped: 0 });
    const [a, b] = rowsOf(raw);
    expect(a.ciphertext).toBeNull();
    expect(await openNameRow(a, null)).toEqual(rosalind);
    expect(await openNameRow(b, null)).toEqual(lisbon);
  });

  it('leaves a name it cannot open sealed, rather than writing it back empty', async () => {
    const raw = await freshDb();
    await write(raw, rosalind, await generateDataKey());
    const before = rowsOf(raw)[0];
    expect(await unsealNameRows(port(raw), 'd1', await generateDataKey())).toEqual({ done: 0, skipped: 1 });
    expect(rowsOf(raw)[0]).toEqual(before);
  });
});
