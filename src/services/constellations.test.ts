/**
 * v0.8.9 — the night sky wallpaper.
 *
 * The look has to be judged by eye, but three things underneath it can be
 * wrong in ways a screenshot would not show: a line joining a star that does
 * not exist, two figures lighting at the same instant, and a figure landing in
 * the middle of the screen where the entry text is.
 */
import { describe, expect, it } from 'vitest';
import {
  CONSTELLATIONS,
  VIEW_H,
  VIEW_W,
  constellationSvg,
  placeConstellations,
} from './constellations';

describe('the figures', () => {
  it('joins only stars that exist', () => {
    // An index past the end silently draws a line to NaN, which SVG renders as
    // nothing at all -- so the figure loses an arm and nothing errors.
    for (const c of CONSTELLATIONS) {
      for (const [a, b] of c.lines) {
        expect(c.stars[a], `${c.name}: line references star ${a}`).toBeTruthy();
        expect(c.stars[b], `${c.name}: line references star ${b}`).toBeTruthy();
        expect(a).not.toBe(b);
      }
    }
  });

  it('marks only stars that exist as bright', () => {
    for (const c of CONSTELLATIONS) {
      for (const i of c.bright ?? []) {
        expect(c.stars[i], `${c.name}: bright star ${i}`).toBeTruthy();
      }
    }
  });

  it('keeps every star inside its own box', () => {
    // The box is what the placement scales; a star outside it lands outside
    // the spot it was placed in, and figures start overlapping.
    for (const c of CONSTELLATIONS) {
      for (const [x, y] of c.stars) {
        expect(x, c.name).toBeGreaterThanOrEqual(0);
        expect(x, c.name).toBeLessThanOrEqual(1);
        expect(y, c.name).toBeGreaterThanOrEqual(0);
        expect(y, c.name).toBeLessThanOrEqual(1);
      }
    }
  });

  it('leaves no star unjoined', () => {
    // A dot with no line to it is indistinguishable from the ambient field
    // behind, so it reads as a stray rather than as part of the figure.
    for (const c of CONSTELLATIONS) {
      const joined = new Set(c.lines.flat());
      for (let i = 0; i < c.stars.length; i++) {
        expect(joined.has(i), `${c.name}: star ${i} is joined to nothing`).toBe(true);
      }
    }
  });

  it('draws the ones people actually recognise', () => {
    // Invented clusters read as clusters. Recognition is the whole effect.
    const names = CONSTELLATIONS.map(c => c.name);
    expect(names).toContain('Orion');
    expect(names).toContain('Ursa Major');
    expect(names).toContain('Cassiopeia');
  });

  it('gives Orion a belt of three in a row', () => {
    // The one shape everybody knows. If the belt is not straight and evenly
    // spaced it is not Orion, whatever the label says.
    const orion = CONSTELLATIONS.find(c => c.name === 'Orion')!;
    const [a, b, c] = [orion.stars[2], orion.stars[3], orion.stars[4]];
    expect(b[0] - a[0]).toBeCloseTo(c[0] - b[0], 2);
    expect(b[1] - a[1]).toBeCloseTo(c[1] - b[1], 2);
  });
});

describe('placement', () => {
  const placed = placeConstellations(72);

  it('places every figure', () => {
    expect(placed).toHaveLength(CONSTELLATIONS.length);
  });

  it('keeps proportions, so Orion is not stretched into something else', () => {
    // Scaling width and height independently is the easy mistake here: the
    // spots are wider than they are tall, and a figure squashed to fit stops
    // being that figure.
    const orion = placed.find(p => p.name === 'Orion')!;
    const src = CONSTELLATIONS.find(c => c.name === 'Orion')!;
    const dx = orion.stars[4].x - orion.stars[2].x;
    const dy = orion.stars[4].y - orion.stars[2].y;
    const sx = src.stars[4][0] - src.stars[2][0];
    const sy = src.stars[4][1] - src.stars[2][1];
    // Compare the ratio of the scales, not the scales: they are in the
    // hundreds, so an absolute tolerance would be either meaningless or would
    // fail on the one-decimal rounding the coordinates carry.
    expect((dx / sx) / (dy / sy)).toBeCloseTo(1, 2);
  });

  it('leaves the middle of the screen alone, where the writing is', () => {
    // Nothing may sit in the central third in both axes at once.
    for (const p of placed) {
      const cx = p.stars.reduce((n, s) => n + s.x, 0) / p.stars.length;
      const cy = p.stars.reduce((n, s) => n + s.y, 0) / p.stars.length;
      const central = cx > VIEW_W * 0.36 && cx < VIEW_W * 0.64
        && cy > VIEW_H * 0.36 && cy < VIEW_H * 0.64;
      expect(central, `${p.name} sits over the text`).toBe(false);
    }
  });

  it('keeps every figure on screen', () => {
    for (const p of placed) {
      for (const s of p.stars) {
        expect(s.x, p.name).toBeGreaterThanOrEqual(0);
        expect(s.x, p.name).toBeLessThanOrEqual(VIEW_W);
        expect(s.y, p.name).toBeGreaterThanOrEqual(0);
        expect(s.y, p.name).toBeLessThanOrEqual(VIEW_H);
      }
    }
  });

  it('gives every figure its own moment', () => {
    // Two figures on the same delay light together, which reads as one big
    // scattered shape rather than as two constellations taking turns.
    const delays = placed.map(p => p.delay);
    expect(new Set(delays).size).toBe(delays.length);
  });

  it('spaces the turns evenly across the cycle', () => {
    const step = 72 / CONSTELLATIONS.length;
    placed.forEach((p, i) => expect(p.delay).toBeCloseTo(-i * step, 1));
  });

  it('starts them all in the past, so none waits a full cycle to first appear', () => {
    // Positive delays would leave the sky dark for up to a minute after the
    // wallpaper is chosen, which reads as nothing having happened.
    for (const p of placed) expect(p.delay).toBeLessThanOrEqual(0);
  });
});

describe('the markup', () => {
  const svg = constellationSvg(72);

  it('is one group per figure, and a delay on every element inside them', () => {
    // The delay moved off the group and onto each star and join -- that shift
    // is what turned "the figure appears" into "the figure builds". It is a
    // custom property, not `animation-delay`, so the stylesheet can divide it
    // by the motion speed the same way it divides the duration.
    const stars = CONSTELLATIONS.reduce((n, c) => n + c.stars.length, 0);
    const lines = CONSTELLATIONS.reduce((n, c) => n + c.lines.length, 0);
    expect([...svg.matchAll(/class="cst"/g)]).toHaveLength(CONSTELLATIONS.length);
    expect([...svg.matchAll(/--d:/g)]).toHaveLength(stars + lines);
  });

  it('normalises every join so long and short ones draw at the same rate', () => {
    const lines = CONSTELLATIONS.reduce((n, c) => n + c.lines.length, 0);
    expect([...svg.matchAll(/pathLength="1"/g)]).toHaveLength(lines);
  });

  it('draws every star and every join', () => {
    const stars = CONSTELLATIONS.reduce((n, c) => n + c.stars.length, 0);
    const lines = CONSTELLATIONS.reduce((n, c) => n + c.lines.length, 0);
    expect([...svg.matchAll(/<circle /g)]).toHaveLength(stars);
    expect([...svg.matchAll(/<line /g)]).toHaveLength(lines);
  });

  it('is line art, not a glow field and not wireframe', () => {
    /*
     * This went to both extremes before it landed.
     *
     * Accent-coloured strokes at half opacity turned the figures into
     * wireframe polygons laid over the app -- Lyra is a quadrilateral once you
     * draw its edges. Removing the lines entirely and giving each star a
     * coloured halo instead left five scattered blobs that read as smudges on
     * the page: without joins there is no figure, only points.
     *
     * What works is a hairline in the TEXT colour at low opacity. The weight
     * was what made it geometry; the fact of the line is what makes it a
     * drawing. Colour is the other half -- accent reads as a highlight laid on
     * top, ink reads as something drawn on the paper.
     */
    expect(svg).not.toContain('radialGradient');
    expect(svg).not.toContain('cstGlow');
  });

  it('slices rather than stretching, so the figures survive any window shape', () => {
    expect(svg).toContain('preserveAspectRatio="xMidYMid slice"');
  });

  it('is hidden from assistive technology', () => {
    // Decoration. A screen reader announcing six constellations would be noise
    // in the middle of somebody's diary.
    expect(svg).toContain('aria-hidden="true"');
    expect(svg).toContain('focusable="false"');
  });

  it('contains no numbers that are not numbers', () => {
    // A NaN in a coordinate makes SVG drop that element silently -- the figure
    // just loses a star and nothing anywhere says so.
    expect(svg).not.toContain('NaN');
    expect(svg).not.toContain('undefined');
  });
});
