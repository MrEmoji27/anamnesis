// @vitest-environment jsdom
/**
 * Per-diary look overrides.
 *
 * A sparse map keyed by diary id. A diary absent from the map follows the
 * global look. The map is stored under its own key so it can be cleared,
 * inspected, and pruned independently of the global look shelf.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  diaryLooksStorage,
  hasOwnLook,
  pruneOrphans,
  resolveLook,
} from './diaryLooks';
import { captureLook } from './looks';
import { DEFAULTS } from './settingsService';
import type { CustomTheme } from './customTheme';

const MINE: CustomTheme = {
  id: 'custom-abc', name: 'Mine', createdAt: '2026-08-31T00:00:00.000Z',
  base: 'nord', paper: '#101010', ink: '#f0f0f0', accent: '#ff8800',
};

const GLOBAL_LOOK = captureLook('Global', DEFAULTS, 'nord', []);
const DIARY_LOOK = captureLook('Diary', DEFAULTS, 'sepia', [MINE]);

describe('diaryLooksStorage', () => {
  beforeEach(() => localStorage.clear());

  it('starts empty and survives a round trip', () => {
    expect(diaryLooksStorage.load()).toEqual({});
    diaryLooksStorage.save({ 'diary-1': DIARY_LOOK });
    expect(diaryLooksStorage.load()).toEqual({ 'diary-1': DIARY_LOOK });
  });

  it('get returns the look for a diary that has one', () => {
    diaryLooksStorage.set('diary-1', DIARY_LOOK);
    expect(diaryLooksStorage.get('diary-1')).toEqual(DIARY_LOOK);
  });

  it('get returns null for a diary that follows the global look', () => {
    expect(diaryLooksStorage.get('diary-1')).toBeNull();
  });

  it('set then get round-trips a look', () => {
    const map = diaryLooksStorage.set('diary-1', DIARY_LOOK);
    expect(map['diary-1']).toEqual(DIARY_LOOK);
    expect(diaryLooksStorage.get('diary-1')).toEqual(DIARY_LOOK);
  });

  it('clear returns the diary to following the global look', () => {
    diaryLooksStorage.set('diary-1', DIARY_LOOK);
    const map = diaryLooksStorage.clear('diary-1');
    expect('diary-1' in map).toBe(false);
    expect(diaryLooksStorage.get('diary-1')).toBeNull();
  });

  it('clear on a diary that never had a look is a no-op', () => {
    const map = diaryLooksStorage.clear('diary-1');
    expect(map).toEqual({});
  });

  it.each([
    ['not json', 'nonsense{'],
    ['not an object', '[]'],
    ['not an object', '"string"'],
    ['not an object', '42'],
    ['not an object', 'true'],
    ['null', 'null'],
  ])('boots readable when storage holds %s', (_label, raw) => {
    localStorage.setItem('anamnesis.diaryLooks', raw);
    expect(diaryLooksStorage.load()).toEqual({});
  });

  it('keeps the good entries out of a partly bad map', () => {
    const badLook = { id: 'bad', name: 'Bad', theme: 'nord', settings: null };
    localStorage.setItem('anamnesis.diaryLooks', JSON.stringify({
      'diary-1': DIARY_LOOK,
      'diary-2': badLook,
      'diary-3': null,
    }));
    const loaded = diaryLooksStorage.load();
    expect(loaded['diary-1']).toEqual(DIARY_LOOK);
    expect('diary-2' in loaded).toBe(false);
    expect('diary-3' in loaded).toBe(false);
  });

  it('a localStorage.setItem that throws does not propagate', () => {
    const originalSetItem = localStorage.setItem;
    localStorage.setItem = vi.fn(() => { throw new Error('quota'); });
    // Should not throw
    expect(() => diaryLooksStorage.set('diary-1', DIARY_LOOK)).not.toThrow();
    localStorage.setItem = originalSetItem;
  });

  it('a localStorage.getItem that throws does not propagate', () => {
    const originalGetItem = localStorage.getItem;
    localStorage.getItem = vi.fn(() => { throw new Error('blocked'); });
    // Should not throw, returns empty map
    expect(diaryLooksStorage.load()).toEqual({});
    localStorage.getItem = originalGetItem;
  });
});

describe('resolveLook', () => {
  beforeEach(() => localStorage.clear());

  it('returns the diary\'s own look when set', () => {
    diaryLooksStorage.set('diary-1', DIARY_LOOK);
    const resolved = resolveLook('diary-1', GLOBAL_LOOK);
    expect(resolved).toEqual(DIARY_LOOK);
  });

  it('returns the global look when the diary has no override', () => {
    const resolved = resolveLook('diary-1', GLOBAL_LOOK);
    expect(resolved).toEqual(GLOBAL_LOOK);
  });

  it('does not mutate the global look', () => {
    diaryLooksStorage.set('diary-1', DIARY_LOOK);
    const globalCopy = { ...GLOBAL_LOOK };
    resolveLook('diary-1', GLOBAL_LOOK);
    expect(GLOBAL_LOOK).toEqual(globalCopy);
  });

  it('does not mutate the diary look', () => {
    diaryLooksStorage.set('diary-1', DIARY_LOOK);
    const diaryCopy = { ...DIARY_LOOK };
    resolveLook('diary-1', GLOBAL_LOOK);
    expect(diaryLooksStorage.get('diary-1')).toEqual(diaryCopy);
  });
});

describe('hasOwnLook', () => {
  beforeEach(() => localStorage.clear());

  it('returns true when the diary has its own look', () => {
    diaryLooksStorage.set('diary-1', DIARY_LOOK);
    expect(hasOwnLook('diary-1')).toBe(true);
  });

  it('returns false when the diary follows the global look', () => {
    expect(hasOwnLook('diary-1')).toBe(false);
  });
});

describe('pruneOrphans', () => {
  beforeEach(() => localStorage.clear());

  it('removes looks for diaries that no longer exist', () => {
    diaryLooksStorage.set('diary-1', DIARY_LOOK);
    diaryLooksStorage.set('diary-2', GLOBAL_LOOK);
    diaryLooksStorage.set('diary-3', DIARY_LOOK);
    const removed = pruneOrphans(['diary-1', 'diary-3']);
    expect(removed).toEqual(['diary-2']);
    expect(diaryLooksStorage.get('diary-1')).toEqual(DIARY_LOOK);
    expect(diaryLooksStorage.get('diary-2')).toBeNull();
    expect(diaryLooksStorage.get('diary-3')).toEqual(DIARY_LOOK);
  });

  it('keeps the living ones and returns empty when nothing to prune', () => {
    diaryLooksStorage.set('diary-1', DIARY_LOOK);
    diaryLooksStorage.set('diary-2', GLOBAL_LOOK);
    const removed = pruneOrphans(['diary-1', 'diary-2']);
    expect(removed).toEqual([]);
    expect(diaryLooksStorage.get('diary-1')).toEqual(DIARY_LOOK);
    expect(diaryLooksStorage.get('diary-2')).toEqual(GLOBAL_LOOK);
  });

  it('returns empty when the map is already empty', () => {
    const removed = pruneOrphans(['diary-1']);
    expect(removed).toEqual([]);
  });
});