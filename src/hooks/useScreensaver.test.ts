/**
 * v0.8.0 — the pure half of the screensaver: settings → idle delay.
 *
 * Node-env (no jsdom), so it runs in the single-file mode this machine is
 * limited to; the timer/DOM half is on the runtime checklist instead.
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_SCREENSAVER_MINUTES,
  MIN_SCREENSAVER_MINUTES,
  screensaverIdleMs,
} from './useScreensaver';

const settings = (patch: { screensaverEnabled?: boolean; screensaverMinutes?: number }) => ({
  screensaverEnabled: true,
  screensaverMinutes: 5,
  ...patch,
});

describe('screensaverIdleMs', () => {
  it('is null while the screensaver is off', () => {
    expect(screensaverIdleMs(settings({ screensaverEnabled: false }))).toBeNull();
  });

  it('converts minutes to ms', () => {
    expect(screensaverIdleMs(settings({ screensaverMinutes: 5 }))).toBe(300_000);
  });

  it('clamps to the supported range', () => {
    expect(screensaverIdleMs(settings({ screensaverMinutes: 9999 })))
      .toBe(MAX_SCREENSAVER_MINUTES * 60_000);
    expect(screensaverIdleMs(settings({ screensaverMinutes: 0.2 })))
      .toBe(MIN_SCREENSAVER_MINUTES * 60_000);
  });

  it('treats junk as off rather than as "immediately"', () => {
    // A zero or NaN delay would blank the UI the moment the setting was saved.
    expect(screensaverIdleMs(settings({ screensaverMinutes: 0 }))).toBeNull();
    expect(screensaverIdleMs(settings({ screensaverMinutes: -5 }))).toBeNull();
    expect(screensaverIdleMs(settings({ screensaverMinutes: NaN }))).toBeNull();
  });
});
