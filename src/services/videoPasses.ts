// ─────────────────────────────────────────────────────────────────────────────
// v0.8.7 — the passes that change what is on disk.
//
// A diary that gains a password has plaintext clips beside it that the lock
// does not cover. They are encrypted in place, immediately. The shape is the
// same in both directions and the order is the whole design:
//
//   1. Record the intent, before doing any of it.
//   2. Encrypt to a temp file, then rename over the original — a crash leaves
//      either the old file or the new one and never half of one.
//   3. Delete the plaintext copies in the external folder, because they are
//      copies of what has just been locked.
//   4. Clear the journal when every file is done, and not before.
//
// Step 1 is what makes step 4 mean anything: an interrupted pass resumes from
// the journal on next start, so a diary reporting itself as locked never has
// plaintext clips sitting beside it for longer than one launch.
// ─────────────────────────────────────────────────────────────────────────────

import type { Journal, JournalOp } from './videoJournal';
import {
  newJournal, pending, markDone, readJournal, writeJournal, clearJournal,
} from './videoJournal';
import {
  isVideoFileStore, listVideos, readVideo, writeVideo, deleteVideo, renameVideo,
  loadCopiesConfig, deleteCopy,
} from './videoStore';
import { isEncryptedFileName, plainNameFor, encryptedNameFor, embedsInBackup } from './videoFiles';
import { getDataKey, encryptBlob, decryptBlob } from './diaryEncryption';

export type PassProgress = { op: JournalOp; total: number; done: number };

/**
 * One file, one direction. Temp file first, rename second.
 *
 * The iv lives on the IndexedDB record rather than in the file, so the record
 * is retargeted in the same step: a file renamed without its record following
 * it is a clip nothing can find, and a record carrying the wrong iv is a clip
 * nothing can decrypt.
 */
async function convertOne(
  diaryId: string, name: string, op: 'encrypt' | 'decrypt', dek: CryptoKey,
): Promise<void> {
  const { mediaStorage } = await import('./mediaStorage');
  const bytes = await readVideo(diaryId, name);

  let out: Uint8Array;
  let target: string;
  let newIv: string | undefined;

  if (op === 'encrypt') {
    const enc = await encryptBlob(new Blob([bytes as BlobPart]), dek);
    out = new Uint8Array(await enc.encryptedBlob.arrayBuffer());
    target = encryptedNameFor(name);
    newIv = enc.iv;
  } else {
    const record = await mediaStorage.findByVideoFile(diaryId, name);
    const iv = record?.iv;
    // No record means no iv, which means this file was already unrecoverable
    // before the pass started. Throwing would leave the journal in place and
    // the diary stuck at "interrupted" forever -- and every *other* clip
    // encrypted with it. Skipping loses nothing that was not already lost.
    if (!iv) {
      console.error('[anamnesis/video] no record for', name, '- left encrypted, it has no iv');
      return;
    }
    const plain = await decryptBlob(
      new Blob([bytes as BlobPart]), iv, record?.originalType || 'video/webm', dek,
    );
    out = new Uint8Array(await plain.arrayBuffer());
    target = plainNameFor(name);
  }

  const tmp = `${target}.tmp`;
  await writeVideo(diaryId, tmp, out);
  await renameVideo(diaryId, tmp, target);
  await deleteVideo(diaryId, name).catch(() => {}); // the source, now superseded
  await mediaStorage.retargetVideo(diaryId, name, target, newIv);
}

/** The loop both `runPass` and `resumePass` go through. */
async function work(
  diaryId: string, journal: Journal, dek: CryptoKey,
  onProgress?: (p: PassProgress) => void,
): Promise<void> {
  const op: 'encrypt' | 'decrypt' = journal.op === 'decrypt' ? 'decrypt' : 'encrypt';
  let current = journal;
  for (const name of pending(current)) {
    await convertOne(diaryId, name, op, dek);

    // Only after the file is safely converted: a plaintext copy of a clip that
    // has just been locked is exactly what the lock is meant to prevent.
    if (op === 'encrypt' && current.copiesDir) {
      await deleteCopy(current.copiesDir, plainNameFor(name)).catch(() => {});
    }

    current = markDone(current, name);
    await writeJournal(diaryId, current);
    onProgress?.({ op: current.op, total: current.files.length, done: current.done.length });
  }
  await clearJournal(diaryId);
}

/**
 * Run a pass over every file in a diary's folder that is on the wrong side.
 *
 * Throws if a file fails. That is deliberate: the journal is left in place, so
 * the next start finishes the job, and the panels report the pass as unfinished
 * in the meantime rather than claiming a lock that is not there.
 */
export async function runPass(
  diaryId: string,
  op: 'encrypt' | 'decrypt',
  dek: CryptoKey,
  onProgress?: (p: PassProgress) => void,
): Promise<void> {
  if (!isVideoFileStore()) return;

  const targets = (await listVideos(diaryId))
    .map(f => f.name)
    .filter(n => (op === 'encrypt' ? !isEncryptedFileName(n) : isEncryptedFileName(n)));
  if (!targets.length) { await clearJournal(diaryId); return; }

  const { dir } = loadCopiesConfig();
  const journal = newJournal(op, diaryId, targets, dir);
  await writeJournal(diaryId, journal);      // intent first, always
  onProgress?.({ op, total: targets.length, done: 0 });

  await work(diaryId, journal, dek, onProgress);
}

/**
 * Finish a pass that was interrupted.
 *
 * False, with the journal left in place, when the key is not available: a diary
 * that is still locked cannot be worked on, and dropping the journal would lose
 * the only record that there is work outstanding.
 */
export async function resumePass(diaryId: string): Promise<boolean> {
  if (!isVideoFileStore()) return false;
  const journal = await readJournal(diaryId);
  if (!journal) return false;

  // A migration is resumed by re-running it: it is idempotent, and its journal
  // lists media ids rather than filenames, so `work` cannot drive it. This
  // used to return false, which made the panel's "Finish now" button do
  // nothing at all on the one journal a user is most likely to see.
  if (journal.op === 'migrate') {
    const { mediaStorage } = await import('./mediaStorage');
    const entryIds = new Set((await mediaStorage.listVideoBlobs()).map(m => m.entryId));
    await migrateVideosToDisk(diaryId, entryIds);
    return true;
  }

  const dek = await getDataKey(diaryId);
  if (!dek) return false;
  await work(diaryId, journal, dek);
  return true;
}

/**
 * Write today's IndexedDB clips out to files.
 *
 * Runs on the first launch after the upgrade, per diary, and again on any
 * launch where clips are still in IndexedDB -- a locked diary's clips cannot be
 * decrypted until it is unlocked, so its migration happens then instead.
 *
 * Idempotent: a clip that already has a `videoFile` is not in the list at all.
 * Nothing is dropped from IndexedDB until its file exists and reads back at the
 * right size, which is `writeVideoRecord`'s job and is why the record is only
 * written after it returns.
 */
export async function migrateVideosToDisk(diaryId: string, entryIds: Set<string>): Promise<number> {
  if (!isVideoFileStore()) return 0;
  const { mediaStorage } = await import('./mediaStorage');
  const { writeVideoRecord } = await import('./videoRecords');

  const stale = (await mediaStorage.listVideoBlobs()).filter(m => entryIds.has(m.entryId));
  if (!stale.length) {
    // Nothing to do -- but an earlier run may have been interrupted and left a
    // journal, and a journal nobody clears is a panel that reads "interrupted"
    // for the life of the install.
    await clearJournal(diaryId);
    return 0;
  }

  let journal = newJournal('migrate', diaryId, stale.map(m => m.id), '');
  await writeJournal(diaryId, journal);

  let written = 0;
  for (const item of stale) {
    try {
      const record = await writeVideoRecord(item, diaryId);
      if (!record.videoFile) continue;          // browser build: nothing to do
      await mediaStorage.put(record);            // replaces the blob record
      written += 1;
      journal = markDone(journal, item.id);
      await writeJournal(diaryId, journal);
    } catch (err) {
      // One clip that will not write must not stop the rest, and its record
      // stays exactly as it was, so the next run tries again.
      console.error('[anamnesis/video] migration failed for a clip, left in place', item.id, err);
    }
  }
  await clearJournal(diaryId);
  return written;
}

export type VideoStatus = {
  diaryId: string;
  total: number;
  encrypted: number;
  plain: number;
  bytes: number;
  /** Clips a backup will name rather than carry. */
  oversize: { name: string; size: number }[];
  /** A pass that was started and not finished, or null. */
  unfinished: PassProgress | null;
};

/**
 * What is on disk for one diary.
 *
 * Counted from the files every time, never from a stored "finished" flag. A
 * pass that was interrupted would otherwise show as complete, and an
 * interruption is the whole reason the journal exists. This is the same rule
 * the export screen follows: nothing reports success for work that was not
 * done.
 */
export async function videoStatus(diaryId: string): Promise<VideoStatus> {
  const empty: VideoStatus = {
    diaryId, total: 0, encrypted: 0, plain: 0, bytes: 0, oversize: [], unfinished: null,
  };
  if (!isVideoFileStore()) return empty;

  const listed = await listVideos(diaryId).catch(() => [] as { name: string; size: number }[]);
  const journal = await readJournal(diaryId);

  return {
    diaryId,
    total: listed.length,
    encrypted: listed.filter(f => isEncryptedFileName(f.name)).length,
    plain: listed.filter(f => !isEncryptedFileName(f.name)).length,
    bytes: listed.reduce((n, f) => n + f.size, 0),
    oversize: listed.filter(f => !embedsInBackup(f.size)),
    unfinished: journal
      ? { op: journal.op, total: journal.files.length, done: journal.done.length }
      : null,
  };
}

/**
 * The two things a diary needs done at startup, in order.
 *
 * Resuming comes first: an interrupted encrypt pass is a diary with plaintext
 * clips beside a lock, and finishing that matters more than anything else here.
 *
 * Both are silent. This is housekeeping, not something to interrupt writing
 * for, and both are no-ops once they have run successfully.
 */
export async function runVideoStartup(diaryId: string, entryIds: Set<string>): Promise<void> {
  if (!isVideoFileStore()) return;
  try { await resumePass(diaryId); }
  catch (err) { console.error('[anamnesis/video] resume failed, journal kept', err); }
  try { await migrateVideosToDisk(diaryId, entryIds); }
  catch (err) { console.error('[anamnesis/video] migration failed', err); }
}
