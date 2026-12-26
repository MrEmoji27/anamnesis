/**
 * The recorder's privacy copy, which is a promise rather than a label.
 *
 * Until 0.8.7 it said recordings are "never written out as video files". That
 * is now false on the desktop: a clip from a diary with no password is an
 * ordinary .webm sitting in a folder, playable by anything. The copy has to say
 * so, and nothing was asserting it before this file existed.
 *
 * Real `hasEncryption` rather than a mock: a diary has a key when it has a
 * wrapped one, and seeding the list is cheaper than pretending.
 */
import { describe, expect, it, afterEach, beforeEach } from 'vitest';
import { describeVideoPrivacy } from './videoPrivacy';
import { DIARIES_KEY } from './diaryService';

const seed = (locked: boolean) => {
  localStorage.setItem(DIARIES_KEY, JSON.stringify({
    version: 1,
    activeDiaryId: 'd1',
    diaries: [{
      id: 'd1',
      name: 'Journal',
      ...(locked ? { wrappedDataKey: 'wrapped' } : {}),
    }],
  }));
};

/** The desktop branch is chosen by the Tauri marker, so the test plants one. */
const asDesktop = (run: () => void) => {
  const had = 'window' in globalThis;
  const prev = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { __TAURI_INTERNALS__: {} };
  try { run(); } finally {
    if (had) (globalThis as { window?: unknown }).window = prev;
    else delete (globalThis as { window?: unknown }).window;
  }
};

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe('describeVideoPrivacy — where', () => {
  it('says a clip is a file on disk, because on the desktop it now is', () => {
    seed(false);
    asDesktop(() => {
      const { where } = describeVideoPrivacy('d1', 'C:/data/anamnesis');
      expect(where).toMatch(/C:\/data\/anamnesis/);
      expect(where).toMatch(/one folder per diary/i);
      // The claim this release makes untrue.
      expect(where).not.toMatch(/never written out as video files/i);
    });
  });

  it('still says browser storage in the browser build, where it is true', () => {
    seed(false);
    const { where, isDesktop } = describeVideoPrivacy('d1');
    expect(isDesktop).toBe(false);
    expect(where).toMatch(/browser storage/i);
  });
});

describe('describeVideoPrivacy — encryption', () => {
  it('does not soften what a diary without a password means', () => {
    seed(false);
    const { encrypted, encryptionNote } = describeVideoPrivacy('d1');
    expect(encrypted).toBe(false);
    // A plaintext clip is readable by anyone who has the machine. That is the
    // intent when there is no password, and the copy has to say it out loud.
    expect(encryptionNote).toMatch(/ordinary \.webm/i);
    expect(encryptionNote).toMatch(/plays in any player/i);
    expect(encryptionNote).toMatch(/set a password/i);
  });

  it('names the encrypted file for a diary that has a password', () => {
    seed(true);
    const { encrypted, encryptionNote } = describeVideoPrivacy('d1');
    expect(encrypted).toBe(true);
    expect(encryptionNote).toMatch(/\.webm\.enc/);
    expect(encryptionNote).toMatch(/unreadable/i);
  });

  it('treats no diary at all as not encrypted', () => {
    expect(describeVideoPrivacy(null).encrypted).toBe(false);
  });
});
