// @vitest-environment jsdom
/**
 * A Look is the whole rice: a theme, a wallpaper, the sliders, the fonts.
 *
 * The load-bearing test here is the first one. LOOK_FIELDS and NOT_A_LOOK must
 * together be exactly the settings that exist, so adding a setting later cannot
 * silently join the file format or silently be left out of it.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  captureLook, LOOK_FIELDS, looksStorage, MAX_LOOK_NAME, MAX_SLIDESHOW_IDS,
  NOT_A_LOOK, patchFor, RESTORE_POINT_ID, sanitizeLook,
} from './looks';
import { DEFAULTS, MIN_SURFACE_ALPHA } from './settingsService';
import { MAX_BG_BLUR } from './backgroundService';
import type { CustomTheme } from './customTheme';

const MINE: CustomTheme = {
  id: 'custom-abc', name: 'Mine', createdAt: '2026-08-31T00:00:00.000Z',
  base: 'nord', paper: '#101010', ink: '#f0f0f0', accent: '#ff8800',
};

describe('the two field lists', () => {
  it('classifies every setting as a look or not a look', () => {
    // The whole design rests on this. A setting added in 0.9 turns it red until
    // someone decides which of the two it is.
    expect([...LOOK_FIELDS, ...NOT_A_LOOK].sort()).toEqual(Object.keys(DEFAULTS).sort());
  });

  it('never puts a setting in both', () => {
    const both = (LOOK_FIELDS as readonly string[]).filter(f => (NOT_A_LOOK as readonly string[]).includes(f));
    expect(both).toEqual([]);
  });

  it('keeps behaviour out of a Look', () => {
    // Each of these looks like appearance and is not: a mode you are in, how
    // the editor behaves as you type, your data, your security, your hardware.
    for (const field of ['zenMode', 'typewriter', 'globalTags', 'autoLockMinutes', 'micDeviceId']) {
      expect(LOOK_FIELDS).not.toContain(field);
    }
  });
});

describe('captureLook', () => {
  it('takes the look fields and nothing else', () => {
    const look = captureLook('Mine', DEFAULTS, 'nord', []);
    expect(Object.keys(look.settings).sort()).toEqual([...LOOK_FIELDS].sort());
  });

  it('carries the whole custom theme when the theme is one', () => {
    // The theme id alone is useless on someone else's machine: nothing there
    // has ever heard of custom-abc.
    const look = captureLook('Mine', DEFAULTS, 'custom-abc', [MINE]);
    expect(look.customTheme).toEqual(MINE);
  });

  it('carries no theme body for a built-in', () => {
    expect(captureLook('Mine', DEFAULTS, 'nord', [MINE]).customTheme).toBeUndefined();
  });

  it('carries nothing for a custom theme that is already gone', () => {
    const look = captureLook('Mine', DEFAULTS, 'custom-gone', []);
    expect(look.customTheme).toBeUndefined();
  });
});

describe('sanitizeLook', () => {
  it('round-trips a captured look unchanged', () => {
    const look = captureLook('Mine', DEFAULTS, 'custom-abc', [MINE]);
    expect(sanitizeLook(JSON.parse(JSON.stringify(look)))).toEqual(look);
  });

  it.each([null, undefined, 42, 'nope', [], {}, { id: 'x' }, { id: 'x', settings: 1 }])(
    'refuses %p', raw => {
      expect(sanitizeLook(raw)).toBeNull();
    });

  it('drops keys that are not look fields', () => {
    // The file came from someone else. Auto-lock is theirs to set, not yours.
    const look = captureLook('Mine', DEFAULTS, 'nord', []);
    const out = sanitizeLook({
      ...look,
      settings: { ...look.settings, autoLockMinutes: 99, apiKey: 'sk-live', globalTags: ['x'] },
    })!;
    expect('autoLockMinutes' in out.settings).toBe(false);
    expect('apiKey' in out.settings).toBe(false);
    expect('globalTags' in out.settings).toBe(false);
  });

  it('clamps sliders that arrived out of range', () => {
    const look = captureLook('Mine', DEFAULTS, 'nord', []);
    const out = sanitizeLook({
      ...look,
      settings: { ...look.settings, bgBlur: 9999, alphaEditor: -5, bgDim: 1e9 },
    })!;
    expect(out.settings.bgBlur).toBe(MAX_BG_BLUR);
    expect(out.settings.alphaEditor).toBe(MIN_SURFACE_ALPHA);
    expect(out.settings.bgDim).toBe(100);
  });

  it('falls back to the default for an enum that is not one', () => {
    const look = captureLook('Mine', DEFAULTS, 'nord', []);
    const out = sanitizeLook({
      ...look,
      settings: { ...look.settings, bgFit: 'sideways', readingMode: 'telepathy', vizBarCount: 7 },
    })!;
    expect(out.settings.bgFit).toBe(DEFAULTS.bgFit);
    expect(out.settings.readingMode).toBe(DEFAULTS.readingMode);
    expect(out.settings.vizBarCount).toBe(DEFAULTS.vizBarCount);
  });

  it('caps a name and a slideshow from a hostile file', () => {
    const look = captureLook('x'.repeat(10_000), DEFAULTS, 'nord', []);
    const out = sanitizeLook({
      ...look,
      settings: { ...look.settings, slideshowIds: Array(10_000).fill('a') },
    })!;
    expect(out.name.length).toBe(MAX_LOOK_NAME);
    expect(out.settings.slideshowIds.length).toBe(MAX_SLIDESHOW_IDS);
  });

  it('rejects a background colour it cannot parse', () => {
    // bgAccent reaches a CSS declaration. url(...) must never survive.
    const look = captureLook('Mine', DEFAULTS, 'nord', []);
    const out = sanitizeLook({ ...look, settings: { ...look.settings, bgAccent: 'url(evil)' } })!;
    expect(out.settings.bgAccent).toBeNull();
  });

  it('keeps a background colour it can parse', () => {
    const look = captureLook('Mine', DEFAULTS, 'nord', []);
    const out = sanitizeLook({ ...look, settings: { ...look.settings, bgAccent: '#ff8800' } })!;
    expect(out.settings.bgAccent).toBe('#ff8800');
  });

  it('refuses a background id in no known form', () => {
    const look = captureLook('Mine', DEFAULTS, 'nord', []);
    const out = sanitizeLook({ ...look, settings: { ...look.settings, background: 'javascript:alert(1)' } })!;
    expect(out.settings.background).toBe(DEFAULTS.background);
  });

  it('drops a custom theme body that does not survive its own rules', () => {
    const look = captureLook('Mine', DEFAULTS, 'custom-abc', [MINE]);
    const out = sanitizeLook({ ...look, customTheme: { id: 'custom-abc' } })!;
    expect(out.customTheme).toBeUndefined();
  });

  it('caps a font family long enough to be an attack rather than a name', () => {
    const look = captureLook('Mine', DEFAULTS, 'nord', []);
    const out = sanitizeLook({ ...look, settings: { ...look.settings, fontFamily: 'a'.repeat(5_000) } })!;
    expect(out.settings.fontFamily.length).toBeLessThanOrEqual(120);
  });
});

describe('patchFor', () => {
  it('leaves out what never travelled', () => {
    const look = { ...captureLook('Mine', DEFAULTS, 'nord', []), missing: ['background' as const] };
    expect('background' in patchFor(look)).toBe(false);
    expect(patchFor(look).bgBlur).toBe(DEFAULTS.bgBlur);
  });

  it('hands over copies of its arrays, not the originals', () => {
    // Otherwise editing the slideshow would edit the saved Look as well.
    const look = captureLook('Mine', DEFAULTS, 'nord', []);
    const patch = patchFor(look);
    expect(patch.slideshowIds).not.toBe(look.settings.slideshowIds);
  });
});

describe('looksStorage', () => {
  beforeEach(() => localStorage.clear());

  it('starts empty and survives a round trip', () => {
    expect(looksStorage.load()).toEqual([]);
    const look = captureLook('Mine', DEFAULTS, 'nord', []);
    looksStorage.save([look]);
    expect(looksStorage.load()).toEqual([look]);
  });

  it('replaces by id rather than appending', () => {
    const look = captureLook('Mine', DEFAULTS, 'nord', []);
    looksStorage.upsert(look);
    const next = looksStorage.upsert({ ...look, name: 'Renamed' });
    expect(next).toHaveLength(1);
    expect(next[0].name).toBe('Renamed');
  });

  it('removes by id', () => {
    const look = captureLook('Mine', DEFAULTS, 'nord', []);
    looksStorage.upsert(look);
    expect(looksStorage.remove(look.id)).toEqual([]);
  });

  it.each([
    ['not json', 'nonsense{'],
    ['not an array', '{"a":1}'],
    ['an array of rubbish', '[null,42,"x",{"id":"y"}]'],
  ])('boots readable when storage holds %s', (_label, raw) => {
    // Hostile storage is a whole section of the 0.8.3 ledger. Losing the Looks
    // is fine; failing to start is not.
    localStorage.setItem('anamnesis.looks', raw);
    expect(looksStorage.load()).toEqual([]);
  });

  it('keeps the good entries out of a partly bad list', () => {
    const look = captureLook('Mine', DEFAULTS, 'nord', []);
    localStorage.setItem('anamnesis.looks', JSON.stringify([null, look, 42]));
    expect(looksStorage.load()).toEqual([look]);
  });
});

describe('the restore point', () => {
  beforeEach(() => localStorage.clear());

  it('is one reserved slot, overwritten rather than piled up', () => {
    // Five imports must not leave five near-identical cards.
    looksStorage.upsert({ ...captureLook('a', DEFAULTS, 'nord', []), id: RESTORE_POINT_ID });
    looksStorage.upsert({ ...captureLook('b', DEFAULTS, 'sepia', []), id: RESTORE_POINT_ID });
    const all = looksStorage.load();
    expect(all).toHaveLength(1);
    expect(all[0].theme).toBe('sepia');
  });
});
