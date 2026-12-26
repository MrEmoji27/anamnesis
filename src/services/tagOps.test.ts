import { describe, it, expect } from 'vitest';
import { tagUsageCounts, applyTagRename, applyTagMerge } from './tagOps';
import type { Entry } from '../types';

function entry(id: string, tags: string[]): Entry {
  return {
    id, date: `2026-06-${id.padStart(2, '0')}`, title: `T${id}`, content: '<p>x</p>',
    tags, bookmarked: false, wordCount: 1, mood: null, summary: null, embedding: null,
    documentFormat: 'html', contentText: 'x', contentMdBackup: null,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  } as Entry;
}

describe('tagUsageCounts', () => {
  it('counts distinct tags and sorts busiest-first', () => {
    const counts = tagUsageCounts([entry('1', ['Work', 'Ideas']), entry('2', ['Work']), entry('3', ['Work', 'Ideas'])]);
    expect(counts).toEqual([
      { tag: 'Work', count: 3 },
      { tag: 'Ideas', count: 2 },
    ]);
  });

  it('treats case-variant tags as distinct (so they can be cleaned up)', () => {
    const counts = tagUsageCounts([entry('1', ['work']), entry('2', ['Work'])]);
    expect(counts).toHaveLength(2);
  });
});

describe('applyTagRename', () => {
  it('renames a tag across every entry that carries it', () => {
    const entries = [entry('1', ['work', 'Ideas']), entry('2', ['Personal']), entry('3', ['work'])];
    const { entries: next, changed } = applyTagRename(entries, 'work', 'Work');
    expect(changed).toBe(2);
    expect(next[0].tags).toEqual(['Work', 'Ideas']);
    expect(next[2].tags).toEqual(['Work']);
    // Untouched entry keeps its object identity.
    expect(next[1]).toBe(entries[1]);
  });

  it('de-dupes when the target tag already exists on the entry', () => {
    const { entries: next, changed } = applyTagRename([entry('1', ['work', 'Work', 'Ideas'])], 'work', 'Work');
    expect(changed).toBe(1);
    expect(next[0].tags).toEqual(['Work', 'Ideas']);
  });

  it('is a no-op when from is absent, equal to to, or to is blank', () => {
    const entries = [entry('1', ['Work'])];
    expect(applyTagRename(entries, 'Missing', 'X').changed).toBe(0);
    expect(applyTagRename(entries, 'Work', 'Work').changed).toBe(0);
    expect(applyTagRename(entries, 'Work', '   ').changed).toBe(0);
    expect(applyTagRename(entries, 'Work', 'X').entries).not.toBe(entries); // changed → new array
  });
});

describe('applyTagMerge', () => {
  it('folds multiple source tags into one target and de-dupes', () => {
    const entries = [entry('1', ['work', 'job', 'Ideas']), entry('2', ['career']), entry('3', ['Work'])];
    const { entries: next, changed } = applyTagMerge(entries, ['work', 'job', 'career'], 'Work');
    expect(changed).toBe(2);
    expect(next[0].tags).toEqual(['Work', 'Ideas']); // work→Work, job→Work, dedupe
    expect(next[1].tags).toEqual(['Work']);          // career→Work
    expect(next[2]).toBe(entries[2]);                // already 'Work' — untouched
  });

  it('ignores a source equal to the target', () => {
    expect(applyTagMerge([entry('1', ['Work'])], ['Work'], 'Work').changed).toBe(0);
  });
});
