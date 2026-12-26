/**
 * v0.8.9 — sealing a diary that was written in the clear.
 *
 * Setting a password on an existing diary used to change what the app *asked*
 * for and nothing about what was on disk. This is the pass that makes it true:
 * it walks the rows that have no payload yet, seals each one, and empties the
 * plaintext columns it replaced.
 *
 * ## Why it is shaped like this
 *
 * **Resumable, because it will be interrupted.** A diary of tens of gigabytes
 * is not sealed between two frames, and the user will quit, sleep the machine,
 * or close to tray halfway through. There is no cursor to persist: `ciphertext
 * IS NULL` *is* the cursor. Every batch is a self-contained write, so stopping
 * at any moment leaves a database where some rows are sealed and some are not —
 * and the dual read (`openEntryRow`) reads both. An interrupted pass costs
 * progress, never data.
 *
 * **Idempotent, because the alternative destroys entries.** Each update carries
 * `AND ciphertext IS NULL`. Without it, sealing a row that is already sealed
 * would encrypt its *emptied* columns and write that over the real payload —
 * the entry would be gone, and the pass would report success. Two passes racing
 * on one diary is not hypothetical: a second unlock while the first is running
 * would do it.
 *
 * **Batched with a yield, because the window has to stay alive.** The pass runs
 * on the UI thread (Web Crypto is available there and the DEK lives there), so
 * it hands control back between batches. That is also what lets the progress
 * animation move rather than freeze at 0% and jump to 100%.
 */
import type { AudioNote, Entry } from '../types';
import {
  openEntryRow,
  openNoteRow,
  sealEntryColumns,
  sealNoteColumns,
  type EntryTextColumns,
  type NoteTextColumns,
} from './entrySealing';

/** How many rows are sealed per batch before yielding to the UI. */
export const BATCH_SIZE = 25;

export type SealedUpdate = {
  id: string;
  ciphertext: string;
  iv: string;
  cryptoVersion: number;
};

/**
 * What the pass needs from the database.
 *
 * A port rather than a direct import so the pass can be tested against real
 * cryptography and a fake table — the batching, the resume and the guard are
 * the parts that can be wrong, and none of them need Tauri to prove.
 */
export type SealPort = {
  /** Rows for this diary with no payload yet, at most `limit`. */
  nextUnsealedEntries(diaryId: string, limit: number): Promise<Record<string, unknown>[]>;
  nextUnsealedNotes(diaryId: string, limit: number): Promise<Record<string, unknown>[]>;
  /** Write payloads and empty the plaintext columns. MUST no-op on a row that
   *  already has a payload, and MUST return how many rows it actually changed. */
  sealEntries(updates: SealedUpdate[]): Promise<number>;
  sealNotes(updates: SealedUpdate[]): Promise<number>;
  /** How much is left, for the progress readout. */
  countUnsealed(diaryId: string): Promise<{ entries: number; notes: number }>;
};

/**
 * What the reverse pass needs.
 *
 * Removing a diary's password throws its wrapped key away, and a sealed row
 * whose key is gone is gone. So the rows have to be written back in the clear
 * while the dying key is still in hand — the same rule the video and media
 * passes already follow, and the reason both of those are awaited before the
 * wrap is cleared rather than run in the background.
 */
export type UnsealPort = {
  nextSealedEntries(diaryId: string, limit: number): Promise<Record<string, unknown>[]>;
  nextSealedNotes(diaryId: string, limit: number): Promise<Record<string, unknown>[]>;
  /** Write plaintext columns back and clear the payload, in one statement. */
  unsealEntries(updates: { id: string; columns: EntryTextColumns }[]): Promise<number>;
  unsealNotes(updates: { id: string; columns: NoteTextColumns }[]): Promise<number>;
  countSealed(diaryId: string): Promise<{ entries: number; notes: number }>;
};

export type PassProgress = {
  /** Rows sealed by this run. */
  done: number;
  /** Rows that needed sealing when the run started. */
  total: number;
  /** Rows this run could not open and therefore refused to touch. */
  skipped: number;
};

export type PassResult = PassProgress & {
  /** True when the run stopped early — cancelled, or the key went away. */
  stopped: boolean;
  /** Ids the pass would not seal, and why it would not. */
  skippedIds: string[];
};

export type PassOptions = {
  onProgress?: (p: PassProgress) => void;
  /** Checked between batches. Returning true stops the run cleanly. */
  shouldStop?: () => boolean;
  /** Hand control back to the browser between batches. */
  yieldTo?: () => Promise<void>;
};

const defaultYield = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/**
 * Seal every unsealed row in one diary.
 *
 * Rows that will not open are counted and left alone. That case is not
 * theoretical: a row sealed under a *previous* password (one whose wrapped key
 * was thrown away) can never be opened again, and re-sealing the empty columns
 * it reads as would replace a lost-but-present entry with a definitely-empty
 * one. Leaving it is the only honest option, and the count is what the UI shows.
 */
export async function encryptDiary(
  diaryId: string,
  key: CryptoKey,
  port: SealPort,
  opts: PassOptions = {},
): Promise<PassResult> {
  const yieldTo = opts.yieldTo ?? defaultYield;
  const start = await port.countUnsealed(diaryId);
  const total = start.entries + start.notes;

  let done = 0;
  const skippedIds: string[] = [];
  /*
   * Two sets, doing two different jobs.
   *
   * `handled` is the dedup that guarantees termination: a row the pass REFUSED
   * still has no payload, so a `ciphertext IS NULL` query hands it back on every
   * turn of the loop, and without this two such rows at the front of the table
   * are an infinite loop that pins a core forever.
   *
   * `stuck` is what the query window has to grow past. Only refused rows keep
   * coming back — a sealed row drops out of the query on its own — so growing
   * the window by `handled` instead would push the LIMIT up by every row the
   * pass has ever touched, asking a hundred-thousand-entry diary for a
   * hundred-thousand-row window to find the twenty-five rows that are left.
   */
  const handled = new Set<string>();
  const stuck = new Set<string>();
  const report = () => opts.onProgress?.({ done, total, skipped: skippedIds.length });
  report();

  // Entries first: they are what the user thinks of as the diary, so the
  // progress bar reaching the end means the words are safe even if the pass is
  // killed during the voice notes that follow.
  for (const kind of ['entries', 'notes'] as const) {
    for (;;) {
      if (opts.shouldStop?.()) {
        return { done, total, skipped: skippedIds.length, stopped: true, skippedIds };
      }

      // Grows past the rows that keep coming back, so they cannot wedge it.
      const limit = BATCH_SIZE + stuck.size;
      const rows = kind === 'entries'
        ? await port.nextUnsealedEntries(diaryId, limit)
        : await port.nextUnsealedNotes(diaryId, limit);
      const fresh = rows.filter(r => !handled.has(r.id as string));
      if (!fresh.length) break;

      const updates: SealedUpdate[] = [];
      for (const row of fresh.slice(0, BATCH_SIZE)) {
        const id = row.id as string;
        handled.add(id);
        try {
          const sealed = kind === 'entries'
            ? await sealOneEntry(row, key)
            : await sealOneNote(row, key);
          if (sealed === ALREADY_SEALED) continue; // nothing to do, nothing wrong
          if (sealed) { updates.push({ id, ...sealed }); continue; }
          skippedIds.push(id);
          stuck.add(id);
        } catch (err) {
          console.error('[anamnesis/encrypt-pass] leaving a row alone', id, err);
          skippedIds.push(id);
          stuck.add(id);
        }
      }

      if (updates.length) {
        done += kind === 'entries'
          ? await port.sealEntries(updates)
          : await port.sealNotes(updates);
      }
      report();
      await yieldTo();
    }
  }

  return { done, total, skipped: skippedIds.length, stopped: false, skippedIds };
}

/**
 * A row that already carries a payload. Distinct from a refusal: nothing is
 * wrong with it, there is simply nothing to do — so it must not inflate the
 * "could not seal" count the UI shows. Reaching one is normal when a second
 * pass starts while a first is still running.
 */
const ALREADY_SEALED = Symbol('already-sealed');

/**
 * Turn one plaintext row into a payload, or refuse.
 *
 * Refusing means returning null, and it happens when the row does not read as
 * an ordinary unsealed row. Sealing something already sealed would encrypt the
 * emptied columns over the top of the real payload.
 */
async function sealOneEntry(row: Record<string, unknown>, key: CryptoKey) {
  if (row.ciphertext) return ALREADY_SEALED;
  const entry: Entry = await openEntryRow(row, null);
  // Unreachable today: `openEntryRow` only marks a row locked when it has a
  // payload, and the line above already returned for those. Kept as a cheap
  // assertion of that coupling — if the locked rule ever widens, this refuses
  // rather than sealing whatever empty fields the new rule produced.
  if (entry.locked) return null;
  const c = await sealEntryColumns(entry, key);
  if (!c.ciphertext || !c.iv) return null;
  return { ciphertext: c.ciphertext, iv: c.iv, cryptoVersion: c.cryptoVersion ?? 1 };
}

async function sealOneNote(row: Record<string, unknown>, key: CryptoKey) {
  if (row.ciphertext) return ALREADY_SEALED;
  const note: AudioNote = await openNoteRow(row, null);
  if (note.locked) return null; // see sealOneEntry

  const c = await sealNoteColumns(note, key);
  if (!c.ciphertext || !c.iv) return null;
  return { ciphertext: c.ciphertext, iv: c.iv, cryptoVersion: c.cryptoVersion ?? 1 };
}

/**
 * Put a diary's rows back in the clear.
 *
 * The inverse of `encryptDiary`, and the reason it has to exist: removing a
 * password clears the wrapped key, and after that a sealed row cannot be opened
 * by anything — not a later unlock, not a recovery key, not a rebuild. The rows
 * have to be rewritten in the clear first, with the dying key, before the wrap
 * goes.
 *
 * A row that will not decrypt keeps its payload. Its id comes back in
 * `skippedIds` so the caller can be loud about it, because the key is about to
 * be destroyed and that row's words go with it. Clearing the payload to make
 * the count look better would replace "unreadable" with "definitely empty".
 */
export async function decryptDiary(
  diaryId: string,
  key: CryptoKey,
  port: UnsealPort,
  opts: PassOptions = {},
): Promise<PassResult> {
  const yieldTo = opts.yieldTo ?? defaultYield;
  const start = await port.countSealed(diaryId);
  const total = start.entries + start.notes;

  let done = 0;
  const skippedIds: string[] = [];
  // Same two jobs as in `encryptDiary`: `handled` terminates the loop, `stuck`
  // sizes the window. Here it is a row that will not DECRYPT that keeps coming
  // back, since it holds its payload and stays in `ciphertext IS NOT NULL`.
  const handled = new Set<string>();
  const stuck = new Set<string>();
  const report = () => opts.onProgress?.({ done, total, skipped: skippedIds.length });
  report();

  for (const kind of ['entries', 'notes'] as const) {
    for (;;) {
      if (opts.shouldStop?.()) {
        return { done, total, skipped: skippedIds.length, stopped: true, skippedIds };
      }

      const limit = BATCH_SIZE + stuck.size;
      const rows = kind === 'entries'
        ? await port.nextSealedEntries(diaryId, limit)
        : await port.nextSealedNotes(diaryId, limit);
      const fresh = rows.filter(r => !handled.has(r.id as string));
      if (!fresh.length) break;

      const entryUpdates: { id: string; columns: EntryTextColumns }[] = [];
      const noteUpdates: { id: string; columns: NoteTextColumns }[] = [];

      for (const row of fresh.slice(0, BATCH_SIZE)) {
        const id = row.id as string;
        handled.add(id);
        try {
          if (kind === 'entries') {
            const entry: Entry = await openEntryRow(row, key);
            if (entry.locked) { skippedIds.push(id); stuck.add(id); continue; }
            entryUpdates.push({ id, columns: await sealEntryColumns(entry, null) });
          } else {
            const note: AudioNote = await openNoteRow(row, key);
            if (note.locked) { skippedIds.push(id); stuck.add(id); continue; }
            noteUpdates.push({ id, columns: await sealNoteColumns(note, null) });
          }
        } catch (err) {
          console.error('[anamnesis/decrypt-pass] leaving a sealed row alone', id, err);
          skippedIds.push(id);
          stuck.add(id);
        }
      }

      if (entryUpdates.length) done += await port.unsealEntries(entryUpdates);
      if (noteUpdates.length) done += await port.unsealNotes(noteUpdates);
      report();
      await yieldTo();
    }
  }

  return { done, total, skipped: skippedIds.length, stopped: false, skippedIds };
}
