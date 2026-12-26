// @vitest-environment jsdom
/**
 * The security tab answers "what is protected". The line about a plaintext
 * clip being readable by anyone with the machine is deliberately not softened,
 * and the Finish now button must appear only when there is genuinely an
 * unfinished pass -- an interruption is the case that matters.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';

const status = vi.fn();
// Typed like the real resumePass(diaryId), so the spread below typechecks.
const resume = vi.fn(async (_diaryId: string) => true);
vi.mock('../services/videoPasses', () => ({
  videoStatus: (...a: unknown[]) => status(...a),
  resumePass: (id: string) => resume(id),
}));
vi.mock('../services/videoStore', () => ({ isVideoFileStore: () => true }));
vi.mock('../services/diaryEncryption', () => ({
  hasEncryption: (id: string) => id !== 'journal',
}));
vi.mock('../services/settingsService', () => ({
  settingsService: { load: () => ({ videoEncrypt: true }) },
}));
vi.mock('../services/diaryService', () => ({
  diaryService: {
    loadList: () => ({ diaries: [
      { id: 'journal', name: 'Journal' },
      { id: 'work', name: 'Work' },
      { id: 'dreams', name: 'Dreams' },
    ], activeDiaryId: 'journal' }),
  },
}));

import { VideoEncryptionPanel } from './VideoEncryptionPanel';

afterEach(cleanup);

const s = (over: Record<string, unknown>) => ({
  diaryId: 'x', total: 0, encrypted: 0, plain: 0, bytes: 0, oversize: [], unfinished: null, ...over,
});

describe('VideoEncryptionPanel', () => {
  it('says plainly that a clip without a password plays outside the app', async () => {
    status.mockImplementation(async (id: string) => s({
      diaryId: id,
      total: id === 'journal' ? 4 : 3,
      plain: id === 'journal' ? 4 : 0,
      encrypted: id === 'journal' ? 0 : 3,
    }));
    render(<VideoEncryptionPanel />);
    await waitFor(() => expect(screen.getByText(/clips play outside the app/i)).toBeTruthy());
    // Work and Dreams are both locked, so the line appears twice.
    expect(screen.getAllByText(/encrypted with the diary key/i).length).toBe(2);
  });

  it('shows an unfinished pass, with a way to finish it now', async () => {
    status.mockImplementation(async (id: string) => s({
      diaryId: id, total: 3, encrypted: 2, plain: 1,
      unfinished: id === 'work' ? { op: 'encrypt', total: 3, done: 2 } : null,
    }));
    render(<VideoEncryptionPanel />);
    await waitFor(() => expect(screen.getByText(/interrupted, 2 of 3 done/i)).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: /finish now/i }));
    await waitFor(() => expect(resume).toHaveBeenCalledWith('work'));
  });

  it('offers no Finish now when nothing was interrupted', async () => {
    status.mockResolvedValue(s({ total: 2, encrypted: 2 }));
    render(<VideoEncryptionPanel />);
    await waitFor(() => expect(screen.getAllByText(/encrypted with the diary key/i).length).toBeGreaterThan(0));
    expect(screen.queryByRole('button', { name: /finish now/i })).toBeNull();
  });
});
