import { Search, SlidersHorizontal, Bookmark, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useChronicleStore } from '../hooks/useChronicleStore';
import { useWrittenEntries } from '../hooks/useWrittenEntries';
import type { SearchResult } from '../types';
import { formatShortDate } from '../utils/date';
import { hasActiveFilters, nameIdsForQuery, type SearchFilters, type SearchHit } from '../services/searchQuery';
import { useNamesStore } from '../services/names';
import { LottieCue } from './LottieCue';

type SearchPanelProps = {
  onOpenDate: (date: string) => void;
};

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Runs the diary-wide scan inside a dedicated Worker so typing never janks on
 * large diaries. Results arrive as lightweight hits; we re-join them with the
 * locally available entries. Stale responses (out-of-order) are dropped.
 */
function useWorkerSearch(
  entries: ReturnType<typeof useChronicleStore.getState>['entries'],
  filters: SearchFilters,
  limit: number,
): { results: SearchResult[]; total: number } {
  const [results, setResults] = useState<SearchResult[]>([]);
  const [total, setTotal] = useState(0);
  const workerRef = useRef<Worker | null>(null);
  const seqRef = useRef(0);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  useEffect(() => {
    const worker = new Worker(new URL('../services/search.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const worker = workerRef.current;
    if (!worker) return;
    const requestId = ++seqRef.current;
    const onMessage = (ev: MessageEvent) => {
      if (ev.data.id !== requestId) return; // stale response
      const byId = new Map(entriesRef.current.map((e) => [e.id, e]));
      const joined = (ev.data.hits as SearchHit[])
        .map((hit): SearchResult | null => {
          const entry = byId.get(hit.id);
          return entry ? { ...entry, matchType: hit.matchType, snippet: hit.snippet } : null;
        })
        .filter((r): r is SearchResult => r !== null);
      setResults(joined);
      setTotal(typeof ev.data.total === 'number' ? ev.data.total : joined.length);
    };
    worker.addEventListener('message', onMessage);
    worker.postMessage({ id: requestId, entries, filters, limit });
    return () => worker.removeEventListener('message', onMessage);
  }, [entries, filters, limit]);

  return { results, total };
}

/** What matched, in words rather than a field name. */
const MATCH_LABEL: Record<SearchResult['matchType'], string> = {
  title: 'in the title',
  tag: 'in a tag',
  content: 'in the text',
};

const PAGE = 8;

function highlight(text: string, q: string): ReactNode {
  if (!q) return text;
  const parts = text.split(new RegExp(`(${escapeRegex(q)})`, 'gi'));
  return parts.map((part, index) => index % 2 === 1
    ? <mark key={`${part}-${index}`}>{part}</mark>
    : part);
}

export function SearchPanel({ onOpenDate }: SearchPanelProps) {
  const entries = useWrittenEntries();
  const query = useChronicleStore((state) => state.query);
  const setQuery = useChronicleStore((state) => state.setQuery);
  const getAllTags = useChronicleStore((state) => state.getAllTags);

  const [showFilters, setShowFilters] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  /** Which result the keyboard is on. -1 is the input itself. */
  const [cursor, setCursor] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);

  // Debounce only the text query; structured filters apply immediately.
  const [debouncedQuery, setDebouncedQuery] = useState(query);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query), 150);
    return () => clearTimeout(t);
  }, [query]);

  const allTags = useMemo(() => getAllTags(), [getAllTags, entries]);
  const names = useNamesStore(st => st.names);
  const nameIndex = useNamesStore(st => st.byId);

  const filters: SearchFilters = useMemo(
    () => ({
      query: debouncedQuery, tags: selectedTags, from: from || undefined, to: to || undefined, bookmarkedOnly,
      // v0.9.0 - searching a name finds its mentions, whatever they were saved as.
      nameIds: nameIdsForQuery(debouncedQuery, names, nameIndex),
    }),
    [debouncedQuery, selectedTags, from, to, bookmarkedOnly, names, nameIndex],
  );

  const { results, total } = useWorkerSearch(entries, filters, limit);

  // A new query is a new list; anything else would leave the cursor pointing
  // at a result that is no longer there.
  useEffect(() => { setCursor(-1); setLimit(PAGE); }, [debouncedQuery, selectedTags, from, to, bookmarkedOnly]);

  useEffect(() => {
    if (cursor < 0) return;
    resultsRef.current
      ?.querySelectorAll<HTMLButtonElement>('.search-result')[cursor]
      ?.focus();
  }, [cursor, results.length]);

  // Ctrl+K / Cmd+K from anywhere. The diary is a search-first surface once it
  // has a few hundred entries in it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k') return;
      // Not while something is over the page. The search field is in the
      // sidebar, behind the overlay: focusing it would put the cursor
      // somewhere the person cannot see, in a surface they cannot reach.
      if (document.querySelector('.settings-overlay, .reader, .lock-screen')) return;
      e.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const onFieldKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' && results.length) {
      e.preventDefault();
      setCursor(c => Math.min(c + 1, results.length - 1));
    } else if (e.key === 'ArrowUp' && cursor >= 0) {
      e.preventDefault();
      if (cursor === 0) { setCursor(-1); inputRef.current?.focus(); }
      else setCursor(c => c - 1);
    } else if (e.key === 'Escape') {
      if (query) { setQuery(''); setCursor(-1); }
      inputRef.current?.focus();
    }
  };

  const q = query.trim();
  const active = hasActiveFilters(filters);
  const showResults = !!q || active;
  const filterCount = selectedTags.length + (from ? 1 : 0) + (to ? 1 : 0) + (bookmarkedOnly ? 1 : 0);

  const toggleTag = (tag: string) =>
    setSelectedTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));

  const clearFilters = () => { setSelectedTags([]); setFrom(''); setTo(''); setBookmarkedOnly(false); };

  return (
    <section className="search-panel" aria-label="Search entries">
      <label className="search-field">
        <Search size={15} />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onFieldKeyDown}
          placeholder="Search titles, text, tags…"
          aria-label="Search diary entries"
        />
        {query && (
          <button
            type="button"
            className="search-clear"
            aria-label="Clear search"
            onClick={() => { setQuery(''); inputRef.current?.focus(); }}
          >
            <X size={13} />
          </button>
        )}
        <button
          type="button"
          className={`search-filter-toggle${filterCount ? ' is-active' : ''}`}
          aria-label="Toggle search filters"
          aria-pressed={showFilters}
          onClick={() => setShowFilters((s) => !s)}
        >
          <SlidersHorizontal size={14} />
          {filterCount > 0 && <span className="search-filter-count">{filterCount}</span>}
        </button>
      </label>

      {showFilters && (
        <div className="search-filters" role="group" aria-label="Search filters">
          <button
            type="button"
            className={`search-bookmark-filter${bookmarkedOnly ? ' is-active' : ''}`}
            aria-pressed={bookmarkedOnly}
            onClick={() => setBookmarkedOnly((b) => !b)}
          >
            <Bookmark size={13} /> Bookmarked only
          </button>

          <div className="search-date-range">
            <label>From <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} aria-label="From date" /></label>
            <label>To <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} aria-label="To date" /></label>
          </div>

          {allTags.length > 0 && (
            <div className="search-tag-filter" aria-label="Filter by tag">
              {allTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={`tag-chip${selectedTags.includes(tag) ? ' is-active' : ''}`}
                  aria-pressed={selectedTags.includes(tag)}
                  onClick={() => toggleTag(tag)}
                >
                  {tag}
                </button>
              ))}
            </div>
          )}

          {filterCount > 0 && (
            <button type="button" className="search-clear-filters" onClick={clearFilters}>Clear filters</button>
          )}
        </div>
      )}

      {showResults ? (
        <div className="search-results" ref={resultsRef} onKeyDown={onFieldKeyDown}>
          {results.length > 0 && (
            <p className="search-count" role="status">
              {total === 1 ? '1 entry' : `${total} entries`}
              {total > results.length ? ` · showing ${results.length}` : ''}
            </p>
          )}
          {results.length ? (
            results.map((r) => (
              <button key={r.id} className="search-result" type="button" onClick={() => onOpenDate(r.date)}>
                <strong>{highlight(r.title || 'Untitled entry', q)}</strong>
                <small>{formatShortDate(r.date)} · {MATCH_LABEL[r.matchType]}</small>
                {r.snippet && (
                  <span className="search-snippet">{highlight(r.snippet, q)}</span>
                )}
              </button>
            ))
          ) : (
            <div className="empty-state">
              <LottieCue name="search" loop size={64} ariaLabel="" />
              <p className="empty-copy">{q ? `No entries match "${q}".` : 'No entries match these filters.'}</p>
            </div>
          )}
          {total > results.length && (
            <button
              type="button"
              className="search-more"
              onClick={() => setLimit(l => (l >= 25 ? total : 25))}
            >
              Show {Math.min(total - results.length, limit >= 25 ? total : 25 - results.length)} more
            </button>
          )}
        </div>
      ) : null}
    </section>
  );
}
