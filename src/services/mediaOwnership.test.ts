/**
 * v0.8.9 - which diary owns a piece of media.
 *
 * This exists because the answer used to be a guess. `mediaStorage.getForEntry`
 * walked the diary list, took the key of the *first* unlocked encrypted diary
 * it found, and decrypted with that — regardless of which diary the media
 * actually belonged to. With two encrypted diaries unlocked, diary B's images
 * were decrypted with diary A's key, GCM authentication failed, the error was
 * swallowed, and the picture came back unreadable. Its own comments said
 * "would need entry service" and "For now".
 *
 * The mapping was never missing. `entry` carries `diary_id` and `id` is its
 * primary key, so one indexed lookup answers it exactly. Node-env: the lookup
 * is injected, so the decision is testable without SQLite or Tauri.
 */
import { describe, expect, it, vi } from 'vitest';
import { diaryIdForMedia, type OwnerLookup } from './mediaOwnership';

/** A lookup that knows one mapping and nothing else. */
const lookupOf = (map: Record<string, string>): OwnerLookup =>
  async entryId => map[entryId] ?? null;

describe('diaryIdForMedia', () => {
  it('resolves an image through its entry', async () => {
    const lookup = lookupOf({ 'entry-1': 'diary-A' });
    expect(await diaryIdForMedia({ entryId: 'entry-1' }, lookup)).toBe('diary-A');
  });

  it('trusts a video record that already names its diary', async () => {
    // A file-backed video carries videoDiaryId because 0.8.7 put the diary in
    // its path. That is authoritative and needs no lookup at all.
    const lookup = vi.fn(async () => 'diary-WRONG');
    const owner = await diaryIdForMedia(
      { entryId: 'entry-1', videoDiaryId: 'diary-B' },
      lookup as unknown as OwnerLookup,
    );
    expect(owner).toBe('diary-B');
    expect(lookup).not.toHaveBeenCalled();
  });

  it('returns null for media whose entry is gone, rather than guessing', async () => {
    // An orphan is unreachable by the app anyway. Answering null makes it
    // visible as a gap instead of silently borrowing another diary's key —
    // which is the whole bug this replaces.
    const lookup = lookupOf({ 'entry-1': 'diary-A' });
    expect(await diaryIdForMedia({ entryId: 'entry-deleted' }, lookup)).toBeNull();
  });

  it('returns null when there is no entry id at all', async () => {
    const lookup = lookupOf({});
    expect(await diaryIdForMedia({ entryId: '' }, lookup)).toBeNull();
  });

  it('never falls back to another diary when the lookup fails', async () => {
    // The old code's failure mode: no answer meant "use whichever key is to
    // hand". A thrown lookup must not resurrect that.
    const lookup: OwnerLookup = async () => { throw new Error('db down'); };
    expect(await diaryIdForMedia({ entryId: 'entry-1' }, lookup)).toBeNull();
  });

  it('asks the lookup exactly once per call', async () => {
    const lookup = vi.fn(async () => 'diary-A');
    await diaryIdForMedia({ entryId: 'entry-1' }, lookup as unknown as OwnerLookup);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledWith('entry-1');
  });

  it('prefers the video diary even when the lookup disagrees', async () => {
    // Two sources of truth is one too many, so the order is fixed and stated:
    // the file path wins, because it is where the bytes actually are.
    const lookup = lookupOf({ 'entry-1': 'diary-A' });
    expect(
      await diaryIdForMedia({ entryId: 'entry-1', videoDiaryId: 'diary-B' }, lookup),
    ).toBe('diary-B');
  });
});
