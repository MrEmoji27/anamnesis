import { describe, expect, it } from 'vitest';
import { extentHeights, paginate } from './pagination';

describe('extentHeights', () => {
  it('is the stacked height of ordinary blocks, gaps included', () => {
    // Two paragraphs with a 10px margin between them.
    expect(extentHeights([{ top: 0, bottom: 40 }, { top: 50, bottom: 90 }], 0)).toEqual([40, 50]);
  });

  it('does not count text beside a floated image twice', () => {
    // A 300px float, two paragraphs wrapping beside it, then one below it.
    // The page really is 350px tall, not 300 + 120 + 70 + 40.
    const rects = [
      { top: 0, bottom: 300 },   // floated image
      { top: 0, bottom: 120 },   // wraps beside it
      { top: 130, bottom: 200 }, // still beside it
      { top: 310, bottom: 350 }, // clear of it
    ];
    const heights = extentHeights(rects, 0);
    expect(heights).toEqual([300, 0, 0, 50]);
    expect(heights.reduce((a, b) => a + b, 0)).toBe(350);
  });

  it('measures from the top of the container, not the page', () => {
    expect(extentHeights([{ top: 120, bottom: 160 }], 100)).toEqual([60]);
  });
});

describe('paginate with blocks kept to the next', () => {
  it('moves a floated image to the next page rather than stranding it at the bottom', () => {
    // The image (1) fits page one, but the text it wraps (2) does not.
    expect(paginate([40, 50, 40], 100, [false, true, false])).toEqual([[0], [1, 2]]);
  });

  it('leaves it alone when the next block fits too', () => {
    expect(paginate([20, 30, 40], 100, [false, true, false])).toEqual([[0, 1, 2]]);
  });

  it('does not push an image off a page it has to itself', () => {
    // Moving it would leave an empty page and change nothing.
    expect(paginate([60, 80], 100, [true, false])).toEqual([[0], [1]]);
  });

  it('keeps a run of floats together with the text after them', () => {
    expect(paginate([50, 20, 20, 40], 100, [false, true, true, false])).toEqual([[0], [1, 2, 3]]);
  });

  it('never loses or repeats a block', () => {
    const heights = [30, 80, 45, 12, 200, 5, 60, 25];
    const keep = [false, true, false, true, true, false, true, false];
    expect(paginate(heights, 100, keep).flat()).toEqual(heights.map((_, i) => i));
  });
});

describe('paginate', () => {
  it('fills a page, then starts the next', () => {
    expect(paginate([40, 40, 40], 100)).toEqual([[0, 1], [2]]);
  });

  it('puts everything on one page when it fits', () => {
    expect(paginate([10, 20, 30], 100)).toEqual([[0, 1, 2]]);
  });

  it('gives an oversized block a page of its own rather than looping', () => {
    // A tall image is taller than the page. Leaving it unplaced would spin
    // forever; splitting it is not possible without splitting the element.
    expect(paginate([500, 20], 100)).toEqual([[0], [1]]);
  });

  it('handles an empty document', () => {
    expect(paginate([], 100)).toEqual([]);
  });

  it('refuses a nonsense page height instead of dividing by zero', () => {
    expect(paginate([10, 20], 0)).toEqual([[0, 1]]);
    expect(paginate([10, 20], -5)).toEqual([[0, 1]]);
    expect(paginate([10, 20], Number.NaN)).toEqual([[0, 1]]);
  });

  it('never loses or repeats a block', () => {
    const heights = [30, 80, 45, 12, 200, 5, 60];
    const flat = paginate(heights, 100).flat();
    expect(flat).toEqual(heights.map((_, i) => i));
  });

  it('survives blocks that report no height', () => {
    // jsdom, and a browser before layout, report every height as 0.
    expect(paginate([0, 0, 0], 100)).toEqual([[0, 1, 2]]);
  });
});
