// @vitest-environment jsdom
/**
 * v0.8.9 — rows in, entries out, with and without the key.
 *
 * The round trip is the easy half. The half worth writing tests for is what
 * happens when a sealed row is read WITHOUT the key: the entry must come back
 * marked locked and empty, and the write path must refuse it without deleting
 * it. Get either half wrong and the app quietly overwrites a diary with blanks.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { AudioNote, Entry } from '../types';
import {
  mustRefuseWrite,
  openEntryRow,
  openNoteRow,
  partitionWritableEntries,
  partitionWritableNotes,
  sealEntryColumns,
  sealNoteColumns,
} from './entrySealing';

let key: CryptoKey;
let otherKey: CryptoKey;

beforeAll(async () => {
  key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  otherKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
});

const entry: Entry = {
  id: 'e1',
  date: '2026-09-04',
  title: 'A Tuesday',
  content: '<p>It rained, and I did not mind.</p>',
  tags: ['weather', 'quiet'],
  bookmarked: true,
  wordCount: 7,
  mood: 'content',
  summary: 'weather, contentment',
  documentFormat: 'html',
  contentText: 'It rained, and I did not mind.',
  contentMdBackup: 'It rained, and I did not mind.',
  icon: '🌧️',
  coverMediaId: 'm7',
  kind: 'text',
  createdAt: '2026-09-04T08:00:00.000Z',
  updatedAt: '2026-09-04T09:00:00.000Z',
};

/** The row an entry becomes, as SQLite would hand it back. */
async function rowFor(e: Entry, k: CryptoKey | null): Promise<Record<string, unknown>> {
  const c = await sealEntryColumns(e, k);
  return {
    id: e.id, diary_id: 'd1', date: e.date,
    title: c.title, content: c.content, tags: c.tags,
    bookmarked: e.bookmarked ? 1 : 0, word_count: e.wordCount ?? null,
    mood: c.mood, summary: c.summary,
    document: c.document, document_version: c.documentVersion, document_format: c.documentFormat,
    content_text: c.contentText, content_md_backup: c.contentMdBackup,
    icon: e.icon ?? null, cover_media_id: e.coverMediaId ?? null, kind: e.kind ?? null,
    ciphertext: c.ciphertext, iv: c.iv, crypto_version: c.cryptoVersion,
    created_at: e.createdAt, updated_at: e.updatedAt,
  };
}

describe('an unencrypted diary is untouched', () => {
  it('writes the same plaintext columns it always did', async () => {
    const c = await sealEntryColumns(entry, null);
    expect(c.title).toBe('A Tuesday');
    expect(c.content).toBe(entry.content);
    expect(c.contentText).toBe(entry.contentText);
    expect(c.ciphertext).toBe(null);
    expect(c.iv).toBe(null);
  });

  it('round-trips through a row unchanged', async () => {
    const out = await openEntryRow(await rowFor(entry, null), null);
    expect(out).toEqual({ ...entry, embedding: null, document: null });
  });

  it('reads a legacy row even when a key is available', async () => {
    // The dual read: rows the batch pass has not reached yet still open.
    const out = await openEntryRow(await rowFor(entry, null), key);
    expect(out.content).toBe(entry.content);
    expect(out.locked).toBeUndefined();
  });
});

describe('a sealed row', () => {
  it('empties every plaintext column it replaces', async () => {
    // A row holding both the payload and the plaintext is a row that leaks —
    // sealing that leaves the old columns behind achieves exactly nothing.
    const c = await sealEntryColumns(entry, key);
    expect(c.title).toBe('');
    expect(c.content).toBe('');
    expect(c.tags).toBe('[]');
    expect(c.mood).toBe(null);
    expect(c.summary).toBe(null);
    expect(c.document).toBe(null);
    expect(c.documentVersion).toBe(null);
    expect(c.documentFormat).toBe(null);
    expect(c.contentText).toBe(null);
    expect(c.contentMdBackup).toBe(null);
    expect(c.ciphertext).toBeTruthy();
  });

  it('keeps NOT NULL columns non-null, so the insert still runs', async () => {
    // title, content and tags are declared NOT NULL. Writing nulls into them
    // would fail at save time, on a real diary, with the entry in hand.
    const c = await sealEntryColumns(entry, key);
    expect(c.title).not.toBe(null);
    expect(c.content).not.toBe(null);
    expect(c.tags).not.toBe(null);
  });

  it('leaves the metadata the app sorts by in the clear', async () => {
    const row = await rowFor(entry, key);
    expect(row.date).toBe('2026-09-04');
    expect(row.word_count).toBe(7);
    expect(row.bookmarked).toBe(1);
    expect(row.icon).toBe('🌧️');
    expect(row.created_at).toBe(entry.createdAt);
  });

  it('holds none of the words in the row', async () => {
    const blob = JSON.stringify(await rowFor(entry, key));
    for (const secret of ['Tuesday', 'rained', 'contentment', 'quiet']) {
      expect(blob).not.toContain(secret);
    }
  });

  it('comes back whole when opened with the key', async () => {
    const out = await openEntryRow(await rowFor(entry, key), key);
    expect(out).toEqual({ ...entry, embedding: null, document: null });
  });
});

describe('a sealed row with no usable key', () => {
  it('comes back locked, not blank', async () => {
    // The whole point. A blank entry looks like an empty page, autosave fires
    // on the first keystroke, and the ciphertext is replaced by that blank.
    const out = await openEntryRow(await rowFor(entry, key), null);
    expect(out.locked).toBe(true);
    expect(out.content).toBe('');
  });

  it('comes back locked for the wrong key too', async () => {
    const out = await openEntryRow(await rowFor(entry, key), otherKey);
    expect(out.locked).toBe(true);
  });

  it('does not throw, so one bad row cannot take down the whole diary', async () => {
    const rows = [await rowFor(entry, key), await rowFor({ ...entry, id: 'e2' }, null)];
    const out = await Promise.all(rows.map(r => openEntryRow(r, null)));
    expect(out[0].locked).toBe(true);
    expect(out[1].content).toBe(entry.content);
  });

  it('still shows the date and word count the list renders', async () => {
    const out = await openEntryRow(await rowFor(entry, key), null);
    expect(out.date).toBe('2026-09-04');
    expect(out.wordCount).toBe(7);
    expect(out.icon).toBe('🌧️');
  });

  it('refuses a row sealed by a version this build does not understand', async () => {
    const row = await rowFor(entry, key);
    const out = await openEntryRow({ ...row, crypto_version: 99 }, key);
    expect(out.locked).toBe(true);
  });
});

describe('the write guard', () => {
  it('keeps a locked entry out of the write set', async () => {
    const locked = await openEntryRow(await rowFor(entry, key), null);
    const { writable } = partitionWritableEntries([locked, { ...entry, id: 'e2' }]);
    expect(writable.map(e => e.id)).toEqual(['e2']);
  });

  it('reports the locked id rather than dropping it', async () => {
    // The full-replace writer deletes every row whose id is missing from the
    // list it is given. Dropping a locked entry silently would DELETE it —
    // turning "could not read" into "destroyed".
    const locked = await openEntryRow(await rowFor(entry, key), null);
    const { lockedIds } = partitionWritableEntries([locked, { ...entry, id: 'e2' }]);
    expect(lockedIds).toEqual(['e1']);
  });

  it('lets an entry that merely looks empty through', async () => {
    // Only the locked flag holds a write back. A genuinely blank new entry must
    // still save, or the guard has broken ordinary writing.
    const blank: Entry = { ...entry, id: 'e3', title: '', content: '', contentText: '', tags: [] };
    const { writable, lockedIds } = partitionWritableEntries([blank]);
    expect(writable.map(e => e.id)).toEqual(['e3']);
    expect(lockedIds).toEqual([]);
  });

  it('splits voice notes the same way', () => {
    const a: AudioNote = { id: 'n1', entryId: 'e1', name: 'walk', audioUrl: '', duration: 4, createdAt: 'now', locked: true };
    const b: AudioNote = { id: 'n2', entryId: 'e1', name: 'later', audioUrl: '', duration: 2, createdAt: 'now' };
    const { writable, lockedIds } = partitionWritableNotes([a, b]);
    expect(writable.map(n => n.id)).toEqual(['n2']);
    expect(lockedIds).toEqual(['n1']);
  });
});

describe('voice notes', () => {
  const note: AudioNote = {
    id: 'n1', entryId: 'e1', name: 'walking home',
    audioUrl: '', duration: 12.5,
    transcript: 'I keep thinking about what she said.',
    segments: [{ start: 0, end: 2.4, text: 'I keep thinking' }],
    createdAt: '2026-09-04T09:00:00.000Z',
  };

  async function noteRow(n: AudioNote, k: CryptoKey | null): Promise<Record<string, unknown>> {
    const c = await sealNoteColumns(n, k);
    return {
      id: n.id, entry_id: n.entryId, diary_id: 'd1',
      name: c.name, audio_url: c.audioUrl, duration: n.duration,
      transcript: c.transcript, segments: c.segments,
      ciphertext: c.ciphertext, iv: c.iv, crypto_version: c.cryptoVersion,
      created_at: n.createdAt,
    };
  }

  it('seals the transcript, which a password never used to touch', async () => {
    const row = await noteRow(note, key);
    expect(row.transcript).toBe(null);
    expect(JSON.stringify(row)).not.toContain('thinking');
  });

  it('round-trips with the key', async () => {
    expect(await openNoteRow(await noteRow(note, key), key)).toEqual(note);
  });

  it('leaves duration and entry_id readable, so notes still group by entry', async () => {
    const out = await openNoteRow(await noteRow(note, key), null);
    expect(out.entryId).toBe('e1');
    expect(out.duration).toBe(12.5);
  });

  it('comes back locked without the key', async () => {
    const out = await openNoteRow(await noteRow(note, key), null);
    expect(out.locked).toBe(true);
    expect(out.transcript).toBe(null);
  });

  it('seals a legacy inline recording out of the row', async () => {
    const legacy = { ...note, audioUrl: 'data:audio/webm;base64,AAAAAAAA' };
    const row = await noteRow(legacy, key);
    expect(row.audio_url).toBe('');
    expect(await openNoteRow(row, key)).toEqual(legacy);
  });

  it('reads an unsealed note unchanged', async () => {
    expect(await openNoteRow(await noteRow(note, null), null)).toEqual(note);
  });
});

describe('mustRefuseWrite', () => {
  /*
   * The locked flag only exists on rows that came OUT of the database. An entry
   * built by a restore, an import or a merge carries no flag, looks perfectly
   * writable, and seals to plaintext-with-a-null-payload when there is no key.
   * `INSERT OR REPLACE` then writes that over a row that WAS sealed and the
   * diary is silently decrypted -- words intact, encryption gone, nothing said.
   */
  it('refuses when the diary has a key that is not in memory', () => {
    expect(mustRefuseWrite(true, false)).toBe(true);
  });

  it('allows the ordinary unlocked write', () => {
    expect(mustRefuseWrite(true, true)).toBe(false);
  });

  it('allows a diary with no password', () => {
    expect(mustRefuseWrite(false, false)).toBe(false);
  });

  it('does not care about a stray key with no wrap to match it', () => {
    // Nothing to strip: with no wrapped key, no row of this diary is sealed.
    expect(mustRefuseWrite(false, true)).toBe(false);
  });
});

describe('what the locked flag does NOT catch', () => {
  it('an entry that never came from the database seals to a null payload', async () => {
    // This is the hole `mustRefuseWrite` exists to close, stated as a test so
    // the reason survives. Nothing here is marked locked, and the columns that
    // come back would blank out a real payload.
    const restored: Entry = { ...entry, id: 'restored' };
    expect(restored.locked).toBeUndefined();
    const { writable } = partitionWritableEntries([restored]);
    expect(writable).toHaveLength(1);

    const columns = await sealEntryColumns(restored, null);
    expect(columns.ciphertext).toBe(null);
    expect(columns.iv).toBe(null);
  });
});
