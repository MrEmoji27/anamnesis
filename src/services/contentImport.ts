// ─────────────────────────────────────────────────────────────────────────────
// v0.7.4 — single-file import (HTML / Markdown) into the restore pipeline.
//
// Complements the backup-JSON importer (backup.ts): a user can re-upload an
// exported HTML file (lossless round-trip into the rich editor) or any Markdown
// file (best-effort, reuses the migration converter). The result is shaped as a
// ParsedBackup so it flows through the existing merge/replace restore UI.
// ─────────────────────────────────────────────────────────────────────────────

import type { Entry } from '../types';
import type { ParsedBackup } from './backup';
import { markdownToHtml, htmlToText, sniffFormat } from '../document/htmlContent';
import { sanitizeHtml } from '../utils/sanitizeHtml';

function newId(): string {
  return crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2);
}

/** Pull a YYYY-MM-DD from the filename, else today. */
function dateFromName(filename?: string): string {
  const m = filename?.match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : new Date().toISOString().slice(0, 10);
}

function titleFromName(filename?: string): string {
  if (!filename) return '';
  return filename.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]/g, ' ').trim();
}

/**
 * Extract title + body HTML from an imported HTML document. Handles both our own
 * single-entry export (<h1> + .content) and arbitrary HTML (uses <body>).
 */
function parseHtmlDoc(raw: string): { title: string; bodyHtml: string } {
  if (typeof DOMParser === 'undefined') {
    return { title: '', bodyHtml: raw };
  }
  const doc = new DOMParser().parseFromString(raw, 'text/html');
  const title =
    doc.querySelector('h1')?.textContent?.trim() ||
    doc.querySelector('title')?.textContent?.trim() ||
    '';
  // Prefer an explicit .content container (our exports); fall back to body.
  const content = doc.querySelector('.content') ?? doc.body;
  // Drop export chrome (h1/meta/tags) when using the body fallback.
  if (content === doc.body) {
    doc.querySelectorAll('body > h1, body > .meta, body > .tags, body > hr').forEach(el => el.remove());
  }
  return { title, bodyHtml: (content?.innerHTML ?? raw).trim() };
}

function makeEntry(content: string, title: string, date: string): Entry {
  const nowIso = new Date().toISOString();
  content = sanitizeHtml(content);
  const text = htmlToText(content);
  return {
    id: newId(),
    date,
    title,
    content,
    tags: [],
    bookmarked: false,
    wordCount: text ? text.split(/\s+/).filter(Boolean).length : 0,
    mood: null,
    summary: null,
    embedding: null,
    documentFormat: 'html',
    contentText: text,
    contentMdBackup: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Our multi-entry collection export wraps each entry in <article> with an <h2>
 * title, a .meta line carrying the date, optional .tags, and a .content body.
 * Parse those into one entry each; returns [] if there are no <article> blocks.
 */
function parseArticles(raw: string): Entry[] {
  if (typeof DOMParser === 'undefined') return [];
  const doc = new DOMParser().parseFromString(raw, 'text/html');
  const articles = Array.from(doc.querySelectorAll('article'));
  const out: Entry[] = [];
  for (const art of articles) {
    const content = (art.querySelector('.content')?.innerHTML ?? '').trim();
    const title = art.querySelector('h2')?.textContent?.trim() || '';
    const metaText = art.querySelector('.meta')?.textContent ?? '';
    const date = metaText.match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? new Date().toISOString().slice(0, 10);
    const tags = (art.querySelector('.tags')?.textContent ?? '')
      .split(/[·,]/).map(t => t.trim()).filter(Boolean);
    if (!htmlToText(content).trim() && !title) continue;
    out.push({ ...makeEntry(content, title, date), tags });
  }
  return out;
}

/**
 * Parse an HTML or Markdown file into a ParsedBackup. A multi-entry HTML export
 * (with <article> blocks) yields one entry per article; otherwise a single
 * entry is produced. Returns null if there's nothing usable, or for JSON
 * (handled by the backup-JSON importer).
 */
export function parseDocumentImport(raw: string, filename?: string): ParsedBackup | null {
  const fmt = sniffFormat(raw, filename);
  if (fmt === 'json') return null;

  let entries: Entry[];
  if (fmt === 'html') {
    const articles = parseArticles(raw);
    if (articles.length) {
      entries = articles;
    } else {
      const parsed = parseHtmlDoc(raw);
      const title = parsed.title || titleFromName(filename);
      if (!htmlToText(parsed.bodyHtml).trim() && !title) return null;
      entries = [makeEntry(parsed.bodyHtml, title, dateFromName(filename))];
    }
  } else {
    const content = markdownToHtml(raw);
    const title = titleFromName(filename);
    if (!htmlToText(content).trim() && !title) return null;
    entries = [makeEntry(content, title, dateFromName(filename))];
  }

  if (!entries.length) return null;
  return {
    entries,
    audioNotes: [],
    media: [],
    audioBlobs: {},
    todos: [],
    names: [],
    expenses: [],
    expenseBudgets: [],
    expenseRecurring: [],
    sourceInfo: `${fmt.toUpperCase()} import${filename ? ` · ${filename}` : ''}`,
  };
}
