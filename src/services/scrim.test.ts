/**
 * The scrim is what makes transparency safe over an arbitrary wallpaper.
 *
 * It is paper coloured, so restoring paper behind text restores the
 * ink-on-paper contrast the theme was designed for, whatever the image
 * underneath happens to be. That is why the maths only ever sees an alpha and
 * never a pixel: we are not measuring the wallpaper, we are burying it.
 */
import { describe, expect, it } from 'vitest';
import { effectiveAlpha, scrimAlpha, scrimTargetFor, SCRIM_TARGET_DEFAULT, SCRIM_TARGETS } from './scrim';

describe('scrimAlpha', () => {
  it('does nothing to a solid surface', () => {
    expect(scrimAlpha(1)).toBe(0);
  });

  it('does nothing once the surface already meets the target', () => {
    expect(scrimAlpha(SCRIM_TARGET_DEFAULT)).toBe(0);
    expect(scrimAlpha(0.9, 0.82)).toBe(0);
  });

  it('solves a + s(1-a) = t', () => {
    expect(scrimAlpha(0.45, 0.82)).toBeCloseTo(0.6727, 4);
    const a = 0.45;
    const s = scrimAlpha(a, 0.82);
    expect(a + s * (1 - a)).toBeCloseTo(0.82, 6);
  });

  it('needs the full target on a fully transparent surface', () => {
    expect(scrimAlpha(0, 0.82)).toBeCloseTo(0.82, 6);
  });

  it('treats unusable input as solid rather than guessing', () => {
    // A NaN alpha must not produce a NaN CSS value: the declaration would be
    // dropped and text would lose its protection with no visible symptom.
    expect(scrimAlpha(Number.NaN)).toBe(0);
    expect(scrimAlpha(1.5)).toBe(0);
    expect(scrimAlpha(-1, 0.82)).toBeCloseTo(0.82, 6);
  });

  it('stays inside [0,1] for any target', () => {
    for (const a of [0, 0.1, 0.5, 0.9, 1]) {
      for (const t of [0, 0.5, 0.82, 1]) {
        const s = scrimAlpha(a, t);
        expect(s, `a=${a} t=${t}`).toBeGreaterThanOrEqual(0);
        expect(s, `a=${a} t=${t}`).toBeLessThanOrEqual(1);
        expect(Number.isFinite(s), `a=${a} t=${t}`).toBe(true);
      }
    }
  });
});

describe('scrimTargetFor', () => {
  it('falls back to the default for an unknown or missing theme', () => {
    expect(scrimTargetFor(undefined)).toBe(SCRIM_TARGET_DEFAULT);
    expect(scrimTargetFor('no-such-theme')).toBe(SCRIM_TARGET_DEFAULT);
  });

  it('only overrides a theme with a measured reason', () => {
    // Every entry exists because the audit failed that theme, and the comment
    // beside it names the ratio that forced it. A guess in this map would look
    // exactly like knowledge.
    for (const [id, value] of Object.entries(SCRIM_TARGETS)) {
      expect(value, id).toBeGreaterThan(SCRIM_TARGET_DEFAULT);
      expect(value, id).toBeLessThanOrEqual(1);
    }
  });

  it('uses the override for the theme that needed one', () => {
    expect(scrimTargetFor('everforest-light')).toBeGreaterThan(SCRIM_TARGET_DEFAULT);
  });
});

describe('effectiveAlpha', () => {
  it('multiplies the setting by the alpha the theme bakes in', () => {
    // --card-bg carries 0.85 to 0.90 depending on the theme, so the Solid look
    // was never actually solid over a wallpaper.
    expect(effectiveAlpha(1, 0.85)).toBeCloseTo(0.85, 6);
    expect(effectiveAlpha(0.5, 0.9)).toBeCloseTo(0.45, 6);
  });

  it('treats a missing card alpha as opaque', () => {
    expect(effectiveAlpha(0.6, Number.NaN)).toBeCloseTo(0.6, 6);
  });

  it('clamps both inputs', () => {
    expect(effectiveAlpha(2, 2)).toBe(1);
    expect(effectiveAlpha(-1, 0.9)).toBe(0);
  });
});
