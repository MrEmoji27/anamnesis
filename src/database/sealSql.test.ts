/**
 * v0.8.9 — the seal and unseal statements, against real SQLite.
 *
 * The pass's own tests use a fake table that enforces the same guard the SQL
 * does. That proves the batching, the resume and the refusals, and proves
 * nothing whatsoever about the SQL: a column name that does not exist, a guard
 * that does not guard, or a `SET` that forgets a column would all pass there
 * and fail in somebody's diary.
 *
 * So these run the exact strings `db.ts` runs, against the exact schema
 * `runMigrations` builds — `node:sqlite`, the same way migrations.test.ts does.
 * What is still not covered afterwards, and cannot be from here: whether
 * `tauri-plugin-sql` reports `rowsAffected` the way the pass counts on. That
 * needs the app.
 */
import { describe, expect, it } from 'vitest';
import { runMigrations, type MigrationDb } from './migrations';
import {
  NEXT_SEALED_ENTRIES_SQL,
  NEXT_UNSEALED_ENTRIES_SQL,
  NEXT_UNSEALED_NOTES_SQL,
  SEAL_ENTRY_SQL,
  SEAL_NOTE_SQL,
  UNSEAL_ENTRY_SQL,
  UNSEAL_NOTE_SQL,
} from './sealSql';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let DatabaseSync: any;
try {
  ({ DatabaseSync } = (await import('node:sqlite' as string)) as any);
} catch {
  // eslint-disable-next-line no-console
  console.warn('[sealSql.test] Skipping: node:sqlite is unavailable in this Node runtime.');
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

/** `entry` carries UNIQUE(diary_id, date), so each seeded row needs its own day. */
let seedDay = 0;
function seedEntry(raw: InstanceType<typeof DatabaseSync>, id = 'e1', date?: string) {
  const day = date ?? `2026-09-${String((seedDay++ % 28) + 1).padStart(2, '0')}`;
  raw.prepare(
    `INSERT INTO entry (id, diary_id, date, title, content, tags, bookmarked, word_count,
       mood, summary, document, document_version, document_format, content_text,
       content_md_backup, icon, cover_media_id, kind, created_at, updated_at)
     VALUES (?, 'd1', ?, 'A Tuesday', '<p>It rained.</p>', '["daily"]', 1, 3,
       'fine', 'a summary', '{"blocks":[]}', 1, 'html', 'It rained.',
       'It rained.', '🌧️', 'm7', 'text', 'then', 'then')`,
  ).run(id, day);
}

function seedNote(raw: InstanceType<typeof DatabaseSync>, id = 'n1') {
  raw.prepare(
    `INSERT INTO audio_note (id, entry_id, diary_id, name, audio_url, duration, transcript, segments, created_at)
     VALUES (?, 'e1', 'd1', 'walking home', 'data:audio/webm;base64,AAA', 4.5, 'spoken words', '[]', 'then')`,
  ).run(id);
}

const row = (raw: InstanceType<typeof DatabaseSync>, table: string, id: string) =>
  raw.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Record<string, unknown>;

describeSqlite('SEAL_ENTRY_SQL', () => {
  it('runs at all — every column it names exists', async () => {
    // The failure this catches: a typo'd column name is a runtime error SQLite
    // only raises when the statement actually runs, on a real schema.
    const raw = await freshDb();
    seedEntry(raw);
    expect(() => raw.prepare(SEAL_ENTRY_SQL).run('CT', 'IV', 1, 'e1')).not.toThrow();
  });

  it('writes the payload and empties every column it replaced', async () => {
    const raw = await freshDb();
    seedEntry(raw);
    raw.prepare(SEAL_ENTRY_SQL).run('CT', 'IV', 1, 'e1');

    const r = row(raw, 'entry', 'e1');
    expect(r.ciphertext).toBe('CT');
    expect(r.iv).toBe('IV');
    expect(r.crypto_version).toBe(1);
    expect(r.title).toBe('');
    expect(r.content).toBe('');
    expect(r.tags).toBe('[]');
    expect(r.mood).toBe(null);
    expect(r.summary).toBe(null);
    expect(r.document).toBe(null);
    expect(r.document_version).toBe(null);
    expect(r.document_format).toBe(null);
    expect(r.content_text).toBe(null);
    expect(r.content_md_backup).toBe(null);
  });

  it('leaves the metadata the app sorts by alone', async () => {
    const raw = await freshDb();
    seedEntry(raw, 'e1', '2026-09-04');
    raw.prepare(SEAL_ENTRY_SQL).run('CT', 'IV', 1, 'e1');

    const r = row(raw, 'entry', 'e1');
    expect(r.date).toBe('2026-09-04');
    expect(r.word_count).toBe(3);
    expect(r.bookmarked).toBe(1);
    expect(r.icon).toBe('🌧️');
    expect(r.cover_media_id).toBe('m7');
    expect(r.created_at).toBe('then');
  });

  it('refuses a row that is already sealed', async () => {
    // THE guard. Without it, this second run encrypts the emptied columns over
    // the real payload and destroys the entry while reporting success.
    const raw = await freshDb();
    seedEntry(raw);
    raw.prepare(SEAL_ENTRY_SQL).run('FIRST', 'IV1', 1, 'e1');
    const res = raw.prepare(SEAL_ENTRY_SQL).run('SECOND', 'IV2', 1, 'e1');

    expect(res.changes).toBe(0);
    expect(row(raw, 'entry', 'e1').ciphertext).toBe('FIRST');
  });

  it('reports one changed row, which is what the pass counts', async () => {
    const raw = await freshDb();
    seedEntry(raw);
    expect(raw.prepare(SEAL_ENTRY_SQL).run('CT', 'IV', 1, 'e1').changes).toBe(1);
  });

  it('touches nothing when the id does not exist', async () => {
    const raw = await freshDb();
    seedEntry(raw);
    expect(raw.prepare(SEAL_ENTRY_SQL).run('CT', 'IV', 1, 'nope').changes).toBe(0);
    expect(row(raw, 'entry', 'e1').content).toBe('<p>It rained.</p>');
  });
});

describeSqlite('SEAL_NOTE_SQL', () => {
  it('empties the transcript, the segments and an inline recording', async () => {
    const raw = await freshDb();
    seedNote(raw);
    raw.prepare(SEAL_NOTE_SQL).run('CT', 'IV', 1, 'n1');

    const r = row(raw, 'audio_note', 'n1');
    expect(r.transcript).toBe(null);
    expect(r.segments).toBe(null);
    expect(r.name).toBe('');
    expect(r.audio_url).toBe('');
    expect(r.ciphertext).toBe('CT');
  });

  it('keeps entry_id and duration, so notes still group and show a length', async () => {
    const raw = await freshDb();
    seedNote(raw);
    raw.prepare(SEAL_NOTE_SQL).run('CT', 'IV', 1, 'n1');
    const r = row(raw, 'audio_note', 'n1');
    expect(r.entry_id).toBe('e1');
    expect(r.duration).toBe(4.5);
  });

  it('refuses a note that is already sealed', async () => {
    const raw = await freshDb();
    seedNote(raw);
    raw.prepare(SEAL_NOTE_SQL).run('FIRST', 'IV1', 1, 'n1');
    expect(raw.prepare(SEAL_NOTE_SQL).run('SECOND', 'IV2', 1, 'n1').changes).toBe(0);
  });
});

describeSqlite('UNSEAL_ENTRY_SQL', () => {
  it('puts every column back and drops the payload', async () => {
    const raw = await freshDb();
    seedEntry(raw);
    raw.prepare(SEAL_ENTRY_SQL).run('CT', 'IV', 1, 'e1');

    raw.prepare(UNSEAL_ENTRY_SQL).run(
      'A Tuesday', '<p>It rained.</p>', '["daily"]', 'fine', 'a summary',
      '{"blocks":[]}', 1, 'html', 'It rained.', 'It rained.', 'e1',
    );

    const r = row(raw, 'entry', 'e1');
    expect(r.title).toBe('A Tuesday');
    expect(r.content).toBe('<p>It rained.</p>');
    expect(r.tags).toBe('["daily"]');
    expect(r.mood).toBe('fine');
    expect(r.content_text).toBe('It rained.');
    expect(r.ciphertext).toBe(null);
    expect(r.iv).toBe(null);
    expect(r.crypto_version).toBe(null);
  });

  it('binds its parameters in the order db.ts passes them', async () => {
    // Ten values, all TEXT but one, into ten columns. SQLite would happily put
    // the summary into `mood` and never complain — only an assertion catches a
    // reordering, and reordering is exactly what a later edit does.
    const raw = await freshDb();
    seedEntry(raw);
    raw.prepare(SEAL_ENTRY_SQL).run('CT', 'IV', 1, 'e1');
    raw.prepare(UNSEAL_ENTRY_SQL).run(
      'TITLE', 'CONTENT', 'TAGS', 'MOOD', 'SUMMARY',
      'DOC', 7, 'FORMAT', 'TEXT', 'BACKUP', 'e1',
    );
    const r = row(raw, 'entry', 'e1');
    expect(r.title).toBe('TITLE');
    expect(r.content).toBe('CONTENT');
    expect(r.tags).toBe('TAGS');
    expect(r.mood).toBe('MOOD');
    expect(r.summary).toBe('SUMMARY');
    expect(r.document).toBe('DOC');
    expect(r.document_version).toBe(7);
    expect(r.document_format).toBe('FORMAT');
    expect(r.content_text).toBe('TEXT');
    expect(r.content_md_backup).toBe('BACKUP');
  });

  it('refuses a row that is already in the clear', async () => {
    // Mirrors the seal guard, so an interrupted password removal is resumable
    // by simply running again.
    const raw = await freshDb();
    seedEntry(raw);
    const res = raw.prepare(UNSEAL_ENTRY_SQL).run(
      'X', 'X', '[]', null, null, null, null, null, null, null, 'e1',
    );
    expect(res.changes).toBe(0);
    expect(row(raw, 'entry', 'e1').content).toBe('<p>It rained.</p>');
  });
});

describeSqlite('UNSEAL_NOTE_SQL', () => {
  it('puts the note back in the order db.ts binds it', async () => {
    const raw = await freshDb();
    seedNote(raw);
    raw.prepare(SEAL_NOTE_SQL).run('CT', 'IV', 1, 'n1');
    raw.prepare(UNSEAL_NOTE_SQL).run('NAME', 'URL', 'TRANSCRIPT', 'SEGMENTS', 'n1');

    const r = row(raw, 'audio_note', 'n1');
    expect(r.name).toBe('NAME');
    expect(r.audio_url).toBe('URL');
    expect(r.transcript).toBe('TRANSCRIPT');
    expect(r.segments).toBe('SEGMENTS');
    expect(r.ciphertext).toBe(null);
  });
});

describeSqlite('the queries the pass walks with', () => {
  it('returns only unsealed rows, and stops returning one once it is sealed', async () => {
    // This is what makes the pass terminate and resume without a cursor.
    const raw = await freshDb();
    seedEntry(raw, 'e1');
    seedEntry(raw, 'e2');

    const before = raw.prepare(NEXT_UNSEALED_ENTRIES_SQL).all('d1', 10) as { id: string }[];
    expect(before.map(r => r.id).sort()).toEqual(['e1', 'e2']);

    raw.prepare(SEAL_ENTRY_SQL).run('CT', 'IV', 1, 'e1');
    const after = raw.prepare(NEXT_UNSEALED_ENTRIES_SQL).all('d1', 10) as { id: string }[];
    expect(after.map(r => r.id)).toEqual(['e2']);
  });

  it('is scoped to one diary', async () => {
    const raw = await freshDb();
    seedEntry(raw, 'e1');
    raw.prepare(
      `INSERT INTO entry (id, diary_id, date, title, content, tags, bookmarked, created_at, updated_at)
       VALUES ('x1', 'OTHER', '2026-09-05', '', '', '[]', 0, 'then', 'then')`,
    ).run();
    const rows = raw.prepare(NEXT_UNSEALED_ENTRIES_SQL).all('d1', 10) as { id: string }[];
    expect(rows.map(r => r.id)).toEqual(['e1']);
  });

  it('honours the limit the pass grows', async () => {
    const raw = await freshDb();
    for (let i = 0; i < 5; i++) seedEntry(raw, `e${i}`);
    expect((raw.prepare(NEXT_UNSEALED_ENTRIES_SQL).all('d1', 2) as unknown[]).length).toBe(2);
  });

  it('finds the sealed rows for the reverse pass', async () => {
    const raw = await freshDb();
    seedEntry(raw, 'e1');
    seedEntry(raw, 'e2');
    raw.prepare(SEAL_ENTRY_SQL).run('CT', 'IV', 1, 'e2');
    const rows = raw.prepare(NEXT_SEALED_ENTRIES_SQL).all('d1', 10) as { id: string }[];
    expect(rows.map(r => r.id)).toEqual(['e2']);
  });

  it('finds unsealed notes the same way', async () => {
    const raw = await freshDb();
    seedNote(raw, 'n1');
    expect((raw.prepare(NEXT_UNSEALED_NOTES_SQL).all('d1', 10) as unknown[]).length).toBe(1);
    raw.prepare(SEAL_NOTE_SQL).run('CT', 'IV', 1, 'n1');
    expect((raw.prepare(NEXT_UNSEALED_NOTES_SQL).all('d1', 10) as unknown[]).length).toBe(0);
  });
});

describeSqlite('the whole round trip, on a real table', () => {
  it('gives back exactly what went in', async () => {
    const raw = await freshDb();
    seedEntry(raw, 'e1', '2026-09-04');
    const before = row(raw, 'entry', 'e1');

    raw.prepare(SEAL_ENTRY_SQL).run('CT', 'IV', 1, 'e1');
    raw.prepare(UNSEAL_ENTRY_SQL).run(
      before.title, before.content, before.tags, before.mood, before.summary,
      before.document, before.document_version, before.document_format,
      before.content_text, before.content_md_backup, 'e1',
    );

    expect(row(raw, 'entry', 'e1')).toEqual(before);
  });
});
