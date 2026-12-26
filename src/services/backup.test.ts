import { describe, it, expect } from 'vitest';
import {
  parseAny,
  mergeBackup,
  entryContentHash,
  serializeBackup,
  decryptBackup,
  isEncryptedBackup,
  normalizeEntry,
  buildFullBackup,
  LockedEntriesError,
  type FullBackup,
  type ParsedBackup,
} from './backup';
import { documentFromLegacy, DOCUMENT_VERSION } from '../document/model';
import type { Entry } from '../types';

const entry = (id: string, date: string, content: string, extra: Partial<Entry> = {}): Entry => ({
  id,
  date,
  title: extra.title ?? '',
  content,
  tags: extra.tags ?? [],
  bookmarked: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: extra.updatedAt ?? '2026-01-01T00:00:00.000Z',
  ...extra,
});

const fullBackup = (entries: Entry[]): FullBackup => ({
  version: 4,
  documentVersion: DOCUMENT_VERSION,
  appVersion: '0.7.0-test',
  exportedAt: '2026-06-12T00:00:00.000Z',
  diaryId: 'default',
  diaryName: 'test',
  entries,
  audioNotes: [],
  media: [],
  audioBlobs: {},
});

const asParsed = (entries: Entry[]): ParsedBackup =>
  ({ entries, audioNotes: [], media: [], audioBlobs: {}, todos: [], expenses: [], expenseBudgets: [], expenseRecurring: [], names: [], sourceInfo: 'test' });

describe('backup v4', () => {
  it('parses v4 and preserves entry documents', () => {
    const doc = documentFromLegacy('hello **world**', []);
    const backup = fullBackup([entry('e1', '2026-06-01', 'hello **world**', { document: doc })]);
    const parsed = parseAny(JSON.stringify(backup))!;
    expect(parsed.entries).toHaveLength(1);
    expect(parsed.entries[0].document).toEqual(doc);
  });

  it('still accepts v1 and v3 formats', () => {
    expect(parseAny(JSON.stringify({ version: 1, entries: [entry('a', '2026-01-01', 'x')] }))).not.toBeNull();
    expect(parseAny(JSON.stringify({ version: 3, entries: [], audioNotes: [] }))).not.toBeNull();
  });

  it('drops a malformed document instead of rejecting the entry', () => {
    const e = { ...entry('e1', '2026-06-01', 'text'), document: { version: 99, blocks: 'bad' } };
    const normalized = normalizeEntry(e as unknown as Record<string, unknown>);
    expect(normalized.document).toBeNull();
    expect(normalized.content).toBe('text');
  });
});

describe('encrypted backups', () => {
  it('round-trips through the encrypted container', async () => {
    const backup = fullBackup([entry('e1', '2026-06-01', 'private thoughts')]);
    const enc = await serializeBackup(backup, 'passphrase');
    expect(isEncryptedBackup(enc)).toBe(true);
    expect(enc).not.toContain('private thoughts');
    const parsed = parseAny(await decryptBackup(enc, 'passphrase'))!;
    expect(parsed.entries[0].content).toBe('private thoughts');
  });

  it('plain serialization stays plain JSON (opt-in only)', async () => {
    const json = await serializeBackup(fullBackup([]));
    expect(isEncryptedBackup(json)).toBe(false);
    expect(parseAny(json)).not.toBeNull();
  });
});

describe('merge dedupe by id AND content hash', () => {
  it('content hash is stable and order-insensitive for tags', () => {
    const a = entry('x', '2026-06-01', 'same', { tags: ['b', 'a'] });
    const b = entry('y', '2026-06-01', 'same', { tags: ['a', 'b'] });
    expect(entryContentHash(a)).toBe(entryContentHash(b));
    expect(entryContentHash(entry('z', '2026-06-02', 'same'))).not.toBe(entryContentHash(a));
  });

  it('an identical entry with a regenerated id does not duplicate', () => {
    const existing = [entry('orig', '2026-06-01', 'walked the dog')];
    const incoming = asParsed([entry('regenerated-id', '2026-06-01', 'walked the dog')]);
    const merged = mergeBackup(existing, [], incoming);
    expect(merged.entries).toHaveLength(1);
    expect(merged.entries[0].id).toBe('orig');
    expect(merged.idMap.get('regenerated-id')).toBe('orig');
  });

  it('still merges by id with newer-updatedAt winning', () => {
    const existing = [entry('e1', '2026-06-01', 'old', { updatedAt: '2026-01-01T00:00:00Z' })];
    const incoming = asParsed([entry('e1', '2026-06-01', 'newer', { updatedAt: '2026-02-01T00:00:00Z' })]);
    const merged = mergeBackup(existing, [], incoming);
    expect(merged.entries).toHaveLength(1);
    expect(merged.entries[0].content).toBe('newer');
  });

  it('different content on different dates still adds entries', () => {
    const existing = [entry('e1', '2026-06-01', 'one')];
    const incoming = asParsed([entry('e2', '2026-06-02', 'two')]);
    expect(mergeBackup(existing, [], incoming).entries).toHaveLength(2);
  });
});

describe('a backup of a diary that is still sealed', () => {
  // v0.8.9. A sealed row read without the key comes back marked `locked` with
  // empty text. Writing that into a backup produces a file that looks complete,
  // restores cleanly, and replaces every entry with a blank — the one failure
  // mode a backup feature must not have.
  it('refuses rather than writing blanks where the words were', async () => {
    const locked: Entry = { ...entry('e1', '2026-09-04', ''), locked: true };
    await expect(buildFullBackup('d1', 'Journal', [locked], [])).rejects.toThrow(LockedEntriesError);
  });

  it('names the entries it will not silently blank', async () => {
    const locked: Entry = { ...entry('e1', '2026-09-04', ''), locked: true };
    await expect(buildFullBackup('d1', 'Journal', [locked], []))
      .rejects.toThrow(/unlock this diary before backing it up/i);
  });

  it('refuses for a locked voice note too', async () => {
    const note = { id: 'n1', entryId: 'e1', name: '', audioUrl: '', duration: 2, createdAt: 'now', locked: true };
    await expect(buildFullBackup('d1', 'Journal', [], [note])).rejects.toThrow(LockedEntriesError);
  });

  it('says how many, and gets the singular right', async () => {
    // "entries" would be wrong when the sealed row is a voice note, and the
    // count mixes both, so the message counts rows.
    const a: Entry = { ...entry('e1', '2026-09-04', ''), locked: true };
    const b: Entry = { ...entry('e2', '2026-09-05', ''), locked: true };
    await expect(buildFullBackup('d1', 'Journal', [a], [])).rejects.toThrow(/1 sealed row could not be read/);
    await expect(buildFullBackup('d1', 'Journal', [a, b], [])).rejects.toThrow(/2 sealed rows could not be read/);
  });

  it('carries the ids, so a caller can say which', async () => {
    const a: Entry = { ...entry('e1', '2026-09-04', ''), locked: true };
    await buildFullBackup('d1', 'Journal', [a], []).then(
      () => { throw new Error('should have refused'); },
      (err: unknown) => {
        expect(err).toBeInstanceOf(LockedEntriesError);
        expect((err as LockedEntriesError).lockedIds).toEqual(['e1']);
      },
    );
  });
});
