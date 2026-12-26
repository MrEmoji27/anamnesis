// ─────────────────────────────────────────────────────────────────────────────
// Versioned, forward-only SQLite schema migrations (v0.7.0)
//
// Rules:
// - The schema version lives in `PRAGMA user_version` (0 = pre-migration DB).
// - Migrations are applied strictly in ascending order; never edit or remove a
//   shipped migration — add a new one.
// - tauri-plugin-sql runs statements on a CONNECTION POOL, so manual
//   BEGIN/COMMIT across execute() calls is NOT safe (see db.ts). Therefore:
//   every statement must be a single self-contained, auto-committed statement,
//   and every statement must be IDEMPOTENT (IF NOT EXISTS etc.) so a crash
//   between a migration's statements and its user_version bump can be
//   recovered by simply re-running the migration.
// ─────────────────────────────────────────────────────────────────────────────

/** Minimal DB surface shared by tauri-plugin-sql and test adapters. */
export interface MigrationDb {
  select<T = unknown>(query: string, bindValues?: unknown[]): Promise<T>;
  execute(query: string, bindValues?: unknown[]): Promise<unknown>;
}

export interface Migration {
  version: number;
  name: string;
  /** Self-contained, idempotent statements (see header comment). */
  statements: string[];
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'baseline',
    // Identical to the pre-0.7.0 implicit schema; IF NOT EXISTS makes this a
    // no-op for existing installs (which sit at user_version 0).
    statements: [
      `CREATE TABLE IF NOT EXISTS entry (
        id         TEXT PRIMARY KEY,
        diary_id   TEXT NOT NULL,
        date       TEXT NOT NULL,
        title      TEXT NOT NULL DEFAULT '',
        content    TEXT NOT NULL DEFAULT '',
        tags       TEXT NOT NULL DEFAULT '[]',
        bookmarked INTEGER NOT NULL DEFAULT 0,
        word_count INTEGER,
        mood       TEXT,
        summary    TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(diary_id, date)
      )`,
      `CREATE TABLE IF NOT EXISTS audio_note (
        id         TEXT PRIMARY KEY,
        entry_id   TEXT NOT NULL,
        diary_id   TEXT NOT NULL,
        name       TEXT NOT NULL DEFAULT '',
        audio_url  TEXT NOT NULL,
        duration   REAL NOT NULL DEFAULT 0,
        transcript TEXT,
        segments   TEXT,
        created_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS diary (
        id            TEXT PRIMARY KEY,
        name          TEXT NOT NULL,
        color         TEXT NOT NULL DEFAULT '',
        password_hash TEXT,
        created_at    TEXT NOT NULL,
        updated_at    TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_audio_note_diary ON audio_note(diary_id)`,
      `CREATE INDEX IF NOT EXISTS idx_audio_note_entry ON audio_note(entry_id)`,
      `CREATE INDEX IF NOT EXISTS idx_entry_diary_date ON entry(diary_id, date)`,
    ],
  },
  {
    version: 2,
    name: 'entry document column (block document model, plan Theme 1)',
    // ALTER TABLE ADD COLUMN has no IF NOT EXISTS in SQLite; the runner
    // tolerates "duplicate column name" so re-runs stay safe.
    statements: [
      `ALTER TABLE entry ADD COLUMN document TEXT`,
      `ALTER TABLE entry ADD COLUMN document_version INTEGER`,
    ],
  },
  {
    version: 3,
    name: 'todos table + diary recovery columns (0.7.1 Themes 1 & 3)',
    statements: [
      // Planner tasks & goals move out of localStorage so they are included in
      // encrypted backups/restore.
      `CREATE TABLE IF NOT EXISTS todo (
        id                TEXT PRIMARY KEY,
        diary_id          TEXT NOT NULL,
        text              TEXT NOT NULL,
        completed         INTEGER NOT NULL DEFAULT 0,
        priority          TEXT NOT NULL DEFAULT 'low',
        kind              TEXT NOT NULL DEFAULT 'task',
        category          TEXT,
        due_at            TEXT,
        progress          INTEGER,
        reminder_at       TEXT,
        reminder_notified INTEGER NOT NULL DEFAULT 0,
        created_at        TEXT NOT NULL,
        completed_at      TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_todo_diary ON todo(diary_id)`,
      `CREATE INDEX IF NOT EXISTS idx_todo_reminder ON todo(reminder_at) WHERE reminder_at IS NOT NULL AND reminder_notified = 0`,
      // Password recovery: recovery-key verifier and
      // security questions (JSON: [{question, answerVerifier}]). Verifier-only —
      // entries are not encrypted with the diary password.
      `ALTER TABLE diary ADD COLUMN recovery_verifier TEXT`,
      `ALTER TABLE diary ADD COLUMN security_questions TEXT`,
    ],
  },
  {
    version: 4,
    name: 'rich-text editor: entry content format, cached text, markdown backup (0.7.4)',
    // The editor overhaul (0.7.4): `content` becomes a rich
    // HTML string. `document_format` marks 'md' (legacy) vs 'html'; `content_text`
    // caches tag-stripped plain text for search/AI indexing; `content_md_backup`
    // retains the original markdown when an entry is lazily migrated to HTML
    // (conversion stays reversible). ALTER TABLE ADD COLUMN has no IF NOT EXISTS —
    // the runner tolerates "duplicate column name" so re-runs after a crash stay safe.
    statements: [
      `ALTER TABLE entry ADD COLUMN document_format TEXT`,
      `ALTER TABLE entry ADD COLUMN content_text TEXT`,
      `ALTER TABLE entry ADD COLUMN content_md_backup TEXT`,
    ],
  },
  {
    version: 5,
    name: 'per-entry page size (paged writing/reading model, 0.7.6)',
    // The page/book model: an entry stays
    // a single HTML document; `page_size` records the size the user chose so
    // pagination by word budget is reproduced at render time and travels with
    // the entry. Additive, nullable (NULL is treated as 'small'); no content is
    // restructured. ALTER TABLE ADD COLUMN has no IF NOT EXISTS — the runner
    // tolerates "duplicate column name" so re-runs after a crash stay safe.
    statements: [
      `ALTER TABLE entry ADD COLUMN page_size TEXT`,
    ],
  },
  {
    version: 6,
    name: 'per-entry page icon + cover image (0.7.6 editor/page seam)',
    // Page identity at the editor/page seam: `icon` is an emoji; `cover_media_id`
    // references a media item already stored for the entry (mediaStorage), so the
    // blob is not duplicated in the row. Additive, nullable; no content change.
    statements: [
      `ALTER TABLE entry ADD COLUMN icon TEXT`,
      `ALTER TABLE entry ADD COLUMN cover_media_id TEXT`,
    ],
  },
  {
    version: 7,
    name: 'expense tracker: log + budgets + recurring (0.7.9)',
    // Mirrors the todo pattern (v3): SQLite so expenses ride in encrypted
    // backups/restore; browser dev uses the expenseService localStorage fallback.
    statements: [
      `CREATE TABLE IF NOT EXISTS expense (
        id           TEXT PRIMARY KEY,
        diary_id     TEXT NOT NULL,
        amount       REAL NOT NULL,
        category     TEXT NOT NULL DEFAULT 'other',
        note         TEXT NOT NULL DEFAULT '',
        date         TEXT NOT NULL,
        recurring_id TEXT,
        kind         TEXT NOT NULL DEFAULT 'expense',
        created_at   TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_expense_diary_date ON expense(diary_id, date)`,
      `CREATE TABLE IF NOT EXISTS expense_budget (
        diary_id      TEXT NOT NULL,
        category      TEXT NOT NULL,
        monthly_limit REAL NOT NULL,
        PRIMARY KEY (diary_id, category)
      )`,
      `CREATE TABLE IF NOT EXISTS expense_recurring (
        id           TEXT PRIMARY KEY,
        diary_id     TEXT NOT NULL,
        amount       REAL NOT NULL,
        category     TEXT NOT NULL DEFAULT 'other',
        note         TEXT NOT NULL DEFAULT '',
        day_of_month INTEGER NOT NULL DEFAULT 1,
        active       INTEGER NOT NULL DEFAULT 1,
        last_applied TEXT,
        created_at   TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_expense_recurring_diary ON expense_recurring(diary_id)`,
    ],
  },
  {
    version: 8,
    name: 'entry kind for video entries (Labs experiment, plan-video-entries v1)',
    // Additive, nullable: NULL/absent = 'text'. A 'video' entry renders a player
    // instead of the editor; its video lives in mediaStorage like any media item.
    // ALTER TABLE ADD COLUMN has no IF NOT EXISTS — the runner tolerates
    // "duplicate column name" so re-runs after a crash stay safe.
    statements: [
      `ALTER TABLE entry ADD COLUMN kind TEXT`,
    ],
  },
  {
    version: 9,
    name: 'expense kind income vs expense (0.7.9 full expense tracker)',
    // Income tracking. Existing rows are spending, so the column defaults to
    // 'expense' (NOT NULL with a constant default is legal for ADD COLUMN).
    // ALTER TABLE ADD COLUMN has no IF NOT EXISTS — the runner tolerates
    // "duplicate column name" so re-runs after a crash stay safe.
    statements: [
      `ALTER TABLE expense ADD COLUMN kind TEXT NOT NULL DEFAULT 'expense'`,
    ],
  },
  {
    version: 10,
    name: 'diary wrapped data key for encryption at rest (0.7.10)',
    // Envelope encryption: the per-diary DEK is wrapped by a KEK derived from
    // the diary password (PBKDF2 → AES-GCM). The wrapped DEK (salt, IV, ciphertext)
    // is stored as JSON in this column. Null when the diary has no password or
    // encryption-at-rest is disabled.
    statements: [
      `ALTER TABLE diary ADD COLUMN wrapped_data_key TEXT`,
    ],
  },
  {
    version: 11,
    name: 'sealed entry + audio note payloads (0.8.9 entry encryption)',
    // Until now a diary password protected the pictures and the voice recordings
    // and did nothing at all for the words: `entry.content` was a plain TEXT
    // column and `audio_note.transcript` was too, so anyone holding the database
    // file could read every entry and every transcribed note.
    //
    // These columns hold one sealed payload per row (see entryCrypto.ts) rather
    // than a ciphertext per field: one iv, one version, and no field-length
    // leakage. The legacy plaintext columns stay in place — the read path is
    // dual (isEncryptedEntryRow decides), so a half-migrated database is
    // readable throughout, and a row is only cleared of plaintext once its
    // sealed payload has been written and read back.
    //
    // What deliberately stays in the clear, because the app sorts and indexes by
    // it without a key: id, diary_id, date, created_at, updated_at, word_count,
    // bookmarked, and a note's entry_id and duration. That is metadata, and the
    // storage disclosure panel says so rather than pretending otherwise.
    statements: [
      `ALTER TABLE entry ADD COLUMN ciphertext TEXT`,
      `ALTER TABLE entry ADD COLUMN iv TEXT`,
      `ALTER TABLE entry ADD COLUMN crypto_version INTEGER`,
      `ALTER TABLE audio_note ADD COLUMN ciphertext TEXT`,
      `ALTER TABLE audio_note ADD COLUMN iv TEXT`,
      `ALTER TABLE audio_note ADD COLUMN crypto_version INTEGER`,
      // The batch pass walks rows that are not yet sealed, one diary at a time,
      // and must resume where it stopped after a quit mid-pass. Without this
      // index that walk is a full scan of every entry in the database on every
      // batch — at the tens-of-GB scale this app now targets, that is the
      // difference between a pass that finishes and one that appears hung.
      `CREATE INDEX IF NOT EXISTS idx_entry_unsealed ON entry(diary_id) WHERE ciphertext IS NULL`,
      `CREATE INDEX IF NOT EXISTS idx_audio_note_unsealed ON audio_note(diary_id) WHERE ciphertext IS NULL`,
    ],
  },
  {
    version: 12,
    name: 'names list for @mentions (0.9.0 links)',
    // The people, places and topics entries mention with "@". Same dual read
    // path as entry and audio_note since v11: a row is either plain (the diary
    // has no password) or one sealed {label, kind, mergedInto} payload with the
    // plain columns left null. What stays readable without the key: that a
    // name exists, which diary it belongs to, and when it was made and changed.
    // Which days mention which name is never stored; it is worked out in
    // memory after unlock.
    statements: [
      `CREATE TABLE IF NOT EXISTS diary_name (
        id             TEXT PRIMARY KEY,
        diary_id       TEXT NOT NULL,
        label          TEXT,
        kind           TEXT,
        merged_into    TEXT,
        ciphertext     TEXT,
        iv             TEXT,
        crypto_version INTEGER,
        created_at     TEXT NOT NULL,
        updated_at     TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_diary_name_diary ON diary_name(diary_id)`,
    ],
  },
];

/** The schema version a fully migrated database is at. */
export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

export async function getUserVersion(db: MigrationDb): Promise<number> {
  const rows = await db.select<Array<Record<string, unknown>>>('PRAGMA user_version;');
  const value = rows?.[0]?.user_version;
  return typeof value === 'number' ? value : Number(value ?? 0) || 0;
}

export interface MigrationResult {
  from: number;
  to: number;
  applied: string[];
}

/**
 * Bring the database up to SCHEMA_VERSION. Forward-only: a database newer
 * than this build is refused rather than mangled.
 */
export async function runMigrations(db: MigrationDb): Promise<MigrationResult> {
  // Defensive: a malformed migration list is a programming error — fail loudly.
  for (let i = 0; i < MIGRATIONS.length; i++) {
    const expected = i === 0 ? 1 : MIGRATIONS[i - 1].version + 1;
    if (MIGRATIONS[i].version !== expected) {
      throw new Error(
        `[anamnesis/migrations] migration list corrupt: expected version ${expected}, got ${MIGRATIONS[i].version} (${MIGRATIONS[i].name})`,
      );
    }
  }

  const from = await getUserVersion(db);
  if (from > SCHEMA_VERSION) {
    throw new Error(
      `[anamnesis/migrations] database schema v${from} is newer than this app supports (v${SCHEMA_VERSION}). ` +
      'Update Anamnesis instead of downgrading.',
    );
  }

  const applied: string[] = [];
  for (const migration of MIGRATIONS) {
    if (migration.version <= from) continue;
    for (const stmt of migration.statements) {
      try {
        await db.execute(stmt + ';');
      } catch (err) {
        // Idempotency escape hatch for ALTER TABLE ADD COLUMN (no IF NOT
        // EXISTS in SQLite): a column that already exists means this
        // statement ran before a crash — safe to continue.
        const msg = err instanceof Error ? err.message : String(err);
        if (!/duplicate column name/i.test(msg)) throw err;
      }
    }
    // Bump only after all statements succeed; statements are idempotent, so a
    // crash before this line is healed by re-running the migration.
    await db.execute(`PRAGMA user_version = ${migration.version};`);
    applied.push(`v${migration.version} ${migration.name}`);
  }

  return { from, to: SCHEMA_VERSION, applied };
}
