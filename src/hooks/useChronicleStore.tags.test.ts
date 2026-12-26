// @vitest-environment jsdom
//
// v0.7.5 — tag manager store actions: rename/merge must take a pre-op
// snapshot, full-replace the entries through the durable path, drain the write
// queue, and update state. No-op edits must not snapshot or write.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { saveEntries, flushWrites, buildFullBackup, snapshotPut } = vi.hoisted(() => ({
  saveEntries: vi.fn(),
  flushWrites: vi.fn().mockResolvedValue(undefined),
  buildFullBackup: vi.fn().mockResolvedValue({ version: '0.7.5', entries: [] }),
  snapshotPut: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../services/storage', () => {
  const make = () => ({
    load: () => ({ version: 4, entries: [], audioNotes: [] }),
    saveEntries,
    saveEntryChange: vi.fn(),
    saveAudioNotes: vi.fn(),
    saveAudioNoteChange: vi.fn(),
    deleteAudioNoteFromDb: vi.fn(),
  });
  return { createStorage: () => make(), storage: make() };
});
vi.mock('../services/db', () => ({
  flushWrites,
  checkpointWal: vi.fn().mockResolvedValue(undefined),
  migrateFromLocalStorage: vi.fn().mockResolvedValue(undefined),
  ensureDiaryListBackup: vi.fn().mockResolvedValue(undefined),
  loadSnapshot: vi.fn().mockResolvedValue({ version: 4, entries: [], audioNotes: [] }),
}));
vi.mock('../services/backup', () => ({ buildFullBackup }));
vi.mock('../services/mediaStorage', () => ({
  snapshotStorage: { put: snapshotPut, list: vi.fn(), get: vi.fn(), delete: vi.fn() },
  mediaStorage: {},
  audioStorage: {},
}));
vi.mock('../services/diaryService', () => ({
  diaryService: {
    getActiveDiaryId: () => 'default',
    setActive: vi.fn(),
    loadList: () => ({ version: 1, diaries: [{ id: 'default', name: 'Test' }], activeDiaryId: 'default' }),
  },
}));

import { useChronicleStore } from './useChronicleStore';
import type { Entry } from '../types';

function entry(id: string, tags: string[]): Entry {
  return {
    id, date: `2026-06-${id.padStart(2, '0')}`, title: `T${id}`, content: '<p>x</p>',
    tags, bookmarked: false, wordCount: 1, mood: null, summary: null, embedding: null,
    documentFormat: 'html', contentText: 'x', contentMdBackup: null,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  } as Entry;
}

beforeEach(() => {
  vi.clearAllMocks();
  useChronicleStore.setState({
    currentDiaryId: 'default',
    entries: [entry('1', ['work', 'Ideas']), entry('2', ['Personal']), entry('3', ['work'])],
    audioNotes: [],
  });
});

describe('renameTag', () => {
  it('snapshots, persists, drains, updates state and returns the changed count', async () => {
    const changed = await useChronicleStore.getState().renameTag('work', 'Work');
    expect(changed).toBe(2);
    expect(buildFullBackup).toHaveBeenCalledTimes(1);      // pre-op snapshot source
    expect(snapshotPut).toHaveBeenCalledTimes(1);          // reversible snapshot stored
    expect(saveEntries).toHaveBeenCalledTimes(1);          // atomic full-replace
    expect(flushWrites).toHaveBeenCalledTimes(1);          // durable before success
    const stateTags = useChronicleStore.getState().entries.map((e) => e.tags);
    expect(stateTags).toEqual([['Work', 'Ideas'], ['Personal'], ['Work']]);
    // Snapshot was taken from the PREVIOUS entries (still 'work').
    expect((buildFullBackup.mock.calls[0][2] as Entry[])[0].tags).toEqual(['work', 'Ideas']);
  });

  it('is a no-op (no snapshot/write) when nothing matches', async () => {
    const changed = await useChronicleStore.getState().renameTag('missing', 'X');
    expect(changed).toBe(0);
    expect(buildFullBackup).not.toHaveBeenCalled();
    expect(snapshotPut).not.toHaveBeenCalled();
    expect(saveEntries).not.toHaveBeenCalled();
  });
});

describe('mergeTags', () => {
  it('merges sources into target across all entries with dedupe', async () => {
    useChronicleStore.setState({
      entries: [entry('1', ['work', 'job', 'Ideas']), entry('2', ['Work'])],
    });
    const changed = await useChronicleStore.getState().mergeTags(['work', 'job'], 'Work');
    expect(changed).toBe(1);
    expect(useChronicleStore.getState().entries[0].tags).toEqual(['Work', 'Ideas']);
    expect(saveEntries).toHaveBeenCalledTimes(1);
  });
});
