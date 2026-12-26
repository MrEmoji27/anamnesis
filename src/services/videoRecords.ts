// ─────────────────────────────────────────────────────────────────────────────
// v0.8.7 — a recorded clip, on its way to and from a file.
//
// mediaStorage keeps its shape; this is the part that knows a video is not a
// blob any more. Split out because it is the piece with rules worth testing:
// what gets encrypted, what the file is called, and what must be true before an
// IndexedDB record is allowed to point at a file.
// ─────────────────────────────────────────────────────────────────────────────

import type { MediaItem } from '../types';
import {
  videoFileName, shouldEncryptVideo, isEncryptedFileName, embedsInBackup, formatBytes,
} from './videoFiles';
import {
  isVideoFileStore, listVideos, writeVideo, deleteVideo, loadCopiesConfig, copyOut,
  playbackUrl, readVideo,
} from './videoStore';
import { hasEncryption, getDataKey, encryptBlob, decryptBlob } from './diaryEncryption';
import { settingsService } from './settingsService';

/** A record whose bytes are in a file rather than in IndexedDB. Both fields are
 *  required: a filename with no diary cannot be located. */
export function isFileBackedVideo(item: MediaItem): boolean {
  return item.type === 'video' && !!item.videoFile && !!item.videoDiaryId;
}

function videoEncryptWanted(): boolean {
  // The safe direction on any failure is "encrypt": failing open would write
  // plaintext into an otherwise encrypted diary.
  try { return settingsService.load().videoEncrypt !== false; }
  catch { return true; }
}

/**
 * Write a recorded clip to disk and return the record to store.
 *
 * Two refusals, both deliberate:
 *
 * - A diary with a password whose key cannot be reached is **not** written as
 *   plaintext. There is no version of that which is acceptable: the lock would
 *   be reporting protection it is not giving.
 * - The file is read back and its size compared before the record is returned.
 *   A record pointing at a file that is not there, or is short, is worse than a
 *   failed save, because the failure is silent until someone plays it.
 */
export async function writeVideoRecord(item: MediaItem, diaryId: string): Promise<MediaItem> {
  if (!isVideoFileStore() || !(item.blob instanceof Blob)) return item;

  const locked = hasEncryption(diaryId);
  const encrypt = shouldEncryptVideo({ hasPassword: locked, videoEncrypt: videoEncryptWanted() });

  let bytes: Uint8Array;
  let iv: string | undefined;
  let originalType: string | undefined;

  if (encrypt) {
    const dek = await getDataKey(diaryId);
    if (!dek) {
      throw new Error('This diary is locked and its key is not available, so the clip was not saved. Unlock it and try again.');
    }
    const enc = await encryptBlob(item.blob, dek);
    bytes = new Uint8Array(await enc.encryptedBlob.arrayBuffer());
    iv = enc.iv;
    originalType = enc.originalType;
  } else {
    bytes = new Uint8Array(await item.blob.arrayBuffer());
  }

  const existing = new Set((await listVideos(diaryId)).map(f => f.name));
  const filename = videoFileName(new Date(), encrypt, n => existing.has(n));
  await writeVideo(diaryId, filename, bytes);

  const written = (await listVideos(diaryId)).find(f => f.name === filename);
  if (!written || written.size !== bytes.length) {
    await deleteVideo(diaryId, filename).catch(() => {});
    throw new Error('The clip did not verify on disk after writing, so it was not saved.');
  }

  // The copy is a convenience. A drive that has been unplugged must not cost
  // the recording, so this is best effort and never rethrows.
  if (!isEncryptedFileName(filename)) {
    const { dir } = loadCopiesConfig();
    if (dir) {
      await copyOut(diaryId, filename, dir).catch(err => {
        console.error('[anamnesis/video] copy to the external folder failed', err);
      });
    }
  }

  return {
    ...item,
    blob: undefined,
    dataUrl: '',
    videoFile: filename,
    videoDiaryId: diaryId,
    fileSize: bytes.length,
    ...(iv ? { iv, originalType } : {}),
  };
}

/**
 * A URL the <video> element can use.
 *
 * A plain file goes through `convertFileSrc`, so the player streams from disk
 * and nothing is held in memory. An encrypted one is read and decrypted to a
 * blob URL, which does mean the clip is in memory while it plays. That
 * asymmetry is the price of the lock; on screen it should look like nothing
 * more than the encrypted one taking a moment to open.
 *
 * Null rather than a throw: a missing or unreadable clip is a gap the reader
 * already knows how to draw, and one bad record must not take the entry with it.
 */
export async function videoDisplayUrl(item: MediaItem): Promise<string | null> {
  if (!isFileBackedVideo(item)) return null;
  const diaryId = item.videoDiaryId!;
  const filename = item.videoFile!;
  try {
    if (!isEncryptedFileName(filename)) {
      return await playbackUrl(diaryId, filename);
    }
    const dek = await getDataKey(diaryId);
    if (!dek || !item.iv) return null;
    const bytes = await readVideo(diaryId, filename);
    const plain = await decryptBlob(
      new Blob([bytes as BlobPart]), item.iv, item.originalType || 'video/webm', dek,
    );
    return URL.createObjectURL(plain);
  } catch (err) {
    console.error('[anamnesis/video] could not open the clip', filename, err);
    return null;
  }
}

/**
 * Remove the file a record points at.
 *
 * The external copies folder is deliberately untouched. It is the user's
 * folder, they chose where it goes, and silently deleting out of it is not
 * something a backup folder should do. (The one exception is the encrypt pass,
 * which removes plaintext copies of clips it has just locked — that is a
 * privacy obligation rather than tidying, and it lives in videoPasses.)
 *
 * Never throws: deletion runs in loops over many records, and one missing file
 * must not stop the rest.
 */
export async function deleteVideoRecord(item: MediaItem): Promise<void> {
  if (!isFileBackedVideo(item)) return;
  await deleteVideo(item.videoDiaryId!, item.videoFile!).catch(err => {
    console.error('[anamnesis/video] could not delete the clip', item.videoFile, err);
  });
}

export type SkippedVideo = {
  id: string;
  entryId: string;
  filename: string;
  size: number;
  duration?: number;
};

/**
 * A clip's bytes for a backup, or the reason there are none.
 *
 * Over the limit, the embed is **not attempted**. That is the difference
 * between a partial backup and no backup: a JSON.stringify that fails on a
 * several hundred megabyte string does not lose the video, which is safe on
 * disk -- it loses the entire backup, every entry in it included. Attempting it
 * would trade a warned gap for an unwarned total failure.
 */
export async function videoForBackup(
  item: MediaItem,
): Promise<{ dataUrl: string } | { skipped: SkippedVideo }> {
  const filename = item.videoFile!;
  const diaryId = item.videoDiaryId!;
  const size = item.fileSize ?? 0;
  const skip = (): { skipped: SkippedVideo } => ({
    skipped: { id: item.id, entryId: item.entryId, filename, size, duration: item.duration },
  });

  if (!embedsInBackup(size)) return skip();

  try {
    const bytes = await readVideo(diaryId, filename);
    let blob = new Blob([bytes as BlobPart], { type: item.originalType || 'video/webm' });
    if (isEncryptedFileName(filename)) {
      const dek = await getDataKey(diaryId);
      if (!dek || !item.iv) return skip();
      blob = await decryptBlob(blob, item.iv, item.originalType || 'video/webm', dek);
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
    return { dataUrl };
  } catch (err) {
    console.error('[anamnesis/video] could not read a clip for the backup', filename, err);
    return skip();
  }
}

/**
 * The sentence a finished backup adds when it could not carry every clip.
 *
 * Null when it carried them all, so the ordinary case says nothing extra. Names
 * each clip and its size: a gap explained is the same shape as the export
 * path's existing VIDEO_WITHHELD note, and the whole reason the skip is
 * acceptable is that the user is told where the file actually is.
 */
export function describeSkippedVideos(skipped: SkippedVideo[]): string | null {
  if (!skipped.length) return null;
  const list = skipped.map(v => `${v.filename} (${formatBytes(v.size)})`).join(', ');
  const many = skipped.length !== 1;
  return `${skipped.length} clip${many ? 's were' : ' was'} too large to travel inside the backup: `
    + `${list}. ${many ? 'They stay' : 'It stays'} on disk, in your video folder.`;
}
