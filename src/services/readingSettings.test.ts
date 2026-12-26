/**
 * Reading is primarily for past entries, so today is opt-in: today's entry is a
 * writing surface first, and silently sweeping it into the reader would change
 * what the Read button means.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULTS } from './settingsService';

describe('reading settings', () => {
  it('defaults to the page mode', () => {
    expect(DEFAULTS.readingMode).toBe('page');
  });

  it('leaves today out until asked', () => {
    expect(DEFAULTS.readingIncludesToday).toBe(false);
  });
});
