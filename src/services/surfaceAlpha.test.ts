// @vitest-environment jsdom
/**
 * v0.8.0 — the runtime half of surface transparency: applySurface()
 * writing the CSS vars onto <html>, and clamping the user's input.
 *
 * The stylesheet half (every theme declaring its RGB triples) is asserted in
 * themePalette.test.ts, which is node-env so it runs without jsdom.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { MIN_SURFACE_ALPHA, settingsService } from './settingsService';
import type { Settings } from './settingsService';

const base = () => settingsService.load();
const read = (name: string) => document.documentElement.style.getPropertyValue(name);

describe('applySurface', () => {
  beforeEach(() => {
    document.documentElement.removeAttribute('style');
  });

  it('defaults to a no-op: every alpha is 1 and glass is off', () => {
    settingsService.applySurface(base());
    expect(read('--alpha-sidebar')).toBe('1');
    expect(read('--alpha-editor')).toBe('1');
    expect(read('--alpha-panel')).toBe('1');
    expect(read('--glass-blur')).toBe('0px');
  });

  it('maps percentages onto 0-1 multipliers', () => {
    settingsService.applySurface({ ...base(), alphaSidebar: 60, alphaEditor: 85, alphaPanel: 40 });
    expect(read('--alpha-sidebar')).toBe('0.6');
    expect(read('--alpha-editor')).toBe('0.85');
    expect(read('--alpha-panel')).toBe('0.4');
  });

  it('clamps below the floor so a surface can never vanish entirely', () => {
    settingsService.applySurface({ ...base(), alphaSidebar: 0, alphaEditor: -50, alphaPanel: 5 });
    const floor = String(MIN_SURFACE_ALPHA / 100);
    expect(read('--alpha-sidebar')).toBe(floor);
    expect(read('--alpha-editor')).toBe(floor);
    expect(read('--alpha-panel')).toBe(floor);
  });

  it('clamps above 100 and survives NaN', () => {
    settingsService.applySurface({
      ...base(),
      alphaPanel: 400,
      alphaEditor: NaN as unknown as number,
    });
    expect(read('--alpha-panel')).toBe('1');
    expect(read('--alpha-editor')).toBe('1');
  });

  it('only emits a blur radius when frosted glass is enabled', () => {
    const s: Settings = { ...base(), glassBlur: false, glassBlurRadius: 20 };
    settingsService.applySurface(s);
    expect(read('--glass-blur')).toBe('0px');

    settingsService.applySurface({ ...s, glassBlur: true });
    expect(read('--glass-blur')).toBe('20px');
  });

  it('caps the blur radius', () => {
    settingsService.applySurface({ ...base(), glassBlur: true, glassBlurRadius: 999 });
    expect(read('--glass-blur')).toBe('40px');
  });

  it('is also applied by the general apply() path', () => {
    settingsService.apply({ ...base(), alphaPanel: 50 });
    expect(read('--alpha-panel')).toBe('0.5');
  });
});
