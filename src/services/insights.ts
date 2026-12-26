// ─────────────────────────────────────────────────────────────────────────────
// v0.7.5 N3 — insights & life-timeline (pure, read-only over existing entries).
// 0.7.9 — additive fields: bookmarks, active days, words-per-month trend and
// weekday productivity (all derived; signatures stay backward compatible).
//
// No new storage: everything is derived from the entries already in the store.
// `todayKey` is injected so streak math is deterministic and testable.
// ─────────────────────────────────────────────────────────────────────────────

import type { Entry } from '../types';
import { tagUsageCounts, type TagUsage } from './tagOps';

export type MonthCount = { month: string; count: number };

/** Productivity rolled up to a weekday. Index follows `Date.getDay()` (0=Sun…6=Sat). */
export type WeekdayStat = { weekday: number; entries: number; words: number };

/** Direction of the words-per-month trend between the two most recent months with entries. */
export type WordsTrend = {
  direction: 'up' | 'down' | 'flat';
  /** Rounded percent change vs the previous month (0 when the base month is 0). */
  percent: number;
  lastMonth: string;
  prevMonth: string;
};

export type Insights = {
  totalEntries: number;
  totalWords: number;
  avgWordsPerEntry: number;
  topTags: TagUsage[];
  entriesByMonth: MonthCount[];
  busiestMonth: MonthCount | null;
  currentStreak: number;
  longestStreak: number;
  firstEntryDate: string | null;
  // v0.7.9 rework — additive fields below keep existing consumers compatible.
  bookmarkedCount: number;
  activeDays: number;
  wordsByMonth: MonthCount[];
  mostProductiveWeekday: WeekdayStat | null;
  weekdayProductivity: WeekdayStat[];
  wordsPerMonthTrend: WordsTrend | null;
};

const DAY_MS = 86_400_000;
const dayNum = (key: string): number => Math.floor(Date.parse(`${key}T00:00:00Z`) / DAY_MS);

function streaks(dateKeys: Set<string>, todayKey: string): { current: number; longest: number } {
  if (dateKeys.size === 0) return { current: 0, longest: 0 };
  const nums = [...dateKeys].map(dayNum).sort((a, b) => a - b);

  let longest = 1;
  let run = 1;
  for (let i = 1; i < nums.length; i++) {
    run = nums[i] - nums[i - 1] === 1 ? run + 1 : 1;
    if (run > longest) longest = run;
  }

  // Current streak counts back from today; if today has no entry but yesterday
  // does, the streak is still "live" and counts from yesterday.
  const today = dayNum(todayKey);
  const set = new Set(nums);
  let cursor = set.has(today) ? today : set.has(today - 1) ? today - 1 : null;
  let current = 0;
  while (cursor !== null && set.has(cursor)) { current++; cursor--; }

  return { current, longest };
}

export function computeInsights(entries: Entry[], todayKey: string): Insights {
  const totalEntries = entries.length;
  const totalWords = entries.reduce((sum, e) => sum + (e.wordCount ?? 0), 0);

  const byMonth = new Map<string, number>();
  const wordsMonth = new Map<string, number>();
  const dateKeys = new Set<string>();
  let firstEntryDate: string | null = null;
  for (const e of entries) {
    if (!e.date) continue;
    dateKeys.add(e.date);
    const m = e.date.slice(0, 7); // YYYY-MM
    byMonth.set(m, (byMonth.get(m) ?? 0) + 1);
    wordsMonth.set(m, (wordsMonth.get(m) ?? 0) + (e.wordCount ?? 0));
    if (!firstEntryDate || e.date < firstEntryDate) firstEntryDate = e.date;
  }

  const entriesByMonth = [...byMonth.entries()]
    .map(([month, count]) => ({ month, count }))
    .sort((a, b) => a.month.localeCompare(b.month));

  const wordsByMonth = [...wordsMonth.entries()]
    .map(([month, count]) => ({ month, count }))
    .sort((a, b) => a.month.localeCompare(b.month));

  const busiestMonth = entriesByMonth.reduce<MonthCount | null>(
    (best, m) => (!best || m.count > best.count ? m : best),
    null,
  );

  const { current, longest } = streaks(dateKeys, todayKey);

  const weekdayProductivity = weekdayStats(entries);
  const mostProductiveWeekday = bestWeekday(weekdayProductivity);
  const wordsPerMonthTrend = wordsTrend(wordsByMonth);

  return {
    totalEntries,
    totalWords,
    avgWordsPerEntry: totalEntries ? Math.round(totalWords / totalEntries) : 0,
    topTags: tagUsageCounts(entries).slice(0, 8),
    entriesByMonth,
    busiestMonth,
    currentStreak: current,
    longestStreak: longest,
    firstEntryDate,
    bookmarkedCount: entries.filter((e) => e.bookmarked).length,
    activeDays: dateKeys.size,
    wordsByMonth,
    mostProductiveWeekday,
    weekdayProductivity,
    wordsPerMonthTrend,
  };
}

/** Words + entries rolled up per weekday. Index follows `Date.getDay()` (0=Sun…6=Sat). */
export function weekdayStats(entries: Entry[]): WeekdayStat[] {
  const stats: WeekdayStat[] = Array.from({ length: 7 }, (_, weekday) => ({ weekday, entries: 0, words: 0 }));
  for (const e of entries) {
    if (!e.date) continue;
    // Parse the calendar date directly so DST/timezone shifts can't move a
    // written day to another weekday.
    const [y, m, d] = e.date.split('-').map(Number);
    const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const stat = stats[weekday];
    if (!stat) continue;
    stat.entries++;
    stat.words += e.wordCount ?? 0;
  }
  return stats;
}

/** The weekday with the most words written; ties broken by entries, then Mon…Sun. */
export function bestWeekday(stats: WeekdayStat[]): WeekdayStat | null {
  // Scan Monday-first so equal candidates resolve deterministically.
  const mondayFirst = [1, 2, 3, 4, 5, 6, 0].map((i) => stats[i]).filter(Boolean);
  let best: WeekdayStat | null = null;
  for (const s of mondayFirst) {
    if (s.words === 0 && s.entries === 0) continue;
    if (!best || s.words > best.words || (s.words === best.words && s.entries > best.entries)) best = s;
  }
  return best;
}

/**
 * Compare the two most recent months that have words. Flat within ±5%.
 * Null when fewer than two months have data — no honest trend exists yet.
 */
export function wordsTrend(wordsByMonth: MonthCount[]): WordsTrend | null {
  const withWords = wordsByMonth.filter((m) => m.count > 0);
  if (withWords.length < 2) return null;
  const prev = withWords[withWords.length - 2];
  const last = withWords[withWords.length - 1];
  const percent = prev.count > 0 ? Math.round(((last.count - prev.count) / prev.count) * 100) : 0;
  const direction: WordsTrend['direction'] =
    Math.abs(last.count - prev.count) <= prev.count * 0.05 ? 'flat' : last.count > prev.count ? 'up' : 'down';
  return { direction, percent: Math.abs(percent), lastMonth: last.month, prevMonth: prev.month };
}

export type TimelineItem = {
  date: string;
  title: string;
  kind: 'first-entry' | 'month-start' | 'bookmark';
  wordCount: number;
};

/**
 * A chronological list of milestones: the very first entry, the earliest entry
 * of each month, and bookmarked highlights. Sorted newest-first for a timeline
 * the user scrolls back through.
 */
export function buildTimeline(entries: Entry[]): TimelineItem[] {
  const dated = entries.filter((e) => e.date).slice().sort((a, b) => a.date.localeCompare(b.date));
  if (dated.length === 0) return [];

  const earliestOfMonth = new Set<string>();
  const seenMonth = new Set<string>();
  for (const e of dated) {
    const m = e.date.slice(0, 7);
    if (!seenMonth.has(m)) { seenMonth.add(m); earliestOfMonth.add(e.id); }
  }
  const firstId = dated[0].id;

  const items: TimelineItem[] = [];
  for (const e of dated) {
    let kind: TimelineItem['kind'] | null = null;
    if (e.id === firstId) kind = 'first-entry';
    else if (earliestOfMonth.has(e.id)) kind = 'month-start';
    else if (e.bookmarked) kind = 'bookmark';
    if (!kind) continue;
    items.push({ date: e.date, title: e.title || 'Untitled entry', kind, wordCount: e.wordCount ?? 0 });
  }
  return items.reverse(); // newest first
}
