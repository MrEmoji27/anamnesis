/**
 * The copies folder is the user's folder, so the rules about it are the part
 * worth testing without a disk: an encrypted clip is never copied there, and a
 * config that cannot be read degrades to "no folder" rather than throwing on
 * the boot path.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...a: unknown[]) => invoke(...a),
  convertFileSrc: (p: string) => `asset://localhost/${p}`,
}));

import {
  loadCopiesConfig, saveCopiesConfig, copyOut, deleteCopy, writeVideo, readVideo, playbackUrl,
} from './videoStore';

beforeEach(() => {
  localStorage.clear();
  invoke.mockReset().mockResolvedValue(undefined);
});

describe('copies config', () => {
  it('is empty until a folder is chosen', () => {
    expect(loadCopiesConfig()).toEqual({ dir: '' });
  });

  it('round-trips a chosen folder', () => {
    saveCopiesConfig({ dir: 'D:/Backups/anamnesis-video' });
    expect(loadCopiesConfig()).toEqual({ dir: 'D:/Backups/anamnesis-video' });
  });

  it('degrades to no folder rather than throwing on unreadable storage', () => {
    localStorage.setItem('anamnesis.videoCopies', '{ not json');
    expect(loadCopiesConfig()).toEqual({ dir: '' });
  });
});

describe('copyOut', () => {
  it('refuses an encrypted clip', async () => {
    await expect(copyOut('d1', 'anamnesis_2026-09-02_143207.webm.enc', 'D:/out'))
      .rejects.toThrow(/encrypted/i);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('copies a plain clip through the command', async () => {
    invoke.mockResolvedValue('D:/out/anamnesis_2026-09-02_143207.webm');
    const out = await copyOut('d1', 'anamnesis_2026-09-02_143207.webm', 'D:/out');
    expect(out).toBe('D:/out/anamnesis_2026-09-02_143207.webm');
    expect(invoke).toHaveBeenCalledWith('video_copy_out', {
      diaryId: 'd1', filename: 'anamnesis_2026-09-02_143207.webm', destDir: 'D:/out',
    });
  });

  it('does nothing at all when no folder is configured', async () => {
    await deleteCopy('', 'anamnesis_2026-09-02_143207.webm');
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('byte IO', () => {
  it('sends the clip as a raw body, not as JSON numbers', async () => {
    invoke.mockResolvedValue('C:/data/videos/d1/anamnesis_2026-09-02_143207.webm');
    const bytes = new Uint8Array([1, 2, 3]);
    await writeVideo('d1', 'anamnesis_2026-09-02_143207.webm', bytes);
    const [cmd, body, opts] = invoke.mock.calls[0];
    expect(cmd).toBe('video_write');
    expect(body).toBe(bytes);
    expect(opts).toEqual({
      headers: { 'x-diary-id': 'd1', 'x-filename': 'anamnesis_2026-09-02_143207.webm' },
    });
  });

  it('hands back the bytes the command returned', async () => {
    invoke.mockResolvedValue(new Uint8Array([9, 8, 7]).buffer);
    const out = await readVideo('d1', 'anamnesis_2026-09-02_143207.webm');
    expect(Array.from(out)).toEqual([9, 8, 7]);
  });
});


describe('playbackUrl', () => {
  it('joins with the separator the folder already uses', async () => {
    // video_dir comes back from Rust as a native path, so on Windows it is
    // backslash-separated. Appending "/name" produced a mixed path
    // (C:\...\videos\work/clip.webm) that the asset scope has to
    // canonicalise before it matches the directory it allowed.
    invoke.mockResolvedValue('C:' + String.fromCharCode(92) + 'data'
      + String.fromCharCode(92) + 'videos' + String.fromCharCode(92) + 'work');
    const url = await playbackUrl('work', 'anamnesis_2026-09-02_143207.webm');
    expect(url).not.toContain('work/anamnesis');
    expect(url).toContain('work' + String.fromCharCode(92) + 'anamnesis_2026-09-02_143207.webm');
  });

  it('keeps forward slashes when the folder uses them', async () => {
    invoke.mockResolvedValue('/home/me/.local/share/anamnesis/videos/work');
    const url = await playbackUrl('work', 'anamnesis_2026-09-02_143207.webm');
    expect(url).toContain('/work/anamnesis_2026-09-02_143207.webm');
  });

  it('refuses an encrypted clip, which cannot stream from disk', async () => {
    await expect(playbackUrl('work', 'anamnesis_2026-09-02_143207.webm.enc'))
      .rejects.toThrow(/decrypted/i);
  });
});
