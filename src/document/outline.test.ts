/**
 * The outline is pure so that the hard parts - skipped levels, empty headings,
 * positions - can be tested without an editor anywhere near them.
 */
import { describe, expect, it } from 'vitest';
import { activeIndex, depthsOf, outlineOf } from './outline';

const text = (s: string) => ({ type: 'text', text: s });
const heading = (level: number, s: string) => ({ type: 'heading', attrs: { level }, content: s ? [text(s)] : [] });
const para = (s: string) => ({ type: 'paragraph', content: s ? [text(s)] : [] });
const doc = (...content: unknown[]) => ({ type: 'doc', content });

describe('outlineOf', () => {
  it('finds the headings and leaves the prose alone', () => {
    const items = outlineOf(doc(heading(1, 'Monday'), para('it rained'), heading(2, 'Evening')));
    expect(items.map(i => i.text)).toEqual(['Monday', 'Evening']);
    expect(items.map(i => i.level)).toEqual([1, 2]);
  });

  it('reads a heading made of several text nodes', () => {
    // Bold or coloured words inside a heading split it into pieces.
    const split = { type: 'heading', attrs: { level: 1 }, content: [text('Monday, '), text('again')] };
    expect(outlineOf(doc(split))[0].text).toBe('Monday, again');
  });

  it('leaves out a heading with nothing in it', () => {
    // Pressing Enter on a heading line makes one of these. It is a place the
    // cursor has been, not a section, and listing it gives blank rows.
    expect(outlineOf(doc(heading(1, 'Real'), heading(2, ''), para('x')))).toHaveLength(1);
  });

  it('keeps two headings with the same words', () => {
    expect(outlineOf(doc(heading(2, 'Notes'), para('a'), heading(2, 'Notes')))).toHaveLength(2);
  });

  it('gives positions that increase down the document', () => {
    const items = outlineOf(doc(heading(1, 'One'), para('some prose here'), heading(2, 'Two')));
    expect(items[0].pos).toBeLessThan(items[1].pos);
    expect(items[0].pos).toBe(0);
  });

  it.each([null, undefined, 42, 'nope', {}, { type: 'doc' }])('survives %p', input => {
    expect(outlineOf(input)).toEqual([]);
  });

  it('reads a document with no headings as an empty outline', () => {
    expect(outlineOf(doc(para('a'), para('b')))).toEqual([]);
  });
});

describe('depthsOf', () => {
  it('indents each level once', () => {
    expect(depthsOf([1, 2, 3])).toEqual([0, 1, 2]);
  });

  it('folds a skipped level rather than drawing the gap', () => {
    // h1 then h3 means "one level in". Rendering the gap looks broken, and
    // every real document has one.
    expect(depthsOf([1, 3])).toEqual([0, 1]);
    expect(depthsOf([1, 4, 5])).toEqual([0, 1, 2]);
  });

  it('comes back out again', () => {
    expect(depthsOf([1, 2, 2, 1])).toEqual([0, 1, 1, 0]);
  });

  it('handles a document that starts deep', () => {
    expect(depthsOf([3, 3, 4])).toEqual([0, 0, 1]);
  });

  it('handles an empty document', () => {
    expect(depthsOf([])).toEqual([]);
  });
});

describe('activeIndex', () => {
  const items = outlineOf(doc(heading(1, 'One'), para('aaaa'), heading(2, 'Two'), para('bbbb')));

  it('is the last heading at or above the cursor', () => {
    expect(activeIndex(items, items[1].pos + 1)).toBe(1);
    expect(activeIndex(items, items[0].pos + 1)).toBe(0);
  });

  it('is nothing when the cursor is above the first heading', () => {
    expect(activeIndex(items, -1)).toBe(-1);
  });

  it('is nothing at all in a document with no headings', () => {
    expect(activeIndex([], 10)).toBe(-1);
  });
});
