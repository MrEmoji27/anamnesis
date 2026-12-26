import type { AudioNote, Entry, StorageSnapshot } from '../types';
import * as db from './db';

const DATA_PREFIX = 'anamnesis.data.';
const LEGACY_KEY  = 'chronicle.v2';

function isTauri(): boolean {
  return typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__ !== undefined;
}

const readJson = <T>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

function trySet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'QuotaExceededError') {
      console.error('[anamnesis] Storage quota exceeded — entry not saved.');
    } else {
      throw err;
    }
  }
}

type LegacySnap = {
  version: 2 | 3 | 4;
  entries: (Omit<Entry, 'bookmarked'> & { bookmarked?: boolean })[];
  audioNotes: AudioNote[];
};

function loadSnapshotSync(diaryId: string): StorageSnapshot {
  const key = DATA_PREFIX + diaryId;
  const raw = readJson<LegacySnap | null>(key, null);
  if (raw && (raw.version === 3 || raw.version === 4)) {
    return {
      version: 4,
      entries: (raw.entries ?? []).map(e => ({ ...e, bookmarked: e.bookmarked ?? false })) as Entry[],
      audioNotes: raw.audioNotes ?? [],
    };
  }
  if (diaryId === 'default') {
    const legacy = readJson<LegacySnap | null>(LEGACY_KEY, null);
    if (legacy?.version === 2 || legacy?.version === 3) {
      return {
        version: 4,
        entries: (legacy.entries ?? []).map(e => ({ ...e, bookmarked: e.bookmarked ?? false })) as Entry[],
        audioNotes: legacy.audioNotes ?? [],
      };
    }
  }
  return { version: 4, entries: [], audioNotes: [] };
}

export function createStorage(diaryId: string) {
  return {
    load(): StorageSnapshot {
      // In Tauri: initStore() handles async SQLite load; this returns empty (store will be populated async).
      // In web:   sync localStorage read as before.
      if (isTauri()) return { version: 4, entries: [], audioNotes: [] };
      return loadSnapshotSync(diaryId);
    },

    /** Full replace of the entry set (import / restore / clear-all). */
    saveEntries(entries: Entry[]) {
      if (isTauri()) {
        db.saveEntries(diaryId, entries).catch(e => console.error('[anamnesis/db] saveEntries failed', e));
      } else {
        const cur = loadSnapshotSync(diaryId);
        trySet(DATA_PREFIX + diaryId, JSON.stringify({ ...cur, entries }));
      }
    },

    /** Cheap path for editing: writes only the changed entry in Tauri. */
    saveEntryChange(allEntries: Entry[], changed: Entry) {
      if (isTauri()) {
        db.saveEntry(diaryId, changed).catch(e => console.error('[anamnesis/db] saveEntry failed', e));
      } else {
        const cur = loadSnapshotSync(diaryId);
        trySet(DATA_PREFIX + diaryId, JSON.stringify({ ...cur, entries: allEntries }));
      }
    },

    /** Full replace of the audio note set. */
    saveAudioNotes(notes: AudioNote[]) {
      if (isTauri()) {
        db.saveAudioNotes(diaryId, notes).catch(e => console.error('[anamnesis/db] saveAudioNotes failed', e));
      } else {
        const cur = loadSnapshotSync(diaryId);
        trySet(DATA_PREFIX + diaryId, JSON.stringify({ ...cur, audioNotes: notes }));
      }
    },

    /** Cheap path: writes only the changed audio note in Tauri. */
    saveAudioNoteChange(allNotes: AudioNote[], changed: AudioNote) {
      if (isTauri()) {
        db.saveAudioNote(diaryId, changed).catch(e => console.error('[anamnesis/db] saveAudioNote failed', e));
      } else {
        const cur = loadSnapshotSync(diaryId);
        trySet(DATA_PREFIX + diaryId, JSON.stringify({ ...cur, audioNotes: allNotes }));
      }
    },

    deleteAudioNoteFromDb(noteId: string) {
      if (isTauri()) {
        db.deleteAudioNote(noteId).catch(e => console.error('[anamnesis/db] deleteAudioNote failed', e));
      }
    },
  };
}

export const storage = createStorage('default');
