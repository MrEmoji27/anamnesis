/**
 * v0.8.2 - which entries the reader shows, and how you move between them.
 *
 * Pure on purpose. Off-by-one bugs at the ends of a diary are invisible in a
 * browser until someone reaches the last entry, so the ends are tested here
 * rather than discovered later.
 */
import type { Entry } from '../types';

/**
 * Newest first, because the reader opens on the most recent thing you wrote and
 * you read backwards from there.
 */
export function readableEntries(entries: Entry[], todayKey: string, includeToday: boolean): Entry[] {
  return entries
    .filter(e => !!e.date)
    .filter(e => includeToday || e.date !== todayKey)
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** Clamped, never wrapping: wrapping loses your place with no sign it happened. */
export function stepIndex(index: number, delta: number, length: number): number {
  if (length <= 0) return 0;
  return Math.min(length - 1, Math.max(0, index + delta));
}

/** Falls back to the newest entry when the date is not in the readable set. */
export function indexOfDate(entries: Entry[], date: string): number {
  const at = entries.findIndex(e => e.date === date);
  return at >= 0 ? at : 0;
}
