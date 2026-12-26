/**
 * v0.8.9 — the pass that has to finish before a password is thrown away.
 *
 * One test here matters more than the rest: **the pass must not write through
 * `mediaStorage.put`.**
 *
 * It used to. It decrypted a blob and handed the plaintext to `put`, and `put`
 * encrypts whenever the owning diary has a key in memory — which, during a
 * password removal, it still does. So every image was re-encrypted with a fresh
 * iv under the key that was about to become unreachable, and the pass reported
 * each one as successfully decrypted. Removing a password left every picture
 * unreadable while the log said the opposite.
 *
 * The failure was invisible from outside: the counts were right, no error was
 * thrown, and the damage only showed up the next time somebody opened an entry.
 * So the assertion is on the mechanism, not the count.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

// vi.mock is hoisted above every other statement in the file, so the fakes it
// closes over have to be created in a hoisted block too.
const h = vi.hoisted(() => ({
  put: vi.fn(async () => {}),
  decryptInPlace: vi.fn(async (_id: string, _k: unknown) => 'decrypted' as 'decrypted' | 'skipped'),
  audioDecryptInPlace: vi.fn(async (_id: string, _k: unknown) => 'decrypted' as 'decrypted' | 'skipped'),
  state: {
    mediaItems: [] as { id: string; type: string; entryId: string }[],
    entryIds: [] as string[],
    noteIds: [] as string[],
  },
}));
const { put, decryptInPlace, audioDecryptInPlace } = h;

vi.mock('./db', () => ({
  entryIdsForDiary: async () => h.state.entryIds,
  audioNoteIdsForDiary: async () => h.state.noteIds,
}));

vi.mock('./mediaStorage', () => ({
  mediaStorage: {
    put: h.put,
    decryptInPlace: h.decryptInPlace,
    listRawForEntry: async () => h.state.mediaItems,
  },
  audioStorage: { decryptInPlace: h.audioDecryptInPlace },
}));

import { decryptDiaryMedia } from './mediaDecryptPass';

const KEY = {} as CryptoKey;


beforeEach(() => {
  put.mockClear();
  decryptInPlace.mockClear();
  audioDecryptInPlace.mockClear();
  decryptInPlace.mockImplementation(async () => 'decrypted');
  h.state.mediaItems = [{ id: 'm1', type: 'image', entryId: 'e1' }];
  h.state.entryIds = ['e1'];
  h.state.noteIds = [];
});

describe('decryptDiaryMedia', () => {
  it('never writes through put, which would re-encrypt what it just decrypted', async () => {
    await decryptDiaryMedia('d1', KEY);
    expect(put).not.toHaveBeenCalled();
  });

  it('decrypts each image in place, with the dying key', async () => {
    await decryptDiaryMedia('d1', KEY);
    expect(decryptInPlace).toHaveBeenCalledWith('m1', KEY);
  });

  it('counts what it decrypted', async () => {
    h.state.mediaItems = [
      { id: 'm1', type: 'image', entryId: 'e1' },
      { id: 'm2', type: 'gif', entryId: 'e1' },
    ];
    const result = await decryptDiaryMedia('d1', KEY);
    expect(result.decrypted).toBe(2);
    expect(result.failed).toBe(0);
  });

  it('counts an already-plaintext record as skipped, not failed', async () => {
    decryptInPlace.mockImplementation(async () => 'skipped');
    const result = await decryptDiaryMedia('d1', KEY);
    expect(result.skipped).toBe(1);
    expect(result.failed).toBe(0);
  });

  it('leaves videos to videoPasses, which has its own journal', async () => {
    h.state.mediaItems = [{ id: 'v1', type: 'video', entryId: 'e1' }];
    await decryptDiaryMedia('d1', KEY);
    expect(decryptInPlace).not.toHaveBeenCalled();
  });

  it('records a failure by id rather than throwing', async () => {
    // The caller is about to clear the wrap, so it needs to know which records
    // are about to become unreachable — and one bad record must not stop the
    // rest of the diary from being decrypted.
    decryptInPlace.mockImplementation(async (id: string) => {
      if (id === 'm1') throw new Error('bad tag');
      return 'decrypted';
    });
    h.state.mediaItems = [
      { id: 'm1', type: 'image', entryId: 'e1' },
      { id: 'm2', type: 'image', entryId: 'e1' },
    ];
    const result = await decryptDiaryMedia('d1', KEY);
    expect(result.failed).toBe(1);
    expect(result.failedIds).toEqual(['m1']);
    expect(result.decrypted).toBe(1);
  });

  it('decrypts voice notes too', async () => {
    h.state.noteIds = ['n1'];
    const result = await decryptDiaryMedia('d1', KEY);
    expect(audioDecryptInPlace).toHaveBeenCalledWith('n1', KEY);
    expect(result.decrypted).toBe(2); // one image, one note
  });

  it('does nothing for an empty diary id rather than walking every entry', async () => {
    const result = await decryptDiaryMedia('', KEY);
    expect(decryptInPlace).not.toHaveBeenCalled();
    expect(result.decrypted).toBe(0);
  });
});
