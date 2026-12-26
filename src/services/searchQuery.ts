// ─────────────────────────────────────────────────────────────────────────────
// v0.7.5 — search & filtering (pure).
//
// Composes a text query with structured filters (tags, date range, bookmarked)
// using AND semantics. An empty text query is valid as long as at least one
// filter is active (e.g. "show everything tagged Work"). Entries store HTML, so
// the corpus is the cached plain text (content_text), cached per entry identity
// so it recomputes only for the entry currently being edited.
// ─────────────────────────────────────────────────────────────────────────────

import type { Entry, SearchResult } from '../types';
import { htmlToText } from '../document/htmlContent';
import type { DiaryName } from '../types';
import { resolveName } from './nameModel';

export type SearchFilters = {
  query?: string;
  /** Entry must carry ALL of these tags (case-insensitive). */
  tags?: string[];
  /** Inclusive YYYY-MM-DD bounds. */
  from?: string;
  to?: string;
  bookmarkedOnly?: boolean;
  /**
   * v0.9.0 - ids of the names the text query means (see `nameIdsForQuery`).
   * An entry that mentions one of them matches even when the words it was
   * saved with are an older label, so a rename never hides older mentions.
   */
  nameIds?: string[];
};

/**
 * The ids a query stands for: every name whose *current* label contains it,
 * and every name merged into one of those. Worked out by the caller, on the
 * main thread, because the names list does not live in the search worker.
 */
export function nameIdsForQuery(query: string, names: DiaryName[], byId: ReadonlyMap<string, DiaryName>): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return names
    .filter(n => {
      const now = resolveName(byId, n.id);
      return !!now && !now.locked && now.label.toLowerCase().includes(q);
    })
    .map(n => n.id);
}

const MENTION_RE = /<name-mention\b[^>]*\bdata-name-id="([^"]+)"[^>]*>([\s\S]*?)<\/name-mention>/gi;

/** The mentions in one entry: which name, and the words it was saved with. */
function mentionsIn(html: string): Array<{ id: string; words: string }> {
  return [...html.matchAll(MENTION_RE)].map(m => ({ id: m[1], words: htmlToText(m[2]) }));
}

export function hasActiveFilters(f: SearchFilters): boolean {
  return !!(f.tags?.length || f.from || f.to || f.bookmarkedOnly);
}

function entryPlainText(entry: Entry): string {
  return entry.contentText ?? htmlToText(entry.content);
}

type Corpus = { title: string; content: string; tags: string[]; mentions: Array<{ id: string; words: string }> };

export function extractSnippet(text: string, q: string): string {
  if (!q) return text.slice(0, 80);
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return text.slice(0, 80);
  const start = Math.max(0, idx - 30);
  const end = Math.min(text.length, idx + q.length + 50);
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

function passesFilters(entry: Entry, c: Corpus, f: SearchFilters): boolean {
  if (f.bookmarkedOnly && !entry.bookmarked) return false;
  if (f.from && entry.date < f.from) return false;
  if (f.to && entry.date > f.to) return false;
  if (f.tags?.length) {
    const want = f.tags.map((t) => t.toLowerCase());
    if (!want.every((t) => c.tags.includes(t))) return false;
  }
  return true;
}

// Rank by where the text query matched: title > tag > content. Filter-only
// results (no query) sort newest-first.
const RANK: Record<SearchResult['matchType'], number> = { title: 0, tag: 1, content: 2 };

export type SearchHit = {
  id: string;
  date: string;
  matchType: SearchResult['matchType'];
  snippet: string;
};

/**
 * A long-lived search instance that caches each entry's lowercase corpus keyed
 * by id+updatedAt, so repeated searches only convert entries that changed.
 * Built for use inside a Worker (search.worker.ts); `searchEntries` below is
 * the one-shot main-thread convenience wrapper.
 */
export function createSearchEngine() {
  const corpusCache = new Map<string, { stamp: string | null; corpus: Corpus }>();

  function corpusOf(entry: Entry): Corpus {
    const stamp = entry.updatedAt ?? null;
    const cached = corpusCache.get(entry.id);
    if (cached && cached.stamp === stamp) return cached.corpus;
    const c = {
      title: entry.title.toLowerCase(),
      content: entryPlainText(entry).toLowerCase(),
      tags: entry.tags.map((t) => t.toLowerCase()),
      mentions: entry.locked ? [] : mentionsIn(entry.content || ''),
    };
    corpusCache.set(entry.id, { stamp, corpus: c });
    return c;
  }

  /**
   * Run a combined text + filter search over lightweight hits.
   *
   * `total` is how many entries matched, which is not `hits.length`: the panel
   * shows a page of them. Without it a search that found thirty looks exactly
   * like one that found eight.
   */
  function search(entries: Entry[], f: SearchFilters, limit = 8): { hits: SearchHit[]; total: number } {
    const q = (f.query ?? '').trim().toLowerCase();
    const filtered = hasActiveFilters(f);
    if (!q && !filtered) return { hits: [], total: 0 };

    // Drop cache rows for entries removed from the store.
    if (corpusCache.size > entries.length * 2) {
      const live = new Set(entries.map((e) => e.id));
      for (const key of corpusCache.keys()) if (!live.has(key)) corpusCache.delete(key);
    }

    const wanted = new Set(f.nameIds ?? []);
    const out: SearchHit[] = [];
    for (const entry of entries) {
      const c = corpusOf(entry);
      if (!passesFilters(entry, c, f)) continue;
      const plain = entryPlainText(entry);

      if (!q) {
        out.push({
          id: entry.id,
          date: entry.date,
          matchType: f.tags?.length ? 'tag' : 'content',
          snippet: f.tags?.length ? entry.tags.join(', ') : extractSnippet(plain, ''),
        });
        continue;
      }

      if (c.title.includes(q)) {
        out.push({ id: entry.id, date: entry.date, matchType: 'title', snippet: extractSnippet(plain, q) });
      } else if (c.tags.some((t) => t.includes(q))) {
        out.push({ id: entry.id, date: entry.date, matchType: 'tag', snippet: entry.tags.join(', ') });
      } else if (c.content.includes(q)) {
        out.push({ id: entry.id, date: entry.date, matchType: 'content', snippet: extractSnippet(plain, q) });
      } else if (wanted.size) {
        // v0.9.0 - the words did not match, but the entry mentions a name the
        // query means (saved under an older label, or as a merged misspelling).
        const hit = c.mentions.find(m => wanted.has(m.id));
        if (hit) out.push({ id: entry.id, date: entry.date, matchType: 'content', snippet: extractSnippet(plain, hit.words) });
      }
    }

    out.sort((a, b) =>
      q ? RANK[a.matchType] - RANK[b.matchType] || b.date.localeCompare(a.date)
        : b.date.localeCompare(a.date),
    );
    return { hits: out.slice(0, limit), total: out.length };
  }

  return { search };
}

/**
 * Run a combined text + filter search. Returns up to `limit` results. With no
 * query and no active filter, returns [] (nothing to search for).
 */
export function searchEntries(entries: Entry[], f: SearchFilters, limit = 8): SearchResult[] {
  const engine = createSearchEngine();
  const byId = new Map(entries.map((e) => [e.id, e]));
  return engine
    .search(entries, f, limit)
    .hits
    .map((hit): SearchResult | null => {
      const entry = byId.get(hit.id);
      if (!entry) return null;
      return { ...entry, matchType: hit.matchType, snippet: hit.snippet };
    })
    .filter((r): r is SearchResult => r !== null);
}
