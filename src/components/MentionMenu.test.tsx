import { describe, expect, it } from 'vitest';
import { dayMenuItems, defaultMentionIndex, detectMentionQuery, mentionMenuItems, nameMenuItems, type MentionNames } from './MentionMenu';
import type { DiaryName } from '../types';

describe('detectMentionQuery', () => {
  it.each([
    ['@', ''],
    ['see @yes', 'yes'],
    ['see @12 sep', '12 sep'],
    ['see @last friday', 'last friday'],
    ['see @3 days ago', '3 days ago'],
  ])('%j opens with %j', (text, query) => expect(detectMentionQuery(text)).toBe(query));

  it.each(['me@home', 'mail me@home.com', 'no at sign', 'see @one two three four', '@@'])(
    '%j does not open', text => expect(detectMentionQuery(text)).toBeNull(),
  );
});

describe('dayMenuItems', () => {
  const has = (d: string) => d === '2026-09-02';
  it('offers the day the query names, and whether anything was written', () => {
    expect(dayMenuItems('yesterday', '2026-09-03', has)).toEqual([
      { kind: 'day', date: '2026-09-02', label: 'Wed 2 September 2026', hasEntry: true },
    ]);
  });
  it('offers nothing for a query that is not a day', () => {
    expect(dayMenuItems('mom', '2026-09-03', has)).toEqual([]);
  });
});

const nm = (id: string, label: string, extra: Partial<DiaryName> = {}): DiaryName => ({
  id, diaryId: 'd1', label, kind: 'person', mergedInto: null, createdAt: '', updatedAt: '', ...extra,
});

describe('nameMenuItems', () => {
  const names = [nm('a', 'Mom'), nm('b', 'Mario'), nm('c', 'Lisbon', { kind: 'place' }), nm('d', 'Mo', { mergedInto: 'a' })];
  const usage = new Map([['b', { count: 3, first: '2026-01-01', last: '2026-09-01' }], ['a', { count: 1, first: '2026-02-01', last: '2026-02-01' }]]);

  it('matches the current label anywhere, most recently used first, and skips merged names', () => {
    expect(nameMenuItems('m', names, usage).map(i => i.label)).toEqual(['Mario', 'Mom']);
    expect(nameMenuItems('bon', names, usage)).toEqual([{ kind: 'name', id: 'c', label: 'Lisbon', nameKind: 'place', days: 0 }]);
  });

  it('offers recent names on a bare @', () => {
    expect(nameMenuItems('', names, usage).map(i => i.id)).toEqual(['b', 'a', 'c']);
  });
});

describe('mentionMenuItems', () => {
  const withNames = (names: DiaryName[], canCreate = true): MentionNames => ({ names, canCreate, usage: () => new Map(), create: () => null });

  it('lists names, then days, then making a new name', () => {
    const items = mentionMenuItems('yesterday', '2026-09-03', () => false, withNames([nm('y', 'Yesterday Club')]));
    expect(items.map(i => i.kind)).toEqual(['name', 'day', 'create']);
  });

  it('does not offer to make a name that already exists, in any case', () => {
    const items = mentionMenuItems('mom', '2026-09-03', () => false, withNames([nm('a', 'Mom')]));
    expect(items).toEqual([{ kind: 'name', id: 'a', label: 'Mom', nameKind: 'person', days: 0 }]);
  });

  it('does not offer to make a name while names cannot be written', () => {
    expect(mentionMenuItems('Mom', '2026-09-03', () => false, withNames([], false))).toEqual([]);
  });

  it('offers only days without a names list', () => {
    expect(mentionMenuItems('Mom', '2026-09-03', () => false).map(i => i.kind)).toEqual([]);
  });
});

describe('defaultMentionIndex', () => {
  it('lets Enter make a one-word name, but not a sentence', () => {
    expect(defaultMentionIndex([{ kind: 'create', label: 'Mom' }], 'Mom')).toBe(0);
    expect(defaultMentionIndex([{ kind: 'create', label: 'Mom went home' }], 'Mom went home')).toBe(-1);
    expect(defaultMentionIndex([], 'x')).toBe(-1);
  });
});
