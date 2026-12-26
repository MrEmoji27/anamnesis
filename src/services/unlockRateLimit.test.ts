// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bumpFailure, checkRateLimit, clearRateLimit, MAX_FAILURES } from './unlockRateLimit';

beforeEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

describe('the unlock cooldown', () => {
  it('allows attempts until the limit', () => {
    for (let i = 0; i < MAX_FAILURES - 1; i++) bumpFailure('d1', 'recovery');
    expect(checkRateLimit('d1', 'recovery')).toBe(true);
  });

  it('blocks once the limit is reached', () => {
    for (let i = 0; i < MAX_FAILURES; i++) bumpFailure('d1', 'recovery');
    expect(checkRateLimit('d1', 'recovery')).toBe(false);
  });

  it('survives a restart', () => {
    // The whole point of the change: the old implementation was a module-level
    // Map, so closing the app handed the attacker a fresh five attempts.
    for (let i = 0; i < MAX_FAILURES; i++) bumpFailure('d1', 'recovery');
    vi.resetModules();
    return import('./unlockRateLimit').then(reloaded => {
      expect(reloaded.checkRateLimit('d1', 'recovery')).toBe(false);
    });
  });

  it('expires after the cooldown', () => {
    vi.useFakeTimers();
    for (let i = 0; i < MAX_FAILURES; i++) bumpFailure('d1', 'recovery');
    expect(checkRateLimit('d1', 'recovery')).toBe(false);
    vi.advanceTimersByTime(31_000);
    expect(checkRateLimit('d1', 'recovery')).toBe(true);
  });

  it('keeps diaries and kinds apart', () => {
    for (let i = 0; i < MAX_FAILURES; i++) bumpFailure('d1', 'recovery');
    expect(checkRateLimit('d2', 'recovery')).toBe(true);
    expect(checkRateLimit('d1', 'secq')).toBe(true);
  });

  it('clears on success', () => {
    for (let i = 0; i < MAX_FAILURES; i++) bumpFailure('d1', 'recovery');
    clearRateLimit('d1', 'recovery');
    expect(checkRateLimit('d1', 'recovery')).toBe(true);
  });

  it('treats unreadable storage as no cooldown rather than throwing', () => {
    localStorage.setItem('anamnesis.unlockCooldown', 'not json');
    expect(() => checkRateLimit('d1', 'recovery')).not.toThrow();
    expect(checkRateLimit('d1', 'recovery')).toBe(true);
  });
});