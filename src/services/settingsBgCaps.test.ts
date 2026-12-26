/**
 * v0.8.8 - the wallpaper caps as settings.
 *
 * Node-env: this tests the pure migration and the pure caps projection, not
 * `load()`, which needs localStorage.
 * The DOM half is a runtime check.
 *
 * The whole point of these tests is that nobody's wallpaper stops being
 * accepted. The size caps are the numbers the app always enforced; the length
 * cap ships at 0, because refusing a clip someone deliberately chose was never
 * the app's call to make.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULTS } from './settingsService';
import { DEFAULT_BG_CAPS, capsFrom, validateClip } from './backgroundService';

describe('the shipped defaults are the old constants', () => {
  it('matches the caps the app enforced before they were settings', () => {
    expect(DEFAULTS.bgMaxImageMB).toBe(DEFAULT_BG_CAPS.imageMB);
    expect(DEFAULTS.bgMaxClipMB).toBe(DEFAULT_BG_CAPS.clipMB);
    expect(DEFAULTS.bgMaxClipSeconds).toBe(DEFAULT_BG_CAPS.clipSeconds);
  });

  it('ships no length limit, so a clip of any length plays in full', () => {
    // A wallpaper clip has always played to its end and then looped. The cap
    // only decided which clips could be added, and refusing a film someone
    // deliberately chose was never the app's call. A limit is opt-in now.
    expect(DEFAULTS.bgMaxClipSeconds).toBe(0);
    expect(validateClip(1024, 3 * 60 * 60, capsFrom(DEFAULTS))).toBeNull();
  });

  it('ships motion at its natural speed', () => {
    expect(DEFAULTS.bgMotionSpeed).toBe(1);
  });
});

describe('capsFrom', () => {
  it('projects the three settings onto the caps the validators take', () => {
    const s = { ...DEFAULTS, bgMaxImageMB: 60, bgMaxClipMB: 150, bgMaxClipSeconds: 0 };
    expect(capsFrom(s)).toEqual({ imageMB: 60, clipMB: 150, clipSeconds: 0 });
  });

  it('falls back to the shipped cap for a value that is not a number', () => {
    // A Look from an older build, or a hand-edited settings blob. A missing
    // cap must not read as 0, which would silently mean "no limit".
    const s = { ...DEFAULTS, bgMaxClipMB: undefined as unknown as number };
    expect(capsFrom(s).clipMB).toBe(DEFAULT_BG_CAPS.clipMB);
  });

  it('keeps an explicit zero, which is the no-limit escape', () => {
    const s = { ...DEFAULTS, bgMaxClipSeconds: 0 };
    expect(capsFrom(s).clipSeconds).toBe(0);
  });
});
