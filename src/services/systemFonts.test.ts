// src/services/systemFonts.test.ts
import { describe, expect, it } from 'vitest';
import { normalizeFontNames, systemFamilyOf } from './systemFonts';

describe('normalizeFontNames', () => {
  it('drops the file-type tag', () => {
    expect(normalizeFontNames(['Arial (TrueType)'])).toEqual(['Arial']);
  });

  it('folds style variants into their family', () => {
    const out = normalizeFontNames([
      'Arial (TrueType)',
      'Arial Bold (TrueType)',
      'Arial Bold Italic (TrueType)',
      'Arial Italic (TrueType)',
    ]);
    expect(out).toEqual(['Arial']);
  });

  it('keeps a style word that is part of the real name', () => {
    // "Ultra Bold Display" is the family. There is no "Ultra Bold" in the
    // list, so the trailing word is load-bearing and must survive.
    const out = normalizeFontNames(['Ultra Bold Display (TrueType)']);
    expect(out).toEqual(['Ultra Bold Display']);
  });

  it('sorts and dedupes across both hives', () => {
    expect(normalizeFontNames(['Verdana (TrueType)', 'Arial (TrueType)', 'Verdana (TrueType)']))
      .toEqual(['Arial', 'Verdana']);
  });

  it('discards entries that normalize to nothing', () => {
    expect(normalizeFontNames(['(TrueType)', '   ', ''])).toEqual([]);
  });

  it('handles a multi-family entry by taking each name', () => {
    // Some entries list several families against one file.
    expect(normalizeFontNames(['Cambria & Cambria Math (TrueType)']))
      .toEqual(['Cambria', 'Cambria Math']);
  });
});
/**
 * Cases taken from a real Windows registry dump (486 entries), not invented.
 * The first rule shipped here folded only when the bare stem was itself
 * registered, which left dozens of duplicates because most families register
 * their regular weight as "X Regular" and never register a bare "X".
 */
describe('normalizeFontNames against real registry shapes', () => {
  it('folds a family that never registers its bare name', () => {
    const out = normalizeFontNames([
      'Orbitron Black (TrueType)',
      'Orbitron Bold (TrueType)',
      'Orbitron Medium (TrueType)',
      'Orbitron Regular (TrueType)',
      'Orbitron SemiBold (TrueType)',
    ]);
    expect(out).toEqual(['Orbitron']);
  });

  it('keeps a style word that is the family name', () => {
    // Only one entry reduces to each of these stems, so the trailing word is
    // load-bearing. All four are real families on Windows.
    const out = normalizeFontNames([
      'Rage Italic (TrueType)',
      'Vivaldi Italic (TrueType)',
      'Magneto Bold (TrueType)',
    ]);
    expect(out).toEqual(['Magneto Bold', 'Rage Italic', 'Vivaldi Italic']);
  });

  it('separates a family from its wider relative', () => {
    const out = normalizeFontNames([
      'Yu Gothic Bold (TrueType)',
      'Yu Gothic Light (TrueType)',
      'Yu Gothic Regular (TrueType)',
      'Yu Gothic UI Bold (TrueType)',
      'Yu Gothic UI Light (TrueType)',
      'Yu Gothic UI Regular (TrueType)',
    ]);
    expect(out).toEqual(['Yu Gothic', 'Yu Gothic UI']);
  });

  it('still folds when the bare name is registered too', () => {
    const out = normalizeFontNames([
      'Arial (TrueType)',
      'Arial Bold (TrueType)',
      'Arial Bold Italic (TrueType)',
      'Arial Italic (TrueType)',
    ]);
    expect(out).toEqual(['Arial']);
  });
});

describe('the Regular suffix', () => {
  it('comes off even when nothing shares the stem', () => {
    // Cascadia ships as one variable font, so there is no sibling weight to
    // share a stem with. It is also the app's own mono default, so getting
    // this wrong puts the shipped font in the picker under the wrong name.
    expect(normalizeFontNames(['Cascadia Code Regular (TrueType)'])).toEqual(['Cascadia Code']);
    expect(normalizeFontNames(['Cascadia Mono Regular (TrueType)'])).toEqual(['Cascadia Mono']);
  });

  it('does not strip other style words on their own', () => {
    // Britannic Bold and Cooper Black really are the family names.
    expect(normalizeFontNames(['Britannic Bold (TrueType)'])).toEqual(['Britannic Bold']);
    expect(normalizeFontNames(['Cooper Black (TrueType)'])).toEqual(['Cooper Black']);
  });

  it('never reduces a name to nothing', () => {
    expect(normalizeFontNames(['Regular (TrueType)'])).toEqual(['Regular']);
  });
});

describe('systemFamilyOf', () => {
  it('reads the family out of a tagged setting', () => {
    expect(systemFamilyOf('system:Cascadia Code')).toBe('Cascadia Code');
  });

  it('ignores settings that are not system fonts', () => {
    // A bare id is a built-in, a custom-font- id is an imported file. Both
    // resolve by other paths and must not be mistaken for an installed family.
    expect(systemFamilyOf('serif')).toBeNull();
    expect(systemFamilyOf('custom-font-abc123')).toBeNull();
  });

  it('ignores an empty or whitespace family', () => {
    expect(systemFamilyOf('system:')).toBeNull();
    expect(systemFamilyOf('system:   ')).toBeNull();
  });

  it('survives a non-string', () => {
    expect(systemFamilyOf(undefined as unknown as string)).toBeNull();
  });
});
