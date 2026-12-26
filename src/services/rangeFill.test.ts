/**
 * The arithmetic behind the filled track. Node-env; the DOM plumbing is a
 * delegated listener plus a sync pass, which the runtime checks cover.
 *
 * Worth testing because the fill is the only thing telling you where a slider
 * sits once the browser's own painted fill is gone, and a slider that reads
 * wrong is worse than one with no fill at all.
 */
import { describe, expect, it } from 'vitest';
import { fillPercent } from './rangeFill';

describe('fillPercent', () => {
  it('maps a value onto its range', () => {
    expect(fillPercent(0, 0, 100)).toBe(0);
    expect(fillPercent(50, 0, 100)).toBe(50);
    expect(fillPercent(100, 0, 100)).toBe(100);
  });

  it('handles a range that does not start at zero', () => {
    // Blur amount runs 2..40, so 12 is a little over a quarter of the way.
    expect(fillPercent(12, 2, 40)).toBeCloseTo(26.32, 1);
    expect(fillPercent(2, 2, 40)).toBe(0);
    expect(fillPercent(40, 2, 40)).toBe(100);
  });

  it('handles fractional ranges', () => {
    // Speech rate: 0.5 to 2.0.
    expect(fillPercent(1.25, 0.5, 2)).toBe(50);
  });

  it('clamps a value outside the range', () => {
    // A stored setting can outlive the range it was written for.
    expect(fillPercent(-20, 0, 100)).toBe(0);
    expect(fillPercent(500, 0, 100)).toBe(100);
  });

  it('never divides by zero or returns NaN', () => {
    // A NaN would reach CSS as an invalid length and silently kill the track.
    expect(fillPercent(5, 10, 10)).toBe(0);
    expect(fillPercent(5, 10, 0)).toBe(0);
    expect(fillPercent(NaN, 0, 100)).toBe(0);
    expect(fillPercent(5, NaN, 100)).toBe(0);
  });
});
