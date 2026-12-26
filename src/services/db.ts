import Database from '@tauri-apps/plugin-sql';
import type { AudioNote, Diary, DiaryListData, DiaryName, Entry, Expense, ExpenseBudget, RecurringExpense, StorageSnapshot, Todo } from '../types';

import { runMigrations } from '../database/migrations';
import { getDataKey, hasEncryption } from './diaryEncryption';
import { isEncryptedEntryRow } from './entryCrypto';
import { NAME_COLS, NAME_PLACEHOLDER, nameParams, openNameRow, sealNameRows, unsealNameRows } from './nameRows';
import {
  NEXT_SEALED_ENTRIES_SQL,
  NEXT_SEALED_NOTES_SQL,
  NEXT_UNSEALED_ENTRIES_SQL,
  NEXT_UNSEALED_NOTES_SQL,
  SEAL_ENTRY_SQL,
  SEAL_NOTE_SQL,
  UNSEAL_ENTRY_SQL,
  UNSEAL_NOTE_SQL,
} from '../database/sealSql';
import {
  decryptDiary,
  encryptDiary,
  type PassOptions,
  type PassResult,
  type SealPort,
  type SealedUpdate,
  type UnsealPort,
} from './entryEncryptPass';

import {
  mustRefuseWrite,
  openEntryRow,
  openNoteRow,
  partitionWritableEntries,
  partitionWritableNotes,
  sealEntryColumns,
  sealNoteColumns,
} from './entrySealing';

// ─────────────────────────────────────────────────────────────────────────────
// Connection
//
// IMPORTANT: tauri-plugin-sql runs statements on a CONNECTION POOL. Separate
// execute() calls may land on different connections, so manual
// BEGIN/COMMIT across calls is NOT safe (the COMMIT can land on a different
// connection than the BEGIN, leaving writes in a transaction that is never
// committed — this is what caused data loss across app restarts in <= 0.6.7).
// Every write below is therefore a SINGLE self-contained statement, which
// SQLite executes atomically and auto-commits.
// ─────────────────────────────────────────────────────────────────────────────

let _db: Database | null = null;
let _dbInit: Promise<Database> | null = null;

async function getDb(): Promise<Database> {
  if (_db) return _db;
  if (!_dbInit) {
    _dbInit = (async () => {
      const db = await Database.load('sqlite:anamnesis.db');
      try {
        // WAL is persistent (database-level) and far more crash-safe for
        // frequent small writes; busy_timeout avoids spurious SQLITE_BUSY.
        await db.select('PRAGMA journal_mode = WAL;');
        await db.select('PRAGMA busy_timeout = 3000;');
        await db.execute('PRAGMA synchronous = NORMAL;');
      } catch (err) {
        console.warn('[anamnesis/db] PRAGMA setup failed (non-fatal)', err);
      }
      // Versioned, forward-only migrations (PRAGMA user_version). Replaces the
      // old ad-hoc SQL_SCHEMA execution; see src/database/migrations.ts.
      const result = await runMigrations(db);
      if (result.applied.length) {
        console.info('[anamnesis/db] schema migrated:', result.applied.join(', '));
      }
      _db = db; // only publish AFTER schema is ready (was published too early before)
      return db;
    })().catch(err => {
      _dbInit = null; // allow retry on next call
      throw err;
    });
  }
  return _dbInit;
}

// ─────────────────────────────────────────────────────────────────────────────
// Row mapping
// ─────────────────────────────────────────────────────────────────────────────

/**
 * v0.8.9 - the key a diary's rows are sealed under, or null.
 *
 * `getDataKey` without a password returns the DEK only if unlock already put it
 * in the cache. Null therefore means one of two very different things - this
 * diary has no password at all, or it has one and is locked - and the row
 * readers treat them the same way on purpose: without a key, a sealed row is
 * locked and an unsealed row reads normally. Neither case needs to know why.
 */
async function keyFor(diaryId: string): Promise<CryptoKey | null> {
  try {
    return await getDataKey(diaryId);
  } catch (err) {
    console.warn('[anamnesis/db] could not reach the data key for diary', diaryId, err);
    return null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Reads
// ─────────────────────────────────────────────────────────────────────────────

export async function loadSnapshot(diaryId: string): Promise<StorageSnapshot> {
  const db = await getDb();
  const entryRows = await db.select<Record<string, unknown>[]>(
    'SELECT * FROM entry WHERE diary_id = ? ORDER BY date DESC',
    [diaryId],
  );
  const noteRows = await db.select<Record<string, unknown>[]>(
    'SELECT * FROM audio_note WHERE diary_id = ? ORDER BY created_at ASC',
    [diaryId],
  );

  // v0.8.9 - the dual read. Rows the batch pass has already sealed are opened
  // with the diary key; rows it has not reached yet still read from their
  // plaintext columns; sealed rows with no key come back marked `locked` and
  // are refused by the write path. This replaces the `hasEncryption` TODO that
  // sat here from 0.7.10 doing nothing at all.
  const key = await keyFor(diaryId);
  const entries = await Promise.all(entryRows.map(r => openEntryRow(r, key)));
  const audioNotes = await Promise.all(noteRows.map(r => openNoteRow(r, key)));

  return {
    version: 4,
    entries,
    audioNotes,
  };
}

/** How many of a diary's rows are still unsealed. Drives the progress UI. */
export async function countUnsealed(diaryId: string): Promise<{ entries: number; notes: number }> {
  const db = await getDb();
  const [e] = await db.select<{ n: number }[]>(
    'SELECT COUNT(*) AS n FROM entry WHERE diary_id = ? AND ciphertext IS NULL',
    [diaryId],
  );
  const [n] = await db.select<{ n: number }[]>(
    'SELECT COUNT(*) AS n FROM audio_note WHERE diary_id = ? AND ciphertext IS NULL',
    [diaryId],
  );
  return { entries: Number(e?.n ?? 0), notes: Number(n?.n ?? 0) };
}

/** How many are sealed. With `countUnsealed`, this is the whole progress story. */
export async function countSealed(diaryId: string): Promise<{ entries: number; notes: number }> {
  const db = await getDb();
  const [e] = await db.select<{ n: number }[]>(
    'SELECT COUNT(*) AS n FROM entry WHERE diary_id = ? AND ciphertext IS NOT NULL',
    [diaryId],
  );
  const [n] = await db.select<{ n: number }[]>(
    'SELECT COUNT(*) AS n FROM audio_note WHERE diary_id = ? AND ciphertext IS NOT NULL',
    [diaryId],
  );
  return { entries: Number(e?.n ?? 0), notes: Number(n?.n ?? 0) };
}

// ─────────────────────────────────────────────────────────────────────────────
// The encryption pass (0.8.9)
//
// Sealing a diary that was written in the clear. The batching, resume and
// double-seal guard live in `entryEncryptPass.ts` and are tested there; this is
// only the SQL underneath them.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Apply a batch of payloads, one statement at a time.
 *
 * The statements themselves live in `../database/sealSql` (with the reasoning
 * for their guards) so they can be run against a real SQLite outside the app.
 * `rowsAffected` is what the pass counts, and it is the guard's answer too: a
 * row that was already sealed reports zero.
 */
async function applySeals(sql: string, updates: SealedUpdate[]): Promise<number> {
  const db = await getDb();
  let changed = 0;
  for (const u of updates) {
    const res = await db.execute(sql, [u.ciphertext, u.iv, u.cryptoVersion, u.id]) as { rowsAffected?: number };
    changed += res?.rowsAffected ?? 0;
  }
  return changed;
}

export const sqlSealPort: SealPort = {
  async nextUnsealedEntries(diaryId, limit) {
    const db = await getDb();
    return db.select<Record<string, unknown>[]>(
      NEXT_UNSEALED_ENTRIES_SQL,
      [diaryId, limit],
    );
  },
  async nextUnsealedNotes(diaryId, limit) {
    const db = await getDb();
    return db.select<Record<string, unknown>[]>(
      NEXT_UNSEALED_NOTES_SQL,
      [diaryId, limit],
    );
  },
  sealEntries: (updates) => applySeals(SEAL_ENTRY_SQL, updates),
  sealNotes: (updates) => applySeals(SEAL_NOTE_SQL, updates),
  countUnsealed,
};

/** Putting rows back in the clear. Guard reasoning in `../database/sealSql`. */
export const sqlUnsealPort: UnsealPort = {
  async nextSealedEntries(diaryId, limit) {
    const db = await getDb();
    return db.select<Record<string, unknown>[]>(
      NEXT_SEALED_ENTRIES_SQL,
      [diaryId, limit],
    );
  },
  async nextSealedNotes(diaryId, limit) {
    const db = await getDb();
    return db.select<Record<string, unknown>[]>(
      NEXT_SEALED_NOTES_SQL,
      [diaryId, limit],
    );
  },
  async unsealEntries(updates) {
    const db = await getDb();
    let changed = 0;
    for (const { id, columns: c } of updates) {
      const res = await db.execute(UNSEAL_ENTRY_SQL, [
        c.title, c.content, c.tags, c.mood, c.summary,
        c.document, c.documentVersion, c.documentFormat,
        c.contentText, c.contentMdBackup, id,
      ]) as { rowsAffected?: number };
      changed += res?.rowsAffected ?? 0;
    }
    return changed;
  },
  async unsealNotes(updates) {
    const db = await getDb();
    let changed = 0;
    for (const { id, columns: c } of updates) {
      const res = await db.execute(UNSEAL_NOTE_SQL, [
        c.name, c.audioUrl, c.transcript, c.segments, id,
      ]) as { rowsAffected?: number };
      changed += res?.rowsAffected ?? 0;
    }
    return changed;
  },
  countSealed,
};

/**
 * Put every sealed row in one diary back in the clear, with a key handed in.
 *
 * The key is a parameter rather than read from the cache because the one caller
 * is password removal, which holds the dying key and must finish this BEFORE
 * clearing the wrap. Once the wrap is gone the key is unrecoverable and a row
 * still sealed is unreadable forever — so this is awaited, not backgrounded,
 * exactly like the video and media decrypt passes beside it.
 */
export async function runDecryptPass(diaryId: string, dyingKey: CryptoKey, opts: PassOptions = {}): Promise<PassResult> {
  // v0.9.0 - the names first, for the same reason: after the wrap is cleared a
  // sealed name is a name nobody can read. A failure here must not stop the
  // entries from being saved, so it is reported and the pass goes on.
  try {
    const names = await unsealNameRows(await getDb(), diaryId, dyingKey);
    if (names.skipped) console.error(`[anamnesis/names] ${names.skipped} name(s) would not open and stay sealed`, diaryId);
  } catch (err) {
    console.error('[anamnesis/names] could not put names back in the clear', err);
  }
  return decryptDiary(diaryId, dyingKey, sqlUnsealPort, opts);
}

/**
 * Seal everything in one diary that is not sealed yet.
 *
 * Returns null when there is no key in memory — which is not a failure, it is
 * the ordinary state of a diary with no password. The caller shows progress,
 * not an error.
 */
export async function runEncryptPass(diaryId: string, opts: PassOptions = {}): Promise<PassResult | null> {
  const key = await keyFor(diaryId);
  if (!key) return null;
  // v0.9.0 - names made before the password was set are sealed with the rest.
  try {
    await sealNameRows(await getDb(), diaryId, key);
  } catch (err) {
    console.error('[anamnesis/names] could not seal names', err);
  }
  return encryptDiary(diaryId, key, sqlSealPort, opts);
}

// ─────────────────────────────────────────────────────────────────────────────
// Low-level writers (single-statement, atomic, auto-committed)
// ─────────────────────────────────────────────────────────────────────────────

const ENTRY_COLS = 'id, diary_id, date, title, content, tags, bookmarked, word_count, mood, summary, document, document_version, document_format, content_text, content_md_backup, icon, cover_media_id, kind, created_at, updated_at, ciphertext, iv, crypto_version';
const ENTRY_PLACEHOLDER = '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';
const NOTE_COLS = 'id, entry_id, diary_id, name, audio_url, duration, transcript, segments, created_at, ciphertext, iv, crypto_version';
const NOTE_PLACEHOLDER = '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';
const ROW_CHUNK = 300; // keeps bound-parameter count well under SQLite limits

async function entryParams(diaryId: string, e: Entry, key: CryptoKey | null): Promise<unknown[]> {
  const c = await sealEntryColumns(e, key);
  return [
    e.id, diaryId, e.date, c.title, c.content,
    c.tags,
    e.bookmarked ? 1 : 0,
    e.wordCount ?? null,
    c.mood,
    c.summary,
    c.document,
    c.documentVersion,
    c.documentFormat,
    c.contentText,
    c.contentMdBackup,
    e.icon ?? null,
    e.coverMediaId ?? null,
    e.kind ?? null,
    e.createdAt,
    e.updatedAt,
    c.ciphertext,
    c.iv,
    c.cryptoVersion,
  ];
}

async function noteParams(diaryId: string, n: AudioNote, key: CryptoKey | null): Promise<unknown[]> {
  const c = await sealNoteColumns(n, key);
  return [
    n.id, n.entryId, diaryId, c.name, c.audioUrl,
    n.duration,
    c.transcript,
    c.segments,
    n.createdAt,
    c.ciphertext,
    c.iv,
    c.cryptoVersion,
  ];
}

/**
 * Upsert entries.
 *
 * Locked entries are skipped, never written. A locked entry's text fields are
 * empty because its ciphertext stayed shut, not because the entry is empty --
 * writing one back replaces a real entry with that blank, permanently. See
 * `entrySealing.ts`.
 */
async function writeEntryRows(diaryId: string, entries: Entry[]): Promise<void> {
  const { writable, lockedIds } = partitionWritableEntries(entries);
  if (lockedIds.length) {
    console.warn('[anamnesis/db] refusing to overwrite locked entries', lockedIds);
  }
  if (!writable.length) return;
  const key = await keyFor(diaryId);
  if (mustRefuseWrite(hasEncryption(diaryId), !!key)) {
    // An entry that never came from the database is not marked `locked`, so the
    // guard above would let it through and strip a sealed row's payload. See
    // `mustRefuseWrite`.
    const err = `refused ${writable.length} entry write(s) to diary ${diaryId}: it is encrypted and its key is not in memory`;
    console.error('[anamnesis/db]', err);
    lastWrite = { at: new Date().toISOString(), ok: false, error: err };
    return;
  }
  const db = await getDb();
  for (let i = 0; i < writable.length; i += ROW_CHUNK) {
    const chunk = writable.slice(i, i + ROW_CHUNK);
    const params = await Promise.all(chunk.map(e => entryParams(diaryId, e, key)));
    await db.execute(
      `INSERT OR REPLACE INTO entry (${ENTRY_COLS}) VALUES ` +
        chunk.map(() => ENTRY_PLACEHOLDER).join(', '),
      params.flat(),
    );
  }
}

async function writeNoteRows(diaryId: string, notes: AudioNote[]): Promise<void> {
  const { writable, lockedIds } = partitionWritableNotes(notes);
  if (lockedIds.length) {
    console.warn('[anamnesis/db] refusing to overwrite locked voice notes', lockedIds);
  }
  if (!writable.length) return;
  const key = await keyFor(diaryId);
  if (mustRefuseWrite(hasEncryption(diaryId), !!key)) {
    const err = `refused ${writable.length} voice note write(s) to diary ${diaryId}: it is encrypted and its key is not in memory`;
    console.error('[anamnesis/db]', err);
    lastWrite = { at: new Date().toISOString(), ok: false, error: err };
    return;
  }
  const db = await getDb();
  for (let i = 0; i < writable.length; i += ROW_CHUNK) {
    const chunk = writable.slice(i, i + ROW_CHUNK);
    const params = await Promise.all(chunk.map(n => noteParams(diaryId, n, key)));
    await db.execute(
      `INSERT OR REPLACE INTO audio_note (${NOTE_COLS}) VALUES ` +
        chunk.map(() => NOTE_PLACEHOLDER).join(', '),
      params.flat(),
    );
  }
}

/** Full "replace" semantics: upsert everything, then delete rows no longer present. */
async function writeEntriesFull(diaryId: string, entries: Entry[]): Promise<void> {
  const db = await getDb();
  await writeEntryRows(diaryId, entries);
  // Every id, INCLUDING the locked ones writeEntryRows just skipped. The delete
  // below removes whatever is not on this list, so leaving a locked entry off it
  // would turn "we could not read this" into "we destroyed this".
  const ids = entries.map(e => e.id);
  if (ids.length === 0) {
    await db.execute('DELETE FROM entry WHERE diary_id = ?', [diaryId]);
  } else if (ids.length <= 30000) {
    await db.execute(
      `DELETE FROM entry WHERE diary_id = ? AND id NOT IN (${ids.map(() => '?').join(',')})`,
      [diaryId, ...ids],
    );
  }
}

async function writeNotesFull(diaryId: string, notes: AudioNote[]): Promise<void> {
  const db = await getDb();
  await writeNoteRows(diaryId, notes);
  const ids = notes.map(n => n.id);
  if (ids.length === 0) {
    await db.execute('DELETE FROM audio_note WHERE diary_id = ?', [diaryId]);
  } else if (ids.length <= 30000) {
    await db.execute(
      `DELETE FROM audio_note WHERE diary_id = ? AND id NOT IN (${ids.map(() => '?').join(',')})`,
      [diaryId, ...ids],
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Write queue
//
// Saves are serialized through a single drain loop so writes can never
// interleave, and rapid keystrokes coalesce (latest state wins) instead of
// piling up one DB write per keypress.
// ─────────────────────────────────────────────────────────────────────────────

type PendingOps = {
  entryUpserts: Map<string, Entry>;
  entriesFull:  Entry[] | null;
  noteUpserts:  Map<string, AudioNote>;
  notesFull:    AudioNote[] | null;
};

const pendingByDiary = new Map<string, PendingOps>();
const pendingNoteDeletes = new Set<string>();
let drainPromise: Promise<void> | null = null;

function getOps(diaryId: string): PendingOps {
  let ops = pendingByDiary.get(diaryId);
  if (!ops) {
    ops = { entryUpserts: new Map(), entriesFull: null, noteUpserts: new Map(), notesFull: null };
    pendingByDiary.set(diaryId, ops);
  }
  return ops;
}

async function drainAll(): Promise<void> {
  while (pendingByDiary.size > 0 || pendingNoteDeletes.size > 0) {
    const work = [...pendingByDiary.entries()];
    pendingByDiary.clear();
    const deletes = [...pendingNoteDeletes];
    pendingNoteDeletes.clear();

    for (const [diaryId, ops] of work) {
      try {
        if (ops.entriesFull)        await writeEntriesFull(diaryId, ops.entriesFull);
        if (ops.entryUpserts.size)  await writeEntryRows(diaryId, [...ops.entryUpserts.values()]);
        if (ops.notesFull)          await writeNotesFull(diaryId, ops.notesFull);
        if (ops.noteUpserts.size)   await writeNoteRows(diaryId, [...ops.noteUpserts.values()]);
        // Read-back-after-write verification (Theme F1): confirm the row we just
        // wrote is actually on disk — catches a silent write/config regression
        // (like the missing SQLite driver) in the act.
        if (ops.entryUpserts.size)        await verifyEntryWriteBack(diaryId, [...ops.entryUpserts.values()]);
        else if (ops.entriesFull?.length) await verifyEntryWriteBack(diaryId, ops.entriesFull);
      } catch (err) {
        lastWrite = {
          at: new Date().toISOString(),
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
        console.error('[anamnesis/db] write failed for diary', diaryId, err);
        throw err;
      }
    }

    if (deletes.length) {
      try {
        const db = await getDb();
        await db.execute(
          `DELETE FROM audio_note WHERE id IN (${deletes.map(() => '?').join(',')})`,
          deletes,
        );
      } catch (err) {
        lastWrite = {
          at: new Date().toISOString(),
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
        console.error('[anamnesis/db] audio note delete failed', err);
        throw err;
      }
    }
  }
}

function kickDrain(): Promise<void> {
  if (!drainPromise) {
    drainPromise = drainAll().finally(() => {
      drainPromise = null;
      // Re-kick if new work arrived in the microtask gap between the drain
      // loop exiting and this callback running (otherwise it would sit in the
      // queue until the next save).
      if (pendingByDiary.size > 0 || pendingNoteDeletes.size > 0) kickDrain();
    });
  }
  return drainPromise;
}

/** Await full quiescence of the write queue. Called before the window closes. */
export async function flushWrites(): Promise<void> {
  while (drainPromise || pendingByDiary.size > 0 || pendingNoteDeletes.size > 0) {
    await kickDrain();
  }
}

/**
 * v0.7.5: checkpoint the WAL into the main database file and truncate
 * it. In WAL mode, committed writes live in the -wal sidecar until a checkpoint
 * folds them into the .db; an unclean exit otherwise leaves a non-empty WAL that
 * is only replayed on next open. Running TRUNCATE after the close-path flush
 * means a cleanly-closed app leaves no unreplayed WAL. No-op if the DB was never
 * opened (nothing to checkpoint); best-effort and never throws into the caller.
 */
export async function checkpointWal(): Promise<void> {
  if (!_db) return;
  try {
    await _db.select('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch (err) {
    console.warn('[anamnesis/db] WAL checkpoint failed (non-fatal)', err);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// v0.7.6 — storage diagnostics & integrity (the "past entries not showing up"
// investigation). These let us SEE whether data is actually in the DB and where,
// instead of guessing. Read-only; safe to call anytime.
// ─────────────────────────────────────────────────────────────────────────────

export type StorageDiagnostics = {
  ok: boolean;
  error: string | null;
  dbPath: string | null;
  journalMode: string | null;
  userVersion: number | null;
  entriesTotal: number;
  entriesByDiary: { diaryId: string; count: number }[];
  audioNotes: number;
  diaries: number;
  lastWriteAt: string | null;
  lastWriteOk: boolean;
  lastWriteError: string | null;
};

/** Best-effort absolute path of the SQLite file (tauri-plugin-sql AppConfig dir). */
async function resolveDbPath(): Promise<string | null> {
  try {
    const { appConfigDir, join } = await import('@tauri-apps/api/path');
    return await join(await appConfigDir(), 'anamnesis.db');
  } catch {
    return null;
  }
}

async function count(db: Database, sql: string, params: unknown[] = []): Promise<number> {
  const rows = await db.select<Array<Record<string, unknown>>>(sql, params);
  return Number((rows?.[0]?.n as number | undefined) ?? 0);
}

export async function getStorageDiagnostics(): Promise<StorageDiagnostics> {
  const out: StorageDiagnostics = {
    ok: false, error: null, dbPath: null, journalMode: null, userVersion: null,
    entriesTotal: 0, entriesByDiary: [], audioNotes: 0, diaries: 0,
    lastWriteAt: null, lastWriteOk: true, lastWriteError: null,
  };
  try {
    const db = await getDb();
    out.dbPath = await resolveDbPath();
    const jm = await db.select<Array<Record<string, unknown>>>('PRAGMA journal_mode;');
    out.journalMode = (jm?.[0]?.journal_mode as string | undefined) ?? null;
    const uv = await db.select<Array<Record<string, unknown>>>('PRAGMA user_version;');
    out.userVersion = Number((uv?.[0]?.user_version as number | undefined) ?? 0);
    out.entriesTotal = await count(db, 'SELECT COUNT(*) AS n FROM entry');
    const byd = await db.select<Array<Record<string, unknown>>>(
      'SELECT diary_id, COUNT(*) AS n FROM entry GROUP BY diary_id ORDER BY n DESC',
    );
    out.entriesByDiary = (byd ?? []).map((r: Record<string, unknown>) => ({ diaryId: r.diary_id as string, count: Number(r.n) }));
    out.audioNotes = await count(db, 'SELECT COUNT(*) AS n FROM audio_note');
    out.diaries = await count(db, 'SELECT COUNT(*) AS n FROM diary');
    out.lastWriteAt = lastWrite.at;
    out.lastWriteOk = lastWrite.ok;
    out.lastWriteError = lastWrite.error;
    out.ok = true;
  } catch (err) {
    out.error = err instanceof Error ? err.message : String(err);
    console.error('[anamnesis/db] getStorageDiagnostics failed', err);
  }
  return out;
}

/** Total entries across ALL diaries (used to detect a diary-id mismatch on load). */
export async function countAllEntries(): Promise<number> {
  try {
    const db = await getDb();
    return await count(db, 'SELECT COUNT(*) AS n FROM entry');
  } catch {
    return 0;
  }
}

/** Every entry id across ALL diaries. IndexedDB media is global (not diary-scoped),
 *  so the media orphan sweep must reconcile against every diary's entries — never
 *  just the active one, or it would delete other diaries' media. */
/**
 * v0.8.9 - which diary an entry belongs to.
 *
 * The half of the media-ownership join that lives in SQLite. `id` is the
 * primary key, so this is a single indexed lookup — it was always available,
 * and mediaStorage guessing instead is what made a second unlocked diary
 * corrupt the first one's images on screen.
 *
 * Null for an entry that no longer exists, which makes its media an orphan
 * rather than something to decrypt with a borrowed key.
 */
export async function diaryIdForEntry(entryId: string): Promise<string | null> {
  if (!entryId) return null;
  // The browser build has no SQLite to ask, and seals nothing at rest. Asking
  // anyway threw, and the voice note it was asked for was never saved.
  if (!('__TAURI_INTERNALS__' in globalThis)) return null;
  const db = await getDb();
  const rows = await db.select<{ diary_id: string }[]>(
    'SELECT diary_id FROM entry WHERE id = ? LIMIT 1',
    [entryId],
  );
  const found = rows?.[0]?.diary_id;
  return found ? String(found) : null;
}

/** v0.8.9 - every audio-note id in one diary. Audio blobs are keyed by note
 *  id and carry no entry reference of their own, so this row is the only thing
 *  that says which diary a voice note belongs to. */
export async function audioNoteIdsForDiary(diaryId: string): Promise<string[]> {
  const db = await getDb();
  const rows = await db.select<{ id: string }[]>(
    'SELECT id FROM audio_note WHERE diary_id = ?',
    [diaryId],
  );
  return (rows ?? []).map(r => String(r.id));
}

/** v0.8.9 - every entry id in one diary, for a per-diary media pass. */
export async function entryIdsForDiary(diaryId: string): Promise<string[]> {
  const db = await getDb();
  const rows = await db.select<{ id: string }[]>(
    'SELECT id FROM entry WHERE diary_id = ?',
    [diaryId],
  );
  return (rows ?? []).map(r => String(r.id));
}

export async function getAllEntryIds(): Promise<string[]> {
  const db = await getDb();
  const rows = await db.select<{ id: string }[]>('SELECT id FROM entry');
  return (rows ?? []).map((r: { id: string }) => String(r.id));
}

// ─────────────────────────────────────────────────────────────────────────────
// v0.7.6 (Theme F1) — read-back-after-write verification
// ─────────────────────────────────────────────────────────────────────────────

export interface LastWriteState { at: string | null; ok: boolean; error: string | null; }
let lastWrite: LastWriteState = { at: null, ok: true, error: null };
export function getLastWrite(): LastWriteState { return { ...lastWrite }; }

/** Re-read the most-recently written entry and confirm it matches what we wrote.
 *  Best-effort; never throws. Updates `lastWrite`, surfaced in Storage health.
 *
 *  v0.8.9: a sealed row's `content` column is empty by design, so comparing it
 *  against the entry in hand would report a read-back mismatch on every save of
 *  an encrypted diary -- the health panel would read as broken precisely when
 *  everything was working. A sealed row is verified by its payload being present
 *  and openable instead, which is the stronger check anyway: it proves the bytes
 *  on disk decrypt back to the words that were saved. */
async function verifyEntryWriteBack(diaryId: string, entries: Entry[]): Promise<void> {
  const writable = entries.filter(e => !e.locked);
  if (!writable.length) return;
  const sample = writable[writable.length - 1];
  try {
    const db = await getDb();
    const rows = await db.select<Array<Record<string, unknown>>>(
      'SELECT content, ciphertext, iv, crypto_version, updated_at FROM entry WHERE id = ? AND diary_id = ? LIMIT 1',
      [sample.id, diaryId],
    );
    const row = rows?.[0];
    if (!row) {
      lastWrite = { at: new Date().toISOString(), ok: false, error: `row ${sample.id} not found immediately after write` };
      return;
    }
    if ((row.updated_at as string) !== sample.updatedAt) {
      lastWrite = { at: new Date().toISOString(), ok: false, error: 'read-back mismatch -- the stored row differs from what was written' };
      return;
    }
    if (isEncryptedEntryRow({ ciphertext: row.ciphertext as string, iv: row.iv as string })) {
      const key = await keyFor(diaryId);
      if (!key) {
        // Sealed on the way in but no key on the way out: something cleared the
        // DEK mid-save. Say so rather than reporting a clean write.
        lastWrite = { at: new Date().toISOString(), ok: false, error: 'wrote a sealed row but the diary key is no longer in memory' };
        return;
      }
      const opened = await openEntryRow({ ...row, id: sample.id, tags: '[]' }, key);
      lastWrite = opened.content === sample.content
        ? { at: new Date().toISOString(), ok: true, error: null }
        : { at: new Date().toISOString(), ok: false, error: 'read-back mismatch -- the sealed row does not decrypt to what was written' };
      return;
    }
    lastWrite = (row.content as string) !== sample.content
      ? { at: new Date().toISOString(), ok: false, error: 'read-back mismatch -- the stored row differs from what was written' }
      : { at: new Date().toISOString(), ok: true, error: null };
  } catch (err) {
    lastWrite = { at: new Date().toISOString(), ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Public write API
// ─────────────────────────────────────────────────────────────────────────────

/** Upsert a single entry (cheap path used on every edit). */
export function saveEntry(diaryId: string, entry: Entry): Promise<void> {
  getOps(diaryId).entryUpserts.set(entry.id, entry);
  return kickDrain();
}

/** Replace the full entry set for a diary (import / restore / clear). */
export function saveEntries(diaryId: string, entries: Entry[]): Promise<void> {
  const ops = getOps(diaryId);
  ops.entriesFull = entries;
  ops.entryUpserts.clear(); // full list supersedes pending single upserts
  return kickDrain();
}

/** Upsert a single audio note. */
export function saveAudioNote(diaryId: string, note: AudioNote): Promise<void> {
  getOps(diaryId).noteUpserts.set(note.id, note);
  return kickDrain();
}

/** Replace the full audio note set for a diary. */
export function saveAudioNotes(diaryId: string, notes: AudioNote[]): Promise<void> {
  const ops = getOps(diaryId);
  ops.notesFull = notes;
  ops.noteUpserts.clear();
  return kickDrain();
}

export function deleteAudioNote(noteId: string): Promise<void> {
  pendingNoteDeletes.add(noteId);
  return kickDrain();
}

// ─────────────────────────────────────────────────────────────────────────────
// Diary list backup (SQLite mirror of the localStorage diary list)
//
// The diary list lives in WebView localStorage, which is origin-scoped and can
// be cleared independently of the SQLite file (e.g. dev server vs installed
// build). Mirroring it into SQLite means entries can never become invisible
// because their diary "disappeared" from localStorage.
// ─────────────────────────────────────────────────────────────────────────────

const DIARIES_KEY = 'anamnesis.diaries';

export async function upsertDiary(d: Diary): Promise<void> {
  const db = await getDb();
  await db.execute(
    `INSERT OR REPLACE INTO diary (id, name, color, password_hash, recovery_verifier, security_questions, wrapped_data_key, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.id, d.name, d.color, d.passwordHash ?? null, d.recoveryVerifier ?? null, d.securityQuestions ?? null, d.wrappedDataKey ? JSON.stringify(d.wrappedDataKey) : null, d.createdAt, d.updatedAt],
  );
}

/** Delete a diary AND all of its data (entries + audio notes were previously orphaned). */
export async function deleteDiary(id: string): Promise<void> {
  const db = await getDb();
  await db.execute('DELETE FROM entry WHERE diary_id = ?', [id]);
  await db.execute('DELETE FROM audio_note WHERE diary_id = ?', [id]);
  await db.execute('DELETE FROM diary WHERE id = ?', [id]);
}

/**
 * Two-way sync between the localStorage diary list and the SQLite mirror:
 * - diaries only in SQLite are restored into localStorage (recovers from
 *   cleared/blank WebView storage);
 * - the merged list is written back to SQLite.
 * When both sides have the same diary, the newer `updatedAt` wins.
 */
export async function ensureDiaryListBackup(): Promise<void> {
  try {
    const db = await getDb();
    const rows = await db.select<Record<string, unknown>[]>(
      'SELECT * FROM diary ORDER BY created_at ASC',
    );
    const dbDiaries: Diary[] = rows.map((r: Record<string, unknown>) => ({
      id:                r.id as string,
      name:              r.name as string,
      color:             (r.color as string) ?? '',
      passwordHash:      (r.password_hash as string | null) ?? null,
      recoveryVerifier:  (r.recovery_verifier as string | null) ?? null,
      securityQuestions: (r.security_questions as string | null) ?? null,
      wrappedDataKey:    r.wrapped_data_key ? (JSON.parse(r.wrapped_data_key as string)) : null,
      createdAt:         r.created_at as string,
      updatedAt:         r.updated_at as string,
    }));

    let list: DiaryListData | null = null;
    try {
      const raw = localStorage.getItem(DIARIES_KEY);
      const parsed = raw ? (JSON.parse(raw) as DiaryListData) : null;
      if (parsed?.version === 1 && Array.isArray(parsed.diaries)) list = parsed;
    } catch { /* treat as missing */ }

    if (!list) {
      list = { version: 1, diaries: [], activeDiaryId: 'default' };
    }

    let changed = false;
    for (const d of dbDiaries) {
      const local = list.diaries.find(x => x.id === d.id);
      if (!local) {
        list.diaries.push(d);
        changed = true;
      } else if ((d.updatedAt ?? '') > (local.updatedAt ?? '')) {
        Object.assign(local, d);
        changed = true;
      }
    }

    if (list.diaries.length && !list.diaries.find(d => d.id === list!.activeDiaryId)) {
      list.activeDiaryId = list.diaries.find(d => d.id === 'default')?.id ?? list.diaries[0].id;
      changed = true;
    }

    if (changed) {
      localStorage.setItem(DIARIES_KEY, JSON.stringify(list));
      console.warn('[anamnesis/db] Diary list repaired from SQLite backup');
    }

    // Mirror the (merged) list back into SQLite.
    for (const d of list.diaries) await upsertDiary(d);
  } catch (err) {
    console.error('[anamnesis/db] ensureDiaryListBackup failed', err);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Todos (0.7.1 — planner tasks & goals)
//
// Low-frequency writes, so these are direct awaited statements rather than the
// keystroke-coalescing queue above. Single statements only (pool caveat).
// ─────────────────────────────────────────────────────────────────────────────

function rowToTodo(row: Record<string, unknown>): Todo {
  return {
    id:               row.id as string,
    diaryId:          row.diary_id as string,
    text:             row.text as string,
    completed:        (row.completed as number) === 1,
    priority:         (row.priority as Todo['priority']) ?? 'low',
    kind:             (row.kind as Todo['kind']) ?? 'task',
    category:         (row.category as string | null) ?? null,
    dueAt:            (row.due_at as string | null) ?? null,
    progress:         (row.progress as number | null) ?? null,
    reminderAt:       (row.reminder_at as string | null) ?? null,
    reminderNotified: (row.reminder_notified as number) === 1,
    createdAt:        row.created_at as string,
    completedAt:      (row.completed_at as string | null) ?? null,
  };
}

const TODO_COLS = 'id, diary_id, text, completed, priority, kind, category, due_at, progress, reminder_at, reminder_notified, created_at, completed_at';
const TODO_PLACEHOLDER = '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';

function todoParams(t: Todo): unknown[] {
  return [
    t.id, t.diaryId, t.text,
    t.completed ? 1 : 0,
    t.priority, t.kind,
    t.category ?? null,
    t.dueAt ?? null,
    t.progress ?? null,
    t.reminderAt ?? null,
    t.reminderNotified ? 1 : 0,
    t.createdAt,
    t.completedAt ?? null,
  ];
}

export async function loadTodos(diaryId: string): Promise<Todo[]> {
  const db = await getDb();
  const rows = await db.select<Record<string, unknown>[]>(
    'SELECT * FROM todo WHERE diary_id = ? ORDER BY created_at ASC',
    [diaryId],
  );
  return rows.map(rowToTodo);
}

export async function upsertTodos(todos: Todo[]): Promise<void> {
  if (!todos.length) return;
  const db = await getDb();
  for (let i = 0; i < todos.length; i += ROW_CHUNK) {
    const chunk = todos.slice(i, i + ROW_CHUNK);
    await db.execute(
      `INSERT OR REPLACE INTO todo (${TODO_COLS}) VALUES ` +
        chunk.map(() => TODO_PLACEHOLDER).join(', '),
      chunk.flatMap(todoParams),
    );
  }
}

export async function deleteTodo(id: string): Promise<void> {
  const db = await getDb();
  await db.execute('DELETE FROM todo WHERE id = ?', [id]);
}

export async function deleteCompletedTodos(diaryId: string): Promise<void> {
  const db = await getDb();
  await db.execute('DELETE FROM todo WHERE diary_id = ? AND completed = 1', [diaryId]);
}

/** Unnotified reminders that are due at or before `nowIso`, across all diaries. */
export async function loadDueReminders(nowIso: string): Promise<Todo[]> {
  const db = await getDb();
  const rows = await db.select<Record<string, unknown>[]>(
    'SELECT * FROM todo WHERE reminder_at IS NOT NULL AND reminder_notified = 0 AND reminder_at <= ?',
    [nowIso],
  );
  return rows.map(rowToTodo);
}

/** Earliest unnotified reminder time across all diaries (null = none pending). */
export async function loadNextReminderTime(): Promise<string | null> {
  const db = await getDb();
  const rows = await db.select<Record<string, unknown>[]>(
    'SELECT MIN(reminder_at) AS next FROM todo WHERE reminder_at IS NOT NULL AND reminder_notified = 0',
  );
  const v = rows?.[0]?.next;
  return typeof v === 'string' && v ? v : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Expenses (0.7.9 — log + budgets + recurring)
//
// Same profile as todos: low-frequency writes, direct awaited single statements.
// ─────────────────────────────────────────────────────────────────────────────

function rowToExpense(row: Record<string, unknown>): Expense {
  return {
    id:          row.id as string,
    diaryId:     row.diary_id as string,
    amount:      Number(row.amount) || 0,
    category:    (row.category as string) || 'other',
    note:        (row.note as string) ?? '',
    date:        row.date as string,
    kind:        (row.kind as string) === 'income' ? 'income' : 'expense', // 0.7.9
    recurringId: (row.recurring_id as string | null) ?? null,
    createdAt:   row.created_at as string,
  };
}

const EXPENSE_COLS = 'id, diary_id, amount, category, note, date, recurring_id, kind, created_at';
const EXPENSE_PLACEHOLDER = '(?, ?, ?, ?, ?, ?, ?, ?, ?)';

function expenseParams(x: Expense): unknown[] {
  return [x.id, x.diaryId, x.amount, x.category, x.note, x.date, x.recurringId ?? null, x.kind, x.createdAt];
}

export async function loadExpenses(diaryId: string): Promise<Expense[]> {
  const db = await getDb();
  const rows = await db.select<Record<string, unknown>[]>(
    'SELECT * FROM expense WHERE diary_id = ? ORDER BY date ASC, created_at ASC',
    [diaryId],
  );
  return rows.map(rowToExpense);
}

export async function upsertExpenses(expenses: Expense[]): Promise<void> {
  if (!expenses.length) return;
  const db = await getDb();
  for (let i = 0; i < expenses.length; i += ROW_CHUNK) {
    const chunk = expenses.slice(i, i + ROW_CHUNK);
    await db.execute(
      `INSERT OR REPLACE INTO expense (${EXPENSE_COLS}) VALUES ` +
        chunk.map(() => EXPENSE_PLACEHOLDER).join(', '),
      chunk.flatMap(expenseParams),
    );
  }
}

export async function deleteExpense(id: string): Promise<void> {
  const db = await getDb();
  await db.execute('DELETE FROM expense WHERE id = ?', [id]);
}

export async function loadExpenseBudgets(diaryId: string): Promise<ExpenseBudget[]> {
  const db = await getDb();
  const rows = await db.select<Record<string, unknown>[]>(
    'SELECT * FROM expense_budget WHERE diary_id = ? ORDER BY category ASC',
    [diaryId],
  );
  return rows.map((r: Record<string, unknown>) => ({
    diaryId:      r.diary_id as string,
    category:     r.category as string,
    monthlyLimit: Number(r.monthly_limit) || 0,
  }));
}

export async function upsertExpenseBudget(b: ExpenseBudget): Promise<void> {
  const db = await getDb();
  await db.execute(
    'INSERT OR REPLACE INTO expense_budget (diary_id, category, monthly_limit) VALUES (?, ?, ?)',
    [b.diaryId, b.category, b.monthlyLimit],
  );
}

export async function deleteExpenseBudget(diaryId: string, category: string): Promise<void> {
  const db = await getDb();
  await db.execute('DELETE FROM expense_budget WHERE diary_id = ? AND category = ?', [diaryId, category]);
}

function rowToRecurring(row: Record<string, unknown>): RecurringExpense {
  return {
    id:          row.id as string,
    diaryId:     row.diary_id as string,
    amount:      Number(row.amount) || 0,
    category:    (row.category as string) || 'other',
    note:        (row.note as string) ?? '',
    dayOfMonth:  Number(row.day_of_month) || 1,
    active:      (row.active as number) === 1,
    lastApplied: (row.last_applied as string | null) ?? null,
    createdAt:   row.created_at as string,
  };
}

export async function loadRecurringExpenses(diaryId: string): Promise<RecurringExpense[]> {
  const db = await getDb();
  const rows = await db.select<Record<string, unknown>[]>(
    'SELECT * FROM expense_recurring WHERE diary_id = ? ORDER BY created_at ASC',
    [diaryId],
  );
  return rows.map(rowToRecurring);
}

export async function upsertRecurringExpense(r: RecurringExpense): Promise<void> {
  const db = await getDb();
  await db.execute(
    'INSERT OR REPLACE INTO expense_recurring (id, diary_id, amount, category, note, day_of_month, active, last_applied, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [r.id, r.diaryId, r.amount, r.category, r.note, r.dayOfMonth, r.active ? 1 : 0, r.lastApplied ?? null, r.createdAt],
  );
}

export async function deleteRecurringExpense(id: string): Promise<void> {
  const db = await getDb();
  await db.execute('DELETE FROM expense_recurring WHERE id = ?', [id]);
}

// ─────────────────────────────────────────────────────────────────────────────
// v0.9.0 - names (diary_name). Sealed like entries when the diary has a key.
// ─────────────────────────────────────────────────────────────────────────────

export async function loadNames(diaryId: string): Promise<DiaryName[]> {
  const db = await getDb();
  const rows = await db.select<Record<string, unknown>[]>(
    'SELECT * FROM diary_name WHERE diary_id = ? ORDER BY created_at ASC',
    [diaryId],
  );
  const key = await keyFor(diaryId);
  return Promise.all(rows.map(r => openNameRow(r, key)));
}

export async function upsertNames(diaryId: string, names: DiaryName[]): Promise<void> {
  const writable = names.filter(n => !n.locked);
  if (!writable.length) return;
  const key = await keyFor(diaryId);
  // Same rule as entries: a name written in the clear to a diary whose key is
  // not in memory would sit readable in a database the user believes is sealed.
  if (mustRefuseWrite(hasEncryption(diaryId), !!key)) {
    throw new Error(`refused ${writable.length} name write(s) to diary ${diaryId}: it is encrypted and its key is not in memory`);
  }
  const db = await getDb();
  for (let i = 0; i < writable.length; i += ROW_CHUNK) {
    const chunk = writable.slice(i, i + ROW_CHUNK);
    const params = await Promise.all(chunk.map(n => nameParams(n, key)));
    await db.execute(
      `INSERT OR REPLACE INTO diary_name (${NAME_COLS}) VALUES ` + chunk.map(() => NAME_PLACEHOLDER).join(', '),
      params.flat(),
    );
  }
}

export async function deleteNames(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const db = await getDb();
  await db.execute(`DELETE FROM diary_name WHERE id IN (${ids.map(() => '?').join(', ')})`, ids);
}

// ─────────────────────────────────────────────────────────────────────────────
// One-time localStorage → SQLite migration
// ─────────────────────────────────────────────────────────────────────────────

export async function migrateFromLocalStorage(): Promise<void> {
  if (localStorage.getItem('anamnesis_migrated') === 'true') return;

  let diaryIds: string[] = ['default'];
  try {
    const raw = localStorage.getItem('anamnesis.diaries');
    if (raw) {
      const parsed = JSON.parse(raw) as { diaries: { id: string }[] };
      diaryIds = parsed.diaries.map(d => d.id);
    }
  } catch { /* keep default */ }

  let allOk = true;
  for (const diaryId of diaryIds) {
    const key = 'anamnesis.data.' + diaryId;
    const raw = localStorage.getItem(key);
    if (!raw) continue;
    try {
      const snap = JSON.parse(raw) as { entries?: Record<string, unknown>[]; audioNotes?: Record<string, unknown>[] };
      const entries = (snap.entries ?? []).map(e => ({
        ...e,
        bookmarked: (e.bookmarked as boolean | undefined) ?? false,
      })) as unknown as Entry[];
      const audioNotes = (snap.audioNotes ?? []) as unknown as AudioNote[];
      // Direct, awaited writes (not the queue) so failures are detected here.
      await writeEntryRows(diaryId, entries);
      await writeNoteRows(diaryId, audioNotes);
    } catch (err) {
      allOk = false;
      console.error('[anamnesis/db] Migration failed for diary', diaryId, err);
      // localStorage data untouched — safe to retry on next launch
    }
  }

  // Only mark done when every diary migrated cleanly (previously the flag was
  // set even after failures, permanently skipping the retry).
  if (allOk) localStorage.setItem('anamnesis_migrated', 'true');
}
