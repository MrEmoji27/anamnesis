import type { MediaItem } from '../types';
import { hasEncryption, encryptBlob, decryptBlob, isEncryptedMedia } from './diaryEncryption';
import { diaryService } from './diaryService';
import { isVideoFileStore } from './videoStore';
import {
  writeVideoRecord, isFileBackedVideo, videoDisplayUrl, deleteVideoRecord,
  videoForBackup, type SkippedVideo,
} from './videoRecords';

const DB_NAME = 'anamnesis-media';
const DB_VER  = 6;
const STORE   = 'media';
const AUDIO_STORE = 'audio';
const FONTS_STORE = 'fonts';
const SNAPSHOT_STORE = 'snapshots'; // v0.7.0 — pre-restore safety snapshots
const BG_STORE = 'backgrounds';     // v0.8.0 — wallpapers

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const s = db.createObjectStore(STORE, { keyPath: 'id' });
        s.createIndex('entryId', 'entryId', { unique: false });
      }
      if (!db.objectStoreNames.contains(AUDIO_STORE)) {
        db.createObjectStore(AUDIO_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(FONTS_STORE)) {
        db.createObjectStore(FONTS_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
        const snap = db.createObjectStore(SNAPSHOT_STORE, { keyPath: 'id' });
        snap.createIndex('diaryId', 'diaryId', { unique: false });
      }
      if (!db.objectStoreNames.contains(BG_STORE)) {
        db.createObjectStore(BG_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
}

function tx<T>(db: IDBDatabase, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>, storeName = STORE): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeName, mode);
    const s = t.objectStore(storeName);
    const r = fn(s);
    let result!: T;
    let settled = false;
    const fail = (error: unknown) => {
      if (!settled) {
        settled = true;
        reject(error instanceof Error ? error : new Error(String(error ?? 'IndexedDB transaction failed')));
      }
    };
    r.onsuccess = () => { result = r.result; };
    r.onerror = () => fail(r.error);
    t.oncomplete = () => {
      if (!settled) {
        settled = true;
        resolve(result);
        if (mode === 'readwrite' && t.objectStoreNames.contains(STORE)) announceMediaChange();
      }
    };
    t.onerror = () => fail(t.error);
    t.onabort = () => fail(t.error ?? new Error('IndexedDB transaction aborted'));
  });
}

const MEDIA_CHANGED_EVENT = 'anamnesis:media-changed';
function announceMediaChange(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(MEDIA_CHANGED_EVENT));
}
/** Called after a picture or clip is stored, changed or deleted. */
export function onMediaChanged(handler: () => void): () => void {
  window.addEventListener(MEDIA_CHANGED_EVENT, handler);
  return () => window.removeEventListener(MEDIA_CHANGED_EVENT, handler);
}

// ── v0.7.7 — Blob-backed media ───────────────────────────────────────────────
// New media is stored as a Blob (IndexedDB clones Blobs natively) and displayed
// via cheap `URL.createObjectURL` references instead of holding multi-MB base64
// data: URLs in JS memory + the DOM. Legacy records (only a `data:` dataUrl) keep
// working unchanged. Exports/backups take the portable shape (data: URLs, no Blob)
// so nothing downstream has to learn about Blobs.

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload  = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Give a stored record a usable display URL: a session object URL for a
 *  blob-backed record, or its legacy data: URL. The caller revokes object URLs
 *  (blob: prefix) when the item is no longer shown. */
function hydrateForDisplay(item: MediaItem): MediaItem {
  if (item.blob instanceof Blob && (!item.dataUrl || item.dataUrl.startsWith('blob:'))) {
    return { ...item, dataUrl: URL.createObjectURL(item.blob) };
  }
  return item;
}

/** Portable, JSON-safe shape for exports/backups: a real data: URL and no Blob.
 *  (JSON.stringify can't carry a Blob, and blob: URLs are session-only.) */
async function toPortable(item: MediaItem): Promise<MediaItem> {
  if (item.dataUrl && item.dataUrl.startsWith('data:')) {
    return { ...item, blob: undefined };
  }
  if (item.blob instanceof Blob) {
    // If encrypted, decrypt first for portable export
    if (isEncryptedMedia(item)) {
      // Find DEK for the diary
      const diaries = diaryService.loadList().diaries;
      for (const diary of diaries) {
        if (hasEncryption(diary.id)) {
          const { getDataKey } = await import('./diaryEncryption');
          const key = await getDataKey(diary.id);
          if (key) {
            try {
              const decryptedBlob = await decryptBlob(item.blob, item.iv!, item.originalType!, key);
              return { ...item, blob: undefined, dataUrl: await blobToDataUrl(decryptedBlob) };
            } catch (err) {
              console.error('[anamnesis/media] Failed to decrypt media for export', item.id, err);
              // Fall through to return encrypted data (will be unreadable without password)
            }
          }
        }
      }
    }
    return { ...item, blob: undefined, dataUrl: await blobToDataUrl(item.blob) };
  }
  return { ...item, blob: undefined };
}

export const mediaStorage = {
  /** Which entries have pictures or clips. Reads the index only, no blobs. */
  async entryIds(): Promise<Set<string>> {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const ids = new Set<string>();
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).index('entryId')
        .openKeyCursor(null, 'nextunique');
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) { resolve(ids); return; }
        ids.add(String(cursor.key));
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
  },

  /** Display read: object URLs for blob-backed records (memory-cheap), data: URLs
   *  for legacy records. Caller revokes blob: URLs when the entry closes. */
  async getForEntry(entryId: string): Promise<MediaItem[]> {
    const db  = await openDB();
    const idx = db.transaction(STORE, 'readonly').objectStore(STORE).index('entryId');
    const items = await new Promise<MediaItem[]>((resolve, reject) => {
      const req = idx.getAll(entryId);
      req.onsuccess = () => resolve((req.result as MediaItem[]).sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
      req.onerror   = () => reject(req.error);
    });

    /*
     * v0.8.9 - the key belongs to the diary that owns the media, and now we
     * know which that is.
     *
     * This used to walk the diary list and take the key of the *first*
     * unlocked encrypted diary it found, whatever diary these items actually
     * belonged to. With two encrypted diaries unlocked, the second one's
     * images were decrypted with the first one's key: GCM authentication
     * failed, the error was swallowed below, and the picture came back
     * unreadable. The old comments here said "would need entry service" and
     * "For now".
     *
     * The entry service was always SQLite. `entry.diary_id` is one indexed
     * lookup away, and `diaryIdForMedia` prefers a video's own directory over
     * even that. No answer means no decryption — never a borrowed key.
     */
    let dek: CryptoKey | null = null;
    if (items.length > 0) {
      const { diaryIdForMedia } = await import('./mediaOwnership');
      const { diaryIdForEntry } = await import('./db');
      const ownerId = await diaryIdForMedia({ entryId }, diaryIdForEntry);
      if (ownerId && hasEncryption(ownerId)) {
        const { getDataKey } = await import('./diaryEncryption');
        dek = await getDataKey(ownerId);
      }
    }

    const decryptedItems = await Promise.all(items.map(async (item) => {
      if (dek && isEncryptedMedia(item) && item.blob instanceof Blob) {
        try {
          const decryptedBlob = await decryptBlob(item.blob, item.iv!, item.originalType!, dek);
          return { ...item, blob: decryptedBlob };
        } catch (err) {
          console.error('[anamnesis/media] Failed to decrypt media item', item.id, err);
          return item; // Return as-is to avoid data loss
        }
      }
      return item;
    }));

    // v0.8.7 — a file-backed video resolves to a path the player can stream,
    // or to a decrypted blob URL. Everything else keeps the blob path. An
    // empty dataUrl is what reaches the reader's "could not be loaded" branch,
    // so one unreadable clip never takes its entry with it.
    return Promise.all(decryptedItems.map(async item => {
      if (!isFileBackedVideo(item)) return hydrateForDisplay(item);
      const url = await videoDisplayUrl(item);
      return { ...item, dataUrl: url ?? '' };
    }));
  },

  /** v0.8.7 - the portable read, plus the clips it could not carry. A clip over
   *  the embed limit is skipped rather than attempted: the failure mode of
   *  attempting it is losing the whole backup, not just that clip. */
  async getAllPortable(): Promise<{ items: MediaItem[]; videosNotEmbedded: SkippedVideo[] }> {
    const db = await openDB();
    const raw = await new Promise<MediaItem[]>((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      req.onsuccess = () => resolve(req.result as MediaItem[]);
      req.onerror   = () => reject(req.error);
    });

    const items: MediaItem[] = [];
    const videosNotEmbedded: SkippedVideo[] = [];
    for (const item of raw) {
      if (!isFileBackedVideo(item)) { items.push(await toPortable(item)); continue; }
      const out = await videoForBackup(item);
      if ('skipped' in out) { videosNotEmbedded.push(out.skipped); continue; }
      items.push({ ...item, blob: undefined, dataUrl: out.dataUrl });
    }
    return { items, videosNotEmbedded };
  },

  /** Portable read: data: URLs, no Blobs — safe for exports + JSON backups. */
  async getAll(): Promise<MediaItem[]> {
    return (await mediaStorage.getAllPortable()).items;
  },

async put(item: MediaItem): Promise<void> {
    const db = await openDB();

    // v0.8.7 — a video is a file. Everything else keeps the blob path, and so
    // does the browser build, which has nowhere to put a file.
    if (item.type === 'video' && item.blob instanceof Blob && isVideoFileStore()) {
      const diaryId = item.videoDiaryId || diaryService.getActiveDiaryId();
      const written = await writeVideoRecord(item, diaryId);
      await tx(db, 'readwrite', s => s.put(written));
      return;
    }

    // Never persist a session object URL — the Blob is the source of truth.
    let record: MediaItem = item.blob instanceof Blob
      ? { ...item, dataUrl: item.dataUrl?.startsWith('blob:') ? '' : item.dataUrl }
      : item;

    // Encrypt blob if encryption is enabled for the diary.
    //
    // Video is the one type you can opt out of: a clip is orders of magnitude
    // larger than an entry, so encrypting it costs real time and memory on
    // every save and every play. The choice lives in the recorder, next to the
    // explanation of what it means. Everything else is always encrypted when
    // the diary has a key.
    const encryptThis = item.type !== 'video' || videoEncryptionWanted();
    // `encryptThis` is passed INTO the decision rather than gating entry to it:
    // an opted-out clip must still be recognised as a deliberate choice rather
    // than reaching the locked-diary refusal below, and a decision that is only
    // ever handed `true` is a decision nobody can trust later.
    if (item.blob instanceof Blob && record.entryId) {
      /*
       * v0.8.9 - encrypt with the owning diary's key, or not at all.
       *
       * This used to take the first unlocked encrypted diary's key, exactly as
       * the read path did, and its comment said "for now check all encrypted
       * diaries". On the write side that is not a display glitch, it is
       * permanent loss: with unencrypted diary A open and encrypted diary B
       * unlocked, saving a picture to A encrypted it under B's key. A has no
       * password, so nothing in A would ever decrypt it again.
       *
       * The two paths were wrong in the same direction, so they round-tripped
       * by accident. Fixing only the read would have broken that symmetry and
       * turned a latent bug into a visible one, so both move together.
       *
       * A diary we cannot identify gets no encryption. Storing plaintext is
       * recoverable; storing ciphertext under a key nobody can name is not.
       *
       * But a diary we CAN identify, which has a key we simply do not hold
       * right now, is the opposite case and used to fall through this same
       * branch into a plaintext write. The user has a password, believes their
       * pictures are encrypted, and one lands in the clear -- unmarked, and
       * indistinguishable from a blob written before the password existed, so
       * no later pass could ever find it. That now refuses. The decision itself
       * lives in `mediaEncryptDecision` because it is worth testing and this
       * module needs IndexedDB.
       */
      const { diaryIdForMedia } = await import('./mediaOwnership');
      const { diaryIdForEntry } = await import('./db');
      const { getDataKey } = await import('./diaryEncryption');
      const { decideMediaEncryption, MediaKeyUnavailableError } = await import('./mediaEncryptDecision');

      const ownerId = await diaryIdForMedia(
        { entryId: record.entryId, videoDiaryId: record.videoDiaryId },
        diaryIdForEntry,
      );
      const ownerHasKey = !!ownerId && hasEncryption(ownerId);
      const key = ownerHasKey ? await getDataKey(ownerId!) : null;
      const decision = decideMediaEncryption({
        ownerId,
        ownerHasKey,
        keyInMemory: !!key,
        wanted: encryptThis,
      });

      if (decision.action === 'refuse') throw new MediaKeyUnavailableError(decision.reason);
      if (decision.action === 'encrypt' && key) {
        const { encryptedBlob, iv, originalType } = await encryptBlob(item.blob, key);
        record = { ...record, blob: encryptedBlob, iv, originalType };
      }
    }

    await tx(db, 'readwrite', s => s.put(record));
  },

  /** v0.8.7 - video records that still carry a Blob, i.e. have not been written
   *  out to a file yet. Decrypted on the way out when the diary's key is
   *  available, so the migration writes plaintext bytes that writeVideoRecord
   *  then re-encrypts under the same key with a fresh iv.
   *
   *  A clip whose key is not available is left out entirely rather than written
   *  out as ciphertext nobody could name -- the run after that diary is
   *  unlocked picks it up. */
  async listVideoBlobs(): Promise<MediaItem[]> {
    const db = await openDB();
    const all = await new Promise<MediaItem[]>((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      req.onsuccess = () => resolve((req.result as MediaItem[]) ?? []);
      req.onerror   = () => reject(req.error);
    });
    const stale = all.filter(m => m.type === 'video' && m.blob instanceof Blob && !m.videoFile);
    const out: MediaItem[] = [];
    for (const item of stale) {
      if (!isEncryptedMedia(item)) { out.push(item); continue; }
      const diaries = diaryService.loadList().diaries;
      for (const diary of diaries) {
        if (!hasEncryption(diary.id)) continue;
        const { getDataKey } = await import('./diaryEncryption');
        const key = await getDataKey(diary.id);
        if (!key) continue;
        try {
          const blob = await decryptBlob(item.blob!, item.iv!, item.originalType!, key);
          out.push({ ...item, blob, iv: undefined, originalType: undefined });
          break;
        } catch { /* wrong diary's key; try the next */ }
      }
    }
    return out;
  },

  /** v0.8.7 - the record that points at a given file, or null. Media records
   *  key by entryId, so this is a scan; the media store is small enough that a
   *  scan is cheaper than a second index nothing else would use. */
  async findByVideoFile(diaryId: string, filename: string): Promise<MediaItem | null> {
    const db = await openDB();
    const all = await new Promise<MediaItem[]>((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      req.onsuccess = () => resolve((req.result as MediaItem[]) ?? []);
      req.onerror   = () => reject(req.error);
    });
    return all.find(m => m.videoDiaryId === diaryId && m.videoFile === filename) ?? null;
  },

  /** v0.8.7 - a pass renamed the file, so the record follows it. Passing no iv
   *  means the file is now plaintext and the encryption fields go with it. A
   *  record left pointing at the old name is a clip nothing can find. */
  async retargetVideo(diaryId: string, from: string, to: string, iv?: string): Promise<void> {
    const rec = await mediaStorage.findByVideoFile(diaryId, from);
    if (!rec) return;
    const db = await openDB();
    const next: MediaItem = iv
      ? { ...rec, videoFile: to, iv, originalType: rec.originalType || 'video/webm' }
      : { ...rec, videoFile: to, iv: undefined, originalType: undefined };
    await tx(db, 'readwrite', s => s.put(next));
  },

  async updatePosition(id: string, posX: number, posY: number, layoutWidth: number): Promise<void> {
    const db = await openDB();
    const item = await tx(db, 'readonly', s => s.get(id)) as MediaItem;
    if (item) {
      item.posX = posX;
      item.posY = posY;
      item.layoutWidth = layoutWidth;
      await tx(db, 'readwrite', s => s.put(item));
    }
  },

  async updateWrapMode(id: string, wrapMode: any): Promise<void> {
    const db = await openDB();
    const item = await tx(db, 'readonly', s => s.get(id)) as MediaItem;
    if (item) {
      item.wrapMode = wrapMode;
      await tx(db, 'readwrite', s => s.put(item));
    }
  },

  async updateZIndex(id: string, zIndex: number): Promise<void> {
    const db = await openDB();
    const item = await tx(db, 'readonly', s => s.get(id)) as MediaItem;
    if (item) {
      item.zIndex = zIndex;
      await tx(db, 'readwrite', s => s.put(item));
    }
  },

  async delete(id: string): Promise<void> {
    const db = await openDB();
    // v0.8.7 - read the record first, so a file-backed clip's file goes with it.
    const item = await tx<MediaItem | undefined>(db, 'readonly', s => s.get(id));
    if (item) await deleteVideoRecord(item);
    await tx(db, 'readwrite', s => s.delete(id));
  },

  /** v0.8.7 - the stored records for an entry, with nothing resolved: no object
   *  URLs, no decryption, no file reads. `getForEntry` is the display read and
   *  is expensive for video -- it decrypts an encrypted clip in full to hand
   *  back a blob URL. Anything that only needs to know *which* records exist
   *  should come here instead. */
  async listRawForEntry(entryId: string): Promise<MediaItem[]> {
    const db  = await openDB();
    const idx = db.transaction(STORE, 'readonly').objectStore(STORE).index('entryId');
    return new Promise<MediaItem[]>((resolve, reject) => {
      const req = idx.getAll(entryId);
      req.onsuccess = () => resolve((req.result as MediaItem[]) ?? []);
      req.onerror   = () => reject(req.error);
    });
  },

  /**
   * v0.8.9 - decrypt one media record in place, writing the plaintext directly.
   *
   * NOT through `put`. That is the whole point: `put` encrypts whenever the
   * owning diary has a key in memory, and during a password removal the key is
   * still in memory -- so the decrypt pass handed `put` a plaintext blob and
   * `put` dutifully re-encrypted it, with a fresh iv, under the key that was
   * about to be thrown away. The pass reported every image decrypted and left
   * every image unreadable.
   *
   * `audioStorage.decryptInPlace` has always written straight to the store for
   * this reason; this is the same method for the media store, and the images
   * half of `decryptDiaryMedia` now goes through it.
   *
   * The ciphertext markers are dropped in the same write that stores the
   * plaintext, so a record is never plaintext while still claiming an iv.
   * Videos are refused: a clip is a file and belongs to videoPasses, which has
   * its own journal.
   */
  async decryptInPlace(id: string, key: CryptoKey): Promise<'decrypted' | 'skipped'> {
    const db = await openDB();
    const rec = await tx<MediaItem | undefined>(db, 'readonly', s => s.get(id));
    if (!rec || rec.type === 'video') return 'skipped';
    if (!isEncryptedMedia(rec) || !(rec.blob instanceof Blob)) return 'skipped';
    const plain = await decryptBlob(rec.blob, rec.iv!, rec.originalType!, key);
    const { iv: _iv, originalType: _ot, ...rest } = rec;
    await tx(db, 'readwrite', s => s.put({ ...rest, blob: plain }));
    return 'decrypted';
  },

  async deleteForEntry(entryId: string): Promise<void> {
    // Raw, not hydrated: this used to go through getForEntry, which decrypted
    // every encrypted clip in full -- hundreds of megabytes into memory -- to
    // build display URLs that were thrown away one line later. Deleting a file
    // needs its name, nothing more.
    const items = await mediaStorage.listRawForEntry(entryId);
    const db    = await openDB();
    await Promise.all(items.map(async i => {
      await deleteVideoRecord(i);
      await tx(db, 'readwrite', s => s.delete(i.id));
    }));
  },

  async deleteForDiary(entryIds: string[]): Promise<void> {
    if (!entryIds.length) return;
    await Promise.all(entryIds.map(id => mediaStorage.deleteForEntry(id)));
  },

  // ── v0.7.7 — orphan mark-and-sweep ─────────────────────────────────────────
  // Inline-delete keeps the blob (it stays in the strip — undo/paste safe), so
  // editing never orphans media. Orphans arise only when an entry is gone but its
  // media lingered. This reconciles IndexedDB against the live entries.

  /** Lightweight {id, entryId} listing — no blob hydration / base64 conversion. */
  async listMeta(): Promise<{ id: string; entryId: string }[]> {
    const db = await openDB();
    const items = await new Promise<MediaItem[]>((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      req.onsuccess = () => resolve((req.result as MediaItem[]) ?? []);
      req.onerror   = () => reject(req.error);
    });
    return items.map(m => ({ id: m.id, entryId: m.entryId }));
  },

  /** Ids of media whose entryId is not among the live entries — true orphans.
   *  SAFETY: returns [] when validEntryIds is empty, so a failed or partial entry
   *  load can never be mistaken for "every media item is orphaned". */
  async findOrphanIds(validEntryIds: Set<string>): Promise<string[]> {
    if (!validEntryIds || validEntryIds.size === 0) return [];
    const meta = await mediaStorage.listMeta();
    return meta.filter(m => !validEntryIds.has(m.entryId)).map(m => m.id);
  },

  /** Delete orphaned media (see findOrphanIds). Returns the number removed. */
  async sweepOrphans(validEntryIds: Set<string>): Promise<number> {
    const ids = await mediaStorage.findOrphanIds(validEntryIds);
    if (!ids.length) return 0;
    const db = await openDB();
    // v0.8.7 - sequential rather than parallel: each record has to be read
    // before it is dropped, so its file can be removed too.
    for (const id of ids) {
      const item = await tx<MediaItem | undefined>(db, 'readonly', s => s.get(id));
      if (item) await deleteVideoRecord(item);
      await tx(db, 'readwrite', s => s.delete(id));
    }
    return ids.length;
  },
};

export const audioStorage = {
  /** Get audio as Blob for playback. Returns object URL for blob-backed records. */
  async get(id: string): Promise<Blob | null> {
    const db = await openDB();
    const record = await new Promise<{ id: string; blob?: Blob; dataUrl?: string; iv?: string; originalType?: string; diaryId?: string } | null>((resolve, reject) => {
      const t = db.transaction(AUDIO_STORE, 'readonly');
      const r = t.objectStore(AUDIO_STORE).get(id);
      r.onsuccess = () => resolve(r.result ?? null);
      r.onerror = () => reject(r.error);
    });

    if (!record) return null;

    /*
     * An encrypted record either decrypts or returns nothing.
     *
     * v0.8.9: the old code fell through from here to "return record.blob",
     * which handed the caller RAW CIPHERTEXT as if it were a recording. The
     * player got a few hundred kilobytes of noise-shaped bytes and failed in
     * whatever way the codec happened to fail, with nothing saying the diary
     * was simply locked.
     *
     * The loop over diaries is not the guess it looks like: AES-GCM
     * authenticates, so a wrong key throws rather than yielding wrong bytes,
     * and the first key that opens the record is by definition the right one.
     * New records carry their owner (below) so the usual case is one attempt;
     * the loop remains for notes written before that.
     */
    if (record.iv && record.originalType && record.blob instanceof Blob) {
      const { getDataKey } = await import('./diaryEncryption');
      const owner = record.diaryId;
      const candidates = owner
        ? [owner]
        : diaryService.loadList().diaries.map(d => d.id);

      for (const diaryId of candidates) {
        if (!hasEncryption(diaryId)) continue;
        const key = await getDataKey(diaryId);
        if (!key) continue;
        try {
          return await decryptBlob(record.blob, record.iv, record.originalType, key);
        } catch {
          // Wrong diary for this record; try the next. Only worth reporting
          // once every candidate has been exhausted.
        }
      }
      console.warn('[anamnesis/audio] this recording is encrypted and no available key opens it', id);
      return null;
    }

    // Legacy dataUrl or unencrypted blob
    if (record.blob instanceof Blob) return record.blob;
    if (record.dataUrl && record.dataUrl.startsWith('data:')) {
      const res = await fetch(record.dataUrl);
      return res.blob();
    }
    if (record.dataUrl && record.dataUrl.startsWith('blob:')) {
      const res = await fetch(record.dataUrl);
      return res.blob();
    }
    return null;
  },

  /** Get audio as object URL for <audio> element. */
  async getObjectUrl(id: string): Promise<string | null> {
    const blob = await audioStorage.get(id);
    return blob ? URL.createObjectURL(blob) : null;
  },

  /** Store audio as Blob (encrypted if diary has encryption). */
  async put(id: string, dataUrl: string, diaryId?: string): Promise<void> {
    const db = await openDB();

    // Convert dataUrl to Blob
    let blob: Blob;
    if (dataUrl.startsWith('data:')) {
      const res = await fetch(dataUrl);
      blob = await res.blob();
    } else if (dataUrl.startsWith('blob:')) {
      const res = await fetch(dataUrl);
      blob = await res.blob();
    } else {
      throw new Error('Invalid audio data URL');
    }

    let record: { id: string; blob: Blob; dataUrl: string; iv?: string; originalType?: string; diaryId?: string } = {
      id,
      blob,
      dataUrl: '', // Don't store dataUrl for blob-backed records
      // v0.8.9 - the owner travels with the record, so `get` does not have to
      // try every unlocked diary's key to find the one that opens it.
      ...(diaryId ? { diaryId } : {}),
    };

    /*
     * v0.8.9 - encrypt with the owning diary's key, or not at all.
     *
     * Same fix as media.put, and the same reason: this used to take the first
     * unlocked encrypted diary's key whatever diary the note belonged to, so a
     * voice note recorded in an unencrypted diary could be encrypted under
     * another diary's key and never be readable again.
     *
     * Audio has no entryId on the record, so the caller supplies the owner.
     * An unnamed owner is stored in the clear rather than under a key nobody
     * can name.
     */
    {
      /*
       * v0.8.9 - and the same refusal `media.put` got, for the same reason.
       *
       * `if (key) { encrypt }` with no else meant a diary that HAS a password
       * whose key was not in memory stored the recording in the clear. The user
       * has a password, believes their voice notes are encrypted, and one lands
       * readable -- unmarked, and indistinguishable from a note recorded before
       * the password existed, so no later pass could ever find it.
       *
       * `wanted` is true because audio has no opt-out; the video opt-out is the
       * only one, and it belongs to `media.put`.
       */
      const { getDataKey } = await import('./diaryEncryption');
      const { decideMediaEncryption, MediaKeyUnavailableError } = await import('./mediaEncryptDecision');

      const ownerHasKey = !!diaryId && hasEncryption(diaryId);
      const key = ownerHasKey ? await getDataKey(diaryId!) : null;
      const decision = decideMediaEncryption({
        ownerId: diaryId ?? null,
        ownerHasKey,
        keyInMemory: !!key,
        wanted: true,
      });

      if (decision.action === 'refuse') throw new MediaKeyUnavailableError(decision.reason);
      if (decision.action === 'encrypt' && key) {
        const { encryptedBlob, iv, originalType } = await encryptBlob(blob, key);
        record = { ...record, blob: encryptedBlob, iv, originalType };
      }
    }

    await tx(db, 'readwrite', s => s.put(record), AUDIO_STORE);
  },

  /**
   * v0.8.9 - rewrite one audio record as plaintext, using a key that is about
   * to be thrown away.
   *
   * Lives here because the record shape is this module's business. Returns
   * what it did rather than a boolean, so a caller can count skipped
   * separately from decrypted — a note that was never encrypted is not a
   * failure and should not read as one.
   *
   * The ciphertext markers are dropped in the same write that stores the
   * plaintext, so a record is never plaintext while still claiming an iv.
   */
  async decryptInPlace(id: string, key: CryptoKey): Promise<'decrypted' | 'skipped'> {
    const db = await openDB();
    const rec = await tx<{ id: string; blob?: Blob; dataUrl?: string; iv?: string; originalType?: string } | undefined>(
      db, 'readonly', s => s.get(id), AUDIO_STORE,
    );
    if (!rec || !isEncryptedMedia(rec) || !(rec.blob instanceof Blob)) return 'skipped';
    const plain = await decryptBlob(rec.blob, rec.iv!, rec.originalType!, key);
    const { iv: _iv, originalType: _ot, ...rest } = rec;
    await tx(db, 'readwrite', s => s.put({ ...rest, blob: plain }), AUDIO_STORE);
    return 'decrypted';
  },

  async delete(id: string): Promise<void> {
    const db = await openDB();
    await tx(db, 'readwrite', s => s.delete(id), AUDIO_STORE);
  }
};

export type FontRecord = { id: string; name: string; blob?: Blob; dataUrl?: string };

/**
 * v0.8.1 - fonts moved from data URLs to Blobs, matching backgroundStorage.
 *
 * Upgrading lazily on read rather than migrating at boot means an interrupted
 * upgrade leaves the original record untouched. A font is never in a state
 * where it has been removed but not yet rewritten.
 */
export async function blobFromFontRecord(rec: FontRecord): Promise<Blob | null> {
  if (rec.blob instanceof Blob) return rec.blob;
  if (typeof rec.dataUrl !== 'string' || !rec.dataUrl.startsWith('data:')) return null;
  try {
    const res = await fetch(rec.dataUrl);
    return await res.blob();
  } catch {
    // One unreadable font must not take down the boot path that loads them all.
    return null;
  }
}

export const fontStorage = {
  async get(id: string): Promise<Blob | null> {
    const db = await openDB();
    const record = await new Promise<FontRecord | null>((resolve, reject) => {
      const t = db.transaction(FONTS_STORE, 'readonly');
      const s = t.objectStore(FONTS_STORE);
      const r = s.get(id);
      r.onsuccess = () => resolve((r.result as FontRecord) ?? null);
      r.onerror = () => reject(r.error);
    });
    if (!record) return null;
    const blob = await blobFromFontRecord(record);
    if (blob && record.dataUrl) {
      // v0.8.1 lazy upgrade: persist the Blob so the next read skips base64.
      await tx(db, 'readwrite', s => s.put({ id: record.id, name: record.name, blob }), FONTS_STORE);
    }
    return blob;
  },

  async getAll(): Promise<{ id: string; name: string; blob: Blob }[]> {
    const db = await openDB();
    const records = await new Promise<FontRecord[]>((resolve, reject) => {
      const t = db.transaction(FONTS_STORE, 'readonly');
      const s = t.objectStore(FONTS_STORE);
      const r = s.getAll();
      r.onsuccess = () => resolve((r.result as FontRecord[]) ?? []);
      r.onerror = () => reject(r.error);
    });
    const out: { id: string; name: string; blob: Blob }[] = [];
    for (const record of records) {
      const blob = await blobFromFontRecord(record);
      if (!blob) continue; // one unreadable font must not break the boot path
      if (record.dataUrl) {
        // v0.8.1 lazy upgrade: persist the Blob so the next read skips base64.
        await tx(db, 'readwrite', s => s.put({ id: record.id, name: record.name, blob }), FONTS_STORE);
      }
      out.push({ id: record.id, name: record.name, blob });
    }
    return out;
  },

  async put(id: string, name: string, blob: Blob): Promise<void> {
    const db = await openDB();
    await tx(db, 'readwrite', s => s.put({ id, name, blob }), FONTS_STORE);
  },

  async delete(id: string): Promise<void> {
    const db = await openDB();
    await tx(db, 'readwrite', s => s.delete(id), FONTS_STORE);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// Wallpapers (v0.8.0). Mirrors fontStorage, but stores a **Blob**, not
// a data URL: a 2560px photo as base64 is ~33% larger and has to be parsed as a
// string on every read, whereas a Blob becomes an object URL in O(1). The Blob
// also matters for clips — a 20 MB video as base64 would be unusable.
//
// Not encrypted, unlike media/: a wallpaper is app chrome, not diary content —
// it is chosen once in Settings and is shared across every diary, so there is
// no per-diary key to encrypt it under.
// ─────────────────────────────────────────────────────────────────────────────

export type BackgroundRecord = {
  id: string;
  name: string;
  addedAt: string;
  /** 'video' needs a real <video> element; CSS cannot paint one. */
  kind: 'image' | 'video';
  /**
   * 'stored' — the bytes live in `blob`, here in IndexedDB.
   * 'linked' — the file stays wherever the user keeps it and `path` points at
   * it. Nothing is copied, so a 2 GB folder of wallpapers costs nothing, and
   * deleting a linked wallpaper never touches the file on disk.
   */
  source: 'stored' | 'linked';
  /** stored only. For an animated image this is the *original* file —
   *  re-encoding through a canvas would silently flatten it to frame one. */
  blob?: Blob;
  /** linked only. Absolute path; the asset-protocol scope is widened to it at
   *  each launch (the runtime scope is not persisted). */
  path?: string;
  width: number;
  height: number;
  mime?: string;
  /** True for GIF / animated WebP / APNG / any clip. */
  animated?: boolean;
  /** A still frame. For an animated image it is the only way to freeze it; for
   *  a clip it means "still" mode costs no decoder at all. Best-effort on a
   *  linked file, where the canvas may come back tainted. */
  poster?: Blob;
  /** Seconds, video only. */
  duration?: number;
};

/** Read the video-encryption preference without importing settingsService at
 *  module scope, which would tangle storage and settings together. A failure to
 *  read it encrypts, because that is the safe direction. */
function videoEncryptionWanted(): boolean {
  try {
    const raw = localStorage.getItem('anamnesis.settings');
    if (!raw) return true;
    return JSON.parse(raw).videoEncrypt !== false;
  } catch {
    return true;
  }
}

export const backgroundStorage = {
  async get(id: string): Promise<BackgroundRecord | null> {
    const db = await openDB();
    const r = await tx<BackgroundRecord | undefined>(db, 'readonly', s => s.get(id), BG_STORE);
    return r ?? null;
  },

  async list(): Promise<BackgroundRecord[]> {
    const db = await openDB();
    const all = await tx<BackgroundRecord[]>(db, 'readonly', s => s.getAll(), BG_STORE);
    return (all || []).sort((a, b) => a.addedAt.localeCompare(b.addedAt));
  },

  async put(rec: BackgroundRecord): Promise<void> {
    const db = await openDB();
    await tx(db, 'readwrite', s => s.put(rec), BG_STORE);
  },

  async delete(id: string): Promise<void> {
    const db = await openDB();
    await tx(db, 'readwrite', s => s.delete(id), BG_STORE);
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// Pre-restore snapshots (v0.7.0): before any merge or
// replace, the current diary is serialized and stored here, so a restore is
// always reversible. Rotated per diary.
// ─────────────────────────────────────────────────────────────────────────────

export type DiarySnapshot = {
  id: string;
  diaryId: string;
  createdAt: string;
  reason: string;      // e.g. 'pre-restore (merge)'
  data: string;        // serialized FullBackup JSON
};

export const snapshotStorage = {
  async put(snapshot: DiarySnapshot, keepLast = 3): Promise<void> {
    const db = await openDB();
    await tx(db, 'readwrite', s => s.put(snapshot), SNAPSHOT_STORE);
    // Rotate: keep the newest `keepLast` snapshots for this diary.
    const all = await snapshotStorage.list(snapshot.diaryId);
    const excess = all.slice(keepLast);
    for (const old of excess) {
      await snapshotStorage.delete(old.id).catch(() => {});
    }
  },

  /** Newest first. */
  async list(diaryId: string): Promise<DiarySnapshot[]> {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const idx = db.transaction(SNAPSHOT_STORE, 'readonly').objectStore(SNAPSHOT_STORE).index('diaryId');
      const r = idx.getAll(diaryId);
      r.onsuccess = () => resolve(
        (r.result as DiarySnapshot[]).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      );
      r.onerror = () => reject(r.error);
    });
  },

  async get(id: string): Promise<DiarySnapshot | null> {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const r = db.transaction(SNAPSHOT_STORE, 'readonly').objectStore(SNAPSHOT_STORE).get(id);
      r.onsuccess = () => resolve((r.result as DiarySnapshot) ?? null);
      r.onerror = () => reject(r.error);
    });
  },

  async delete(id: string): Promise<void> {
    const db = await openDB();
    await tx(db, 'readwrite', s => s.delete(id), SNAPSHOT_STORE);
  },
};
