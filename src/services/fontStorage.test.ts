// src/services/fontStorage.test.ts
/**
 * Fonts were stored as data URLs while wallpapers, forty lines below in the
 * same file, deliberately use Blobs: base64 is a third larger and is re-parsed
 * as a string on every read, and a CJK font is 10-20 MB.
 *
 * The upgrade is lazy on read rather than a boot migration, so an interrupted
 * upgrade leaves the original data URL intact and nothing is ever lost.
 */
import { describe, expect, it } from 'vitest';
import { blobFromFontRecord } from './mediaStorage';

describe('blobFromFontRecord', () => {
  it('passes a Blob straight through', async () => {
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'font/ttf' });
    expect(await blobFromFontRecord({ id: 'a', name: 'A', blob })).toBe(blob);
  });

  it('upgrades a legacy data URL record', async () => {
    const rec = { id: 'a', name: 'A', dataUrl: 'data:font/ttf;base64,AQID' };
    const out = await blobFromFontRecord(rec);
    expect(out).toBeInstanceOf(Blob);
    expect(new Uint8Array(await out!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('returns null for a record carrying neither', async () => {
    // Rather than throwing: one unreadable font must not break the boot path
    // that loads all of them.
    expect(await blobFromFontRecord({ id: 'a', name: 'A' })).toBeNull();
  });

  it('returns null for a corrupt data URL', async () => {
    expect(await blobFromFontRecord({ id: 'a', name: 'A', dataUrl: 'not-a-data-url' })).toBeNull();
  });
});