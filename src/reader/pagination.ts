/**
 * v0.8.2 - measured page breaks for the two-page spread.
 *
 * Takes block heights rather than a DOM, so the maths is testable without a
 * browser and the measuring stays in one place. Blocks are never split: a
 * paragraph cut across a page boundary would need its own line-level layout,
 * which is the complexity that made 0.7.6's live pagination unmanageable.
 */
/**
 * v0.9.0 - how far each block pushes the page down, rather than its own
 * height. A floated image and the paragraphs wrapping beside it overlap
 * vertically; summing their heights counted that stretch twice and left
 * spreads half empty. Each block contributes only what it adds below the
 * lowest edge reached so far, gaps between blocks included.
 */
export function extentHeights(rects: Array<{ top: number; bottom: number }>, containerTop: number): number[] {
  let reached = containerTop;
  return rects.map(r => {
    const bottom = Math.max(reached, r.bottom);
    const added = bottom - reached;
    reached = bottom;
    return added;
  });
}

/**
 * `keepWithNext[i]` marks a block that must not end a page, such as a floated
 * image: stranded at the foot of a page, it would sit beside empty space while
 * the text meant to wrap it starts the next one. Such blocks move forward with
 * the block after them, unless that would leave the page they are leaving
 * empty or still not fit.
 */
export function paginate(heights: number[], pageHeight: number, keepWithNext?: boolean[]): number[][] {
  if (heights.length === 0) return [];
  // A nonsense page height must not divide the document into nothing, and must
  // never leave a block unplaced, which would loop forever below.
  if (!Number.isFinite(pageHeight) || pageHeight <= 0) {
    return [heights.map((_, i) => i)];
  }

  const pages: number[][] = [];
  let page: number[] = [];
  let used = 0;

  for (let i = 0; i < heights.length; i++) {
    const h = Math.max(0, heights[i] || 0);
    // A block taller than the page still has to go somewhere. It gets a page to
    // itself and overflows it, which is better than being dropped.
    if (page.length > 0 && used + h > pageHeight) {
      const carry: number[] = [];
      while (page.length - carry.length > 1 && keepWithNext?.[page[page.length - 1 - carry.length]]) {
        carry.unshift(page[page.length - 1 - carry.length]);
      }
      const carried = carry.reduce((sum, j) => sum + Math.max(0, heights[j] || 0), 0);
      // Carrying is only worth it if the carried blocks and this one then fit.
      const moving = carried + h <= pageHeight ? carry : [];
      pages.push(page.slice(0, page.length - moving.length));
      page = moving;
      used = moving.length ? carried : 0;
    }
    page.push(i);
    used += h;
  }
  if (page.length > 0) pages.push(page);
  return pages;
}
