// @vitest-environment jsdom
//
// v0.7.5 — persistence hardening regression tests.
//
// Covers the debounce/flush mechanics that bound how long an edit can live only
// in memory: debounce coalescing, immediate flush, the ~5 s steady-state safety
// net, and the cross-entry flush that prevents one entry's pending edit from
// being dropped when the user jumps to another entry (the class of bug behind
// B4 "last edit lost on next boot").
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Hoisted spies so the vi.mock factories below can reference them safely.
const { saveEntryChange, flushWrites } = vi.hoisted(() => ({
  saveEntryChange: vi.fn(),
  flushWrites: vi.fn().mockResolvedValue(undefined),
}));

// Replace the storage layer with a spy so we observe persistence calls without
// touching localStorage/SQLite.
vi.mock('../services/storage', () => {
  const make = () => ({
    load: () => ({ version: 4, entries: [], audioNotes: [] }),
    saveEntries: vi.fn(),
    saveEntryChange,
    saveAudioNotes: vi.fn(),
    saveAudioNoteChange: vi.fn(),
    deleteAudioNoteFromDb: vi.fn(),
  });
  return { createStorage: () => make(), storage: make() };
});

// Avoid loading the Tauri SQLite plugin; only flushWrites matters here.
vi.mock('../services/db', () => ({
  flushWrites,
  checkpointWal: vi.fn().mockResolvedValue(undefined),
  migrateFromLocalStorage: vi.fn().mockResolvedValue(undefined),
  ensureDiaryListBackup: vi.fn().mockResolvedValue(undefined),
  loadSnapshot: vi.fn().mockResolvedValue({ version: 4, entries: [], audioNotes: [] }),
}));

import {
  useChronicleStore,
  flushEntrySave,
  hasPendingEntrySave,
  safetyNetFlushTick,
} from './useChronicleStore';
import { toDateKey } from '../utils/date';

const today = toDateKey(new Date());

beforeEach(() => {
  vi.clearAllMocks();
  // Reset any pending debounced write and store state left by a prior test.
  flushEntrySave();
  vi.clearAllMocks();
  useChronicleStore.setState({ entries: [], allowEditPastEntries: false });
});

describe('a day nobody wrote on', () => {
  const upsert = useChronicleStore.getState().upsertEntry;

  it('does not become an entry because the editor opened it', () => {
    upsert(today, { content: '<p></p>' });
    flushEntrySave();
    expect(useChronicleStore.getState().entries).toEqual([]);
    expect(saveEntryChange).not.toHaveBeenCalled();
  });

  it('becomes one with the first letter', () => {
    upsert(today, { content: '<p>R</p>' });
    expect(useChronicleStore.getState().entries).toHaveLength(1);
  });

  it('can still be made on purpose, to hang a photo or a voice note on', () => {
    upsert(today, { title: '', content: '', tags: [] });
    expect(useChronicleStore.getState().entries).toHaveLength(1);
  });

  it('still saves when you delete everything you wrote', () => {
    upsert(today, { content: '<p>Rain</p>' });
    upsert(today, { content: '<p></p>' });
    expect(useChronicleStore.getState().entries[0].content).toBe('<p></p>');
  });
});

afterEach(() => {
  vi.useRealTimers();
  flushEntrySave();
});

describe('debounced entry persistence', () => {
  it('coalesces rapid edits into a single write after the debounce window', () => {
    vi.useFakeTimers();
    const { upsertEntry } = useChronicleStore.getState();

    upsertEntry(today, { content: '<p>a</p>' });
    upsertEntry(today, { content: '<p>ab</p>' });
    upsertEntry(today, { content: '<p>abc</p>' });

    // Nothing written yet — still inside the debounce window.
    expect(saveEntryChange).not.toHaveBeenCalled();
    expect(hasPendingEntrySave()).toBe(true);

    vi.advanceTimersByTime(250);

    // Exactly one write, carrying the latest content.
    expect(saveEntryChange).toHaveBeenCalledTimes(1);
    const changed = saveEntryChange.mock.calls[0][1];
    expect(changed.content).toBe('<p>abc</p>');
    expect(hasPendingEntrySave()).toBe(false);
  });

  it('flushEntrySave() persists immediately and clears the pending flag', () => {
    vi.useFakeTimers();
    const { upsertEntry } = useChronicleStore.getState();

    upsertEntry(today, { content: '<p>hello</p>' });
    expect(hasPendingEntrySave()).toBe(true);

    flushEntrySave();

    expect(saveEntryChange).toHaveBeenCalledTimes(1);
    expect(hasPendingEntrySave()).toBe(false);

    // The debounce timer must not fire a second, duplicate write.
    vi.advanceTimersByTime(500);
    expect(saveEntryChange).toHaveBeenCalledTimes(1);
  });
});

describe('steady-state safety net (~5 s)', () => {
  it('flushes a pending edit and drains the write queue', () => {
    const { upsertEntry } = useChronicleStore.getState();
    upsertEntry(today, { content: '<p>pending</p>' });
    expect(hasPendingEntrySave()).toBe(true);

    safetyNetFlushTick();

    expect(saveEntryChange).toHaveBeenCalledTimes(1);
    expect(flushWrites).toHaveBeenCalledTimes(1);
    expect(hasPendingEntrySave()).toBe(false);
  });

  it('does nothing when there is no pending edit (idle app)', () => {
    expect(hasPendingEntrySave()).toBe(false);
    safetyNetFlushTick();
    expect(saveEntryChange).not.toHaveBeenCalled();
    expect(flushWrites).not.toHaveBeenCalled();
  });
});

describe('cross-entry flush (B4 class)', () => {
  it("persists one entry's pending edit before starting another", () => {
    vi.useFakeTimers();
    useChronicleStore.setState({ allowEditPastEntries: true });
    const { upsertEntry } = useChronicleStore.getState();

    upsertEntry('2020-01-01', { content: '<p>first</p>' });
    // Switching to a different entry must flush the first one's pending write.
    upsertEntry('2020-01-02', { content: '<p>second</p>' });

    expect(saveEntryChange).toHaveBeenCalledTimes(1);
    expect(saveEntryChange.mock.calls[0][1].content).toBe('<p>first</p>');

    // The second entry is now the pending one.
    expect(hasPendingEntrySave()).toBe(true);
    flushEntrySave();
    expect(saveEntryChange).toHaveBeenCalledTimes(2);
    expect(saveEntryChange.mock.calls[1][1].content).toBe('<p>second</p>');
  });
});
