/**
 * Which days have something on them.
 *
 * A row in the database is not the same as a day you wrote on. Looking at a
 * page used to make a row, and writing a line and deleting it still leaves one.
 * Those rows stay where they are, but they are not days, so they do not count:
 * not in the calendar, the history, the streaks, the stats or the reader.
 *
 * When in doubt it counts. Hiding a day that has something on it is far worse
 * than showing one that has not.
 */
import type { AudioNote, Entry } from '../types';

/** Tags that only shape text. An empty one is nothing. Anything else is something. */
const SHAPE_ONLY = /<\/?(?:p|br|div|span|h[1-6]|blockquote|ul|ol|li|strong|b|em|i|u|s|sub|sup|mark|code|pre)(?:\s[^>]*)?\/?>/gi;

/** No words, and nothing else either: no picture, table, line or link. */
export function isBlankHtml(html: string | null | undefined): boolean {
  return !html || html.replace(SHAPE_ONLY, '').replace(/&nbsp;|\u00a0|\u200b/g, '').trim() === '';
}

const blankCache = new WeakMap<Entry, boolean>();

/** Nothing on the row itself. It says nothing about voice notes or pictures beside it. */
export function isBlankRow(entry: Entry): boolean {
  let blank = blankCache.get(entry);
  if (blank === undefined) {
    blank = !entry.locked               // sealed: empty because it is shut
      && entry.kind !== 'video'
      && !entry.title?.trim()
      && !entry.tags?.length
      && !entry.bookmarked
      && !entry.icon
      && !entry.coverMediaId
      && isBlankHtml(entry.content);
    blankCache.set(entry, blank);
  }
  return blank;
}

type Args = [Entry[], AudioNote[], ReadonlySet<string> | null];
let last: { args: Args; result: Entry[] } | null = null;

/**
 * The entries that are really there.
 *
 * `withMedia` is the ids of entries that have pictures or clips. Those live in
 * another store and arrive a moment later, so null means not known yet, and a
 * blank row is given the benefit of the doubt until then.
 *
 * Everybody asks with the same three things, so one answer is kept.
 */
export function writtenEntries(...args: Args): Entry[] {
  if (last && last.args.every((a, i) => a === args[i])) return last.result;
  const [entries, audioNotes, withMedia] = args;
  let result = entries;
  if (withMedia && entries.some(isBlankRow)) {
    const spoken = new Set(audioNotes.map(n => n.entryId));
    result = entries.filter(e => !isBlankRow(e) || spoken.has(e.id) || withMedia.has(e.id));
  }
  last = { args, result };
  return result;
}
