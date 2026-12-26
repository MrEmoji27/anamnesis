// v0.9.0 - backlinks, worked out in memory from the loaded entries and never
// written anywhere, so a locked diary says nothing about which days point to
// which. Entries are immutable objects: an unchanged entry is the same object
// on the next render, so the WeakMap below makes typing rescan only the entry
// being edited, not the whole diary.
import type { DiaryName, Entry } from '../types';
import { htmlToText } from './htmlContent';
import { formatDayLabel, isIsoDate } from './dateQuery';
import { labelIn, resolveName } from '../services/nameModel';

export type Backlink = { date: string; title: string; context: { before: string; link: string; after: string } };

const DAY_LINK_RE = /<day-link\b[^>]*\bdata-date="(\d{4}-\d{2}-\d{2})"[^>]*>/gi;
const CONTEXT = 70;
const MARK = '⁣';

export function dayLinksIn(html: string): string[] {
  const seen = new Set<string>();
  for (const m of html.matchAll(DAY_LINK_RE)) if (isIsoDate(m[1])) seen.add(m[1]);
  return [...seen];
}

const linksCache = new WeakMap<Entry, string[]>();
function linksOf(e: Entry): string[] {
  let v = linksCache.get(e);
  if (!v) {
    v = e.locked ? [] : dayLinksIn(e.content || '');
    linksCache.set(e, v);
  }
  return v;
}

/** The words either side of the first match of `re`, cut at word boundaries. */
function contextAround(html: string, re: RegExp, link: string): Backlink['context'] {
  const text = htmlToText(html.replace(re, ` ${MARK} `));
  const at = text.indexOf(MARK);
  if (at < 0) return { before: '', link, after: '' };
  let before = text.slice(Math.max(0, at - CONTEXT), at);
  if (at > CONTEXT) before = before.replace(/^\S*\s+/, '');
  let after = text.slice(at + MARK.length, at + MARK.length + CONTEXT);
  if (text.length > at + MARK.length + CONTEXT) after = after.replace(/\s+\S*$/, '');
  return { before, link, after };
}

function contextFor(html: string, date: string): Backlink['context'] {
  const re = new RegExp(`<day-link\\b[^>]*\\bdata-date="${date}"[^>]*>[\\s\\S]*?</day-link>`, 'i');
  return contextAround(html, re, formatDayLabel(date));
}

/** The entries that link to `date`, newest first. Cheap: no context yet. */
export function backlinkDays(entries: Entry[], date: string): Entry[] {
  return entries
    .filter(e => e.date !== date && linksOf(e).includes(date))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

const contextCache = new WeakMap<Entry, Map<string, Backlink['context']>>();
/** The context line for one linking entry, worked out once per entry and date. */
export function contextOf(entry: Entry, date: string): Backlink['context'] {
  let byDate = contextCache.get(entry);
  if (!byDate) { byDate = new Map(); contextCache.set(entry, byDate); }
  let c = byDate.get(date);
  if (!c) { c = contextFor(entry.content || '', date); byDate.set(date, c); }
  return c;
}

export function backlinksFor(entries: Entry[], date: string): Backlink[] {
  return backlinkDays(entries, date).map(e => ({ date: e.date, title: e.title || '', context: contextOf(e, date) }));
}

export function dayPreview(entries: Entry[], date: string): { title: string; text: string } | null {
  const e = entries.find(x => x.date === date);
  if (!e || e.locked) return null;
  const text = (e.contentText ?? htmlToText(e.content || '')).trim();
  if (!text && !e.title) return null;
  return { title: e.title || '', text: text.length > 160 ? `${text.slice(0, 157).trimEnd()}…` : text };
}

// ── v0.9.0 names ──
// The same idea for names: which days mention which name, worked out from the
// loaded entries and never stored. Mentions keep the id they were written
// with; merges are followed here, at read time.

const NAME_ID_RE = /<name-mention\b[^>]*\bdata-name-id="([^"]+)"[^>]*>/gi;

export function nameIdsIn(html: string): string[] {
  const seen = new Set<string>();
  for (const m of html.matchAll(NAME_ID_RE)) seen.add(m[1]);
  return [...seen];
}

const namesCache = new WeakMap<Entry, string[]>();
function namesOf(e: Entry): string[] {
  let v = namesCache.get(e);
  if (!v) {
    v = e.locked ? [] : nameIdsIn(e.content || '');
    namesCache.set(e, v);
  }
  return v;
}

export type NameUsage = { count: number; first: string; last: string };

/** Days per name (by the name mentions now mean), with the first and last. */
export function nameUsage(entries: Entry[], byId: ReadonlyMap<string, DiaryName>): Map<string, NameUsage> {
  const out = new Map<string, NameUsage>();
  for (const e of entries) {
    const ids = new Set<string>();
    for (const id of namesOf(e)) {
      const n = resolveName(byId, id);
      if (n) ids.add(n.id);
    }
    for (const id of ids) {
      const u = out.get(id);
      if (!u) out.set(id, { count: 1, first: e.date, last: e.date });
      else {
        u.count++;
        if (e.date < u.first) u.first = e.date;
        if (e.date > u.last) u.last = e.date;
      }
    }
  }
  return out;
}

/** The entries that mention `nameId`, merges followed, newest first. */
export function mentionDays(entries: Entry[], byId: ReadonlyMap<string, DiaryName>, nameId: string): Entry[] {
  return entries
    .filter(e => namesOf(e).some(id => resolveName(byId, id)?.id === nameId))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const nameContextCache = new WeakMap<Entry, Map<string, Backlink['context']>>();

/** The context line around the first mention of `nameId` in one entry. */
export function nameContextOf(entry: Entry, byId: ReadonlyMap<string, DiaryName>, nameId: string): Backlink['context'] {
  const label = labelIn(byId, nameId) ?? '';
  const ids = namesOf(entry).filter(id => resolveName(byId, id)?.id === nameId);
  // Keyed on the label and the ids that count, so a rename or a merge is seen.
  const key = `${nameId}\u0000${label}\u0000${ids.join(',')}`;
  let byKey = nameContextCache.get(entry);
  if (!byKey) { byKey = new Map(); nameContextCache.set(entry, byKey); }
  let c = byKey.get(key);
  if (!c) {
    c = ids.length
      ? contextAround(
        entry.content || '',
        new RegExp(`<name-mention\\b[^>]*\\bdata-name-id="(?:${ids.map(escapeRe).join('|')})"[^>]*>[\\s\\S]*?</name-mention>`, 'i'),
        label,
      )
      : { before: '', link: label, after: '' };
    byKey.set(key, c);
  }
  return c;
}
