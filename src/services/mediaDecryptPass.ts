/**
 * v0.8.9 — decrypt one diary's media back to plaintext.
 *
 * ## Why
 *
 * Removing a diary's password threw its data key away while its images and
 * voice notes stayed encrypted under it. `diaryService` said so in a comment
 * and accepted it as a known loss:
 *
 *   > images and voice notes stored while encryption was on remain unreadable
 *   > after this.
 *
 * The stated reason was that media keys by `entryId`, which "does not say
 * which diary an entry is in". It does: `entry.diary_id` is one indexed lookup
 * away, and `audio_note` carries `diary_id` outright. The mapping was never
 * missing, so neither was the fix.
 *
 * ## Guarantees
 *
 * - **Runs before the wrap is cleared.** Once the wrapped key is gone nothing
 *   can recover it — not even a journal resume — so this must complete while
 *   the key is still in hand. That is the same rule `videoPasses` follows for
 *   the same reason, and it is why this is awaited rather than fired off.
 * - **One bad item never costs the rest.** Every record is attempted on its
 *   own and failures are counted, not thrown. A single unreadable blob must
 *   not strand the other two hundred.
 * - **A record is only rewritten once its plaintext exists.** The decrypted
 *   blob is produced first and written in one `put`; a crash mid-pass leaves
 *   the untouched records still encrypted and still readable with the key,
 *   which is why the caller must not clear the wrap until this returns.
 * - **Nothing is deleted.** The pass rewrites; it never removes.
 */

import { audioNoteIdsForDiary, entryIdsForDiary } from './db';
import { audioStorage, mediaStorage } from './mediaStorage';

export type DecryptPassResult = {
  /** Records that were encrypted and are now plaintext. */
  decrypted: number;
  /** Records that were already plaintext. Nothing to do, not a failure. */
  skipped: number;
  /** Records that could not be decrypted. These keep their ciphertext. */
  failed: number;
  /** Ids of the failures, so the caller can name them rather than say "some". */
  failedIds: string[];
};

const empty = (): DecryptPassResult => ({ decrypted: 0, skipped: 0, failed: 0, failedIds: [] });

/**
 * Decrypt every image, gif and voice note belonging to `diaryId`, using a key
 * that is about to become unreachable.
 *
 * Videos are not touched here: they are files, and `videoPasses` already owns
 * that path with its own journal.
 */
export async function decryptDiaryMedia(
  diaryId: string,
  dyingKey: CryptoKey,
): Promise<DecryptPassResult> {
  const result = empty();
  if (!diaryId) return result;

  // ── Images and gifs, reached through their entries ──
  let entryIds: string[] = [];
  try {
    entryIds = await entryIdsForDiary(diaryId);
  } catch (err) {
    console.error('[anamnesis/media] could not list entries for the decrypt pass', err);
    return result;
  }

  for (const entryId of entryIds) {
    let items;
    try {
      // Raw: no object URLs, no decryption, no file reads. getForEntry would
      // decrypt every clip in full to build display URLs we would throw away.
      items = await mediaStorage.listRawForEntry(entryId);
    } catch (err) {
      console.error('[anamnesis/media] could not list media for entry', entryId, err);
      continue;
    }

    for (const item of items) {
      // A video is a file and belongs to videoPasses, which has a journal.
      if (item.type === 'video') continue;
      try {
        /*
         * v0.8.9 - through `decryptInPlace`, NOT `put`.
         *
         * This used to decrypt the blob here and hand the plaintext to
         * `mediaStorage.put`. `put` encrypts whenever the owning diary has a
         * key in memory, and during a password removal the key is still in
         * memory -- so it re-encrypted the blob, with a fresh iv, under the key
         * about to be thrown away. The pass counted every image as decrypted
         * and left every image unreadable, which is the exact failure it was
         * written to prevent.
         *
         * `decryptInPlace` writes straight to the store, the way the audio half
         * below always has.
         */
        const outcome = await mediaStorage.decryptInPlace(item.id, dyingKey);
        if (outcome === 'decrypted') result.decrypted++;
        else result.skipped++;
      } catch (err) {
        // Counted, not thrown. The record keeps its ciphertext, which is no
        // worse than before this pass existed.
        console.error('[anamnesis/media] decrypt failed for media', item.id, err);
        result.failed++;
        result.failedIds.push(item.id);
      }
    }
  }

  // ── Voice notes, reached through audio_note.diary_id ──
  let noteIds: string[] = [];
  try {
    noteIds = await audioNoteIdsForDiary(diaryId);
  } catch (err) {
    console.error('[anamnesis/media] could not list audio notes for the decrypt pass', err);
    return result;
  }

  for (const noteId of noteIds) {
    try {
      const decrypted = await audioStorage.decryptInPlace(noteId, dyingKey);
      if (decrypted === 'decrypted') result.decrypted++;
      else result.skipped++;
    } catch (err) {
      console.error('[anamnesis/media] decrypt failed for audio', noteId, err);
      result.failed++;
      result.failedIds.push(noteId);
    }
  }

  return result;
}
