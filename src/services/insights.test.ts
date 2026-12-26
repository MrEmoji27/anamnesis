import { describe, it, expect } from 'vitest';
import { computeInsights, buildTimeline, weekdayStats, bestWeekday, wordsTrend } from './insights';
import type { Entry } from '../types';

function entry(p: Partial<Entry> & { id: string; date: string }): Entry {
  return {
    title: '', content: '<p></p>', tags: [], bookmarked: false, wordCount: 0,
    mood: null, summary: null, embedding: null, documentFormat: 'html',
    contentText: '', contentMdBackup: null,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', ...p,
  } as Entry;
}

describe('computeInsights', () => {
  const entries = [
    entry({ id: '1', date: '2026-06-14', wordCount: 100, tags: ['Work'] }),
    entry({ id: '2', date: '2026-06-15', wordCount: 200, tags: ['Work', 'Ideas'] }),
    entry({ id: '3', date: '2026-06-16', wordCount: 300, tags: ['Work'] }),
    entry({ id: '4', date: '2026-05-02', wordCount: 50, tags: ['Personal'] }),
  ];

  it('totals, averages and first entry', () => {
    const i = computeInsights(entries, '2026-06-16');
    expect(i.totalEntries).toBe(4);
    expect(i.totalWords).toBe(650);
    expect(i.avgWordsPerEntry).toBe(163); // 650/4 = 162.5 → 163
    expect(i.firstEntryDate).toBe('2026-05-02');
  });

  it('top tags busiest-first', () => {
    const i = computeInsights(entries, '2026-06-16');
    expect(i.topTags[0]).toEqual({ tag: 'Work', count: 3 });
  });

  it('entries by month and busiest month', () => {
    const i = computeInsights(entries, '2026-06-16');
    expect(i.entriesByMonth).toEqual([{ month: '2026-05', count: 1 }, { month: '2026-06', count: 3 }]);
    expect(i.busiestMonth).toEqual({ month: '2026-06', count: 3 });
  });

  it('computes current and longest streaks', () => {
    const i = computeInsights(entries, '2026-06-16');
    expect(i.currentStreak).toBe(3); // 14,15,16
    expect(i.longestStreak).toBe(3);
  });

  it('current streak stays live if today is missing but yesterday is present', () => {
    const i = computeInsights(entries, '2026-06-17');
    expect(i.currentStreak).toBe(3); // counts back from the 16th
  });

  it('current streak is 0 when the latest entry is older than yesterday', () => {
    const i = computeInsights(entries, '2026-06-20');
    expect(i.currentStreak).toBe(0);
  });

  it('handles an empty diary', () => {
    const i = computeInsights([], '2026-06-16');
    expect(i).toMatchObject({ totalEntries: 0, totalWords: 0, avgWordsPerEntry: 0, currentStreak: 0, longestStreak: 0, busiestMonth: null, firstEntryDate: null });
  });

  // ── v0.7.9 rework — additive fields ────────────────────────────────────────

  it('counts bookmarked entries and distinct active days', () => {
    const withBookmarks = [
      ...entries,
      entry({ id: '5', date: '2026-06-15', wordCount: 10, bookmarked: true }), // same day as #2
      entry({ id: '6', date: '2026-06-16', bookmarked: true }),
    ];
    const i = computeInsights(withBookmarks, '2026-06-16');
    expect(i.bookmarkedCount).toBe(2);
    expect(i.activeDays).toBe(4); // 05-02, 06-14, 06-15, 06-16
  });

  it('rolls words up per month alongside entry counts', () => {
    const i = computeInsights(entries, '2026-06-16');
    expect(i.wordsByMonth).toEqual([
      { month: '2026-05', count: 50 },
      { month: '2026-06', count: 600 },
    ]);
  });

  it('finds the most productive weekday (most words wins)', () => {
    // 2026-06-14 is a Sunday, 15 Monday, 16 Tuesday; 2026-05-02 is a Saturday.
    const i = computeInsights(entries, '2026-06-16');
    expect(i.mostProductiveWeekday?.weekday).toBe(2); // Tuesday: 300 words
    expect(i.mostProductiveWeekday?.words).toBe(300);
  });

  it('weekday productivity is indexed by getDay and sums back to totals', () => {
    const i = computeInsights(entries, '2026-06-16');
    expect(i.weekdayProductivity).toHaveLength(7);
    expect(i.weekdayProductivity.reduce((s, d) => s + d.words, 0)).toBe(650);
    expect(i.weekdayProductivity.reduce((s, d) => s + d.entries, 0)).toBe(4);
    expect(i.weekdayProductivity[0].words).toBe(100); // Sunday = getDay 0
  });
});

describe('weekdayStats / bestWeekday', () => {
  // 2026-01-04 is a Sunday, 05 Monday … 10 Saturday.
  function week(): Entry[] {
    return Array.from({ length: 7 }, (_, i) =>
      entry({ id: `d${i}`, date: `2026-01-${String(4 + i).padStart(2, '0')}`, wordCount: (i + 1) * 10 }));
  }

  it('places each day on the correct weekday regardless of timezone', () => {
    const stats = weekdayStats(week());
    expect(stats.map((s) => s.entries)).toEqual([1, 1, 1, 1, 1, 1, 1]);
    expect(stats[6].words).toBe(70); // Saturday carries the largest pile
  });

  it('ignores undated entries', () => {
    const e = week()[0];
    expect(weekdayStats([{ ...e, date: '' } as Entry]).every((s) => s.entries === 0)).toBe(true);
  });

  it('returns null for a diary with no entries', () => {
    expect(bestWeekday(weekdayStats([]))).toBeNull();
  });

  it('breaks ties by entries, then prefers Monday over later days', () => {
    const stats = weekdayStats(week().map((e) => ({ ...e, wordCount: 50 })));
    expect(bestWeekday(stats)?.weekday).toBe(1); // all equal → Monday
  });

  it('breaks equal words by higher entry count', () => {
    const raw = [
      entry({ id: 'a', date: '2026-01-05', wordCount: 100 }), // Mon
      entry({ id: 'b', date: '2026-01-10', wordCount: 100 }), // Sat
      entry({ id: 'c', date: '2026-01-11', wordCount: 40 }),  // Sun
      entry({ id: 'd', date: '2026-01-11', wordCount: 60 }),  // Sun again
    ];
    expect(bestWeekday(weekdayStats(raw))?.weekday).toBe(0); // Sun: same words as Mon/Sat, more entries
  });
});

describe('wordsTrend', () => {
  it('compares the two most recent months with words', () => {
    const t = wordsTrend([
      { month: '2026-03', count: 400 },
      { month: '2026-04', count: 300 },
      { month: '2026-05', count: 450 },
    ]);
    expect(t).toEqual({ direction: 'up', percent: 50, lastMonth: '2026-05', prevMonth: '2026-04' });
  });

  it('reports a downward trend with a positive percent magnitude', () => {
    const t = wordsTrend([
      { month: '2026-04', count: 200 },
      { month: '2026-05', count: 150 },
    ]);
    expect(t).toMatchObject({ direction: 'down', percent: 25 });
  });

  it('treats small changes (±5%) as flat', () => {
    const t = wordsTrend([
      { month: '2026-04', count: 100 },
      { month: '2026-05', count: 103 },
    ]);
    expect(t?.direction).toBe('flat');
  });

  it('is null until two months have data', () => {
    expect(wordsTrend([])).toBeNull();
    expect(wordsTrend([{ month: '2026-05', count: 120 }])).toBeNull();
    expect(wordsTrend([{ month: '2026-05', count: 0 }])).toBeNull();
  });

  it('skips empty months between written ones', () => {
    const t = wordsTrend([
      { month: '2026-03', count: 300 },
      { month: '2026-04', count: 0 },
      { month: '2026-05', count: 600 },
    ]);
    expect(t?.direction).toBe('up');
    expect(t?.prevMonth).toBe('2026-03');
  });
});

describe('buildTimeline', () => {
  it('marks first entry, month starts and bookmarks, newest first', () => {
    const items = buildTimeline([
      entry({ id: '1', date: '2026-05-02', title: 'First' }),
      entry({ id: '2', date: '2026-05-20', title: 'Mid May', bookmarked: true }),
      entry({ id: '3', date: '2026-06-01', title: 'June begins' }),
    ]);
    expect(items.map((i) => [i.date, i.kind])).toEqual([
      ['2026-06-01', 'month-start'],
      ['2026-05-20', 'bookmark'],
      ['2026-05-02', 'first-entry'],
    ]);
  });

  it('returns [] for no entries', () => {
    expect(buildTimeline([])).toEqual([]);
  });
});
