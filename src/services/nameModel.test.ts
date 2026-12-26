import { describe, expect, it } from 'vitest';
import type { DiaryName } from '../types';
import { activeNames, cleanLabel, indexNames, labelIn, newNameId, normalizeName, resolveName } from './nameModel';

const n = (id: string, label: string, mergedInto: string | null = null, extra: Partial<DiaryName> = {}): DiaryName => ({
  id, diaryId: 'd1', label, kind: 'person', mergedInto, createdAt: 't', updatedAt: 't', ...extra,
});

describe('cleanLabel', () => {
  it('trims, folds runs of space, and caps the length', () => {
    expect(cleanLabel('  Aunt   Mary \n')).toBe('Aunt Mary');
    expect(cleanLabel('x'.repeat(200))).toHaveLength(80);
  });
});

describe('newNameId', () => {
  it('is n_ and twelve hex characters, different each time', () => {
    const a = newNameId();
    expect(a).toMatch(/^n_[0-9a-f]{12}$/);
    expect(newNameId()).not.toBe(a);
  });
});

describe('resolveName', () => {
  it('follows merges to the name a mention now means', () => {
    const byId = indexNames([n('a', 'Mom', 'b'), n('b', 'Mum', 'c'), n('c', 'Mother')]);
    expect(resolveName(byId, 'a')?.id).toBe('c');
    expect(resolveName(byId, 'c')?.id).toBe('c');
  });
  it('stops at the first name revisited when merges loop', () => {
    const byId = indexNames([n('a', 'A', 'b'), n('b', 'B', 'a')]);
    expect(resolveName(byId, 'a')?.id).toBe('a');
  });
  it('stops where it is when a merge points at a name that is gone', () => {
    const byId = indexNames([n('a', 'A', 'gone')]);
    expect(resolveName(byId, 'a')?.id).toBe('a');
  });
  it('is null for an unknown id', () => {
    expect(resolveName(indexNames([]), 'x')).toBeNull();
  });
});

describe('labelIn', () => {
  it('is the resolved label, or null for a gone or locked name', () => {
    const byId = indexNames([n('a', 'Mom', 'b'), n('b', 'Mum'), n('l', '', null, { locked: true })]);
    expect(labelIn(byId, 'a')).toBe('Mum');
    expect(labelIn(byId, 'l')).toBeNull();
    expect(labelIn(byId, 'x')).toBeNull();
  });
});

describe('activeNames', () => {
  it('leaves out merged and locked names', () => {
    expect(activeNames([n('a', 'A', 'b'), n('b', 'B'), n('l', '', null, { locked: true })]).map(x => x.id)).toEqual(['b']);
  });
});

describe('normalizeName', () => {
  it('rejects a row with no id or no label, and cleans the rest', () => {
    expect(normalizeName({ label: 'Mom' }, 'd1')).toBeNull();
    expect(normalizeName({ id: 'n_1', label: '  ' }, 'd1')).toBeNull();
    expect(normalizeName('nonsense', 'd1')).toBeNull();
    expect(normalizeName({ id: 'n_1', label: ' Lisbon ', kind: 'place', mergedInto: '', createdAt: 'c', updatedAt: 'u' }, 'd1'))
      .toEqual({ id: 'n_1', diaryId: 'd1', label: 'Lisbon', kind: 'place', mergedInto: null, createdAt: 'c', updatedAt: 'u' });
  });
});
