import { describe, it, expect } from 'vitest';
import { MIGRATIONS, SCHEMA_VERSION, getUserVersion, runMigrations, type MigrationDb } from './migrations';

// Run migrations against a real in-memory SQLite via node:sqlite, adapted to the
// async MigrationDb surface that tauri-plugin-sql exposes.
//
// `node:sqlite` is an experimental built-in: present unflagged on Node >= 24 and
// behind --experimental-sqlite on Node 22.5–23. On older/other Node builds it is
// absent and a bare top-level import would throw while the module loads, failing
// the whole suite ("No such built-in module: node:sqlite"). So we import it
// defensively and skip the suite when it isn't available instead of hard-failing.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let DatabaseSync: any;
try {
  ({ DatabaseSync } = (await import('node:sqlite' as string)) as any);
} catch {
  // eslint-disable-next-line no-console
  console.warn(
    '[migrations.test] Skipping: node:sqlite is unavailable in this Node runtime ' +
    '(needs Node >= 24, or Node 22.5–23 with --experimental-sqlite).',
  );
}

const describeSqlite = DatabaseSync ? describe : describe.skip;

function makeDb(): { db: MigrationDb; raw: InstanceType<typeof DatabaseSync> } {
  const raw = new DatabaseSync(':memory:');
  const db: MigrationDb = {
    async select<T>(query: string): Promise<T> {
      return raw.prepare(query).all() as T;
    },
    async execute(query: string): Promise<unknown> {
      // node:sqlite refuses prepare() for some pragma writes; exec covers all.
      raw.exec(query);
      return undefined;
    },
  };
  return { db, raw };
}

function tableNames(raw: InstanceType<typeof DatabaseSync>): string[] {
  return raw
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((r: { name: string }) => r.name);
}

describeSqlite('runMigrations', () => {
  it('migrates a fresh database to SCHEMA_VERSION and creates all tables', async () => {
    const { db, raw } = makeDb();
    const result = await runMigrations(db);

    expect(result.from).toBe(0);
    expect(result.to).toBe(SCHEMA_VERSION);
    expect(result.applied.length).toBe(MIGRATIONS.length);
    expect(await getUserVersion(db)).toBe(SCHEMA_VERSION);
    expect(tableNames(raw)).toEqual(expect.arrayContaining(['entry', 'audio_note', 'diary']));
    const cols = raw.prepare("SELECT name FROM pragma_table_info('entry')").all().map((r: { name: string }) => r.name);
    expect(cols).toEqual(expect.arrayContaining([
      'document', 'document_version', 'document_format', 'content_text', 'content_md_backup',
    ]));
  });

  it('tolerates re-running ALTER TABLE ADD COLUMN (duplicate column)', async () => {
    const { db, raw } = makeDb();
    await runMigrations(db);
    raw.exec('PRAGMA user_version = 1;'); // pretend v2 bump was lost in a crash
    const again = await runMigrations(db);
    expect(again.applied).toEqual(
      MIGRATIONS.slice(1).map((m) => expect.stringContaining(`v${m.version}`)),
    );
    expect(await getUserVersion(db)).toBe(SCHEMA_VERSION);
  });

  it('is a no-op on an already-migrated database', async () => {
    const { db } = makeDb();
    await runMigrations(db);
    const second = await runMigrations(db);

    expect(second.from).toBe(SCHEMA_VERSION);
    expect(second.applied).toEqual([]);
  });

  it('adopts a pre-0.7.0 database (tables exist, user_version 0) without error or data loss', async () => {
    const { db, raw } = makeDb();
    // Simulate an existing install: old implicit schema, no user_version.
    raw.exec(`CREATE TABLE entry (
      id TEXT PRIMARY KEY, diary_id TEXT NOT NULL, date TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '', content TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '[]', bookmarked INTEGER NOT NULL DEFAULT 0,
      word_count INTEGER, mood TEXT, summary TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(diary_id, date))`);
    raw.exec(`INSERT INTO entry (id, diary_id, date, content, created_at, updated_at)
      VALUES ('e1', 'default', '2026-06-12', 'hello', 'now', 'now')`);

    const result = await runMigrations(db);
    expect(result.from).toBe(0);
    expect(await getUserVersion(db)).toBe(SCHEMA_VERSION);
    const rows = raw.prepare('SELECT id, content FROM entry').all();
    expect(rows).toEqual([{ id: 'e1', content: 'hello' }]);
  });

  it('recovers from a crash between statements and the version bump (idempotent statements)', async () => {
    const { db, raw } = makeDb();
    // Simulate: migration 1's statements ran, but user_version was never bumped.
    for (const stmt of MIGRATIONS[0].statements) raw.exec(stmt + ';');
    expect(await getUserVersion(db)).toBe(0);

    const result = await runMigrations(db);
    expect(result.applied.length).toBe(MIGRATIONS.length);
    expect(await getUserVersion(db)).toBe(SCHEMA_VERSION);
  });

  it('v3 creates the todo table and diary recovery columns (0.7.1)', async () => {
    const { db, raw } = makeDb();
    await runMigrations(db);

    expect(tableNames(raw)).toContain('todo');
    const todoCols = raw.prepare("SELECT name FROM pragma_table_info('todo')").all().map((r: { name: string }) => r.name);
    expect(todoCols).toEqual(expect.arrayContaining([
      'id', 'diary_id', 'text', 'completed', 'priority', 'kind', 'category',
      'due_at', 'progress', 'reminder_at', 'reminder_notified', 'created_at', 'completed_at',
    ]));

    const diaryCols = raw.prepare("SELECT name FROM pragma_table_info('diary')").all().map((r: { name: string }) => r.name);
    expect(diaryCols).toEqual(expect.arrayContaining(['recovery_verifier', 'security_questions']));

    // upgrade path: a v2 database picks up only v3
    raw.exec('PRAGMA user_version = 2;');
    raw.exec('DROP TABLE todo;');
    const again = await runMigrations(db);
    expect(again.applied).toEqual(
      MIGRATIONS.slice(2).map((m) => expect.stringContaining(`v${m.version}`)),
    );
    expect(tableNames(raw)).toContain('todo');
  });

  it('v7 creates the expense tracker tables (0.7.9)', async () => {
    const { db, raw } = makeDb();
    await runMigrations(db);

    expect(tableNames(raw)).toEqual(expect.arrayContaining(['expense', 'expense_budget', 'expense_recurring']));
    const cols = raw.prepare("SELECT name FROM pragma_table_info('expense')").all().map((r: { name: string }) => r.name);
    expect(cols).toEqual(expect.arrayContaining([
      'id', 'diary_id', 'amount', 'category', 'note', 'date', 'recurring_id', 'created_at',
    ]));
    const recCols = raw.prepare("SELECT name FROM pragma_table_info('expense_recurring')").all().map((r: { name: string }) => r.name);
    expect(recCols).toEqual(expect.arrayContaining(['day_of_month', 'active', 'last_applied']));
  });

  it('v8 adds the entry kind column (video entries, Labs)', async () => {
    const { db, raw } = makeDb();
    await runMigrations(db);
    const cols = raw.prepare("SELECT name FROM pragma_table_info('entry')").all().map((r: { name: string }) => r.name);
    expect(cols).toContain('kind');
  });

  it('v9 adds the expense kind column, default expense (0.7.9)', async () => {
    const { db, raw } = makeDb();
    await runMigrations(db);
    const cols = raw.prepare("SELECT name FROM pragma_table_info('expense')").all().map((r: { name: string }) => r.name);
    expect(cols).toContain('kind');
    // Rows inserted without a kind fall back to 'expense'.
    raw.exec(`INSERT INTO expense (id, diary_id, amount, category, note, date, created_at)
      VALUES ('x1', 'default', 12, 'food', '', '2026-07-01', 'now')`);
    const row = raw.prepare("SELECT kind FROM expense WHERE id = 'x1'").get() as { kind: string };
    expect(row.kind).toBe('expense');
  });

  it('v11 adds the sealed payload columns to entry and audio_note (0.8.9)', async () => {
    const { db, raw } = makeDb();
    await runMigrations(db);
    const entryCols = raw.prepare("SELECT name FROM pragma_table_info('entry')").all().map((r: { name: string }) => r.name);
    expect(entryCols).toEqual(expect.arrayContaining(['ciphertext', 'iv', 'crypto_version']));
    const noteCols = raw.prepare("SELECT name FROM pragma_table_info('audio_note')").all().map((r: { name: string }) => r.name);
    expect(noteCols).toEqual(expect.arrayContaining(['ciphertext', 'iv', 'crypto_version']));
  });

  it('v11 keeps the legacy plaintext columns, so a half-migrated database still reads', async () => {
    // The read path is dual. Dropping `content` here would make every row that
    // has not been sealed yet unreadable the moment the migration ran, which is
    // the opposite of what a forward-only migration is for.
    const { db, raw } = makeDb();
    await runMigrations(db);
    const entryCols = raw.prepare("SELECT name FROM pragma_table_info('entry')").all().map((r: { name: string }) => r.name);
    expect(entryCols).toEqual(expect.arrayContaining(['title', 'content', 'content_text', 'summary', 'tags']));
    const noteCols = raw.prepare("SELECT name FROM pragma_table_info('audio_note')").all().map((r: { name: string }) => r.name);
    expect(noteCols).toEqual(expect.arrayContaining(['name', 'transcript', 'segments', 'audio_url']));
  });

  it('v11 leaves existing rows unsealed rather than guessing at them', async () => {
    // A migration has no key. It can only add the columns; the batch pass does
    // the sealing later, once a diary is unlocked.
    const { db, raw } = makeDb();
    await runMigrations(db);
    raw.exec(`INSERT INTO entry (id, diary_id, date, title, content, tags, bookmarked, created_at, updated_at)
      VALUES ('e1', 'default', '2026-09-04', 'A Tuesday', 'It rained.', '[]', 0, 'now', 'now')`);
    const row = raw.prepare("SELECT content, ciphertext, iv, crypto_version FROM entry WHERE id = 'e1'").get() as Record<string, unknown>;
    expect(row.content).toBe('It rained.');
    expect(row.ciphertext).toBe(null);
    expect(row.iv).toBe(null);
    expect(row.crypto_version).toBe(null);
  });

  it('v11 indexes the unsealed rows the batch pass walks', async () => {
    // Without these the pass full-scans every entry in the database on every
    // batch, which at tens of GB reads to the user as a hang.
    const { db, raw } = makeDb();
    await runMigrations(db);
    const indexes = raw
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
      .all()
      .map((r: { name: string }) => r.name);
    expect(indexes).toEqual(expect.arrayContaining(['idx_entry_unsealed', 'idx_audio_note_unsealed']));
  });

  it('refuses to run against a database newer than the app', async () => {
    const { db, raw } = makeDb();
    raw.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1};`);
    await expect(runMigrations(db)).rejects.toThrow(/newer than this app supports/);
  });

  it('v12 adds the diary_name table for names (0.9.0)', async () => {
    const { db, raw } = makeDb();
    await runMigrations(db);
    const cols = raw.prepare("SELECT name FROM pragma_table_info('diary_name')").all().map((r: { name: string }) => r.name);
    expect(cols).toEqual([
      'id', 'diary_id', 'label', 'kind', 'merged_into', 'ciphertext', 'iv', 'crypto_version', 'created_at', 'updated_at',
    ]);
    const indexes = raw.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'diary_name'").all()
      .map((r: { name: string }) => r.name);
    expect(indexes).toContain('idx_diary_name_diary');
  });
});

// Pure data check — no SQLite needed, so it runs on every Node version.
describe('MIGRATIONS', () => {
  it('migration list is strictly sequential starting at 1', () => {
    MIGRATIONS.forEach((m, i) => expect(m.version).toBe(i + 1));
  });
});
