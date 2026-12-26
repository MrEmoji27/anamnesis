// ─────────────────────────────────────────────────────────────────────────────
// v0.8.9 — the four statements that seal and unseal a row.
//
// Kept apart from `db.ts`, which cannot be imported outside the app: it loads
// `@tauri-apps/plugin-sql` and reaches for a Tauri runtime that a test process
// does not have. These four strings are the part most worth checking against a
// real SQLite — a column name that does not exist, or a guard that does not
// guard, is not something a fake table would ever catch — and with no imports
// of their own they can be run against `node:sqlite` directly.
//
// One row per statement, deliberately. tauri-plugin-sql runs on a connection
// pool, so a BEGIN here and a COMMIT there can land on different connections;
// that is the bug that lost data before 0.6.8. Each statement is therefore
// self-contained and auto-committed, which is also exactly the property the
// pass needs: a crash halfway through a batch leaves the rows it reached sealed
// and the rest plain, and the dual read handles both.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Seal one entry: write the payload and empty every column it replaced.
 *
 * `AND ciphertext IS NULL` is what makes this safe to re-run. Without it a
 * second pass over a sealed row would encrypt that row's ALREADY EMPTIED
 * columns on top of the real payload — destroying the entry while reporting
 * success.
 */
export const SEAL_ENTRY_SQL = `UPDATE entry SET
  title = '', content = '', tags = '[]', mood = NULL, summary = NULL,
  document = NULL, document_version = NULL, document_format = NULL,
  content_text = NULL, content_md_backup = NULL,
  ciphertext = ?, iv = ?, crypto_version = ?
  WHERE id = ? AND ciphertext IS NULL`;

/** The same for a voice note: name, inline recording, transcript and segments. */
export const SEAL_NOTE_SQL = `UPDATE audio_note SET
  name = '', audio_url = '', transcript = NULL, segments = NULL,
  ciphertext = ?, iv = ?, crypto_version = ?
  WHERE id = ? AND ciphertext IS NULL`;

/**
 * Put an entry back in the clear and drop its payload.
 *
 * `WHERE ciphertext IS NOT NULL` mirrors the seal guard: a row already in the
 * clear is not touched, so an interrupted removal is resumable by re-running.
 */
export const UNSEAL_ENTRY_SQL = `UPDATE entry SET
  title = ?, content = ?, tags = ?, mood = ?, summary = ?,
  document = ?, document_version = ?, document_format = ?,
  content_text = ?, content_md_backup = ?,
  ciphertext = NULL, iv = NULL, crypto_version = NULL
  WHERE id = ? AND ciphertext IS NOT NULL`;

export const UNSEAL_NOTE_SQL = `UPDATE audio_note SET
  name = ?, audio_url = ?, transcript = ?, segments = ?,
  ciphertext = NULL, iv = NULL, crypto_version = NULL
  WHERE id = ? AND ciphertext IS NOT NULL`;

/** The two the pass walks with. Ordered so a resumed run picks up in place. */
export const NEXT_UNSEALED_ENTRIES_SQL =
  'SELECT * FROM entry WHERE diary_id = ? AND ciphertext IS NULL ORDER BY date ASC LIMIT ?';
export const NEXT_UNSEALED_NOTES_SQL =
  'SELECT * FROM audio_note WHERE diary_id = ? AND ciphertext IS NULL ORDER BY created_at ASC LIMIT ?';
export const NEXT_SEALED_ENTRIES_SQL =
  'SELECT * FROM entry WHERE diary_id = ? AND ciphertext IS NOT NULL ORDER BY date ASC LIMIT ?';
export const NEXT_SEALED_NOTES_SQL =
  'SELECT * FROM audio_note WHERE diary_id = ? AND ciphertext IS NOT NULL ORDER BY created_at ASC LIMIT ?';
