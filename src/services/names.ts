// ─────────────────────────────────────────────────────────────────────────────
// v0.9.0 - the names list: the people, places and topics "@" mentions point
// at. The ONLY module that reads or writes names. Mirrors expenseService:
//   - app: the diary_name table, sealed with the diary key (db.ts, nameRows.ts)
//   - browser build: localStorage under anamnesis.names.<diaryId>
// The store holds the unlocked diary's names; the editor node, the readers,
// the menu and the two modals all read from it.
// ─────────────────────────────────────────────────────────────────────────────
import { create } from 'zustand';
import type { DiaryName, NameKind } from '../types';
import * as db from './db';
import { getDataKey, hasEncryption } from './diaryEncryption';
import { activeNames, cleanLabel, indexNames, labelIn, newNameId, normalizeName, resolveName } from './nameModel';

const FB_NAMES = 'anamnesis.names.'; // + diaryId

function isTauri(): boolean {
  return typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__ !== undefined;
}

function fbLoad(diaryId: string): DiaryName[] {
  try {
    const raw = localStorage.getItem(FB_NAMES + diaryId);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map(r => normalizeName(r, diaryId)).filter((n): n is DiaryName => n !== null)
      : [];
  } catch {
    return [];
  }
}

function fbSave(diaryId: string, names: DiaryName[]): void {
  try {
    localStorage.setItem(FB_NAMES + diaryId, JSON.stringify(names));
  } catch (err) {
    console.error('[anamnesis/names] fallback save failed', err);
  }
}

export const namesBackend = {
  list(diaryId: string): Promise<DiaryName[]> {
    return isTauri() ? db.loadNames(diaryId) : Promise.resolve(fbLoad(diaryId));
  },
  async upsert(diaryId: string, names: DiaryName[]): Promise<void> {
    const writable = names.filter(n => !n.locked);
    if (!writable.length) return;
    if (isTauri()) return db.upsertNames(diaryId, writable);
    const byId = new Map(fbLoad(diaryId).map(n => [n.id, n]));
    for (const n of writable) byId.set(n.id, n);
    fbSave(diaryId, [...byId.values()]);
  },
  async remove(diaryId: string, ids: string[]): Promise<void> {
    if (!ids.length) return;
    if (isTauri()) return db.deleteNames(ids);
    const gone = new Set(ids);
    fbSave(diaryId, fbLoad(diaryId).filter(n => !gone.has(n.id)));
  },
};

/** A diary with a password whose key is not in memory: its names cannot be read. */
async function isLockedDiary(diaryId: string): Promise<boolean> {
  return hasEncryption(diaryId) && !(await getDataKey(diaryId));
}

type NamesState = {
  diaryId: string | null;
  names: DiaryName[];
  byId: ReadonlyMap<string, DiaryName>;
  locked: boolean;
  load: (diaryId: string) => Promise<void>;
  clear: () => void;
  create: (label: string, kind?: NameKind) => DiaryName | null;
  rename: (id: string, label: string) => boolean;
  setKind: (id: string, kind: NameKind) => void;
  merge: (fromId: string, intoId: string) => boolean;
  remove: (id: string) => void;
};

const now = () => new Date().toISOString();
const EMPTY = { diaryId: null, names: [] as DiaryName[], byId: new Map<string, DiaryName>(), locked: false };

export const useNamesStore = create<NamesState>((set, get) => {
  const put = (names: DiaryName[]) => set({ names, byId: indexNames(names) });
  /** The diary that may be written to now, or null. */
  const writableDiary = () => {
    const s = get();
    return s.diaryId && !s.locked ? s.diaryId : null;
  };
  const persist = (diaryId: string, changed: DiaryName[]) => {
    namesBackend.upsert(diaryId, changed).catch(err => console.error('[anamnesis/names] could not save', err));
  };
  const patch = (id: string, change: Partial<DiaryName>): DiaryName | null => {
    const s = get();
    const cur = s.byId.get(id);
    if (!cur || cur.locked) return null;
    const next = { ...cur, ...change, updatedAt: now() };
    put(s.names.map(n => (n.id === id ? next : n)));
    return next;
  };
  const labelTaken = (label: string, exceptId?: string) =>
    activeNames(get().names).find(n => n.id !== exceptId && n.label.toLowerCase() === label.toLowerCase()) ?? null;

  return {
    ...EMPTY,
    async load(diaryId) {
      set({ ...EMPTY, diaryId });
      const locked = await isLockedDiary(diaryId);
      const names = locked ? [] : await namesBackend.list(diaryId).catch(err => {
        console.error('[anamnesis/names] could not load', err);
        return [] as DiaryName[];
      });
      if (get().diaryId !== diaryId) return; // switched diary meanwhile
      set({ locked, names, byId: indexNames(names) });
    },
    clear() {
      set({ ...EMPTY, byId: new Map() });
    },
    create(label, kind = 'person') {
      const diaryId = writableDiary();
      const clean = cleanLabel(label);
      if (!diaryId || !clean) return null;
      const same = labelTaken(clean);
      if (same) return same;
      const t = now();
      const name: DiaryName = { id: newNameId(), diaryId, label: clean, kind, mergedInto: null, createdAt: t, updatedAt: t };
      put([...get().names, name]);
      persist(diaryId, [name]);
      return name;
    },
    rename(id, label) {
      const diaryId = writableDiary();
      const clean = cleanLabel(label);
      if (!diaryId || !clean || labelTaken(clean, id)) return false;
      const next = patch(id, { label: clean });
      if (next) persist(diaryId, [next]);
      return !!next;
    },
    setKind(id, kind) {
      const diaryId = writableDiary();
      if (!diaryId) return;
      const next = patch(id, { kind });
      if (next) persist(diaryId, [next]);
    },
    merge(fromId, intoId) {
      const diaryId = writableDiary();
      if (!diaryId) return false;
      const target = resolveName(get().byId, intoId);
      if (!target || target.locked || target.id === fromId) return false;
      const next = patch(fromId, { mergedInto: target.id });
      if (next) persist(diaryId, [next]);
      return !!next;
    },
    remove(id) {
      const diaryId = writableDiary();
      if (!diaryId) return;
      const { names, byId } = get();
      // A name merged into this one means this one, so its mentions go plain too.
      const gone = new Set(names.filter(n => n.id === id || resolveName(byId, n.id)?.id === id).map(n => n.id));
      put(names.filter(n => !gone.has(n.id)));
      namesBackend.remove(diaryId, [...gone]).catch(err => console.error('[anamnesis/names] could not delete', err));
    },
  };
});

/** For the editor node: the label a mention shows now, and word when it changes. */
export const storeLabels = {
  labelOf: (id: string): string | null => labelIn(useNamesStore.getState().byId, id),
  subscribe: (fn: () => void): (() => void) =>
    useNamesStore.subscribe((s, prev) => { if (s.byId !== prev.byId) fn(); }),
};

// ─── Backups (v0.9.0) ───────────────────────────────────────────────

/** The names a backup of this diary carries. A locked diary gives none. */
export async function namesForBackup(diaryId: string): Promise<DiaryName[]> {
  try {
    if (await isLockedDiary(diaryId)) return [];
    return (await namesBackend.list(diaryId)).filter(n => !n.locked);
  } catch (err) {
    console.error('[anamnesis/names] could not read names for backup', err);
    return [];
  }
}

/**
 * Bring a backup's names into this diary. Matched by id, and the newer
 * `updatedAt` wins, so restoring an old backup never undoes a later rename.
 * Names the backup does not mention are left alone. Returns how many were written.
 */
export async function mergeNamesFromBackup(diaryId: string, raw: unknown): Promise<number> {
  if (!Array.isArray(raw) || !raw.length) return 0;
  // Same rule as creating a name: nothing is written to a diary that is locked.
  if (await isLockedDiary(diaryId)) return 0;
  const existing = new Map((await namesBackend.list(diaryId)).map(n => [n.id, n]));
  const write = raw
    .map(r => normalizeName(r, diaryId))
    .filter((n): n is DiaryName => n !== null)
    .filter(n => {
      const cur = existing.get(n.id);
      return !cur || (!cur.locked && n.updatedAt > cur.updatedAt);
    });
  await namesBackend.upsert(diaryId, write);
  if (write.length && useNamesStore.getState().diaryId === diaryId) await useNamesStore.getState().load(diaryId);
  return write.length;
}
