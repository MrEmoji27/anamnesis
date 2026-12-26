import { create } from 'zustand';
import { diaryService } from '../services/diaryService';
import { createStorage } from '../services/storage';
import * as db from '../services/db';
import type { AudioNote, Entry } from '../types';
import { toDateKey } from '../utils/date';
import { htmlToText } from '../document/htmlContent';
import { migrateEntryToHtml as toHtmlEntry, countWordsText } from '../services/entryContent';
import { applyTagRename, applyTagMerge } from '../services/tagOps';
import { buildFullBackup } from '../services/backup';
import { mediaStorage, onMediaChanged, snapshotStorage } from '../services/mediaStorage';
import { isBlankHtml, writtenEntries } from '../services/blankEntries';

const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();

// ── Debounced entry persistence ──────────────────────────────
// State updates stay synchronous; only the storage write is debounced so that
// fast typing doesn't trigger a full persistence write on every keystroke.
// v0.7.5: debounce tightened 400→250 ms. State is already synchronous
// so typing perf is unaffected; this just shortens the window in which an edit
// lives only in memory.
const SAVE_DEBOUNCE_MS = 250;
// v0.7.5: steady-state safety net. While the app sits open with a
// pending edit, a crash/force-quit/power-loss inside the debounce window would
// still lose the last keystrokes. A low-frequency periodic flush hands any
// pending edit to the (durable) SQLite queue, bounding worst-case loss to ~5 s.
const PERIODIC_FLUSH_MS = 5000;
type PendingSave = { storage: ReturnType<typeof createStorage>; entries: Entry[]; changed: Entry };
let pendingSave: PendingSave | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

export function flushEntrySave() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (pendingSave) {
    const p = pendingSave;
    pendingSave = null;
    p.storage.saveEntryChange(p.entries, p.changed);
  }
}

/** True while an edit is debounced in memory and not yet handed to storage. */
export function hasPendingEntrySave(): boolean {
  return pendingSave !== null;
}

/**
 * One tick of the steady-state safety net: if an edit is pending,
 * hand it to the durable write queue and drain the queue. Exported so it can be
 * driven deterministically in tests; in the app it's called on an interval.
 */
export function safetyNetFlushTick(): void {
  if (!pendingSave) return;
  flushEntrySave();
  // v0.7.6 — drain the queue AND checkpoint the WAL so writes land in the main
  // .db file regularly, not only on close (the close handler may not fire in a
  // packaged build / on force-quit). checkpointWal is a no-op on web.
  void db.flushWrites()
    .then(() => db.checkpointWal())
    .catch(err => console.error('[anamnesis] periodic safety-net flush failed', err));
}

// v0.7.5: persist a bulk tag rewrite durably and reversibly. Mirrors
// the pre-restore safety snapshot: serialize the CURRENT diary first so the op
// can be reverted, then full-replace the entries and drain the write queue
// before reporting success. If the snapshot can't be written, the op aborts
// (the error propagates and state is left unchanged).
async function persistTagRewrite(
  diaryId: string,
  prevEntries: Entry[],
  prevAudio: AudioNote[],
  nextEntries: Entry[],
): Promise<void> {
  const diaryName =
    diaryService.loadList().diaries.find(d => d.id === diaryId)?.name ?? 'Diary';
  const snap = await buildFullBackup(diaryId, diaryName, prevEntries, prevAudio);
  await snapshotStorage.put({
    id: crypto.randomUUID(),
    diaryId,
    createdAt: new Date().toISOString(),
    reason: 'pre-tag-edit',
    data: JSON.stringify(snap),
  });
  flushEntrySave();
  createStorage(diaryId).saveEntries(nextEntries);
  await db.flushWrites();
}

function queueEntrySave(storage: ReturnType<typeof createStorage>, entries: Entry[], changed: Entry) {
  // Different entry pending? Flush it first so its changes aren't lost.
  if (pendingSave && pendingSave.changed.id !== changed.id) flushEntrySave();
  pendingSave = { storage, entries, changed };
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flushEntrySave, SAVE_DEBOUNCE_MS);
}

if (typeof window !== 'undefined') {
  // Flush the debounced entry save on every signal that the app may be going
  // away. beforeunload/pagehide cover the browser/web path; the Tauri desktop
  // close path additionally calls flushEntrySave() explicitly from App.tsx
  // (window.onCloseRequested) because a force-destroy may not fire these.
  window.addEventListener('beforeunload', flushEntrySave);
  window.addEventListener('pagehide', flushEntrySave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushEntrySave();
  });

  // Steady-state safety net: only does work when an edit is actually pending,
  // so an idle app is untouched. Flushes the debounced edit into the SQLite
  // queue, then drains the queue to durability. flushWrites is a no-op in the
  // web build (writes go straight to localStorage), so this is desktop-only in
  // practice. Unref'd so it never keeps the process alive.
  const periodic = setInterval(safetyNetFlushTick, PERIODIC_FLUSH_MS);
  (periodic as unknown as { unref?: () => void }).unref?.();
}

function isTauri(): boolean {
  return typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__ !== undefined;
}

/** Which storage backend is active. Desktop should be 'sqlite'; if a packaged
 *  build reports 'localStorage' that itself is a bug (data goes to the wrong
 *  place). Exposed for the Settings → Storage health panel. */
export function storageBackend(): 'sqlite' | 'localStorage' {
  return isTauri() ? 'sqlite' : 'localStorage';
}

type ChronicleState = {
  /** Every row, blank ones too. To count or to show days use `useWrittenEntries`. */
  entries: Entry[];
  audioNotes: AudioNote[];
  /** Entries that have pictures or clips. Null until the media store has answered. */
  mediaEntryIds: ReadonlySet<string> | null;
  selectedDate: string;
  query: string;
  currentDiaryId: string;
  allowEditPastEntries: boolean;
  isLoading: boolean;
  /** v0.7.6 — set when loading from storage FAILED (data is not lost; the read errored). */
  loadError: string | null;
  /** Clear a non-fatal load warning and continue with the current view. */
  dismissLoadError: () => void;

  initStore: (diaryId: string) => Promise<void>;
  setSelectedDate: (date: string) => void;
  setQuery: (query: string) => void;
  setAllowEditPastEntries: (allow: boolean) => void;
  switchDiary: (diaryId: string) => Promise<void>;
  upsertEntry: (date: string, patch: Partial<Pick<Entry, 'title' | 'content' | 'tags' | 'icon' | 'coverMediaId' | 'kind'>>) => void;
  /** v0.7.4 — lazily convert a legacy markdown entry to rich HTML on first open. */
  migrateEntryToHtml: (entryId: string) => void;
  toggleBookmark: (entryId: string) => void;
  addAudioNote: (note: Omit<AudioNote, 'id' | 'createdAt'> & { id?: string }) => void;
  deleteAudioNote: (noteId: string) => void;
  updateAudioNoteTranscript: (noteId: string, transcript: string, segments?: { start: number; end: number; text: string }[] | null) => void;
  renameAudioNote: (noteId: string, name: string) => void;
  getEntryByDate: (date: string) => Entry | undefined;
  getAudioForEntry: (entryId?: string) => AudioNote[];
  getOnThisDayEntries: (dateKey: string) => Entry[];
  getAllTags: () => string[];
  /** v0.7.5 — rename a tag across every entry (snapshot-protected). Returns count changed. */
  renameTag: (from: string, to: string) => Promise<number>;
  /** v0.7.5 — merge source tags into a target across every entry. Returns count changed. */
  mergeTags: (sources: string[], target: string) => Promise<number>;
};

const seedDate       = toDateKey(new Date());
const initialDiaryId = diaryService.getActiveDiaryId();

export const useChronicleStore = create<ChronicleState>((set, get) => ({
  entries:              [],
  audioNotes:           [],
  mediaEntryIds:        null,
  selectedDate:         seedDate,
  query:                '',
  currentDiaryId:       initialDiaryId,
  allowEditPastEntries: false,
  isLoading:            true,
  loadError:            null,

  initStore: async (diaryId: string) => {
    set({ isLoading: true, loadError: null });
    watchMedia();
    if (isTauri()) {
      // The SQLite DB can be briefly locked at startup. A transient read error
      // must NEVER present as an empty diary (that looks like data loss) — retry,
      // and on real failure surface the error instead of overwriting the view
      // with []. The data on disk is untouched either way.
      let lastErr: unknown = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await db.migrateFromLocalStorage();
          await db.ensureDiaryListBackup();
          const snap = await db.loadSnapshot(diaryId);
          // v0.7.6 — if the active diary loads 0 entries, check whether the DB
          // actually holds data under a DIFFERENT diary id (a mismatch, not loss).
          if (snap.entries.length === 0) {
            const total = await db.countAllEntries();
            if (total > 0) {
              console.warn(`[anamnesis] active diary '${diaryId}' loaded 0 entries but the DB holds ${total} — likely a diary mismatch`);
              set({
                entries: snap.entries, audioNotes: snap.audioNotes, isLoading: false,
                loadError: `This diary shows 0 entries, but the database holds ${total} entr${total === 1 ? 'y' : 'ies'} under a different diary. Your data is safe — open Settings → Data → Storage health to see where it is. (If you keep multiple diaries, this can be normal — choose Continue.)`,
              });
              return;
            }
          }
          set({ entries: snap.entries, audioNotes: snap.audioNotes, isLoading: false, loadError: null });
          return;
        } catch (err) {
          lastErr = err;
          console.error(`[anamnesis] initStore attempt ${attempt + 1}/3 failed`, err);
          await new Promise(r => setTimeout(r, 300 * (attempt + 1)));
        }
      }
      const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
      console.error('[anamnesis] initStore failed after 3 attempts — NOT overwriting entries with empty', lastErr);
      set({ isLoading: false, loadError: msg });
      return;
    }
    // Web build: synchronous localStorage read.
    try {
      const snap = createStorage(diaryId).load();
      set({ entries: snap.entries, audioNotes: snap.audioNotes, isLoading: false, loadError: null });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[anamnesis] initStore (web) failed', err);
      set({ isLoading: false, loadError: msg });
    }
  },

  setSelectedDate: (selectedDate) => set({ selectedDate }),
  setQuery:        (query)        => set({ query }),
  setAllowEditPastEntries: (allow) => set({ allowEditPastEntries: allow }),
  dismissLoadError: () => set({ loadError: null }),

  switchDiary: async (diaryId) => {
    flushEntrySave();
    diaryService.setActive(diaryId);
    let entries: Entry[] = [];
    let audioNotes: AudioNote[] = [];
    try {
      if (isTauri()) {
        const snap = await db.loadSnapshot(diaryId);
        entries    = snap.entries;
        audioNotes = snap.audioNotes;
      } else {
        const snap = createStorage(diaryId).load();
        entries    = snap.entries;
        audioNotes = snap.audioNotes;
      }
    } catch (err) {
      console.error('[anamnesis] switchDiary failed', err);
    }
    set({ currentDiaryId: diaryId, entries, audioNotes, selectedDate: toDateKey(new Date()) });
  },

  upsertEntry: (date, patch) => {
    const { allowEditPastEntries, currentDiaryId } = get();
    const todayKey = toDateKey(new Date());
    if (!allowEditPastEntries && date !== todayKey) return;
    // The editor reports its own empty paragraph as an edit when a page opens.
    // That is not writing, and it used to leave a blank entry on every day you
    // looked at.
    const onlyBlankText = Object.keys(patch).length === 1 && patch.content !== undefined && isBlankHtml(patch.content);
    if (onlyBlankText && !get().entries.some(e => e.date === date)) return;
    const storage = createStorage(currentDiaryId);
    set((state) => {
      const existing   = state.entries.find(e => e.date === date);
      const updatedAt  = now();
      // Content from the rich editor is HTML; derive cached plain text + counts.
      const contentChanged = patch.content !== undefined;
      const newContent = patch.content ?? existing?.content ?? '';
      const newText    = contentChanged
        ? htmlToText(newContent)
        : (existing?.contentText ?? htmlToText(newContent));
      const changed: Entry = existing
        ? {
            ...existing, ...patch,
            ...(contentChanged ? {
              documentFormat: 'html' as const,
              contentText: newText,
              wordCount: countWordsText(newText),
            } : {}),
            updatedAt,
          }
        : {
            id:        uid(),
            date,
            title:     patch.title   ?? '',
            content:   patch.content ?? '',
            tags:      patch.tags    ?? [],
            bookmarked: false,
            createdAt: updatedAt,
            updatedAt,
            wordCount: countWordsText(newText),
            mood:      null,
            summary:   null,
            embedding: null,
            documentFormat: 'html',
            contentText: newText,
            contentMdBackup: null,
            icon: patch.icon ?? null,
            coverMediaId: patch.coverMediaId ?? null,
            kind: patch.kind ?? null, // video entries (Labs)
          };
      const entries = existing
        ? state.entries.map(e => (e.date === date ? changed : e))
        : [...state.entries, changed];
      queueEntrySave(storage, entries, changed);
      return { entries };
    });
  },

  migrateEntryToHtml: (entryId) => {
    const { currentDiaryId } = get();
    const storage = createStorage(currentDiaryId);
    set((state) => {
      const existing = state.entries.find(e => e.id === entryId);
      if (!existing || existing.documentFormat === 'html') return state;
      const changed = toHtmlEntry(existing);
      const entries = state.entries.map(e => (e.id === entryId ? changed : e));
      // Persist immediately so the original markdown backup is durable.
      flushEntrySave();
      storage.saveEntryChange(entries, changed);
      return { entries };
    });
  },

  toggleBookmark: (entryId) => {
    const { currentDiaryId } = get();
    const storage = createStorage(currentDiaryId);
    set((state) => {
      let changed: Entry | undefined;
      const entries = state.entries.map(e => {
        if (e.id !== entryId) return e;
        changed = { ...e, bookmarked: !e.bookmarked, updatedAt: now() };
        return changed;
      });
      if (changed) { flushEntrySave(); storage.saveEntryChange(entries, changed); }
      return { entries };
    });
  },

  addAudioNote: (note) => {
    const { currentDiaryId, allowEditPastEntries } = get();
    const storage = createStorage(currentDiaryId);
    set((state) => {
      const entry = state.entries.find(e => e.id === note.entryId);
      if (!entry) return state;
      if (!allowEditPastEntries && entry.date !== toDateKey(new Date())) return state;
      const newNote = { ...note, id: note.id || uid(), createdAt: now() };
      const audioNotes = [...state.audioNotes, newNote];
      storage.saveAudioNoteChange(audioNotes, newNote);
      return { audioNotes };
    });
  },

  deleteAudioNote: (noteId) => {
    const { currentDiaryId, allowEditPastEntries } = get();
    const storage = createStorage(currentDiaryId);
    set((state) => {
      const note  = state.audioNotes.find(n => n.id === noteId);
      const entry = note ? state.entries.find(e => e.id === note.entryId) : undefined;
      if (!entry) return state;
      if (!allowEditPastEntries && entry.date !== toDateKey(new Date())) return state;
      const audioNotes = state.audioNotes.filter(n => n.id !== noteId);
      storage.deleteAudioNoteFromDb(noteId);   // SQLite explicit delete
      storage.saveAudioNotes(audioNotes);       // web localStorage fallback (no-op in Tauri)
      return { audioNotes };
    });
  },

  updateAudioNoteTranscript: (noteId, transcript, segments = null) => {
    const { currentDiaryId } = get();
    const storage = createStorage(currentDiaryId);
    set((state) => {
      let changed: AudioNote | undefined;
      const audioNotes = state.audioNotes.map(n => {
        if (n.id !== noteId) return n;
        changed = { ...n, transcript, segments };
        return changed;
      });
      if (changed) storage.saveAudioNoteChange(audioNotes, changed);
      return { audioNotes };
    });
  },


  renameAudioNote: (noteId, name) => {
    const { currentDiaryId } = get();
    const storage = createStorage(currentDiaryId);
    set((state) => {
      let changed: AudioNote | undefined;
      const audioNotes = state.audioNotes.map(n => {
        if (n.id !== noteId) return n;
        changed = { ...n, name };
        return changed;
      });
      if (changed) storage.saveAudioNoteChange(audioNotes, changed);
      return { audioNotes };
    });
  },

  getEntryByDate:      (dateKey) => get().entries.find(e => e.date === dateKey),
  getAudioForEntry:    (entryId) => get().audioNotes.filter(n => n.entryId === entryId),
  getOnThisDayEntries: (dateKey) => {
    const monthDay = dateKey.slice(5);
    const { entries, audioNotes, mediaEntryIds } = get();
    return writtenEntries(entries, audioNotes, mediaEntryIds).filter(e => e.date.slice(5) === monthDay && e.date !== dateKey);
  },
  getAllTags: () => {
    const set_ = new Set<string>();
    get().entries.forEach(e => e.tags.forEach(t => set_.add(t)));
    return [...set_].sort();
  },

  renameTag: async (from, to) => {
    const { currentDiaryId, entries, audioNotes } = get();
    const { entries: next, changed } = applyTagRename(entries, from, to);
    if (!changed) return 0;
    await persistTagRewrite(currentDiaryId, entries, audioNotes, next);
    set({ entries: next });
    return changed;
  },

  mergeTags: async (sources, target) => {
    const { currentDiaryId, entries, audioNotes } = get();
    const { entries: next, changed } = applyTagMerge(entries, sources, target);
    if (!changed) return 0;
    await persistTagRewrite(currentDiaryId, entries, audioNotes, next);
    set({ entries: next });
    return changed;
  },
}));

/** Keeps `mediaEntryIds` true. Several writes in a row ask once. */
let mediaWatched = false;
function watchMedia(): void {
  if (mediaWatched || typeof window === 'undefined' || typeof indexedDB === 'undefined') return;
  mediaWatched = true;
  let asked = false;
  const ask = () => {
    if (asked) return;
    asked = true;
    setTimeout(() => {
      asked = false;
      mediaStorage.entryIds()
        .then(ids => useChronicleStore.setState({ mediaEntryIds: ids }))
        .catch(err => console.error('[anamnesis] could not list which entries have media', err));
    }, 30);
  };
  onMediaChanged(ask);
  ask();
}
