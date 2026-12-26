/**
 * A backup that meets a clip too large to carry skips it and says so.
 *
 * This is not a policy preference. A JSON.stringify that fails on a 400 MB
 * string does not lose the video -- the video is on disk -- it loses the
 * entire backup, every entry in it included. Attempting the embed would trade
 * a warned gap for an unwarned total failure, so the attempt is not offered.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { MediaItem } from '../types';
import { BACKUP_EMBED_LIMIT_BYTES } from './videoFiles';

const portable = vi.hoisted(() => ({
  items: [] as MediaItem[],
  videosNotEmbedded: [] as { id: string; entryId: string; filename: string; size: number; duration?: number }[],
}));

vi.mock('./mediaStorage', () => ({
  mediaStorage: {
    getAllPortable: async () => portable,
    getAll: async () => portable.items,
  },
  audioStorage: { get: async () => null },
}));

vi.mock('./diaryEncryption', () => ({
  hasEncryption: () => false,
  getDataKey: async () => null,
}));

vi.mock('./todoService', () => ({ todosForBackup: async () => [] }));
vi.mock('./expenseService', () => ({ expensesForBackup: async () => ({}) }));

import { buildFullBackup } from './backup';

const clip = (over: Partial<MediaItem>): MediaItem => ({
  id: 'm1', entryId: 'e1', type: 'video', dataUrl: '', caption: '',
  width: 1280, height: 720, createdAt: '2026-09-01T09:00:00.000Z',
  videoDiaryId: 'work', ...over,
});

const entry = (id: string) => ({
  id, date: '2026-09-01', title: '', content: '', tags: [], bookmarked: false,
  wordCount: null, mood: null, summary: null, embedding: null, document: null,
  documentFormat: null, contentText: null, contentMdBackup: null, kind: null,
  createdAt: '', updatedAt: '',
});

beforeEach(() => {
  portable.items = [];
  portable.videosNotEmbedded = [];
});

describe('videosNotEmbedded', () => {
  it('embeds a clip under the limit and skips one over it, and still parses', async () => {
    portable.items = [clip({
      videoFile: 'anamnesis_2026-09-01_090000.webm', fileSize: 1024,
      dataUrl: 'data:video/webm;base64,AAA',
    })];
    portable.videosNotEmbedded = [{
      id: 'm2', entryId: 'e2', filename: 'anamnesis_2026-08-30_101422.webm',
      size: BACKUP_EMBED_LIMIT_BYTES + 1, duration: 1800,
    }];

    const out = await buildFullBackup('work', 'Work', [entry('e1'), entry('e2')] as never, []);
    expect(out.media.map(m => m.id)).toEqual(['m1']);
    expect(out.videosNotEmbedded).toEqual([{
      id: 'm2', entryId: 'e2', filename: 'anamnesis_2026-08-30_101422.webm',
      size: BACKUP_EMBED_LIMIT_BYTES + 1, duration: 1800,
    }]);

    // The whole point: it is still a backup, and it still parses.
    expect(() => JSON.parse(JSON.stringify(out))).not.toThrow();
  });

  it('is absent when every clip fits, so old readers see nothing new', async () => {
    portable.items = [clip({ videoFile: 'a.webm', fileSize: 10, dataUrl: 'data:video/webm;base64,AAA' })];
    const out = await buildFullBackup('work', 'Work', [entry('e1')] as never, []);
    expect('videosNotEmbedded' in out).toBe(false);
  });

  it('only reports clips belonging to the entries in this backup', async () => {
    portable.videosNotEmbedded = [
      { id: 'm2', entryId: 'e2', filename: 'mine.webm', size: BACKUP_EMBED_LIMIT_BYTES + 1 },
      { id: 'm3', entryId: 'other-diary', filename: 'theirs.webm', size: BACKUP_EMBED_LIMIT_BYTES + 1 },
    ];
    const out = await buildFullBackup('work', 'Work', [entry('e2')] as never, []);
    expect(out.videosNotEmbedded?.map(v => v.filename)).toEqual(['mine.webm']);
  });
});
