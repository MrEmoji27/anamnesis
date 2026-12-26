// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Entry } from '../types';
import { backlinksFor, dayLinksIn, dayPreview, mentionDays, nameContextOf, nameIdsIn, nameUsage } from './linkIndex';
import type { DiaryName } from '../types';
import { indexNames } from '../services/nameModel';

const link = (d: string) => `<day-link data-date="${d}">x</day-link>`;
const entry = (date: string, content: string, extra: Partial<Entry> = {}): Entry => ({
  id: `e-${date}`, date, title: extra.title ?? '', content, tags: [], bookmarked: false,
  createdAt: '', updatedAt: '', documentFormat: 'html', ...extra,
});

describe('dayLinksIn', () => {
  it('lists each linked day once', () => {
    expect(dayLinksIn(`<p>${link('2026-09-01')} and ${link('2026-09-01')} and ${link('2026-08-02')}</p>`))
      .toEqual(['2026-09-01', '2026-08-02']);
  });
  it('ignores malformed dates', () => {
    expect(dayLinksIn('<day-link data-date="2026-02-30">x</day-link>')).toEqual([]);
  });
});

describe('backlinksFor', () => {
  const entries = [
    entry('2026-09-01', '<p>Nothing links here.</p>'),
    entry('2026-09-02', `<p>Went back to the lake, like ${link('2026-09-01')} again.</p>`, { title: 'Lake' }),
    entry('2026-09-05', `<p>${link('2026-09-01')} ${link('2026-09-01')} twice</p>`),
    entry('2026-09-09', `<p>self ${link('2026-09-09')}</p>`),
  ];

  it('lists the days that link to a day, newest first, once each', () => {
    const back = backlinksFor(entries, '2026-09-01');
    expect(back.map(b => b.date)).toEqual(['2026-09-05', '2026-09-02']);
    expect(back[1].title).toBe('Lake');
  });

  it('gives a line of context around the link', () => {
    const [, lake] = backlinksFor(entries, '2026-09-01');
    expect(lake.context.before).toMatch(/Went back to the lake, like $/);
    expect(lake.context.link).toBe('Tue 1 September 2026');
    expect(lake.context.after).toMatch(/^ again\./);
  });

  it('never lists a day as linking to itself', () => {
    expect(backlinksFor(entries, '2026-09-09')).toEqual([]);
  });

  it('ignores locked entries', () => {
    const locked = [entry('2026-09-03', `<p>${link('2026-09-01')}</p>`, { locked: true })];
    expect(backlinksFor(locked, '2026-09-01')).toEqual([]);
  });

  it('reuses its work for unchanged entries and sees edits', () => {
    const list = [entry('2026-09-02', `<p>${link('2026-09-01')}</p>`)];
    expect(backlinksFor(list, '2026-09-01')).toHaveLength(1);
    const edited = [{ ...list[0], content: '<p>no link now</p>' }];
    expect(backlinksFor(edited, '2026-09-01')).toHaveLength(0);
  });
});

describe('dayPreview', () => {
  it('shows the title and the start of the text', () => {
    const p = dayPreview([entry('2026-09-01', '<p>A long walk by the water.</p>', { title: 'Walk' })], '2026-09-01');
    expect(p).toEqual({ title: 'Walk', text: 'A long walk by the water.' });
  });
  it('is null for a day with nothing written', () => {
    expect(dayPreview([], '2026-09-01')).toBeNull();
    expect(dayPreview([entry('2026-09-01', '<p></p>')], '2026-09-01')).toBeNull();
  });
});

const mention = (id: string, words = 'x') => `<name-mention data-name-id="${id}">${words}</name-mention>`;
const nm = (id: string, label: string, mergedInto: string | null = null): DiaryName => ({
  id, diaryId: 'd1', label, kind: 'person', mergedInto, createdAt: '', updatedAt: '',
});

describe('nameIdsIn', () => {
  it('lists each mentioned name once', () => {
    expect(nameIdsIn(`<p>${mention('n_a')} and ${mention('n_a')} and ${mention('n_b')}</p>`)).toEqual(['n_a', 'n_b']);
  });
});

describe('names in the link index', () => {
  const byId = indexNames([nm('n_typo', 'Mmo', 'n_mom'), nm('n_mom', 'Mum'), nm('n_dad', 'Dad')]);
  const entries = [
    entry('2026-09-01', `<p>Tea with ${mention('n_mom', 'Mom')} by the river.</p>`),
    entry('2026-09-04', `<p>${mention('n_typo')} and ${mention('n_mom')} again</p>`),
    entry('2026-09-06', `<p>${mention('n_dad')}</p>`),
    entry('2026-09-08', `<p>${mention('n_mom')}</p>`, { locked: true }),
  ];

  it('counts days per name, following merges, once per day, ignoring locked entries', () => {
    const usage = nameUsage(entries, byId);
    expect(usage.get('n_mom')).toEqual({ count: 2, first: '2026-09-01', last: '2026-09-04' });
    expect(usage.get('n_dad')).toEqual({ count: 1, first: '2026-09-06', last: '2026-09-06' });
    expect(usage.has('n_typo')).toBe(false);
  });

  it('lists the days that mention a name, newest first', () => {
    expect(mentionDays(entries, byId, 'n_mom').map(e => e.date)).toEqual(['2026-09-04', '2026-09-01']);
  });

  it('gives a line of context with the current label', () => {
    const c = nameContextOf(entries[0], byId, 'n_mom');
    expect(c).toEqual({ before: 'Tea with ', link: 'Mum', after: ' by the river.' });
  });

  it('sees a rename and a new merge in the context line', () => {
    const typoOnly = entry('2026-09-10', `<p>Saw ${mention('n_x')} today</p>`);
    const before = indexNames([nm('n_x', 'Mmo'), nm('n_mom', 'Mum')]);
    expect(nameContextOf(typoOnly, before, 'n_mom').before).toBe('');
    const after = indexNames([nm('n_x', 'Mmo', 'n_mom'), nm('n_mom', 'Mother')]);
    expect(nameContextOf(typoOnly, after, 'n_mom')).toEqual({ before: 'Saw ', link: 'Mother', after: ' today' });
  });
});
