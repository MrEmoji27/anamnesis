/**
 * The picker's order. THEMES is chronological, which put all eleven of the
 * 0.8.5 themes at the end of their group: the collection, and then some newer
 * ones. Fifty-nine of anything needs an order someone can scan.
 */
import { describe, expect, it } from 'vitest';
import { sortedThemes, themeHue, THEMES, type ThemeId } from './themeService';

describe('themeHue', () => {
  it.each([
    ['#ff0000', 0],
    ['#00ff00', 120],
    ['#0000ff', 240],
  ])('reads %s as hue %i', (hex, hue) => {
    expect(Math.round(themeHue(hex).hue)).toBe(hue);
  });

  it('reports a grey as having no saturation to speak of', () => {
    expect(themeHue('#808080').sat).toBe(0);
    // The genuinely neutral themes, which are the ones the sort sets aside.
    expect(themeHue('#121212').sat).toBe(0); // Mono
    expect(themeHue('#f4f4f6').chroma).toBeLessThan(0.015); // Smoke
  });

  it('does not call a warm near-black neutral', () => {
    // Midnight is #12100e, which measures 0.22: faint, but a real warmth, and
    // it belongs among the warm darks rather than in the greys.
    expect(themeHue('#12100e').chroma).toBeGreaterThan(0.015);
  });
});

describe('sortedThemes', () => {
  it('keeps every theme in its group and loses none', () => {
    for (const group of ['classic', 'dark', 'light'] as const) {
      const sorted = sortedThemes(group);
      const original = THEMES.filter(t => t.group === group);
      expect(sorted).toHaveLength(original.length);
      expect(new Set(sorted.map(t => t.id))).toEqual(new Set(original.map(t => t.id)));
    }
  });

  it('runs the coloured ones up the hue wheel', () => {
    const hues = sortedThemes('light')
      .map(t => themeHue(t.colors.bg))
      .filter(h => h.chroma >= 0.015)
      .map(h => h.hue);
    expect(hues).toEqual([...hues].sort((a, b) => a - b));
  });

  it('puts the greys at the end rather than sorting them as red', () => {
    // A neutral background has a hue of 0, which would drop every grey in
    // among the reds and make both groups look wrong.
    const dark = sortedThemes('dark');
    const firstNeutral = dark.findIndex(t => themeHue(t.colors.bg).chroma < 0.015);
    expect(firstNeutral).toBeGreaterThan(0);
    expect(dark.slice(firstNeutral).every(t => themeHue(t.colors.bg).chroma < 0.015)).toBe(true);
  });

  it('no longer leaves the newest themes stranded at the end', () => {
    // The point of the whole exercise: Petrol, Moss and the rest sit among
    // their relatives now.
    const dark = sortedThemes('dark').map(t => t.id);
    const newest: ThemeId[] = ['petrol', 'moss', 'aubergine', 'claret', 'cocoa'];
    const positions = newest.map(id => dark.indexOf(id));
    expect(Math.min(...positions)).toBeLessThan(dark.length - newest.length);
  });

  it('is stable enough to be worth calling on every render', () => {
    expect(sortedThemes('dark').map(t => t.id)).toEqual(sortedThemes('dark').map(t => t.id));
  });
});
