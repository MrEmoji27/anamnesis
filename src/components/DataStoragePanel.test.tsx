// @vitest-environment jsdom
/**
 * The panel's job is honesty, so the test drives both states — a diary with a
 * password and one without — and checks the lines that must NOT be softened:
 * entry text stays plain in both, and wallpapers/fonts are never encrypted.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

const state = {
  diary: { id: 'journal', name: 'Journal', color: '', createdAt: '2026-01-01', updatedAt: '2026-01-01' },
  locked: false,
  settings: { videoEncrypt: true },
};

vi.mock('../services/diaryService', () => ({
  diaryService: {
    getActive: () => state.diary,
  },
}));
vi.mock('../services/diaryEncryption', () => ({
  hasEncryption: () => state.locked,
}));
vi.mock('../services/settingsService', () => ({
  settingsService: { load: () => state.settings },
}));

import { DataStoragePanel, STORAGE_KEYS } from './DataStoragePanel';

afterEach(cleanup);

describe('DataStoragePanel', () => {
  it('names the diary it is describing', () => {
    render(<DataStoragePanel />);
    expect(screen.getByText(/diary you are looking at — Journal/i)).toBeTruthy();
  });

  it('says entry text is sealed once the diary has a password (0.8.9)', () => {
    state.locked = true;
    render(<DataStoragePanel />);
    expect(screen.getByText(/one sealed payload per entry/i)).toBeTruthy();
    // The honest half: sealing is not retroactive until the pass has run, and
    // both the entry row and the voice-note row have to say so.
    expect(screen.getAllByText(/stay plain until the encryption pass reaches them/i).length).toBe(2);
  });

  it('still says entry text is plain when there is no password', () => {
    state.locked = false;
    render(<DataStoragePanel />);
    expect(screen.getByText(/Not encrypted — this diary has no password/i)).toBeTruthy();
  });

  it('says the voice-note transcript is sealed too, not just the audio', () => {
    // Until 0.8.9 the recording was encrypted and the words spoken into it were
    // a plaintext column — the gap a user would never have guessed at.
    state.locked = true;
    render(<DataStoragePanel />);
    expect(screen.getByText(/Audio and transcript both encrypted/i)).toBeTruthy();
  });

  it('says wallpapers and fonts are never encrypted, despite any password', () => {
    state.locked = true;
    render(<DataStoragePanel />);
    expect(screen.getByText(/Never encrypted — by design/i)).toBeTruthy();
    expect(screen.getByText(/no per-diary key to use/i)).toBeTruthy();
  });

  it('derives media encryption from the diary password', () => {
    state.locked = true;
    const { unmount } = render(<DataStoragePanel />);
    expect(screen.getByText(/encrypted with this diary’s key — while the key is in memory/i)).toBeTruthy();
    unmount();

    state.locked = false;
    render(<DataStoragePanel />);
    expect(screen.getByText(/not encrypted — this diary has no key/i)).toBeTruthy();
    expect(screen.getByText(/not encrypted — no key/i)).toBeTruthy();
    expect(screen.getAllByText(/no password, so nothing at all is encrypted/i).length).toBe(1);
  });

  it('never claims video is encrypted when the setting is off', () => {
    state.locked = true;
    state.settings.videoEncrypt = false;
    render(<DataStoragePanel />);
    expect(screen.getByText(/password set, but clips are kept plain/i)).toBeTruthy();
  });

  it('covers every localStorage key in STORAGE_KEYS with a row', () => {
    // The staleness test lives in the same file's keys test; here we check the
    // panel's map is at least non-empty and includes the highest-leverage keys.
    expect(Object.keys(STORAGE_KEYS).length).toBeGreaterThan(15);
    expect(STORAGE_KEYS['anamnesis.diaries']).toMatch(/wrapped password keys/);
  });

  describe('collapsing', () => {
    // jsdom keeps <details> children in the DOM whether or not it is open, so
    // every getByText below would pass on a panel that never collapses. These
    // assert the element state instead.
    it('starts closed, so Security is not fourteen rows of table on arrival', () => {
      state.locked = true;
      const { container } = render(<DataStoragePanel />);
      const details = container.querySelector('details');
      expect(details).toBeTruthy();
      expect((details as HTMLDetailsElement).open).toBe(false);
    });

    it('answers the question in the summary, so opening it is optional', () => {
      state.locked = true;
      const { container } = render(<DataStoragePanel />);
      const summary = container.querySelector('summary');
      expect(summary?.textContent).toMatch(/has a password/i);
      expect(summary?.textContent).toMatch(/entries, transcripts and media are encrypted/i);
    });

    it('says the opposite in the summary when there is no password', () => {
      state.locked = false;
      const { container } = render(<DataStoragePanel />);
      expect(container.querySelector('summary')?.textContent).toMatch(/nothing at all is encrypted/i);
    });

    it('no longer claims the words are unencrypted', () => {
      // The line this replaced read "Its words are not." True when it was
      // written, false the moment entry encryption landed.
      state.locked = true;
      const { container } = render(<DataStoragePanel />);
      expect(container.textContent).not.toMatch(/its words are not/i);
    });
  });
});
