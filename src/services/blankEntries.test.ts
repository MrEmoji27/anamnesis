import { describe, expect, it } from 'vitest';
import type { AudioNote, Entry } from '../types';
import { isBlankHtml, isBlankRow, writtenEntries } from './blankEntries';

const entry = (patch: Partial<Entry> = {}): Entry => ({
  id: 'a', date: '2026-12-26', title: '', content: '', tags: [], bookmarked: false,
  createdAt: '', updatedAt: '', documentFormat: 'html', ...patch,
});
const note = (entryId: string) => ({ id: 'n', entryId }) as AudioNote;

describe('isBlankHtml', () => {
  it('sees through what an untouched editor leaves behind', () => {
    for (const html of ['', '<p></p>', '<p></p><p></p>', '<p><br></p>', '<p>&nbsp; </p>',
      '<h1></h1>', '<ul><li><p></p></li></ul>', '<p style="text-align: center"></p>', '<p>\u200b</p>']) {
      expect(isBlankHtml(html), html).toBe(true);
    }
  });

  it('counts a single letter', () => {
    expect(isBlankHtml('<p>.</p>')).toBe(false);
  });

  it('counts things that are not words', () => {
    for (const html of ['<media-embed data-id="x"></media-embed>', '<hr>', '<table><tr><td></td></tr></table>',
      '<p><day-link date="2026-01-01"></day-link></p>', '<some-new-block></some-new-block>']) {
      expect(isBlankHtml(html), html).toBe(false);
    }
  });
});

describe('isBlankRow', () => {
  it('is blank when there is nothing on it', () => {
    expect(isBlankRow(entry({ content: '<p></p>' }))).toBe(true);
  });

  it('is not when somebody did anything at all', () => {
    const touched: Partial<Entry>[] = [
      { title: 'x' }, { tags: ['x'] }, { bookmarked: true }, { icon: '🌧' },
      { coverMediaId: 'm' }, { kind: 'video' }, { content: 'plain old markdown', documentFormat: 'md' },
    ];
    for (const patch of touched) expect(isBlankRow(entry(patch)), JSON.stringify(patch)).toBe(false);
  });

  it('never calls a sealed entry blank, because it only looks that way', () => {
    expect(isBlankRow(entry({ locked: true }))).toBe(false);
  });
});

describe('writtenEntries', () => {
  const blank = entry({ id: 'blank', content: '<p></p>' });
  const words = entry({ id: 'words', content: '<p>rain</p>' });

  it('leaves out the blank ones and keeps the rest', () => {
    expect(writtenEntries([blank, words], [], new Set())).toEqual([words]);
  });

  it('keeps a day with only a voice note or only a picture', () => {
    expect(writtenEntries([blank], [note('blank')], new Set())).toEqual([blank]);
    expect(writtenEntries([blank], [], new Set(['blank']))).toEqual([blank]);
  });

  it('hides nothing until it knows where the pictures are', () => {
    expect(writtenEntries([blank], [], null)).toEqual([blank]);
  });

  it('gives back the same list for the same question', () => {
    const entries = [blank, words], notes: AudioNote[] = [], media = new Set<string>();
    expect(writtenEntries(entries, notes, media)).toBe(writtenEntries(entries, notes, media));
  });
});
