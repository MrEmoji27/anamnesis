import { describe, expect, it } from 'vitest';
import { entryTitle, readingMinutes, wordsIn } from './entryMeta';

const entry = (over: Record<string, unknown> = {}) => ({
  content: '<p>one two three</p>', documentFormat: 'html', title: '', ...over,
} as never);

describe('wordsIn', () => {
  it('prefers the stored count', () => {
    expect(wordsIn(entry({ wordCount: 42 }))).toBe(42);
  });

  it('counts the text when there is no stored count', () => {
    expect(wordsIn(entry())).toBe(3);
  });

  it('does not count markup as words', () => {
    // A naive split on whitespace would count every tag.
    expect(wordsIn(entry({ content: '<p><strong>one</strong> <em>two</em></p>' }))).toBe(2);
  });

  it('handles an empty entry', () => {
    expect(wordsIn(entry({ content: '' }))).toBe(0);
    expect(wordsIn(entry({ content: '<p></p>' }))).toBe(0);
  });

  it('ignores a nonsense stored count', () => {
    expect(wordsIn(entry({ wordCount: -1 }))).toBe(3);
    expect(wordsIn(entry({ wordCount: null }))).toBe(3);
  });
});

describe('readingMinutes', () => {
  it('never says zero minutes for an entry with words in it', () => {
    // "0 min read" reads as an error rather than as "this is short".
    expect(readingMinutes(1)).toBe(1);
    expect(readingMinutes(50)).toBe(1);
  });

  it('says nothing for an empty entry', () => {
    expect(readingMinutes(0)).toBe(0);
  });

  it('rounds to whole minutes', () => {
    expect(readingMinutes(238)).toBe(1);
    expect(readingMinutes(1190)).toBe(5);
  });
});

describe('entryTitle', () => {
  it('gives the title when there is one', () => {
    expect(entryTitle({ title: 'A good day' })).toBe('A good day');
  });

  it('treats blank and whitespace as untitled', () => {
    expect(entryTitle({ title: '' })).toBeNull();
    expect(entryTitle({ title: '   ' })).toBeNull();
  });
});
