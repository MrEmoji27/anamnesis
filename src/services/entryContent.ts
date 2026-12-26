// ─────────────────────────────────────────────────────────────────────────────
// v0.7.4 — entry content helpers for the rich-text (HTML) storage model.
//
// `content` is now a rich HTML string for entries with documentFormat === 'html'.
// Legacy entries (md / absent) are migrated lazily the first time they are
// opened: the original markdown is backed up, converted to HTML, and the cached
// plain text recomputed. Conversion stays reversible (content_md_backup).
// ─────────────────────────────────────────────────────────────────────────────

import type { Entry } from '../types';
import { markdownToHtml, htmlToText } from '../document/htmlContent';

/** True if the entry already stores rich HTML. */
export function isHtmlEntry(entry: Pick<Entry, 'documentFormat'>): boolean {
  return entry.documentFormat === 'html';
}

/** HTML suitable for loading into the editor, converting legacy markdown if needed. */
export function entryHtml(entry: Pick<Entry, 'content' | 'documentFormat'>): string {
  if (entry.documentFormat === 'html') return entry.content ?? '';
  return markdownToHtml(entry.content ?? '');
}

/** Words in a plain-text string (whitespace-separated). */
export function countWordsText(text: string): number {
  const t = text.trim();
  return t ? t.split(/\s+/).length : 0;
}

/**
 * Return a migrated copy of a legacy (md) entry as an HTML entry, backing up the
 * original markdown. Returns the entry unchanged if it is already HTML.
 */
export function migrateEntryToHtml(entry: Entry): Entry {
  if (isHtmlEntry(entry)) return entry;
  const original = entry.content ?? '';
  const html = markdownToHtml(original);
  const text = htmlToText(html);
  return {
    ...entry,
    content: html,
    documentFormat: 'html',
    contentMdBackup: entry.contentMdBackup ?? original,
    contentText: text,
    wordCount: countWordsText(text),
    // Migration is a storage-format change, not a user edit: keep updatedAt so
    // merely opening an old entry doesn't relabel it as just-saved.
  };
}
