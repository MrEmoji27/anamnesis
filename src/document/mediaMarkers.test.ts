import { describe, it, expect } from 'vitest';
import { makeMediaMarker, findInlineMediaIds, inlineMediaKey, stripMediaMarkers, markerInsertion } from './mediaMarkers';

describe('media markers', () => {
  it('round-trips ids through marker text', () => {
    const text = `trip day one\n${makeMediaMarker('abc-123')}\nmore text\n${makeMediaMarker('def_456')}`;
    expect(findInlineMediaIds(text)).toEqual(new Set(['abc-123', 'def_456']));
  });

  it('ignores lookalikes and duplicates count once', () => {
    const text = '![[media:]] ![media:x] ![[media:ok]] ![[media:ok]]';
    expect(findInlineMediaIds(text)).toEqual(new Set(['ok']));
  });

  it('inlineMediaKey is order-stable for memoization', () => {
    const a = `${makeMediaMarker('b')}\n${makeMediaMarker('a')}`;
    const b = `${makeMediaMarker('a')}\n${makeMediaMarker('b')}`;
    expect(inlineMediaKey(a)).toBe(inlineMediaKey(b));
    expect(inlineMediaKey(a)).toBe('a,b');
  });

  it('stripMediaMarkers removes markers for word counts', () => {
    expect(stripMediaMarkers(`one ${makeMediaMarker('x')} two`).replace(/\s+/g, ' ').trim()).toBe('one two');
  });

  it('markerInsertion puts markers on their own lines', () => {
    const doc = 'before after';
    expect(markerInsertion(['m1'], doc, 7)).toBe('\n![[media:m1]]\n');
    // at a line start no leading newline is added
    expect(markerInsertion(['m1'], 'line\nrest', 5)).toBe('![[media:m1]]\n');
    // empty doc
    expect(markerInsertion(['m1', 'm2'], '', 0)).toBe('![[media:m1]]\n![[media:m2]]\n');
  });
});
