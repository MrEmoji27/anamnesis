import { describe, expect, it } from 'vitest';
import { indexOfDate, readableEntries, stepIndex } from './navigation';
import type { Entry } from '../types';

const entry = (date: string): Entry => ({
  id: `e-${date}`, date, title: '', content: '', tags: [],
  bookmarked: false, createdAt: date, updatedAt: date,
});

const diary = [entry('2026-08-28'), entry('2026-08-29'), entry('2026-08-30')];
const TODAY = '2026-08-30';

describe('readableEntries', () => {
  it('leaves today out by default', () => {
    expect(readableEntries(diary, TODAY, false).map(e => e.date))
      .toEqual(['2026-08-29', '2026-08-28']);
  });

  it('includes today when asked', () => {
    expect(readableEntries(diary, TODAY, true)).toHaveLength(3);
  });

  it('orders newest first, so the reader opens on the most recent', () => {
    expect(readableEntries(diary, TODAY, true)[0].date).toBe('2026-08-30');
  });

  it('drops entries with no date rather than sorting them randomly', () => {
    const broken = [...diary, { ...entry(''), id: 'no-date' }];
    expect(readableEntries(broken, TODAY, true).some(e => e.id === 'no-date')).toBe(false);
  });

  it('handles an empty diary', () => {
    expect(readableEntries([], TODAY, true)).toEqual([]);
  });
});

describe('stepIndex', () => {
  it('moves forward and back', () => {
    expect(stepIndex(1, 1, 3)).toBe(2);
    expect(stepIndex(1, -1, 3)).toBe(0);
  });

  it('stops at both ends instead of wrapping', () => {
    // Wrapping from the last entry to the first reads as a glitch, not a
    // feature: you lose your place with no way to tell it happened.
    expect(stepIndex(2, 1, 3)).toBe(2);
    expect(stepIndex(0, -1, 3)).toBe(0);
  });

  it('survives an empty list', () => {
    expect(stepIndex(0, 1, 0)).toBe(0);
    expect(stepIndex(0, -1, 0)).toBe(0);
  });

  it('clamps an index that is already out of range', () => {
    expect(stepIndex(99, 1, 3)).toBe(2);
    expect(stepIndex(-5, -1, 3)).toBe(0);
  });
});

describe('indexOfDate', () => {
  it('finds the entry for a date', () => {
    expect(indexOfDate(readableEntries(diary, TODAY, true), '2026-08-29')).toBe(1);
  });

  it('returns 0 when the date is not readable', () => {
    // Opening the reader on a date with no entry lands on the newest one
    // rather than on nothing.
    expect(indexOfDate(readableEntries(diary, TODAY, false), TODAY)).toBe(0);
    expect(indexOfDate([], '2026-08-30')).toBe(0);
  });
});
