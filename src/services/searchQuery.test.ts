// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { createSearchEngine, searchEntries, hasActiveFilters, nameIdsForQuery } from './searchQuery';
import type { DiaryName } from '../types';
import { indexNames } from './nameModel';
import type { Entry } from '../types';

function entry(p: Partial<Entry> & { id: string; date: string }): Entry {
  return {
    title: '', content: '<p></p>', tags: [], bookmarked: false, wordCount: 0,
    mood: null, summary: null, embedding: null, documentFormat: 'html',
    contentText: '', contentMdBackup: null,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
    ...p,
  } as Entry;
}

const corpus = [
  entry({ id: '1', date: '2026-06-01', title: 'Beach trip', contentText: 'sunny day at the coast', tags: ['Travel'], bookmarked: true }),
  entry({ id: '2', date: '2026-06-10', title: 'Standup notes', contentText: 'sprint planning', tags: ['Work'] }),
  entry({ id: '3', date: '2026-06-20', title: 'Idea', contentText: 'a beach-themed app', tags: ['Work', 'Ideas'] }),
];

describe('searchEntries — text query', () => {
  it('returns [] with no query and no filter', () => {
    expect(searchEntries(corpus, {})).toEqual([]);
  });

  it('ranks title matches above content matches', () => {
    const r = searchEntries(corpus, { query: 'beach' });
    expect(r.map((e) => e.id)).toEqual(['1', '3']); // title hit (1) before content hit (3)
    expect(r[0].matchType).toBe('title');
    expect(r[1].matchType).toBe('content');
  });
});

describe('searchEntries — filters', () => {
  it('empty query + tag filter returns all entries carrying the tag', () => {
    const r = searchEntries(corpus, { tags: ['Work'] });
    expect(r.map((e) => e.id).sort()).toEqual(['2', '3']);
  });

  it('multi-tag filter is AND (entry must carry every tag)', () => {
    const r = searchEntries(corpus, { tags: ['Work', 'Ideas'] });
    expect(r.map((e) => e.id)).toEqual(['3']);
  });

  it('date range narrows inclusively', () => {
    const r = searchEntries(corpus, { from: '2026-06-05', to: '2026-06-15' });
    expect(r.map((e) => e.id)).toEqual(['2']);
  });

  it('bookmarked-only filter', () => {
    const r = searchEntries(corpus, { bookmarkedOnly: true });
    expect(r.map((e) => e.id)).toEqual(['1']);
  });

  it('composes text query AND tag filter', () => {
    // "beach" matches entries 1 & 3, but only 3 is tagged Work.
    const r = searchEntries(corpus, { query: 'beach', tags: ['Work'] });
    expect(r.map((e) => e.id)).toEqual(['3']);
  });

  it('hasActiveFilters detects structured filters', () => {
    expect(hasActiveFilters({})).toBe(false);
    expect(hasActiveFilters({ query: 'x' })).toBe(false); // text query is not a "filter"
    expect(hasActiveFilters({ tags: ['Work'] })).toBe(true);
    expect(hasActiveFilters({ bookmarkedOnly: true })).toBe(true);
  });
});

describe('how much was left out', () => {
  const entries = Array.from({ length: 30 }, (_, i) => ({
    id: `e${i}`,
    date: `2026-08-${String(i + 1).padStart(2, '0')}`,
    title: `Rain on day ${i}`,
    content: 'it rained again',
    tags: [] as string[],
    bookmarked: false,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
  }));

  it('reports the total, not just the page', () => {
    // The panel used to show eight results and never said there were thirty,
    // so a search that found everything looked exactly like one that found
    // eight.
    const engine = createSearchEngine();
    const { hits, total } = engine.search(entries, { query: 'rain' }, 8);
    expect(hits).toHaveLength(8);
    expect(total).toBe(30);
  });

  it('agrees with the page when everything fits on it', () => {
    // "day 2" would also catch day 20 through 29, so this asks for the one
    // title that cannot be a prefix of another.
    const engine = createSearchEngine();
    const { hits, total } = engine.search(entries, { query: 'day 29' }, 8);
    expect(total).toBe(1);
    expect(hits).toHaveLength(1);
  });

  it('counts every match even when the page cannot hold them', () => {
    const engine = createSearchEngine();
    const { hits, total } = engine.search(entries, { query: 'day 1' }, 8);
    expect(hits).toHaveLength(8);
    expect(total).toBe(11); // day 1, and 10 through 19
  });

  it('is zero when nothing matched', () => {
    expect(createSearchEngine().search(entries, { query: 'snow' }, 8).total).toBe(0);
  });

  it('still returns everything when the limit is above the total', () => {
    const engine = createSearchEngine();
    const { hits, total } = engine.search(entries, { query: 'rain' }, 500);
    expect(hits).toHaveLength(30);
    expect(total).toBe(30);
  });
});

describe('searching for a name (0.9.0)', () => {
  const nm = (id: string, label: string, mergedInto: string | null = null): DiaryName => ({
    id, diaryId: 'd1', label, kind: 'person', mergedInto, createdAt: '', updatedAt: '',
  });
  // Renamed Mom to Mum after the first entry was written, and a misspelling merged in.
  const names = [nm('n_mom', 'Mum'), nm('n_typo', 'Mmo', 'n_mom'), nm('n_dad', 'Dad')];
  const byId = indexNames(names);
  const mention = (id: string, words: string) => `<name-mention data-name-id="${id}">${words}</name-mention>`;
  const diary = [
    entry({ id: 'old', date: '2026-06-01', content: `<p>Tea with ${mention('n_mom', 'Mom')} by the river</p>`, contentText: 'Tea with Mom by the river' }),
    entry({ id: 'typo', date: '2026-06-02', content: `<p>Rang ${mention('n_typo', 'Mmo')}</p>`, contentText: 'Rang Mmo' }),
    entry({ id: 'dad', date: '2026-06-03', content: `<p>${mention('n_dad', 'Dad')}</p>`, contentText: 'Dad' }),
    entry({ id: 'plain', date: '2026-06-04', content: '<p>The museum was shut</p>', contentText: 'The museum was shut' }),
  ];

  it('works out which names a query means, merged ones included', () => {
    expect(nameIdsForQuery('mum', names, byId).sort()).toEqual(['n_mom', 'n_typo']);
    expect(nameIdsForQuery('  ', names, byId)).toEqual([]);
  });

  it('finds mentions saved under an older label or a merged misspelling', () => {
    const found = searchEntries(diary, { query: 'mum', nameIds: nameIdsForQuery('mum', names, byId) }, 10);
    expect(found.map(r => r.id).sort()).toEqual(['old', 'typo']);
    expect(found.find(r => r.id === 'old')!.snippet).toContain('Tea with Mom');
  });

  it('finds nothing extra without the names, and never reads a locked entry', () => {
    expect(searchEntries(diary, { query: 'mum' }, 10)).toEqual([]);
    const locked = [{ ...diary[0], locked: true }];
    expect(searchEntries(locked, { query: 'mum', nameIds: ['n_mom'] }, 10)).toEqual([]);
  });
});
