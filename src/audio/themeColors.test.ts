/**
 * The visualiser's theme ramp. Node-env: all of this is arithmetic on colours.
 *
 * The "Theme" scheme was three hardcoded greens taken from Parchment, so it was
 * correct on one theme out of forty-seven and quietly wrong on the rest. These
 * tests cover the parsing (Chromium hands back several different colour
 * notations depending on how the value was written) and the ramp, which has to
 * stay visible on a pale accent as well as a dark one.
 */
import { describe, expect, it } from 'vitest';
import { FALLBACK_RAMP, luminance, parseColor, rampFromAccent, themeRamp } from './themeColors';

describe('parseColor', () => {
  it('reads the notations getComputedStyle actually returns', () => {
    expect(parseColor('rgb(49, 122, 100)')).toEqual({ r: 49, g: 122, b: 100 });
    expect(parseColor('rgba(49, 122, 100, 0.5)')).toEqual({ r: 49, g: 122, b: 100 });
    // A value that came through color-mix resolves to this form.
    expect(parseColor('color(srgb 0.192157 0.478431 0.392157 / 1)')).toEqual({ r: 49, g: 122, b: 100 });
  });

  it('reads hex, including the short form', () => {
    expect(parseColor('#317a64')).toEqual({ r: 49, g: 122, b: 100 });
    expect(parseColor('#abc')).toEqual({ r: 170, g: 187, b: 204 });
  });

  it('returns null rather than guessing', () => {
    expect(parseColor('')).toBeNull();
    expect(parseColor('not a colour')).toBeNull();
    expect(parseColor('var(--accent)')).toBeNull();
  });
});

describe('rampFromAccent', () => {
  const LIGHT = { r: 232, g: 227, b: 215 };
  const DARK = { r: 18, g: 16, b: 14 };
  const lum = (step: string) => luminance(parseColor(step)!);

  it('puts the loudest step furthest from a light surface', () => {
    // The first version got this backwards: it built `high` lighter, which on
    // light paper drew pale bars on pale paper and looked switched off.
    const ramp = rampFromAccent({ r: 62, g: 125, b: 106 }, LIGHT);
    expect(lum(ramp.high)).toBeLessThan(lum(ramp.mid));
    expect(lum(ramp.mid)).toBeLessThan(lum(ramp.low));
    expect(luminance(LIGHT) - lum(ramp.high)).toBeGreaterThan(80);
  });

  it('inverts the ramp on a dark surface', () => {
    const ramp = rampFromAccent({ r: 62, g: 125, b: 106 }, DARK);
    expect(lum(ramp.high)).toBeGreaterThan(lum(ramp.mid));
    expect(lum(ramp.mid)).toBeGreaterThan(lum(ramp.low));
    expect(lum(ramp.high) - luminance(DARK)).toBeGreaterThan(80);
  });

  it('keeps the loudest step visible even when the accent matches the surface', () => {
    // A pale accent on light paper, which is the case that vanished.
    const ramp = rampFromAccent({ r: 245, g: 235, b: 180 }, LIGHT);
    expect(luminance(LIGHT) - lum(ramp.high)).toBeGreaterThan(50);
  });

  it('keeps every channel in range', () => {
    for (const accent of [{ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 }]) {
      for (const surface of [LIGHT, DARK]) {
        for (const step of Object.values(rampFromAccent(accent, surface))) {
          const rgb = parseColor(step)!;
          for (const c of [rgb.r, rgb.g, rgb.b]) {
            expect(c).toBeGreaterThanOrEqual(0);
            expect(c).toBeLessThanOrEqual(255);
          }
        }
      }
    }
  });
});

describe('themeRamp', () => {
  it('falls back to the old palette when there is no accent to read', () => {
    // Better a known-good green than a canvas drawn in "undefined".
    expect(themeRamp(null)).toEqual(FALLBACK_RAMP);
  });
});
