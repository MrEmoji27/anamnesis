/**
 * v0.8.2 - what a reader shows about an entry besides its words.
 *
 * The in-pane reader showed a word count and a reading time; the full-window
 * one shipped without either, and without the entry's title, which entries have
 * had all along.
 */
import type { Entry } from '../types';
import { entryHtml } from '../services/entryContent';

/** Average adult reading speed, the same figure the in-pane reader used. */
const WORDS_PER_MINUTE = 238;

/**
 * Words in an entry.
 *
 * Prefers the stored count and falls back to counting the rendered text, since
 * wordCount is optional and older entries predate it. Tags and markup are not
 * words, so the HTML is stripped rather than split.
 */
export function wordsIn(entry: Pick<Entry, 'content' | 'documentFormat' | 'wordCount'>): number {
  if (typeof entry.wordCount === 'number' && entry.wordCount >= 0) return entry.wordCount;
  const text = entryHtml(entry)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .trim();
  return text ? text.split(/\s+/).length : 0;
}

/** Whole minutes, never zero for an entry that has any words in it. */
export function readingMinutes(words: number): number {
  if (words <= 0) return 0;
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}

/** The entry's own title, or nothing. Untitled entries show only their date. */
export function entryTitle(entry: Pick<Entry, 'title'>): string | null {
  const t = (entry.title ?? '').trim();
  return t || null;
}
