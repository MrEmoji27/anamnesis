// @vitest-environment jsdom
/**
 * The panel answers "where are they and how big are they". Its numbers come
 * from the files on disk, so the test drives it with a status object and
 * asserts it prints what it was given rather than anything it remembered.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';

const status = vi.fn();
vi.mock('../services/videoPasses', () => ({ videoStatus: (...a: unknown[]) => status(...a) }));
vi.mock('../services/videoStore', () => ({
  // video_dir returns <app_data>/videos/<diaryId>; the panel shows its parent.
  videoDir: async (id: string) => `C:/Users/x/AppData/Roaming/anamnesis/videos/${id}`,
  loadCopiesConfig: () => ({ dir: 'D:/Backups/anamnesis-video' }),
  saveCopiesConfig: () => {},
  pickCopiesFolder: async () => 'D:/new',
  isVideoFileStore: () => true,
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

import { VideoStoragePanel } from './VideoStoragePanel';

afterEach(cleanup);

const s = (over: Record<string, unknown>) => ({
  diaryId: 'x', total: 0, encrypted: 0, plain: 0, bytes: 0, oversize: [], unfinished: null, ...over,
});

describe('VideoStoragePanel', () => {
  it('shows both folders and a row per diary', async () => {
    status.mockImplementation(async (id: string) => ({
      journal: s({ diaryId: 'journal', total: 14, plain: 14, bytes: 2.1 * 1024 ** 3 }),
      work:    s({ diaryId: 'work', total: 3, encrypted: 3, bytes: 380 * 1024 ** 2 }),
      dreams:  s({ diaryId: 'dreams' }),
    }[id]));

    render(<VideoStoragePanel />);

    await waitFor(() => expect(screen.getByText(/anamnesis[\\/]videos/)).toBeTruthy());
    expect(screen.getByText('D:/Backups/anamnesis-video')).toBeTruthy();
    expect(screen.getByText(/unencrypted clips only/i)).toBeTruthy();

    expect(screen.getByText(/14 clips/)).toBeTruthy();
    expect(screen.getByText(/2\.1 GB/)).toBeTruthy();
    expect(screen.getByText(/380 MB/)).toBeTruthy();
    expect(screen.getByText(/0 clips/)).toBeTruthy();
  });

  it('names the clips that are too large for a backup', async () => {
    status.mockImplementation(async (id: string) => s({
      diaryId: id,
      total: id === 'journal' ? 2 : 0,
      plain: id === 'journal' ? 2 : 0,
      bytes: id === 'journal' ? 1.4 * 1024 ** 3 : 0,
      oversize: id === 'journal' ? [
        { name: 'anamnesis_2026-08-30_101422.webm', size: 820 * 1024 ** 2 },
        { name: 'anamnesis_2026-09-01_193044.webm', size: 612 * 1024 ** 2 },
      ] : [],
    }));

    render(<VideoStoragePanel />);
    await waitFor(() => expect(screen.getByText(/too large for backups/i)).toBeTruthy());
    expect(screen.getByText('anamnesis_2026-08-30_101422.webm')).toBeTruthy();
    expect(screen.getByText(/820 MB/)).toBeTruthy();
    expect(screen.getByText(/these stay on disk/i)).toBeTruthy();
  });

  it('says nothing about oversize clips when there are none', async () => {
    status.mockResolvedValue(s({ total: 1, plain: 1, bytes: 1024 }));
    render(<VideoStoragePanel />);
    await waitFor(() => expect(screen.getAllByText(/1 clip/).length).toBeGreaterThan(0));
    expect(screen.queryByText(/too large for backups/i)).toBeNull();
  });
});
