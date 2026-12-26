/**
 * Recorded video must not leave the app in an export.
 *
 * This is the actual privacy boundary: the clip itself already sits in the
 * app's encrypted store, but an HTML or Markdown export embeds attachments as
 * data URLs, which would put a plain, playable copy in a file anyone can open.
 *
 * Node-env, so `settingsService.load()` finds no localStorage and throws. The
 * assertions below therefore also pin the fallback: when the setting cannot be
 * read, video is withheld. Failing open would leak the one thing this feature
 * exists to protect.
 */
import { describe, expect, it } from 'vitest';
import { exportableMedia } from './exportService';
import type { MediaItem } from '../types';

const item = (id: string, type: 'image' | 'video'): MediaItem => ({
  id,
  entryId: 'e1',
  type,
  blob: new Blob(),
  dataUrl: `data:${type}/x;base64,AA`,
  caption: '',
  width: 100,
  height: 100,
  createdAt: '2026-01-01T00:00:00.000Z',
});

describe('exportableMedia', () => {
  it('drops video and keeps everything else', () => {
    const kept = exportableMedia([item('a', 'image'), item('b', 'video'), item('c', 'image')]);
    expect(kept.map(m => m.id)).toEqual(['a', 'c']);
  });

  it('withholds video when the setting cannot be read', () => {
    // The fallback has to be the private one.
    expect(exportableMedia([item('v', 'video')])).toEqual([]);
  });

  it('passes empty and missing lists straight through', () => {
    expect(exportableMedia([])).toEqual([]);
    expect(exportableMedia(undefined)).toEqual([]);
  });
});
