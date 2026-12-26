import { describe, it, expect, vi, afterEach } from 'vitest';
import { toDateKey, formatLongDate, formatRelativeTime, getMonthDays, getTodayButtonLabel, weekdayLabels } from './date';

afterEach(() => vi.useRealTimers());

describe('toDateKey', () => {
  it('formats a local date as YYYY-MM-DD with zero padding', () => {
    expect(toDateKey(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(toDateKey(new Date(2026, 11, 31))).toBe('2026-12-31');
  });

  it('uses LOCAL time, not UTC (0.6.9 timezone regression)', () => {
    // 23:30 local on Jan 5 — in any UTC-offset west of 0 the UTC date differs,
    // but the entry must belong to the local calendar day.
    const lateNight = new Date(2026, 0, 5, 23, 30);
    expect(toDateKey(lateNight)).toBe('2026-01-05');
    const earlyMorning = new Date(2026, 0, 5, 0, 15);
    expect(toDateKey(earlyMorning)).toBe('2026-01-05');
  });
});

describe('formatLongDate', () => {
  it('renders the dateKey day regardless of timezone (noon anchor)', () => {
    // Must contain the key's own day-of-month — the T12:00:00 anchor prevents
    // the off-by-one-day rendering bug for non-UTC timezones.
    expect(formatLongDate('2026-06-12')).toMatch(/June 12, 2026/);
    expect(formatLongDate('2026-01-01')).toMatch(/January 1, 2026/);
  });
});

describe('formatRelativeTime', () => {
  it('buckets seconds/minutes/hours correctly', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-12T12:00:00'));
    const at = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
    expect(formatRelativeTime(at(5_000))).toBe('just now');
    expect(formatRelativeTime(at(45_000))).toBe('45s ago');
    expect(formatRelativeTime(at(60_000))).toBe('1m ago');
    expect(formatRelativeTime(at(59 * 60_000))).toBe('59m ago');
    expect(formatRelativeTime(at(60 * 60_000))).toBe('1h ago');
    expect(formatRelativeTime(at(23 * 3_600_000))).toBe('23h ago');
  });
});

describe('getMonthDays', () => {
  it('always returns a full 6-week grid starting on Sunday', () => {
    const days = getMonthDays(new Date(2026, 5, 1)); // June 2026
    expect(days).toHaveLength(42);
    expect(days[0].date.getDay()).toBe(0);
    expect(days.filter(d => d.inMonth)).toHaveLength(30);
    // Grid is contiguous calendar days
    for (let i = 1; i < days.length; i++) {
      const diff = days[i].date.getTime() - days[i - 1].date.getTime();
      // 23–25h tolerates DST transitions inside the grid
      expect(diff).toBeGreaterThanOrEqual(23 * 3_600_000);
      expect(diff).toBeLessThanOrEqual(25 * 3_600_000);
    }
  });
});

describe('getTodayButtonLabel', () => {
  const today = '2026-06-12';
  it('labels today, adjacent days, and ranges', () => {
    expect(getTodayButtonLabel(today, today)).toBe('Today');
    expect(getTodayButtonLabel('2026-06-13', today)).toBe('Today (Tomorrow)');
    expect(getTodayButtonLabel('2026-06-11', today)).toBe('Today (Yesterday)');
    expect(getTodayButtonLabel('2026-06-15', today)).toBe('Today (in 3 days)');
    expect(getTodayButtonLabel('2026-06-05', today)).toBe('Today (1 week ago)');
    expect(getTodayButtonLabel('2026-07-20', today)).toBe('Today (in 1 month)');
  });

  it('is DST-safe across a spring-forward boundary (rounded day diff)', () => {
    // US DST 2026: March 8. 23h day must still count as 1 day, not 0.
    expect(getTodayButtonLabel('2026-03-09', '2026-03-08')).toBe('Today (Tomorrow)');
  });
});

describe('the week can start on Monday', () => {
  // firstDayOfWeek has had a toggle in Settings since 0.6.x and nothing ever
  // read it: getMonthDays hardcoded Sunday, so picking Monday changed nothing.
  const march = new Date(2026, 2, 15); // March 2026; the 1st is a Sunday

  it('starts the grid on Sunday by default', () => {
    expect(getMonthDays(march)[0].date.getDay()).toBe(0);
  });

  it('starts the grid on Monday when asked', () => {
    expect(getMonthDays(march, 1)[0].date.getDay()).toBe(1);
  });

  it('still covers the whole month either way', () => {
    for (const start of [0, 1] as const) {
      const days = getMonthDays(march, start);
      const inMonth = days.filter(d => d.inMonth);
      expect(inMonth).toHaveLength(31);
      expect(inMonth[0].date.getDate()).toBe(1);
      expect(inMonth[30].date.getDate()).toBe(31);
    }
  });

  it('never drops the first day off the top of the grid', () => {
    // A month starting on Sunday, read Monday-first, needs the whole previous
    // week in front of it or the 1st lands in the last cell of row one.
    const days = getMonthDays(march, 1);
    expect(days.findIndex(d => d.inMonth)).toBe(6);
  });

  it('labels the weekdays in the order the grid uses', () => {
    expect(weekdayLabels(0)).toEqual(['S', 'M', 'T', 'W', 'T', 'F', 'S']);
    expect(weekdayLabels(1)).toEqual(['M', 'T', 'W', 'T', 'F', 'S', 'S']);
  });
});
