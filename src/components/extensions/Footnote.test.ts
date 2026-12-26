// @vitest-environment jsdom
/**
 * The note lives on the marker. That one decision is why there is no
 * renumbering code here to test: the number is the marker's position, drawn by
 * a CSS counter, so deleting one cannot leave a stale reference behind.
 */
import { describe, expect, it } from 'vitest';
import { Footnote, footnotesOf, MAX_FOOTNOTE } from './Footnote';

const ref = (note: string) => `<sup data-footnote="${note}" class="footnote-ref"></sup>`;

describe('footnotesOf', () => {
  it('reads them in document order', () => {
    expect(footnotesOf(`<p>a${ref('first')}b${ref('second')}</p>`)).toEqual(['first', 'second']);
  });

  it('skips a marker with nothing written in it yet', () => {
    expect(footnotesOf(`<p>a${ref('')}b${ref('real')}</p>`)).toEqual(['real']);
  });

  it('ignores an ordinary superscript', () => {
    expect(footnotesOf('<p>x<sup>2</sup></p>')).toEqual([]);
  });

  it.each(['', '<p>nothing here</p>'])('is empty for %p', html => {
    expect(footnotesOf(html)).toEqual([]);
  });

  it('reads a note that spans paragraphs in the source', () => {
    expect(footnotesOf(`<p>a${ref('one')}</p><p>b${ref('two')}</p>`)).toEqual(['one', 'two']);
  });

  it('trims what it finds', () => {
    expect(footnotesOf(`<p>a${ref('  padded  ')}</p>`)).toEqual(['padded']);
  });

  it('caps how much a single note may carry', () => {
    expect(MAX_FOOTNOTE).toBe(2000);
  });
});

describe('the parse rule', () => {
  it('outranks the superscript mark, which also claims sup', () => {
    // Found by reloading: the marker was in the saved HTML and gone from the
    // screen afterwards. @tiptap/extension-superscript parses `sup` as a mark
    // and won, so a footnote came back as an empty superscript -- which renders
    // as nothing. Silent content loss, and only visible after a round trip.
    const rules = (Footnote.config.parseHTML as () => { tag: string; priority?: number }[]).call(Footnote);
    expect(rules[0].tag).toBe('sup[data-footnote]');
    expect(rules[0].priority).toBeGreaterThan(50); // 50 is the default
  });
});
